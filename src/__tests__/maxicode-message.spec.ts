import { describe, expect, it } from "vite-plus/test";
import { readMessage } from "../maxicode/message.js";

/**
 * Codewords written by hand, from the character sets as public descriptions of ISO/IEC 16023 give them.
 *
 * For what neither encoder writes: the forms that are legal and rare, and the ones that are malformed on purpose.
 */
const read = (
  ...codes: readonly (number | readonly number[])[]
): ReturnType<typeof readMessage> => readMessage(Uint8Array.from(codes.flat()));

/** The bytes of a message, each as a character. */
const bytesOf = (...codes: readonly (number | readonly number[])[]) =>
  String.fromCharCode(...(read(...codes)?.bytes ?? []));

/** Letters of set A or, in the same places, of any other set that has letters. */
const letters = (text: string): number[] =>
  Array.from(text.toUpperCase(), (char) => char.charCodeAt(0) - 64);

const ECI = 27;
const NUMBER = 31;
const PAD = 33;
/** In set A. */
const SHIFT_B = 59;
const LATCH_B = 63;
/** In set B. */
const TWO_OF_A = 56;
const THREE_OF_A = 57;
const SHIFT_A = 59;
const LATCH_A = 63;
/** In sets A and B. */
const SHIFT_C = 60;
const SHIFT_D = 61;
const SHIFT_E = 62;
/** In sets C, D and E. */
const BACK_TO_A = 58;
const LOCK_IN = { c: 60, d: 61, e: 62 } as const;
const BACK_TO_B = 63;

