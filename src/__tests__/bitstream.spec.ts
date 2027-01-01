import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { readBitstream } from "../qr/bitstream.js";
import { decodeText } from "../qr/charset.js";
import {
  bits,
  byteSegment,
  eciHeader,
  hanziSegment,
  kanjiSegment,
  numericSegment,
  type Field
} from "./qr-bits.js";

const read = (...fields: readonly Field[]): ReturnType<typeof readBitstream> =>
  readBitstream(bits(...fields), 1);

const utf8 = (text: string): number[] => [...new TextEncoder().encode(text)];

/** 点茗, the Kanji mode worked example of ISO/IEC 18004 §7.4.6: Shift JIS 0x935F and 0xE4AA become these two values. */
const SPEC_KANJI = kanjiSegment(0b0_1101_1001_1111, 0b1_1010_1010_1010);

/** A `TextDecoder` as a runtime without the legacy sets has it: only UTF-8 labels construct. */
const withoutLegacyCharsets = (): void => {
  const Real = TextDecoder;
  vi.stubGlobal(
    `TextDecoder`,
    class extends Real {
      constructor(
        label = `utf-8`,
        options?: ConstructorParameters<typeof Real>[1]
      ) {
        if (label !== `utf-8`) throw new RangeError(`unsupported`);
        super(label, options);
      }
    }
  );
};

const guess = (
  ...bytes: number[]
): [string | undefined, string | undefined] => {
  const result = read(...byteSegment(...bytes));
  return [result?.value, result?.segments[0].charset];
};

/** `%` is value 38 and `A` is 10 in the alphanumeric set, so each pair is 45 * first + second. */
const alphanumeric = (text: string): Field[] => {
  const set = `0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:`;
  return [
    [0b0010, 4],
    [text.length, 9],
    ...(text.match(/.{1,2}/g) ?? []).map((pair): Field =>
      pair.length === 2
        ? [45 * set.indexOf(pair[0]) + set.indexOf(pair[1]), 11]
        : [set.indexOf(pair), 6]
    )
  ];
};

const appendHeader = (index: number, last: number, parity: number): Field[] => [
  [0b0011, 4],
  [index, 4],
  [last, 4],
  [parity, 8]
];

describe(`kanji mode`, () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it(`reads the standard's worked example, so the 13-bit arithmetic matches the specification and not just one encoder`, () => {
    const result = read(...SPEC_KANJI);

    expect(result?.value).toBe(`点茗`);
    expect([...(result?.bytes ?? [])]).toStrictEqual([0x93, 0x5f, 0xe4, 0xaa]);
    expect(result?.textComplete).toBe(true);
  });

  it(`keeps the bytes and says the text is incomplete where Shift JIS cannot be decoded, rather than losing the symbol`, () => {
    withoutLegacyCharsets();
    const result = read(...SPEC_KANJI, ...numericSegment(`42`));

    expect(result?.textComplete).toBe(false);
    expect(result?.value).toBe(`\uFFFD\uFFFD42`);
    expect([...(result?.bytes ?? [])]).toStrictEqual([
      0x93, 0x5f, 0xe4, 0xaa, 0x34, 0x32
    ]);
  });

  it(`does not trust a decoder that accepts the label and decodes something else`, () => {
    // WHY: some polyfills ignore the label and decode everything as UTF-8, which would turn Kanji into confident nonsense.
    const Real = TextDecoder;
    vi.stubGlobal(
      `TextDecoder`,
      class extends Real {
        constructor() {
          super(`utf-8`);
        }
      }
    );

    expect(read(...SPEC_KANJI)?.textComplete).toBe(false);
  });

  it(`rejects a value no encoder can produce instead of emitting a broken character`, () => {
    // 0x3F becomes trail byte 0x7F, which Shift JIS excludes.
    expect(read(...kanjiSegment(0x3f))).toBeNull();
  });
});

