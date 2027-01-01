import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { readHanXinBitstream } from "../hanxin/bitstream.js";
import { decodeData, decodeHanXin, readInfo } from "../hanxin/decode-matrix.js";
import {
  INFO_BITS,
  LEVELS,
  blocksOf,
  infoModules,
  infoOf,
  planOf
} from "../hanxin/layout.js";
import type { BitMatrix } from "../types.js";
import {
  EVERY,
  bitsOf,
  blocksOfModules,
  encodeWithBwip,
  encodeWithEtiket,
  flipAt,
  mirrored,
  nameOf,
  quarter,
  scrambleData,
  withInfo,
  withMask,
  type Kind
} from "./helpers/han-xin.js";
import { ZINT_MESSAGES, ZINT_SYMBOLS } from "./helpers/han-xin-zint.js";
import { randoms } from "./helpers/linear.js";

/**
 * Verified by round trip against two encoders that share no code, and against what a third says it writes.
 *
 * One would not do: an encoder and a decoder that misread the standard in the same way agree with each other perfectly.
 */

const below = (random: () => number, limit: number): number =>
  Math.floor(random() * limit);

const shuffled = <T>(values: readonly T[], random: () => number): T[] =>
  values
    .map((value) => ({ value, at: random() }))
    .toSorted((a, b) => a.at - b.at)
    .map(({ value }) => value);

/** Fits in anything, and is packed as bytes, as digits and as bytes again. */
const SHORT = `Han 12345678 é`;

/** Change so many of the codewords of a block by at least one module each. */
const damage = (
  matrix: BitMatrix,
  block: readonly (readonly number[])[],
  count: number,
  random: () => number
): { damaged: BitMatrix; mask: Uint8Array } => {
  const mask = new Uint8Array(matrix.bits.length);
  const places = shuffled(block, random)
    .slice(0, count)
    .flatMap((modules) => {
      for (const module of modules) mask[module] = 1;
      const change = 1 + below(random, 255);
      return modules.filter((_, bit) => ((change >> bit) & 1) === 1);
    });
  return { damaged: flipAt(matrix, places), mask };
};

/** How dark each module is, where all are as sure as can be. */
const surely = ({ bits }: BitMatrix): Float32Array =>
  Float32Array.from(bits, (bit) => (bit === 1 ? 1 : -1));

/** Bits as they are written down, where spaces do not count. */
const bitsFrom = (written: string): Uint8Array =>
  Uint8Array.from(written.replaceAll(` `, ``), Number);

/** What it takes to fill up a symbol, so that a reader that runs on would find something. */
const FILLING = `0`.repeat(40);

/** Read a square that is written down as one digit for each module. */
const readDrawn = (drawn: string): ReturnType<typeof decodeHanXin> => {
  const bits = Uint8Array.from(drawn.replaceAll(/\s/g, ``), Number);
  const width = Math.sqrt(bits.length);
  return decodeHanXin({ bits, width, height: width });
};

/** The bytes of a character that is packed as this value and followed by an end, in hexadecimal. Nothing if there is no such character. */
const characterOf = (mode: string, value: number, width: number): string => {
  const end = `1`.repeat(width);
  const bits = `${mode}${value.toString(2).padStart(width, `0`)}${end}`;
  const bytes = readHanXinBitstream(bitsFrom(`${bits}${FILLING}`))?.bytes;
  return bytes === undefined ? `` : Buffer.from(bytes).toString(`hex`);
};

const range = (from: number, to: number): number[] =>
  Array.from({ length: to - from + 1 }, (_, i) => i + from);

/** Every pair of bytes with a first one in this range and one of these as the second, in hexadecimal. */
const pairs = (from: number, to: number, cells: number[]): string[] =>
  range(from, to).flatMap((row) =>
    cells.map((cell) => Buffer.from([row, cell]).toString(`hex`))
  );

/** The characters there are of so many values. */
const all = (mode: string, count: number, width: number): string[] =>
  Array.from({ length: count }, (_, i) => characterOf(mode, i, width)).filter(
    (character) => character !== ``
  );

