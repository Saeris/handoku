import { describe, expect, it } from "vite-plus/test";
import { readCodewords } from "../datamatrix/codewords.js";

/**
 * Data codewords written by hand, from the rules in ISO/IEC 16022 as its public descriptions give them.
 *
 * For what neither encoder writes: the forms that are legal and rare, and the ones that are malformed on purpose. ASCII characters are written as their code plus one.
 */
const ascii = (text: string): number[] =>
  Array.from(text, (char) => char.charCodeAt(0) + 1);

const read = (
  ...codewords: readonly (number | readonly number[])[]
): ReturnType<typeof readCodewords> =>
  readCodewords(Uint8Array.from(codewords.flat()));

/** Pack C40, Text or X12 values three to two codewords. */
const triples = (...values: readonly number[]): number[] => {
  const out: number[] = [];
  for (let i = 0; i < values.length; i += 3) {
    const packed = 1600 * values[i] + 40 * values[i + 1] + values[i + 2] + 1;
    out.push(Math.floor(packed / 256), packed % 256);
  }
  return out;
};

/** The same, filled up with spaces, which are value 3 in every set that has them unshifted. */
const spaced = (values: readonly number[]): number[] =>
  triples(...values, ...[3, 3].slice(0, (3 - (values.length % 3)) % 3));

/** Every character from one code to another. */
const run = (from: number, to: number): string =>
  Array.from({ length: to - from + 1 }, (_, i) =>
    String.fromCharCode(from + i)
  ).join(``);

/** The first values of a shifted set, each with its shift. */
const shiftedBy = (shift: number, count: number): number[] =>
  Array.from({ length: count }, (_, i) => [shift, i]).flat();

/** Pack EDIFACT values four to three codewords, leaving out the codewords after the last one with anything in it. */
const quads = (...values: readonly number[]): number[] => {
  const bits = values
    .map((value) => value.toString(2).padStart(6, `0`))
    .join(``);
  return (bits.match(/.{1,8}/g) ?? []).map((byte) =>
    Number.parseInt(byte.padEnd(8, `0`), 2)
  );
};

/** Scramble Base 256 codewords, of which the first is at this one-based position in the symbol. */
const scrambled = (position: number, ...values: readonly number[]): number[] =>
  values.map((value, i) => (value + ((149 * (position + i)) % 255) + 1) % 256);

const PAD = 129;
const C40 = 230;
const BASE_256 = 231;
const FNC1 = 232;
const STRUCTURED_APPEND = 233;
const READER_PROGRAMMING = 234;
const UPPER_SHIFT = 235;
const MACRO_05 = 236;
const MACRO_06 = 237;
const X12 = 238;
const TEXT = 239;
const EDIFACT = 240;
const ECI = 241;
const UNLATCH = 254;
const EDIFACT_UNLATCH = 31;