describe(`hanzi mode`, () => {
  it(`reads both GB 2312 ranges, which GB/T 18284 packs with the gap between them closed`, () => {
    // 0 is the first cell of row 0xA1, the ideographic space. 960 is row 0xB0, cell 0xA1: 啊, the first Chinese character of GB 2312.
    const result = read(...hanziSegment(0, 960));

    expect(result?.value).toBe(`\u3000啊`);
    expect([...(result?.bytes ?? [])]).toStrictEqual([0xa1, 0xa1, 0xb0, 0xa1]);
    expect(result?.segments[0].mode).toBe(`hanzi`);
  });

  it.each([
    [`a cell past the end of its row`, hanziSegment(0x5e)],
    [
      `an undefined subset`,
      [
        [0b1101, 4],
        [2, 4],
        [1, 8],
        [0, 13]
      ]
    ]
  ] satisfies [string, Field[]][])(`rejects %s`, (_, fields) => {
    expect(read(...fields)).toBeNull();
  });
});

describe(`extended channel interpretations`, () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // One byte sequence per character set, with the text it must become. The bytes are each set's published code points.
  const cases: [number, string, number[]][] = [
    [1, `é`, [0xe9]],
    [3, `é\u0080`, [0xe9, 0x80]],
    [4, `Ą`, [0xa1]],
    [7, `Ж`, [0xb6]],
    [9, `Ω`, [0xd9]],
    [11, `Ğ\u0093`, [0xd0, 0x93]],
    [13, `ก\u0085`, [0xa1, 0x85]],
    [17, `€`, [0xa4]],
    [20, `日本`, [0x93, 0xfa, 0x96, 0x7b]],
    [21, `Š`, [0x8a]],
    [22, `Ж`, [0xc6]],
    [23, `“€”`, [0x93, 0x80, 0x94]],
    [24, `ب`, [0xc8]],
    [25, `A日`, [0x00, 0x41, 0x65, 0xe5]],
    [26, `é日🍺`, utf8(`é日🍺`)],
    [28, `中文`, [0xa4, 0xa4, 0xa4, 0xe5]],
    [29, `中文`, [0xd6, 0xd0, 0xce, 0xc4]],
    [30, `한글`, [0xc7, 0xd1, 0xb1, 0xdb]],
    [31, `镕`, [0xe9, 0x46]],
    [32, `中💩`, [0xd6, 0xd0, 0x94, 0x39, 0xda, 0x33]],
    [170, `plain`, utf8(`plain`)]
  ];

  it.each(cases)(
    `decodes assignment %i in its declared character set, not in a guessed one`,
    (assignment, text, bytes) => {
      const result = read(...eciHeader(assignment), ...byteSegment(...bytes));

      expect(result?.value).toBe(text);
      expect(result?.textComplete).toBe(true);
      expect(result?.segments[0].eci).toBe(assignment);
    }
  );

  it(`reads two and three byte designators, whose length is in their leading bits`, () => {
    // WHY: misjudging the length shifts every bit that follows.
    const two = read(
      [0b0111, 4],
      [0b10, 2],
      [26, 14],
      ...byteSegment(...utf8(`é`))
    );
    const three = read(
      [0b0111, 4],
      [0b110, 3],
      [999_999, 21],
      ...byteSegment(0x41)
    );

    expect(two?.value).toBe(`é`);
    expect(three?.segments[0].eci).toBe(999_999);
  });

  it(`rejects a designator with no defined length`, () => {
    expect(read([0b0111, 4], [0xe0, 8], ...byteSegment(0x41))).toBeNull();
  });

  it(`applies to every byte segment that follows, until another replaces it`, () => {
    const result = read(
      ...eciHeader(7),
      ...byteSegment(0xb6),
      ...numericSegment(`1`),
      ...byteSegment(0xb6),
      ...eciHeader(9),
      ...byteSegment(0xd9)
    );

    expect(result?.value).toBe(`Ж1ЖΩ`);
  });

  it(`joins neighbouring segments before decoding, so a character split between two is not destroyed`, () => {
    const [first, second] = utf8(`é`);
    const result = read(
      ...eciHeader(26),
      ...byteSegment(first),
      ...byteSegment(second)
    );

    expect(result?.value).toBe(`é`);
    expect(result?.segments).toHaveLength(2);
  });

  it.each([
    [`an assignment that names no character set`, 899, [0xff, 0x00]],
    [`an unassigned number`, 14, [0x41]],
    [`bytes that are invalid in the declared set`, 26, [0xff]],
    [`high bytes declared as ASCII`, 27, [0xe9]],
    [`a set the platform has no decoder for`, 2, [0x80]]
  ])(
    `says the text is incomplete for %s, rather than substituting another set`,
    (_, assignment, bytes) => {
      const result = read(...eciHeader(assignment), ...byteSegment(...bytes));

      expect(result?.value).toBe(`\uFFFD`);
      expect(result?.textComplete).toBe(false);
      expect([...(result?.bytes ?? [])]).toStrictEqual(bytes);
    }
  );

  it(`still reads plain ASCII under a set the platform lacks`, () => {
    withoutLegacyCharsets();

    expect(read(...eciHeader(7), ...byteSegment(...utf8(`abc`)))?.value).toBe(
      `abc`
    );
  });

  it(`does not report a payload for a header with no data`, () => {
    expect(read(...eciHeader(26))).toBeNull();
  });
});