/** Some bytes as a segment of their own. */
const binary = (bytes: readonly number[]): string =>
  `0011 ${bytes.length.toString(2).padStart(13, `0`)} ${bitsOf(bytes).join(``)}`;

/** A `TextDecoder` as a runtime has it that was built without GB 18030. */
const withoutGb18030 = (): void => {
  const Real = TextDecoder;
  vi.stubGlobal(
    `TextDecoder`,
    class extends Real {
      constructor(
        label = `utf-8`,
        options?: ConstructorParameters<typeof Real>[1]
      ) {
        if (label === `gb18030`) throw new RangeError(`unsupported`);
        super(label, options);
      }
    }
  );
};

/** A message and the character set of its last segment. */
const readText = (written: string): unknown => {
  const result = readHanXinBitstream(bitsFrom(`${written}${FILLING}`));
  return [result?.value, result?.segments.at(-1)?.charset];
};

/** The text of a message whose reader is told what its plain bytes are in, and whether that is all of it. */
const readAs = (
  written: string,
  charset: Parameters<typeof readHanXinBitstream>[1]
): unknown => {
  const result = readHanXinBitstream(bitsFrom(`${written}${FILLING}`), charset);
  return [result?.value, result?.textComplete];
};

describe(`the modules of a Han Xin symbol`, () => {
  it.each([
    [`bwip-js`, encodeWithBwip],
    [`etiket`, encodeWithEtiket]
  ] as const)(
    `are read as %s writes them in all 84 versions, with the version and level that the symbol really has`,
    (_, encode) => {
      for (const kind of EVERY) {
        expect({
          name: nameOf(kind),
          ...decodeHanXin(encode(SHORT, kind))
        }).toMatchObject({
          name: nameOf(kind),
          value: SHORT,
          version: kind.version,
          errorCorrectionLevel: LEVELS[kind.level],
          segments: [
            { mode: `binary` },
            { mode: `numeric` },
            { mode: `binary` }
          ],
          symbologyIdentifier: `]h0`,
          textComplete: true
        });
      }
    }
  );

  it.each([1, 3, 4, 10, 11, 27, 40])(
    `are read with every level and mask in version %i, because each cuts the symbol into other blocks or turns other modules over`,
    (version) => {
      // The smallest holds nine codewords at the highest level.
      const text = SHORT.slice(0, version === 1 ? 6 : undefined);
      for (let i = 0; i < 16; i++) {
        const kind = { version, level: i >> 2, mask: i & 3 };
        expect(decodeHanXin(encodeWithEtiket(text, kind))).toMatchObject({
          value: text,
          errorCorrectionLevel: LEVELS[kind.level]
        });
      }
    }
  );

  it(`are read when all of the data is used, in versions whose blocks are of up to three sizes`, () => {
    const random = randoms(3);
    for (const version of [1, 6, 8, 24, 38, 61, 84]) {
      for (const level of LEVELS.keys()) {
        const kind = { version, level, mask: 1 };
        const room = blocksOf(version, level).reduce(
          (sum, b) => sum + b.data,
          0
        );
        // What says that bytes follow, and how many, takes 17 bits.
        const text = Array.from({ length: room - 3 }, () =>
          String.fromCharCode(97 + below(random, 26))
        ).join(``);
        expect(decodeHanXin(encodeWithEtiket(text, kind))?.value).toBe(text);
      }
    }
  });

  it.each([1, 4, 11, 32])(
    `are read whichever way version %i is turned, and in a mirror, though its lines and finders look the same in one`,
    (version) => {
      const matrix = encodeWithBwip(SHORT, { version, level: 1, mask: 2 });
      for (const start of [matrix, mirrored(matrix)]) {
        let turned = start;
        for (let turns = 0; turns < 4; turns++) {
          expect(decodeHanXin(turned)?.value).toBe(SHORT);
          turned = quarter(turned);
        }
      }
    }
  );

  it(`are nothing in a square of any other size, or in no square`, () => {
    const { bits } = encodeWithBwip(SHORT, { version: 2, level: 0, mask: 0 });
    for (const [width, height] of [
      [25, 24],
      [24, 24],
      [21, 21],
      [5, 5]
    ]) {
      expect(
        decodeHanXin({ width, height, bits: bits.slice(0, width * height) })
      ).toBeNull();
    }
    expect(
      decodeHanXin({ width: 191, height: 191, bits: new Uint8Array(191 ** 2) })
    ).toBeNull();
  });

  it(`are nothing when more than a quarter of those that are the same in all of a size are wrong, though the data is sound`, () => {
    // WHY: in what is no symbol at all half of them are, and there is nothing else to say so before the check codewords.
    const random = randoms(23);
    const kind = { version: 14, level: 1, mask: 1 };
    const matrix = encodeWithBwip(SHORT, kind);
    const known = Array.from(planOf(kind.version).known.entries())
      .filter(([, colour]) => colour !== 2)
      .map(([place]) => place);
    const some = (share: number): number[] =>
      shuffled(known, random).slice(0, share * known.length);
    expect(decodeHanXin(flipAt(matrix, some(0.28)))).toBeNull();
    expect(decodeHanXin(flipAt(matrix, some(0.2)))?.value).toBe(SHORT);
  });

  it(`are read as zint writes them, which neither of the other encoders has to do with`, () => {
    expect(readDrawn(ZINT_SYMBOLS.segments)).toMatchObject({
      value: `¶Ж`,
      segments: [{ mode: `binary` }, { mode: `binary`, eci: 7 }],
      symbologyIdentifier: `]h1`
    });
    expect(readDrawn(ZINT_SYMBOLS.region)).toMatchObject({
      // An é in UTF-8, which zint packed as if it were Chinese. The way it is packed says that it is.
      value: `茅`,
      bytes: Uint8Array.of(0xc3, 0xa9),
      segments: [{ mode: `region1`, charset: `gb18030` }]
    });
  });
});