describe(`readMessage`, () => {
  it(`goes back after a shift to where it was, and stays after a latch`, () => {
    expect(
      read(
        letters(`A`),
        SHIFT_B,
        letters(`b`),
        letters(`C`),
        LATCH_B,
        letters(`de`),
        SHIFT_A,
        letters(`F`),
        letters(`g`),
        LATCH_A,
        letters(`H`)
      )?.value
    ).toBe(`AbCdeFgH`);
  });

  it(`takes two or three characters from set A where set B says so, and no more`, () => {
    expect(
      read(LATCH_B, TWO_OF_A, letters(`ABc`), THREE_OF_A, letters(`DEFg`))
        ?.value
    ).toBe(`ABcDEFg`);
  });

  it.each([
    [`c`, SHIFT_C, `\u00C1`],
    [`d`, SHIFT_D, `\u00E1`],
    [`e`, SHIFT_E, `\u0001`]
  ] as const)(
    `stays in set %s once it is locked in, until another is asked for`,
    (set, shift, char) => {
      expect(bytesOf(shift, 1, 1)).toBe(`${char}A`);
      expect(bytesOf(shift, LOCK_IN[set], 1, 1, BACK_TO_A, 1)).toBe(
        `${char}${char}A`
      );
      expect(bytesOf(shift, LOCK_IN[set], 1, 1, BACK_TO_B, 1)).toBe(
        `${char}${char}a`
      );
    }
  );

  it(`counts a number of nine digits as one character of a shift, because it is one code that stands for it`, () => {
    const nine = [NUMBER, 0, 0, 0, 0, 42];
    expect(read(SHIFT_B, nine, 1)?.value).toBe(`000000042A`);
    expect(read(LATCH_B, TWO_OF_A, nine, 1, 1)?.value).toBe(`000000042Aa`);
  });

  it(`refuses a number of ten digits, which no nine can have made`, () => {
    // 999,999,999 and one more.
    expect(read(NUMBER, 59, 38, 44, 39, 63)?.value).toBe(`999999999`);
    expect(read(NUMBER, 59, 38, 44, 40, 0)).toBeNull();
  });

  it.each([
    [`in a number`, [NUMBER, 0, 0, 0, 0]],
    [`before the number of an ECI`, [ECI]],
    [`in the number of an ECI`, [ECI, 0b11_1000, 1, 2]],
    [`after a shift`, [SHIFT_B]],
    [`in a shift for three`, [LATCH_B, THREE_OF_A, 1, 1]]
  ])(
    `returns null for a message cut short %s, because then it was never one`,
    (_, end) => {
      expect(read(letters(`AB`))?.value).toBe(`AB`);
      expect(read(letters(`AB`), end)).toBeNull();
    }
  );

  it.each([
    [`a shift within a shift`, [SHIFT_B, SHIFT_C, 1, 1]],
    [`an ECI within a shift`, [SHIFT_B, ECI, 3, 1]],
    [`padding within a shift`, [SHIFT_B, PAD, PAD]],
    [`an ECI past the last there is`, [ECI, 0b11_1111, 63, 63, 63, 1]],
    [`text after the padding`, [PAD, PAD, 1]]
  ])(
    `returns null for %s, because what error correction let through is then no message`,
    (_, codes) => {
      expect(read(letters(`AB`), codes)).toBeNull();
    }
  );

  it.each([
    [55, `b`, [LATCH_B]],
    [58, `b`, [LATCH_B]],
    [29, `e`, [SHIFT_E, LOCK_IN.e]]
  ])(
    `returns null for code %i of set %s, which nothing is defined for, instead of passing over it or taking it for padding`,
    (code, _, latch) => {
      // WHY: at the end of a message is where it would be taken for padding, and what came before it would be believed.
      expect(bytesOf(latch, 1)).toHaveLength(1);
      expect(read(latch, 1, code)).toBeNull();
      expect(read(latch, 1, code, code)).toBeNull();
      expect(read(latch, 1, code, 1)).toBeNull();
    }
  );

  it(`leaves out the padding, in whatever set the message ends`, () => {
    expect(read(letters(`AB`), PAD, PAD, PAD)?.value).toBe(`AB`);
    expect(read(LATCH_B, letters(`ab`), PAD, PAD)?.value).toBe(`ab`);
    expect(read(SHIFT_E, LOCK_IN.e, 1, 28, 28)?.value).toBe(`\u0001`);
  });

  it(`returns null for a message that says nothing`, () => {
    expect(read()).toBeNull();
    expect(read(LATCH_B)).toBeNull();
    expect(read(LATCH_B, PAD, PAD, PAD)).toBeNull();
    expect(read(ECI, 26)).toBeNull();
  });

  it.each([
    [[3], 3],
    [[31], 31],
    [[0b10_0000, 32], 32],
    [[0b10_1111, 63], 1023],
    [[0b11_0000, 16, 0], 1024],
    [[0b11_0111, 63, 63], 32_767],
    [[0b11_1000, 8, 0, 0], 32_768],
    [[0b11_1011, 52, 8, 63], 999_999]
  ])(`reads the number of an ECI written as %j`, (codes, eci) => {
    // WHY: how many codewords there are is in the first, and one read too few turns the rest of the number into text.
    expect(read(ECI, codes, letters(`A`))?.segments).toMatchObject([
      { mode: `a`, eci }
    ]);
  });

  it(`reads each run in the character set last declared, over changes of set`, () => {
    // WHY: é is one byte in Latin-1 and two in UTF-8, of which the first is in one set and the second in another.
    const result = read(
      [ECI, 3, SHIFT_D, 9],
      [ECI, 26, SHIFT_C, 3, SHIFT_E, 44],
      letters(`A`)
    );
    expect(result?.value).toBe(`ééA`);
    expect(result?.segments.map(({ eci }) => eci)).toStrictEqual([
      3, 26, 26, 26
    ]);
  });

  it(`takes undeclared bytes for UTF-8 where that is what they can be, and otherwise for Latin-1`, () => {
    // WHY: encoders write UTF-8 without saying so, and the standard says Latin-1.
    const utf8 = read(SHIFT_C, 3, SHIFT_E, 44);
    expect(utf8?.value).toBe(`é`);
    expect(utf8?.segments[0]).toMatchObject({ charset: `utf-8` });
    const latin = read(SHIFT_D, 9);
    expect(latin?.value).toBe(`é`);
    expect(latin?.segments[0]).toMatchObject({ charset: `iso-8859-1` });
    expect(latin?.segments[0].eci).toBeUndefined();
  });

  it(`guesses the character set of what declares none by that alone, whatever else is declared after it`, () => {
    // WHY: the last é is no UTF-8, and would make Ã© of the first.
    const undeclared = [SHIFT_C, 3, SHIFT_E, 44];
    expect(read(undeclared, [ECI, 3], SHIFT_D, 9)?.value).toBe(`éé`);
  });

  it(`gives the bytes of text in a character set it does not know, and says the text is not all there`, () => {
    const result = read(letters(`A`), ECI, 0b11_1011, 52, 8, 63, letters(`BC`));
    expect(result).toMatchObject({ value: `A\uFFFD`, textComplete: false });
    expect([...(result?.bytes ?? [])]).toStrictEqual([65, 66, 67]);
  });

  describe(`in a message split over several symbols`, () => {
    it(`says which part this is, and leaves that out of the text`, () => {
      const result = read(PAD, (1 << 3) | 3, letters(`HELLO`));
      expect(result).toMatchObject({
        value: `HELLO`,
        structuredAppend: { index: 1, total: 4 }
      });
      expect(result?.bytes).toHaveLength(5);
    });

    it(`refuses a place there is none of, because no text begins with padding`, () => {
      expect(read(PAD, (3 << 3) | 3, 1)?.structuredAppend?.index).toBe(3);
      expect(read(PAD, (4 << 3) | 3, 1)).toBeNull();
      expect(read(PAD, 0, 1)).toBeNull();
    });
  });

  describe(`with the fields of a carrier`, () => {
    const carrier = { postcode: `AB1 `, country: `826`, serviceClass: `001` };
    const FIELDS = `AB1 \u001D826\u001D001\u001D`;
    const HEADER = `[)>\u001E01\u001D96`;
    /** `[)>` in sets A and B and the rest of the header in set A. */
    const header = [SHIFT_B, 42, 41, SHIFT_B, 40, 30, 48, 49, 29, 57, 54];
    const readWith = (...codes: readonly (number | readonly number[])[]) =>
      readMessage(Uint8Array.from(codes.flat()), carrier);

    it(`puts them first, or after the header of a transport label however that is divided into sets`, () => {
      expect(readWith(letters(`HI`))).toMatchObject({
        value: `${FIELDS}HI`,
        segments: [{ mode: `carrier` }, { mode: `a` }],
        carrier: { postcode: `AB1` }
      });
      const labelled = readWith(header, letters(`HI`));
      expect(labelled?.value).toBe(`${HEADER}${FIELDS}HI`);
      expect(labelled?.segments.map(({ mode }) => mode)).toStrictEqual([
        `b`,
        `a`,
        `b`,
        `a`,
        `carrier`,
        `a`
      ]);
    });

    it(`keeps them apart from an ECI that the message starts with, because they are not text in its character set`, () => {
      const declared = readWith(ECI, 26, letters(`HI`));
      expect(declared?.value).toBe(`${FIELDS}HI`);
      expect(declared?.segments.map(({ eci }) => eci)).toStrictEqual([
        undefined,
        26
      ]);
    });

    it(`gives them alone where the message is nothing but padding, because a parcel can be sorted by them`, () => {
      expect(readWith(PAD, PAD, PAD)?.value).toBe(FIELDS);
    });

    it(`does not take the start of such a header for one`, () => {
      expect(readWith(header.slice(0, -1))?.value).toBe(
        `${FIELDS}${HEADER.slice(0, -1)}`
      );
    });

    it(`gives every segment its own share of the bytes, which together are all of them`, () => {
      const labelled = readWith(header, letters(`HI`));
      const shares = labelled?.segments.flatMap(({ bytes }) => [...bytes]);
      expect(shares).toStrictEqual([...(labelled?.bytes ?? [])]);
      expect(String.fromCharCode(...(shares ?? []))).toBe(labelled?.value);
    });
  });
});