describe(`byte data with no declared character set`, () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([
    [`UTF-8 wins over bytes that are also Latin-1`, [0xc3, 0xa9], `é`, `utf-8`],
    [
      `UTF-8 wins over bytes that are also Shift JIS`,
      utf8(`日本`),
      `日本`,
      `utf-8`
    ],
    [
      `Latin-1 text stays Latin-1`,
      [0x47, 0x52, 0xd6, 0xdf],
      `GRÖß`,
      `iso-8859-1`
    ],
    [
      `Japanese in Shift JIS is recognised`,
      [0x82, 0xb1, 0x82, 0xf1],
      `こん`,
      `shift_jis`
    ],
    [
      `a lone windows-1252 apostrophe is not read as a kanji`,
      [0x69, 0x74, 0x92, 0x73],
      `it\u0092s`,
      `iso-8859-1`
    ],
    [
      `quotation marks that break Shift JIS fall through to Latin-1`,
      [0x93, 0x68, 0x69, 0x94],
      `\u0093hi\u0094`,
      `iso-8859-1`
    ],
    [
      `bytes that look like Shift JIS but map to nothing fall through to Latin-1`,
      [0x85, 0x40, 0x85, 0x40],
      `\u0085@\u0085@`,
      `iso-8859-1`
    ],
    [
      `half-width katakana words are recognised without any double-byte character`,
      [0xca, 0xde, 0xb0, 0xba, 0xb0, 0xc4, 0xde],
      `ﾊﾞｰｺｰﾄﾞ`,
      `shift_jis`
    ],
    [
      `German umlauts in a row are not katakana, though every byte is one`,
      [0xc4, 0xd6, 0xdc],
      `ÄÖÜ`,
      `iso-8859-1`
    ],
    [
      `nor with an eszett after them`,
      [0xc4, 0xd6, 0xdc, 0xdf],
      `ÄÖÜß`,
      `iso-8859-1`
    ],
    [
      `measurement signs in a row are not katakana either`,
      [0xb0, 0xb1, 0xb2],
      `°±²`,
      `iso-8859-1`
    ],
    [
      `two accented capitals are not enough to call a Latin-1 word Japanese`,
      [0x43, 0x52, 0xc9, 0xc9],
      `CRÉÉ`,
      `iso-8859-1`
    ],
    [
      `a repeated Latin-1 symbol is not katakana`,
      [0xbf, 0xbf, 0xbf],
      `¿¿¿`,
      `iso-8859-1`
    ],
    [
      `repeated inverted exclamation marks are not Japanese punctuation`,
      [0xa1, 0xa1, 0xa1],
      `¡¡¡`,
      `iso-8859-1`
    ]
  ])(`%s`, (_, bytes, value, charset) => {
    expect(guess(...bytes)).toStrictEqual([value, charset]);
  });

  it.each([
    [`a runtime without strict decoding`, true],
    [`a runtime with no TextDecoder at all`, false]
  ])(`reads UTF-8 correctly on %s`, (_, exists) => {
    // WHY: a Node built without ICU rejects \`fatal\`. Taking that to mean "not UTF-8" turned every accented letter into two wrong ones and reported the text as complete.
    vi.stubGlobal(
      `TextDecoder`,
      exists
        ? class {
            constructor(_label: string, options?: { fatal?: boolean }) {
              if (options?.fatal === true) throw new TypeError(`no fatal`);
            }
          }
        : undefined
    );

    const result = read(...byteSegment(...utf8(`café 日本語 🔍`)));
    expect(result?.value).toBe(`café 日本語 🔍`);
    expect(result?.textComplete).toBe(true);
    expect(read(...eciHeader(7), ...byteSegment(0xb6))?.textComplete).toBe(
      false
    );
  });

  it.each([
    [`an overlong slash`, [0xc0, 0xaf]],
    [`an overlong three-byte form`, [0xe0, 0x80, 0xaf]],
    [`an overlong four-byte form`, [0xf0, 0x80, 0x80, 0xaf]],
    [`a surrogate half`, [0xed, 0xa0, 0x80]],
    [`a code point past the last`, [0xf4, 0x90, 0x80, 0x80]],
    [`a lone continuation byte`, [0x80]],
    [`a character cut short`, [0x61, 0xe6, 0x97]]
  ])(`does not take %s for UTF-8`, (_, bytes) => {
    const result = read(...eciHeader(26), ...byteSegment(...bytes));

    expect(result?.textComplete).toBe(false);
  });

  it(`agrees with the platform on every two-byte sequence and the boundaries of the longer ones`, () => {
    // WHY: the check is written out by hand, so it needs something to be right against.
    const platform = new TextDecoder(`utf-8`, { fatal: true });
    const sequences: number[][] = [];
    for (let a = 0; a < 256; a++) {
      for (let b = 0; b < 256; b++) {
        sequences.push([a, b], [a, b, 0x80], [a, b, 0xbf, 0x80]);
      }
    }
    const disagreements = sequences.filter((bytes) => {
      let expected: string | null = null;
      try {
        expected = platform.decode(Uint8Array.from(bytes));
      } catch {
        // Not UTF-8.
      }
      return decodeText(Uint8Array.from(bytes), `utf-8`) !== expected;
    });
    expect(disagreements).toStrictEqual([]);
  });

  it(`reads one message one way, even when a later segment alone would pass as UTF-8`, () => {
    const result = read(
      ...byteSegment(0xe9),
      ...numericSegment(`1`),
      ...byteSegment(0xc3, 0xa9)
    );

    expect(result?.value).toBe(`é1Ã©`);
  });

  it(`gives the same answer for Shift JIS on a runtime that cannot decode it, and says so`, () => {
    // WHY: falling back to Latin-1 there would make the same symbol read differently by runtime, and silently.
    withoutLegacyCharsets();
    const result = read(...byteSegment(0x82, 0xb1, 0x82, 0xf1));

    expect(result?.segments[0].charset).toBe(`shift_jis`);
    expect(result?.textComplete).toBe(false);
  });
});