describe(`the message of a Han Xin symbol`, () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each(
    ZINT_MESSAGES.map((message) => [
      `${message.modes.join(` and `)}${message.eci === undefined ? `` : ` with ECI ${message.eci}`}`,
      message.codewords,
      message
    ])
  )(
    `is what zint packs as %s: %s`,
    (_name, codewords, { value, modes, eci }) => {
      const bytes = codewords
        .split(` `)
        .map((byte) => Number.parseInt(byte, 16));
      const read = readHanXinBitstream(bitsOf([...bytes, 0, 0]));
      expect(read?.value).toBe(value);
      expect(read?.segments).toMatchObject(
        modes.map((mode) => (eci === undefined ? { mode } : { mode, eci }))
      );
      expect(read?.textComplete).toBe(value !== `\uFFFD`);
    }
  );

  it(`is marked as GS1 when it is in that mode, with a separator wherever a field ends, which is how a scanner knows to split it`, () => {
    const kind = { version: 10, level: 1, mask: 1 };
    const read = (text: string): ReturnType<typeof decodeHanXin> =>
      decodeHanXin(encodeWithBwip(text, kind, { parsefnc: true }));
    // Between groups of three digits it is one of them, and otherwise the digits start again.
    for (const text of [
      `^FNC10112345678901231^FNC11012`,
      `^FNC1123456789^FNC112345678`,
      `^FNC112345678^FNC110ABC`,
      `^FNC110ABC^FNC1^FNC1123`,
      `^FNC1123456789^FNC1`,
      `^FNC1^FNC1123456789`
    ]) {
      expect({ text, ...read(text) }).toMatchObject({
        text,
        value: text.slice(5).replaceAll(`^FNC1`, `\u001D`),
        fnc1: { position: 1 },
        symbologyIdentifier: `]h2`
      });
    }
    // Nothing but the mark is no message.
    expect(read(`^FNC1`)).toBeNull();
  });

  it(`has every character there is in each region, in the order of its bytes, because encoders only ever test a few`, () => {
    const cells = range(0xa1, 0xfe);
    expect(all(`0100`, 4094, 12)).toEqual([
      ...pairs(0xb0, 0xd7, cells),
      ...pairs(0xa1, 0xa3, cells),
      ...pairs(0xa8, 0xa8, range(0xa1, 0xc0))
    ]);
    expect(all(`0101`, 4094, 12)).toEqual(pairs(0xd8, 0xf7, cells));
    expect(all(`0110`, 32_767, 15)).toEqual(
      pairs(0x81, 0xfe, [...range(0x40, 0x7e), ...range(0x80, 0xfe)])
    );
  });

  it(`takes a run of characters of four bytes as one segment, though each of them says anew how it is packed`, () => {
    const character = `0111 ${(12_600 + 1260 + 10 + 1).toString(2).padStart(21, `0`)}`;
    const read = readHanXinBitstream(
      bitsFrom(`${character}${character}${FILLING}`)
    );
    expect(read?.segments).toHaveLength(1);
    expect([...(read?.bytes ?? [])]).toEqual([
      0x82, 0x31, 0x82, 0x31, 0x82, 0x31, 0x82, 0x31
    ]);
  });

  it.each([
    [
      `UTF-8`,
      `UTF-8`,
      [...new TextEncoder().encode(`2026年 Привет é`)],
      `2026年 Привет é`,
      `utf-8`
    ],
    [
      `GB 18030 between digits`,
      `GB 18030`,
      [0x32, 0x36, 0xc4, 0xea, 0x31, 0x32, 0xd4, 0xc2],
      `26年12月`,
      `gb18030`
    ],
    [
      `GB 18030 that no Latin text has`,
      `GB 18030`,
      [0xfd, 0x98],
      `龢`,
      `gb18030`
    ],
    [
      `the letters of a German word in ISO-8859-1`,
      `GB 18030`,
      [0x47, 0x72, 0xf6, 0xdf, 0x65],
      `Gr鲞e`,
      `gb18030`
    ],
    [
      `what is neither of these`,
      `ISO-8859-1`,
      [0x63, 0x61, 0x66, 0xe9, 0x20, 0xff],
      `café ÿ`,
      `iso-8859-1`
    ]
  ] as const)(
    `is, when it says nothing and holds %s, in %s, because encoders write UTF-8 or the symbology's own character set and do not say which`,
    (_, __, bytes, value, charset) => {
      const text = String.fromCharCode(...bytes);
      const kind = { version: 5, level: 1, mask: 1 };
      const read = decodeHanXin(
        encodeWithBwip(text, kind, { binarytext: true })
      );
      expect(read).toMatchObject({ value, textComplete: true });
      expect(read?.segments.at(-1)?.charset).toBe(charset);
      expect([...(read?.bytes ?? [])]).toEqual(bytes);
    }
  );

  it(`is in GB 18030 when some of it is packed as Chinese, though the rest is valid UTF-8, because it is one text`, () => {
    // An 啊, and then two bytes that are an é in the one and a 茅 in the other.
    const mixed = `0100 ${`0`.repeat(12)} ${`1`.repeat(12)}${binary([0xc3, 0xa9])}`;
    expect(readText(mixed)).toEqual([`啊茅`, `gb18030`]);
  });

  it(`is in what a caller says where it says nothing itself, and only there`, () => {
    const umlauts = binary([0x47, 0x72, 0xf6, 0xdf, 0x65]);
    expect(readAs(umlauts, `iso-8859-1`)).toEqual([`Größe`, true]);
    // Never what it could be instead.
    expect(readAs(umlauts, `utf-8`)).toEqual([`\uFFFD`, false]);
    const yuan = binary([0x31, 0x30, 0xd4, 0xaa]);
    expect(readAs(yuan, undefined)).toEqual([`10Ԫ`, true]);
    expect(readAs(yuan, `gb18030`)).toEqual([`10元`, true]);
    // One that declares UTF-8, and one that is packed as Chinese.
    expect(readAs(`1000 00011010 ${yuan}`, `gb18030`)).toEqual([`10Ԫ`, true]);
    const packed = `0100 ${`0`.repeat(12)} ${`1`.repeat(12)}`;
    expect(readAs(packed, `iso-8859-1`)).toEqual([`啊`, true]);
  });

  it(`is in what a caller says for a matrix too, because whoever sampled the modules can know it as well`, () => {
    const matrix = encodeWithBwip(
      `Größe`,
      { version: 5, level: 1, mask: 1 },
      { binarytext: true }
    );
    expect(decodeHanXin(matrix)?.value).toBe(`Gr鲞e`);
    const undeclaredCharset = `iso-8859-1`;
    for (const symbol of [matrix, mirrored(matrix)]) {
      const read = decodeHanXin(symbol, undefined, { undeclaredCharset });
      expect(read?.value).toBe(`Größe`);
    }
    expect(() =>
      decodeHanXin(matrix, undefined, {
        undeclaredCharset: `latin1` as `iso-8859-1`
      })
    ).toThrow(RangeError);
  });

  it.each([
    [`a character of two bytes`, [0xc4, 0xe3, 0xba, 0xc3]],
    [`one of four`, [0x41, 0x81, 0x39, 0xee, 0x39]]
  ])(
    `is incomplete where the runtime cannot decode GB 18030, and not taken for Latin letters, when it holds %s`,
    (_, bytes) => {
      withoutGb18030();
      const read = readHanXinBitstream(bitsFrom(`${binary(bytes)}${FILLING}`));
      expect(read).toMatchObject({
        value: `\uFFFD`,
        textComplete: false,
        segments: [{ charset: `gb18030` }]
      });
      expect([...(read?.bytes ?? [])]).toEqual(bytes);
    }
  );

  it.each([
    [`a first byte with nothing after it`, [0x63, 0x61, 0x66, 0xe9]],
    [`a second byte that never is one`, [0xb1, 0x20]],
    [`a byte that begins nothing`, [0xff, 0x41]],
    [`four bytes of which the third is a letter`, [0xb0, 0x35, 0x43, 0x30]],
    [`four bytes cut short`, [0xb0, 0x35, 0xb0]]
  ])(
    `is in ISO-8859-1 with and without a decoder for GB 18030 when it holds %s, because that is not Chinese anywhere`,
    (_, bytes) => {
      const latin = [String.fromCharCode(...bytes), true];
      expect(readAs(binary(bytes), undefined)).toEqual(latin);
      withoutGb18030();
      expect(readAs(binary(bytes), undefined)).toEqual(latin);
    }
  );

  it(`is put together before it is decoded, because encoders split the bytes of one character between segments`, () => {
    // UTF-16, the first byte of which is packed as text.
    const read = readHanXinBitstream(
      bitsFrom(
        `1000 00011001 0010 111110 010000 111111 0011 0000000000001 00000000 ${FILLING}`
      )
    );
    expect(read).toMatchObject({ value: `\u1000`, textComplete: true });
  });

  it.each([
    [`no segment at all`, ``],
    [`a mode that nobody defines`, `1100`],
    [`Unicode mode, which no encoder at hand writes`, `1001 0001`],
    [`the mode for web addresses, likewise`, `1110 0010 001 000000 111111 111`],
    [
      `a character of four bytes beyond the last`,
      `0111 ${(126 * 12_600).toString(2).padStart(21, `0`)}`
    ],
    [
      `one so far beyond that its first byte would start over and be an ASCII one`,
      `0111 ${(160 * 12_600).toString(2).padStart(21, `0`)}`
    ],
    [`digits that do not end`, `0001 0001111011`],
    [`a group of more than three digits`, `0001 1111101001 1111111111`],
    [`a separator between digits outside of GS1`, `0001 1111101000 1111111111`],
    [
      `a last group with more digits than it says`,
      `0001 0001111011 1111111110`
    ],
    [`no digits`, `0001 1111111111`],
    [`text without any`, `0010 111111`],
    [`more bytes than there are`, `0011 0000000001000 01000001`],
    [`no bytes`, `0011 0000000000000`],
    [
      `something after the filling starts`,
      `0001 0000000001 1111111101 0000 0001`
    ],
    [`Chinese in GS1`, `1110 0001 0100 000000000000 111111111111 11111111`],
    [`GS1 that does not end`, `1110 0001 0001 0001111011 1111111111`],
    [
      `data after GS1 has ended`,
      `1110 0001 0001 0001111011 1111111111 11111111 0001 0001111011 1111111111`
    ],
    [
      `GS1 that starts in the middle`,
      `0001 0001111011 1111111111 1110 0001 0001 0001111011 1111111111 11111111`
    ],
    [
      `a separator at the end of GS1 after which it says that a group was shorter`,
      `1110 0001 0001 0001111011 1111101000 1111111110 11111111`
    ],
    [
      `the number of a character set above the last`,
      `1000 11001111 01000010 01000000 0001 0001111011 1111111111`
    ],
    [
      `the number of a character set that is too long`,
      `1000 11100000 00000000 00000000 0001 0001111011 1111111111`
    ]
  ])(
    `is nothing if it has %s, because what follows a mistake is anybody's guess`,
    (_name, written) => {
      // Digits that run on into the filling would find zeros there, so for them it ends at once.
      const filling = /do not end|does not end/.test(_name) ? `` : FILLING;
      expect(readHanXinBitstream(bitsFrom(`${written}${filling}`))).toBeNull();
    }
  );
});

