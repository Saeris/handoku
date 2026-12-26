import { describe, expect, it } from "vite-plus/test";
import { readMessage } from "../aztec/message.js";
import { bitsOf } from "./helpers/aztec.js";

/**
 * Data bits written by hand, from the character sets as public descriptions of ISO/IEC 24778 give them.
 *
 * For what neither encoder writes: the forms that are legal and rare, and the ones that are malformed on purpose.
 */
const read = (
  ...codes: readonly (readonly (readonly [number, number])[])[]
): ReturnType<typeof readMessage> =>
  readMessage(Uint8Array.from(bitsOf(...codes.flat()), Number));

/** Codes of 5 bits, which all sets but the one for digits have. */
const five = (...codes: readonly number[]) =>
  codes.map((code) => [code, 5] as const);
/** Codes of the set for digits. */
const four = (...codes: readonly number[]) =>
  codes.map((code) => [code, 4] as const);

/** Letters of the set in use, either case. */
const letters = (text: string) =>
  five(...Array.from(text.toUpperCase(), (char) => char.charCodeAt(0) - 63));
const digits = (text: string) =>
  four(...Array.from(text, (d) => Number(d) + 2));

/** A binary shift from a set with codes of 5 bits, of up to 31 bytes. */
const bytes = (...values: readonly number[]) =>
  [
    [31, 5],
    [values.length, 5],
    ...values.map((value) => [value, 8] as const)
  ] as const;

const PUNCT_SHIFT = 0;
const TO_LOWER = 28;
const TO_MIXED = 29;
const TO_DIGIT = 30;
/** In the lower set, where it is for one letter, and in the mixed one, where it is for good. */
const UPPER_SHIFT = 28;
const MIXED_TO_UPPER = 29;
const MIXED_TO_PUNCT = 30;
const PUNCT_TO_UPPER = 31;
/** In the set for digits. */
const DIGIT_TO_UPPER = 14;
const DIGIT_UPPER_SHIFT = 15;

/** An FNC1 (0) or an ECI of so many digits, from a set with codes of 5 bits. */
const flag = (count: number) => [...five(PUNCT_SHIFT, 0), [count, 3]] as const;