describe(`the FNC1 modes`, () => {
  it(`turns % into the group separator and %% into a percent sign in GS1 data`, () => {
    const result = read([0b0101, 4], ...alphanumeric(`A%B%%C%%%`));

    expect(result?.value).toBe(`A\u001DB%C%\u001D`);
    expect(result?.fnc1).toStrictEqual({ position: 1 });
    expect(result?.bytes).toHaveLength(7);
  });

  it(`leaves % alone without FNC1, where it is only a percent sign`, () => {
    expect(read(...alphanumeric(`100%%`))?.value).toBe(`100%%`);
  });

  it.each([
    [37, `37`],
    [5, `05`],
    [`a`.charCodeAt(0) + 100, `a`]
  ])(
    `transmits application indicator %i ahead of the data and reports it`,
    (stored, indicator) => {
      const result = read([0b1001, 4], [stored, 8], ...numericSegment(`12`));

      expect(result?.value).toBe(`${indicator}12`);
      expect(result?.fnc1).toStrictEqual({
        position: 2,
        applicationIndicator: indicator
      });
      expect(result?.segments[0].bytes).toStrictEqual(
        result?.bytes.subarray(indicator.length)
      );
    }
  );

  it.each([
    [
      `an application indicator outside 00-99 and A-Z`,
      [
        [0b1001, 4],
        [100, 8]
      ]
    ],
    [
      `FNC1 declared twice`,
      [
        [0b0101, 4],
        [0b0101, 4]
      ]
    ]
  ] satisfies [string, Field[]][])(`rejects %s`, (_, header) => {
    expect(read(...header, ...numericSegment(`1`))).toBeNull();
  });

  it(`rejects FNC1 after data, which the standard does not allow`, () => {
    expect(read(...numericSegment(`1`), [0b0101, 4])).toBeNull();
  });
});