describe(`what a Han Xin symbol says about itself`, () => {
  const kind: Kind = { version: 9, level: 2, mask: 2 };
  const placesOf = (which: number): number[] =>
    infoModules(kind.version).map((pair) => pair[which]);

  it(`is read from either place when the other is gone altogether, which is what there are two of them for`, () => {
    const random = randoms(5);
    const matrix = encodeWithBwip(SHORT, kind);
    for (const which of [0, 1]) {
      const lost = placesOf(which).filter(() => random() < 0.5);
      const left = shuffled(placesOf(1 - which), random).slice(0, 2);
      expect(decodeHanXin(flipAt(matrix, [...lost, ...left]))).toMatchObject({
        value: SHORT,
        errorCorrectionLevel: LEVELS[kind.level]
      });
    }
  });

  it(`is not guessed at when the two places say different things, and neither looks damaged`, () => {
    const matrix = encodeWithBwip(SHORT, kind);
    for (const which of [0, 1]) {
      const other = withInfo(matrix, { ...kind, mask: 1 }, [which]);
      expect(readInfo(surely(other), kind.version)).toBeNull();
      expect(decodeHanXin(other)).toBeNull();
    }
  });

  it(`is not taken from two places that are both far from everything it could say, though something is always the nearest`, () => {
    const matrix = encodeWithBwip(SHORT, kind);
    const damaged = [0, 1].flatMap((which) => placesOf(which).slice(0, 5));
    expect(readInfo(surely(flipAt(matrix, damaged)), kind.version)).toBeNull();
    expect(
      readInfo(surely(flipAt(matrix, damaged.slice(1))), kind.version)
    ).toEqual({ level: kind.level, mask: kind.mask });
  });

  it(`differs in at least 9 modules from anything else that a symbol of the size could say, so that four wrong ones never make it another`, () => {
    for (const { version } of EVERY) {
      const said = Array.from({ length: 16 }, (_, i) =>
        infoOf(version, i >> 2, i & 3)
      );
      for (const [i, a] of said.entries()) {
        for (const b of said.slice(0, i)) {
          const apart = (a ^ b).toString(2).replaceAll(`0`, ``).length;
          expect(apart).toBeGreaterThanOrEqual(9);
        }
      }
    }
    expect(INFO_BITS).toBe(28);
  });

  it(`gives nothing when it was damaged into any of the 15 other things it could say, whatever the symbol holds`, () => {
    const random = randoms(6);
    for (const version of [1, 2, 4, 9, 13]) {
      for (let i = 0; i < 16; i++) {
        const really = { version, level: i >> 2, mask: i & 3 };
        const matrix = encodeWithBwip(`Han ${below(random, 100)}`, really);
        for (let said = 0; said < 16; said++) {
          if (said === i) continue;
          const other = { version, level: said >> 2, mask: said & 3 };
          expect(decodeHanXin(withInfo(matrix, other))).toBeNull();
        }
      }
    }
  });

  it.each([
    [1, 1, 0, `nntomrdq02147212229`],
    [1, 2, 0, `dmwr21558329352`],
    [2, 3, 2, `cnalmn7583092188`],
    [3, 2, 1, `booasdpknrowqmvad82994760154`],
    [4, 3, 2, `xyioryxlabvtw405173068041`]
  ])(
    `does not make a full symbol of version %i read as more than it holds when it says a lower level, though nothing in it looks damaged`,
    (version, level, lower, text) => {
      // WHY: where both levels have one block, the check codewords of the lower are among those of the higher. Read as the lower, such a symbol is sound, and its last data are really checks. Each of these gave the text with something else after it, as one in 650 full symbols did.
      const full = { version, level, mask: 1 };
      const matrix = encodeWithEtiket(text, full);
      expect(decodeHanXin(matrix)?.value).toBe(text);
      const claimed = { ...full, level: lower };
      const swapped = withInfo(matrix, claimed);
      expect(decodeHanXin(swapped)).toBeNull();
      // Nor when a codeword is damaged, which the lower level repairs before anybody can see what the symbol was.
      const random = randoms(31);
      const [block] = blocksOfModules(claimed);
      for (let round = 0; round < 20; round++) {
        const { damaged } = damage(swapped, block, 1, random);
        expect(decodeHanXin(damaged)).toBeNull();
      }
    }
  );

  it(`is the mask that the data is under, and no other reads it`, () => {
    const matrix = encodeWithBwip(SHORT, kind);
    for (const mask of [0, 1, 3]) {
      const turned = withMask(matrix, kind, mask);
      expect(decodeHanXin(turned)).toBeNull();
      expect(decodeHanXin(withInfo(turned, { ...kind, mask }))?.value).toBe(
        SHORT
      );
    }
  });
});