describe(`readMessage`, () => {
  it(`goes back to where it was after a shift, and stays after a latch`, () => {
    expect(
      read(
        five(TO_LOWER),
        letters(`ab`),
        five(UPPER_SHIFT),
        letters(`cd`),
        five(PUNCT_SHIFT, 6),
        letters(`e`)
      )?.value
    ).toBe(`abCd!e`);
    expect(
      read(
        five(TO_DIGIT),
        digits(`12`),
        four(DIGIT_UPPER_SHIFT),
        letters(`x`),
        digits(`3`),
        four(DIGIT_TO_UPPER),
        letters(`Y`)
      )?.value
    ).toBe(`12X3Y`);
  });

  it(`goes back only as far as where a shift was made from when that was itself shifted to`, () => {
    // WHY: it is how bytes follow digits, which have no way of their own to ask for them. The letters after them are then upper case and not digits.
    expect(
      read(
        five(TO_DIGIT),
        digits(`12`),
        four(DIGIT_UPPER_SHIFT),
        bytes(0x33),
        letters(`AB`)
      )?.value
    ).toBe(`123AB`);
  });

  it(`reads two characters from one code where a set has them`, () => {
    expect(
      read(
        five(TO_MIXED, MIXED_TO_PUNCT, 2, 3, 4, 5, PUNCT_TO_UPPER),
        letters(`A`)
      )?.value
    ).toBe(`\r\n. , : A`);
  });

  it(`stops at the ones that fill up the last codeword, which are not a character`, () => {
    // WHY: up to 11 of them are left over in the largest symbols, enough for two codes.
    for (let filler = 1; filler <= 11; filler++) {
      expect(read(letters(`AB`), [[2 ** filler - 1, filler]])?.value).toBe(
        `AB`
      );
    }
    // More than that is a message that goes on, and into nothing.
    expect(read(letters(`AB`), [[2 ** 12 - 1, 12]])).toBeNull();
  });

  it.each([
    [`in the middle of a character`, [[0b0001, 4]]],
    [
      `before the length of a run of bytes`,
      [
        [31, 5],
        [0, 2]
      ]
    ],
    [
      `before the second part of that length`,
      [
        [31, 5],
        [0, 5],
        [0, 9]
      ]
    ],
    [
      `in the middle of the bytes`,
      [
        [31, 5],
        [2, 5],
        [65, 8]
      ]
    ],
    [`after a flag`, five(PUNCT_SHIFT, 0)],
    [`in the digits of an ECI`, [...flag(2), [4, 4]]]
  ] as readonly (readonly [string, readonly (readonly [number, number])[]])[])(
    `returns null for a message cut short %s, because then it was never one`,
    (_, end) => {
      expect(read(letters(`AB`), end)).toBeNull();
    }
  );

  it(`returns null for a flag nothing is defined for, and for an ECI with a letter in it`, () => {
    // With as many digits after it as it would ask for if it were an ECI.
    expect(read(flag(7), digits(`0000026`), letters(`A`))).toBeNull();
    expect(read(flag(6), digits(`000026`), letters(`A`))?.value).toBe(`A`);
    for (const code of [0, 1, 12, 13, 14, 15]) {
      expect(read(flag(1), four(code), letters(`A`))).toBeNull();
    }
  });

  it(`returns null for a message that says nothing`, () => {
    expect(read()).toBeNull();
    expect(read(five(TO_LOWER, TO_MIXED))).toBeNull();
    expect(read(flag(0))).toBeNull();
  });

  it(`reads each run in the character set last declared, over changes of mode`, () => {
    // WHY: é is one byte in Latin-1 and two in UTF-8, and one character may be split between modes.
    const result = read(
      flag(1),
      digits(`3`),
      bytes(0xe9),
      flag(2),
      digits(`26`),
      bytes(0xc3),
      bytes(0xa9),
      letters(`A`)
    );
    expect(result?.value).toBe(`ééA`);
    expect(result?.segments.map(({ eci }) => eci)).toStrictEqual([3, 26, 26]);
  });

  it(`puts a character together again whose second byte is a letter, which an encoder writes in the mode for letters`, () => {
    // WHY: half of the second bytes of Shift JIS are ASCII, so this is what its text looks like once it is packed.
    const result = read(
      flag(2),
      digits(`20`),
      bytes(0x83),
      letters(`A`),
      bytes(0x83),
      letters(`CC`)
    );
    expect(result).toMatchObject({ value: `アイC`, textComplete: true });
    expect(result?.segments.map(({ mode }) => mode)).toStrictEqual([
      `binary`,
      `upper`,
      `binary`,
      `upper`
    ]);
  });

  it.each([
    [`UTF-8`, `é`, `utf-8`, [0xc3, 0xa9]],
    [`Latin-1`, `ÀÁÂÃÄ`, `iso-8859-1`, [0xc0, 0xc1, 0xc2, 0xc3, 0xc4]],
    [`Latin-1`, `é\u0083A`, `iso-8859-1`, [0xe9, 0x83, 0x41]],
    [`Latin-1`, `Ã©é`, `iso-8859-1`, [0xc3, 0xa9, 0xe9]],
    [`Latin-1`, `plain`, `iso-8859-1`, [0x70, 0x6c, 0x61, 0x69, 0x6e]]
  ])(
    `takes undeclared bytes for %s where that is what they can be, and never for a third character set: %s`,
    (_, value, charset, values) => {
      // WHY: encoders write UTF-8 without saying so, and the standard says Latin-1. A guess at anything else turns good text into other good text, with nothing to show for it.
      const result = read(bytes(...values));
      expect(result?.value).toBe(value);
      expect(result?.segments).toMatchObject([{ charset }]);
      expect(result?.segments[0].eci).toBeUndefined();
    }
  );

  it(`does not let bytes whose character set is declared change the guess at those before them`, () => {
    const result = read(bytes(0xc3, 0xa9), flag(1), digits(`3`), bytes(0xe9));
    expect(result?.value).toBe(`éé`);
  });

  it(`gives the bytes of text in a character set it does not know, and says the text is not all there`, () => {
    const result = read(letters(`A`), flag(6), digits(`999999`), bytes(1, 2));
    expect(result).toMatchObject({ value: `A\uFFFD`, textComplete: false });
    expect([...(result?.bytes ?? [])]).toStrictEqual([65, 1, 2]);
  });

  it(`reads an FNC1 at the start as GS1, after a letter or two digits as a format of its own, and as a separator anywhere else`, () => {
    expect(read(flag(0), letters(`A`), flag(0), letters(`B`))).toMatchObject({
      value: `A\u001DB`,
      fnc1: { position: 1 }
    });
    expect(
      read(letters(`A`), flag(0), letters(`B`), flag(0), letters(`C`))
    ).toMatchObject({
      value: `AB\u001DC`,
      fnc1: { position: 2, applicationIndicator: `A` }
    });
    expect(read(letters(`AB`), flag(0), letters(`C`))).toMatchObject({
      value: `AB\u001DC`
    });
    expect(read(letters(`AB`), flag(0), letters(`C`))?.fnc1).toBeUndefined();
  });

  describe(`in a message split over several symbols`, () => {
    const start = five(TO_MIXED, MIXED_TO_UPPER);

    it(`says which part this is, and leaves that out of the text`, () => {
      const result = read(start, letters(`BD`), letters(`HELLO`));
      expect(result).toMatchObject({
        value: `HELLO`,
        structuredAppend: { index: 1, total: 4 }
      });
      expect(result?.structuredAppend?.id).toBeUndefined();
      expect(result?.bytes).toHaveLength(5);
    });

    it(`gives the name of the message where there is one, whatever modes it is in`, () => {
      const result = read(
        start,
        five(1),
        letters(`ID`),
        five(TO_DIGIT),
        digits(`7`),
        four(1, DIGIT_TO_UPPER),
        letters(`CC`),
        letters(`REST`)
      );
      expect(result).toMatchObject({
        value: `REST`,
        structuredAppend: { index: 2, total: 3, id: `ID7` }
      });
    });

    it(`finds an FNC1 at the start of the part, which is not the start of the bits`, () => {
      expect(read(start, letters(`AB`), flag(0), letters(`X`))).toMatchObject({
        value: `X`,
        fnc1: { position: 1 }
      });
    });

    it(`takes letters that name no such place for text`, () => {
      // WHY: nothing stops an encoder from going to a set and back for no reason, and losing two letters of its text would be a wrong read.
      for (const text of [`DB`, `AA`, `A`]) {
        const result = read(start, letters(text));
        expect(result?.value).toBe(text);
        expect(result?.structuredAppend).toBeUndefined();
      }
    });
  });
});