describe(`readCodewords`, () => {
  describe(`where a mode ends`, () => {
    // Values 14, 15 and 16 are the first three letters.
    const abc = triples(14, 15, 16);

    it.each([
      [`C40`, C40, `ABC`],
      [`Text`, TEXT, `abc`],
      [`X12`, X12, `ABC`]
    ])(
      `reads the last codeword as ASCII when %s has only one left`,
      (_, latch, text) => {
        // WHY: there is no unlatch to say so. Reading on in the same mode loses the last character, and expecting an unlatch loses the symbol.
        expect(read(latch, abc, ascii(`!`))?.value).toBe(`${text}!`);
        expect(read(latch, abc, UNLATCH, ascii(`!?`))?.value).toBe(`${text}!?`);
        expect(read(latch, abc)?.value).toBe(text);
      }
    );

    it(`reads the last two codewords as ASCII when EDIFACT has fewer than three left`, () => {
      const abcd = quads(1, 2, 3, 4);
      expect(read(EDIFACT, abcd)?.value).toBe(`ABCD`);
      expect(read(EDIFACT, abcd, ascii(`e`))?.value).toBe(`ABCDe`);
      expect(read(EDIFACT, abcd, ascii(`ef`))?.value).toBe(`ABCDef`);
    });

    it.each([0, 1, 2, 3])(
      `goes back to ASCII at the next codeword when EDIFACT unlatches after %i characters`,
      (count) => {
        // WHY: the unlatch can be any of the four values in a triplet, and how many codewords the triplet then takes up depends on which.
        const letters = [1, 2, 3].slice(0, count);
        const result = read(
          EDIFACT,
          quads(...letters, EDIFACT_UNLATCH),
          ascii(`xyz`)
        );
        expect(result?.value).toBe(`${`ABC`.slice(0, count)}xyz`);
      }
    );

    it(`puts up with an unlatch as the last codeword, and nowhere else in ASCII`, () => {
      // WHY: some encoders write one where a single codeword was left and none was needed.
      expect(read(C40, abc, UNLATCH)?.value).toBe(`ABC`);
      expect(read(ascii(`A`), UNLATCH)?.value).toBe(`A`);
      expect(read(ascii(`A`), UNLATCH, ascii(`B`))).toBeNull();
    });
  });

  describe(`in C40 and Text`, () => {
    it(`reads every character of all four sets`, () => {
      const basic = Array.from({ length: 37 }, (_, i) => i + 3);

      const controls = run(0x00, 0x1f);
      const punctuation = run(0x21, 0x2f) + run(0x3a, 0x40) + run(0x5b, 0x5f);
      for (const [latch, unshifted, shifted] of [
        [C40, run(0x41, 0x5a), run(0x60, 0x7f)],
        [TEXT, run(0x61, 0x7a), `\`${run(0x41, 0x5a)}${run(0x7b, 0x7f)}`]
      ] as const) {
        expect(read(latch, spaced(basic))?.value).toBe(
          ` 0123456789${unshifted}  `
        );
        expect(read(latch, spaced(shiftedBy(0, 32)))?.value).toBe(
          `${controls}  `
        );
        expect(read(latch, spaced(shiftedBy(1, 27)))?.value).toBe(punctuation);
        expect(read(latch, spaced(shiftedBy(2, 32)))?.value).toBe(
          `${shifted}  `
        );
      }
    });

    it.each([0, 1, 2])(
      `carries an upper shift from one triple to the next, %i values in`,
      (before) => {
        // WHY: a character above ASCII can take four values, so it never fits in one triple. Where the break falls depends on what came before it.
        const letters = Array.from({ length: before }, () => 14);
        // Upper shift (1, 30), then a shifted "i" (2, 9), which is 0xE9.
        const values = [...letters, 1, 30, 2, 9];
        while (values.length % 3 !== 0) values.push(14);
        const after = `A`.repeat(values.length - before - 4);

        expect(read(C40, triples(...values))?.value).toBe(
          `${`A`.repeat(before)}é${after}`
        );
      }
    );

    it(`refuses an upper shift with nothing to shift, and values no set has`, () => {
      const malformed = [
        // An upper shift at the end, twice running, and over an FNC1.
        [14, 1, 30],
        [1, 30, 1, 30, 14, 14],
        [1, 30, 1, 27, 14, 14],
        // The second and fourth set have 32 values, and the third has 31 with two of them unused.
        [0, 32, 14],
        [1, 28, 14],
        [1, 31, 14],
        [2, 32, 14]
      ];
      expect(
        malformed.filter((values) => read(C40, triples(...values)) !== null)
      ).toStrictEqual([]);
      // The largest value a triple can have is 64000, or 250 and 0.
      expect(read(C40, triples(39, 39, 39))?.value).toBe(`ZZZ`);
      expect(read(C40, 250, 1)).toBeNull();
      expect(read(C40, 0, 0)).toBeNull();
    });
  });

  describe(`in Base 256`, () => {
    it(`unscrambles by position in the symbol, not in the segment`, () => {
      expect(
        read(ascii(`AB`), BASE_256, scrambled(4, 2, 0xc3, 0xa9), ascii(`!`))
          ?.value
      ).toBe(`ABé!`);
    });

    it(`takes a length of 0 to mean the rest of the symbol`, () => {
      const result = read(BASE_256, scrambled(2, 0, 1, 2, 129, 254));
      expect(result?.bytes).toStrictEqual(Uint8Array.of(1, 2, 129, 254));
    });

    it(`refuses a length that runs past the end`, () => {
      // WHY: reading what there is would return a message with its end missing and nothing to say so.
      expect(read(BASE_256, scrambled(2, 3, 65, 66))).toBeNull();
      expect(read(BASE_256, scrambled(2, 250))).toBeNull();
      expect(read(BASE_256, scrambled(2, 250, 0, 65))).toBeNull();
      expect(read(BASE_256)).toBeNull();
    });

    it(`refuses a two-codeword length whose second half is out of range`, () => {
      // WHY: 499 bytes are written 250, 249. The same symbol has no other spelling for them, so 250, 250 is not 500 bytes but a stream that has gone wrong.
      const bytes = Array.from({ length: 500 }, () => 65);
      expect(
        read(BASE_256, scrambled(2, 250, 249, ...bytes.slice(1)))?.bytes
      ).toHaveLength(499);
      expect(read(BASE_256, scrambled(2, 250, 250, ...bytes))).toBeNull();
    });
  });

  describe(`fNC1`, () => {
    it.each([
      [`in first position is GS1`, [FNC1, ...ascii(`10A`)], 1, `10A`],
      [`after a letter names a format`, [...ascii(`Q`), FNC1, 66], 2, `QA`],
      [`after two digits names a format`, [130 + 37, FNC1, 66], 2, `37A`],
      [
        `after another character separates`,
        [...ascii(`+`), FNC1, 66],
        0,
        `+\u001DA`
      ],
      [`after one digit separates`, [...ascii(`3`), FNC1, 66], 0, `3\u001DA`],
      [
        `in third position separates`,
        [...ascii(`37`), FNC1, 66],
        0,
        `37\u001DA`
      ],
      [
        `from C40 separates even in front`,
        [C40, ...triples(1, 27, 14)],
        0,
        `\u001DA`
      ]
    ])(`%s`, (_, codewords, position, value) => {
      // WHY: a caller hands a GS1 payload to a different parser, so taking a separator for the mark or the mark for a separator sends the whole message the wrong way.
      const result = read(codewords);
      expect(result?.value).toBe(value);
      expect(result?.fnc1?.position ?? 0).toBe(position);
    });

    it(`counts positions from after a structured append header`, () => {
      const header = [STRUCTURED_APPEND, 0x0f, 1, 1];
      expect(read(header, FNC1, 66)?.fnc1).toStrictEqual({ position: 1 });
      expect(read(header, ascii(`Q`), FNC1, 66)?.fnc1).toStrictEqual({
        position: 2,
        applicationIndicator: `Q`
      });
    });
  });

  describe(`headers`, () => {
    it(`reports a symbol's place in a structured append message`, () => {
      // The second of three: 1 in the high half, 17 - 3 in the low.
      const result = read(STRUCTURED_APPEND, 0x1e, 7, 9, ascii(`part`));
      expect(result?.value).toBe(`part`);
      expect(result?.structuredAppend).toStrictEqual({
        index: 1,
        total: 3,
        fileId: 7 * 256 + 9
      });
    });

    it(`refuses a structured append header that is out of place or makes no sense`, () => {
      expect(read(ascii(`A`), STRUCTURED_APPEND, 0x1e, 7, 9)).toBeNull();
      // The fourth of three, one of 17, a file number of 0, and a header cut short.
      expect(read(STRUCTURED_APPEND, 0x3e, 7, 9, 66)).toBeNull();
      expect(read(STRUCTURED_APPEND, 0x00, 7, 9, 66)).toBeNull();
      expect(read(STRUCTURED_APPEND, 0x1e, 0, 9, 66)).toBeNull();
      expect(read(STRUCTURED_APPEND, 0x1e, 7)).toBeNull();
    });

    it(`does not hand over a scanner's settings as if they were text`, () => {
      expect(read(READER_PROGRAMMING, ascii(`ABC`))).toBeNull();
      expect(read(ascii(`ABC`), READER_PROGRAMMING)).toBeNull();
    });

    it(`writes out the envelope a macro stands for`, () => {
      const result = read(MACRO_05, ascii(`X`), PAD);
      expect(result?.value).toBe(`[)>\u001E05\u001DX\u001E\u0004`);
      expect(String.fromCharCode(...(result?.bytes ?? []))).toBe(result?.value);
      expect(result?.segments[0].bytes).toStrictEqual(Uint8Array.of(88));
      expect(read(MACRO_06, ascii(`X`))?.value).toBe(
        `[)>\u001E06\u001DX\u001E\u0004`
      );
      expect(read(ascii(`X`), MACRO_05)).toBeNull();
    });
  });

  describe(`character sets`, () => {
    it.each([
      [`one codeword`, [27], 26],
      [`two codewords`, [128, 1], 127],
      [`two codewords, at most`, [191, 254], 16_382],
      [`three codewords`, [192, 1, 1], 16_383],
      [`three codewords, at most`, [207, 63, 129], 999_999]
    ])(`reads an ECI of %s`, (_, assignment, eci) => {
      const result = read(ECI, assignment, ascii(`A`));
      expect(result?.segments[0].eci).toBe(eci);
      expect(result?.value).toBe(eci === 26 ? `A` : `\uFFFD`);
      expect(result?.textComplete).toBe(eci === 26);
    });

    it(`refuses an ECI that is not one`, () => {
      const malformed = [
        [0],
        [128, 0],
        [128, 255],
        [192, 1, 0],
        [207, 63, 130],
        [208, 1, 1]
      ];
      expect(
        malformed.filter(
          (assignment) => read(ECI, assignment, ascii(`A`)) !== null
        )
      ).toStrictEqual([]);
      expect(read(ascii(`A`), ECI)).toBeNull();
    });

    it(`decodes bytes in the set declared for them, and changes set part way`, () => {
      // 0xE9 is é in ISO-8859-1 (ECI 3) and щ in ISO-8859-5 (ECI 7).
      const e9 = [UPPER_SHIFT, 0xe9 - 127];
      const result = read(ECI, 4, e9, ECI, 8, e9);
      expect(result?.value).toBe(`éщ`);
      expect(result?.segments.map((segment) => segment.charset)).toStrictEqual([
        `iso-8859-1`,
        `iso-8859-5`
      ]);
    });

    it.each([
      [`UTF-8`, `é`, `utf-8`, [0xc3, 0xa9]],
      [`Latin-1`, `é`, `iso-8859-1`, [0xe9]],
      [`Latin-1`, `ÀÁÂÃÄ`, `iso-8859-1`, [0xc0, 0xc1, 0xc2, 0xc3, 0xc4]],
      [`Latin-1`, `Ã©é`, `iso-8859-1`, [0xc3, 0xa9, 0xe9]],
      [`Latin-1`, `plain`, `iso-8859-1`, [0x70, 0x6c, 0x61, 0x69, 0x6e]]
    ])(
      `takes undeclared bytes for %s where that is what they can be, and never for a third character set: %s`,
      (_, value, charset, values) => {
        // WHY: encoders write UTF-8 without saying so, and the standard says Latin-1. A guess at anything else turns good text into other good text, with nothing to show for it: five accented capitals are the same bytes as half-width katakana.
        const result = read(
          ...values.map((byte) =>
            byte < 128 ? byte + 1 : [UPPER_SHIFT, byte - 127]
          )
        );
        expect(result?.value).toBe(value);
        expect(
          result?.segments.map((segment) => segment.charset)
        ).toStrictEqual(result?.segments.map(() => charset));
        expect(result?.segments[0].eci).toBeUndefined();
      }
    );

    it(`keeps a character whole when a mode ends in the middle of it`, () => {
      // WHY: encoders change mode by the byte. Decoding each segment alone would break the character in two and lose it.
      const lead = [BASE_256, ...scrambled(4, 1, 0xc3)];
      const trail = [UPPER_SHIFT, 0xa9 - 127];
      expect(read(ECI, 27, lead, trail)?.value).toBe(`é`);
    });
  });

  it(`reads pairs of digits, and characters above ASCII one shift at a time`, () => {
    expect(read(130, 130 + 7, 229)?.value).toBe(`000799`);
    expect(read(UPPER_SHIFT, 1, ascii(`A`))?.bytes).toStrictEqual(
      Uint8Array.of(128, 65)
    );
    // A shift over a pair of digits, and over nothing.
    expect(read(UPPER_SHIFT, 130)).toBeNull();
    expect(read(ascii(`A`), UPPER_SHIFT)).toBeNull();
  });

  it(`stops at the first pad, whatever comes after it`, () => {
    // WHY: the filler is scrambled so that it does not print as stripes. Reading on turns it into text, and holding it to the formula would refuse messages that were read correctly.
    expect(read(ascii(`A`), PAD, 70, 220)?.value).toBe(`A`);
    expect(read(ascii(`A`), PAD, PAD, PAD)?.value).toBe(`A`);
  });

  it(`refuses codewords that mean nothing`, () => {
    // WHY: 0 most of all, because that is what blank paper is made of.
    const meaningless = [
      0,
      ...Array.from({ length: 12 }, (_, i) => 242 + i),
      255
    ];
    expect(
      meaningless.filter(
        (codeword) => read(ascii(`A`), codeword, ascii(`B`)) !== null
      )
    ).toStrictEqual([]);
  });

  it(`refuses a symbol that says nothing`, () => {
    expect(read(PAD, 70, 220)).toBeNull();
    expect(read(FNC1, PAD)).toBeNull();
    expect(read()).toBeNull();
  });
});