describe(`structured Append`, () => {
  it(`reports the symbol's place so a caller can reassemble the message`, () => {
    const result = read(...appendHeader(2, 15, 0xa7), ...numericSegment(`7`));

    expect(result?.structuredAppend).toStrictEqual({
      index: 2,
      total: 16,
      parity: 0xa7
    });
    expect(result?.value).toBe(`7`);
  });

  it.each([
    [`an index past the end`, appendHeader(3, 2, 0)],
    [`a second header`, [...appendHeader(0, 1, 0), ...appendHeader(1, 1, 0)]],
    [`a truncated header`, appendHeader(0, 1, 0).slice(0, 2)]
  ])(`rejects %s`, (_, fields) => {
    expect(read(...fields)).toBeNull();
  });
});

describe(`stream structure`, () => {
  const mixed = [
    ...numericSegment(`0123`),
    ...byteSegment(...utf8(`abc`)),
    ...SPEC_KANJI,
    ...numericSegment(`9`)
  ];

  it(`reads a symbol that switches between modes, keeping each segment`, () => {
    const result = read(...mixed);

    expect(result?.value).toBe(`0123abc点茗9`);
    expect(result?.segments.map((segment) => segment.mode)).toStrictEqual([
      `numeric`,
      `byte`,
      `kanji`,
      `numeric`
    ]);
  });

  it.each([0, 1, 2, 3, 4])(
    `ends cleanly after a %i bit terminator, which capacity can shorten`,
    (length) => {
      expect(read(...numericSegment(`5`), [0, length])?.value).toBe(`5`);
    }
  );

  it(`ignores padding after the terminator`, () => {
    expect(
      read(...numericSegment(`5`), [0, 4], [0xec, 8], [0x11, 8])?.value
    ).toBe(`5`);
  });

  // The character-count widths of ISO/IEC 18004 Table 3, at both edges of each version class.
  const widths: [string, number, number[], Field, string][] = [
    [`numeric`, 0b0001, [10, 12, 14], [7, 4], `7`],
    [`alphanumeric`, 0b0010, [9, 11, 13], [10, 6], `A`],
    [`byte`, 0b0100, [8, 16, 16], [0x61, 8], `a`],
    [`kanji`, 0b1000, [8, 10, 12], [0xd9f, 13], `点`]
  ];

  it.each(widths)(
    `reads the %s character count at the width its version calls for`,
    (_, mode, [small, medium, large], payload, text) => {
      for (const [version, width] of [
        [1, small],
        [9, small],
        [10, medium],
        [26, medium],
        [27, large],
        [40, large]
      ]) {
        const stream = bits([mode, 4], [1, width], payload, [0, 4]);

        expect(readBitstream(stream, version)?.value).toBe(text);
      }
    }
  );

  it.each([
    [
      `numeric`,
      [
        [0b0001, 4],
        [4, 10],
        [123, 10]
      ]
    ],
    [
      `byte`,
      [
        [0b0100, 4],
        [2, 8],
        [0x41, 8]
      ]
    ],
    [
      `kanji`,
      [
        [0b1000, 4],
        [2, 8],
        [0xd9f, 13]
      ]
    ],
    [
      `an undefined mode`,
      [
        [0b1010, 4],
        [0, 12]
      ]
    ]
  ] satisfies [string, Field[]][])(
    `rejects a truncated or unknown %s segment rather than returning part of it`,
    (_, fields) => {
      expect(read(...fields)).toBeNull();
    }
  );
});