describe(`the damage a Han Xin symbol survives`, () => {
  it.each([
    // Of four check codewords, one that has to be found leaves 19 bits, and two leave 8.
    [1, 0, 1],
    // Of six, two leave 23 bits and three 11.
    [2, 0, 2],
    // Of eight, three leave 26 bits and four 14.
    [3, 0, 3],
    // Of sixteen, eight leave 44 bits, and the code cannot find more.
    [1, 3, 8]
  ])(
    `ends in version %i of level %i, counted from 0, at %i codewords, beyond which there is nothing instead of a guess`,
    (version, level, most) => {
      const random = randoms(version * 10 + level);
      const kind = { version, level, mask: 3 };
      const matrix = encodeWithEtiket(`Han 12`, kind);
      const [block] = blocksOfModules(kind);
      for (let round = 0; round < 20; round++) {
        const { damaged } = damage(matrix, block, most, random);
        expect(decodeHanXin(damaged)?.value).toBe(`Han 12`);
      }
      for (let round = 0; round < 60; round++) {
        const count = most + 1 + below(random, 4);
        const { damaged } = damage(matrix, block, count, random);
        expect(decodeHanXin(damaged)).toBeNull();
      }
    }
  );

  it(`is repaired in each block on its own, and one that cannot be is enough to refuse the symbol`, () => {
    const random = randoms(9);
    const kind = { version: 24, level: 2, mask: 0 };
    const matrix = encodeWithBwip(SHORT, kind);
    const blocks = blocksOfModules(kind);
    let everywhere = matrix;
    for (const block of blocks) {
      ({ damaged: everywhere } = damage(everywhere, block, 14, random));
    }
    expect(decodeHanXin(everywhere)?.value).toBe(SHORT);
    // The last one holds nothing but filling.
    const { damaged } = damage(matrix, blocks.at(-1) ?? [], 15, random);
    expect(decodeHanXin(damaged)).toBeNull();
  });

  it(`does not include random data, though everything else is sound`, () => {
    const random = randoms(200);
    for (const version of [1, 2, 4, 20]) {
      for (const level of LEVELS.keys()) {
        const kind = { version, level, mask: 1 };
        const matrix = encodeWithEtiket(SHORT.slice(0, 6), kind);
        for (let round = 0; round < 20; round++) {
          expect(decodeHanXin(scrambleData(matrix, kind, random))).toBeNull();
        }
      }
    }
  });

  it(`is more when it is known where it is, whichever way the symbol lies, because marks are in the places of the modules as they were given`, () => {
    const random = randoms(11);
    const kind = { version: 5, level: 2, mask: 1 };
    const [block] = blocksOfModules(kind);
    const matrix = encodeWithBwip(SHORT, kind);
    for (let round = 0; round < 8; round++) {
      // Of its 32 check codewords three are kept, so 29 can be spent, or 16 errors be found.
      let { damaged, mask } = damage(matrix, block, 29, random);
      const lays = [
        ...(round >= 4 ? [mirrored] : []),
        ...Array.from({ length: round % 4 }, () => quarter)
      ];
      for (const lay of lays) {
        mask = lay({ ...damaged, bits: mask }).bits;
        damaged = lay(damaged);
      }
      expect(decodeHanXin(damaged, mask)?.value).toBe(SHORT);
      expect(decodeHanXin(damaged)).toBeNull();
    }
  });

  it(`is never so much that nothing is left to vouch for the result, because with enough modules in doubt every block can be repaired`, () => {
    // WHY: a codeword that is known to be wrong costs one check codeword to repair. Without a limit, as many of them as there are checks would turn any noise into a text.
    const random = randoms(17);
    const kind = { version: 1, level: 3, mask: 1 };
    const matrix = encodeWithEtiket(`Han`, kind);
    const mask = new Uint8Array(matrix.bits.length);
    for (const module of blocksOfModules(kind)[0].slice(0, 16).flat()) {
      mask[module] = 1;
    }
    for (let round = 0; round < 200; round++) {
      expect(decodeHanXin(scrambleData(matrix, kind, random), mask)).toBeNull();
    }
  });

  it(`is not made worse by marks on what is sound, because only as many are heeded as leave enough to vouch for the result`, () => {
    const kind = { version: 3, level: 1, mask: 2 };
    const matrix = encodeWithEtiket(SHORT.slice(0, 6), kind);
    const mask = new Uint8Array(matrix.bits.length).fill(1);
    expect(decodeHanXin(matrix, mask)?.value).toBe(SHORT.slice(0, 6));
  });

  it(`takes more to vouch for with every reading that came to nothing, because each is another chance for random modules to pass`, () => {
    // One wrong codeword of 25 leaves 19.4 bits, which are enough until there were three readings.
    const kind = { version: 1, level: 0, mask: 1 };
    const matrix = encodeWithEtiket(`Han 1234`, kind);
    const { damaged } = damage(matrix, blocksOfModules(kind)[0], 1, randoms(7));
    const read = (readings: number): string | undefined =>
      decodeData(surely(damaged), 1, kind, { readings })?.value;
    expect(read(1)).toBe(`Han 1234`);
    expect(read(3)).toBeUndefined();
  });

  it(`is given up when the time is over, between two blocks as well`, () => {
    const kind = { version: 60, level: 3, mask: 1 };
    const matrix = surely(encodeWithEtiket(SHORT, kind));
    let looks = 0;
    const expired = (): boolean => ++looks > 5;
    expect(decodeData(matrix, 60, kind, { expired })).toBeNull();
    expect(looks).toBeLessThan(8);
    expect(decodeData(matrix, 60, kind)?.value).toBe(SHORT);
  });
});
