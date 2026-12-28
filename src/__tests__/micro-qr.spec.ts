import { describe, expect, it } from "vite-plus/test";
import { decodeMicroQr } from "../microqr/decode-matrix.js";
import { FORMATS, FORMAT_MODULES, formatOf } from "../microqr/layout.js";
import { encode as encodeBlock, repairBlock } from "../qr/reed-solomon.js";
import type { BitMatrix, MicroQrVersion } from "../types.js";
import { randoms } from "./helpers/linear.js";
import {
  NAMES,
  bitsOf,
  codewordModules,
  encodeWithBwip,
  encodeWithEtiket,
  flipAt,
  scrambleData,
  shapeOf,
  symbolOf,
  withCodewords,
  withFormat,
  type Name
} from "./helpers/micro-qr.js";

/**
 * Verified by round trip against two encoders that share no code.
 *
 * One would not do: an encoder and a decoder that misread the standard in the same way agree with each other perfectly.
 */

const EVERY: readonly MicroQrVersion[] = [`M1`, `M2`, `M3`, `M4`];
const decode = (matrix: BitMatrix, unreliable?: Uint8Array) =>
  decodeMicroQr(matrix, unreliable, EVERY);

const below = (random: () => number, limit: number): number =>
  Math.floor(random() * limit);

const DIGITS = `0123456789`;
const ALPHANUMERIC = `${DIGITS}ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:`;
const BYTES = `abcdefghijklmnopqrstuvwxyz,;!?()=`;

const textFrom = (
  alphabet: string,
  length: number,
  random: () => number
): string =>
  Array.from({ length }, () => alphabet[below(random, alphabet.length)]).join(
    ``
  );

/** The longest text of each kind that a symbol holds, by public tables of ISO/IEC 18004: digits, letters and bytes. */
const CAPACITY: Readonly<Record<Name, readonly number[]>> = {
  M1: [5],
  "M2-L": [10, 6],
  "M2-M": [8, 5],
  "M3-L": [23, 14, 9],
  "M3-M": [18, 11, 7],
  "M4-L": [35, 21, 15],
  "M4-M": [30, 18, 13],
  "M4-Q": [21, 13, 9]
};
const ALPHABETS = [DIGITS, ALPHANUMERIC, BYTES] as const;
const MODES = [`numeric`, `alphanumeric`, `byte`] as const;

/** A segment of digits, or of digits and capitals, in a version by its number. */
const segment = (
  kind: (typeof MODES)[number],
  text: string,
  number: number
): string => {
  const mode = MODES.indexOf(kind);
  const codes: (readonly [number, number])[] = [
    [mode, number - 1],
    [text.length, number + 2 - mode]
  ];
  const step = 3 - mode;
  for (let i = 0; i < text.length; i += step) {
    const some = text.slice(i, i + step);
    const value = Array.from(some).reduce(
      (sum, character) =>
        sum * [10, 45][mode] + ALPHANUMERIC.indexOf(character),
      0
    );
    codes.push([
      value,
      [
        [0, 4, 7, 10],
        [0, 6, 11]
      ][mode][some.length]
    ]);
  }
  return bitsOf(...codes);
};

/** Bits as codewords, with zeros for what is left. */
const wordsOf = (bits: string, count: number): number[] =>
  Array.from({ length: count }, (_, i) =>
    Number.parseInt(bits.slice(i * 8, (i + 1) * 8).padEnd(8, `0`), 2)
  );

/** Change some codewords by at least one module each. */
const damage = (
  matrix: BitMatrix,
  name: Name,
  count: number,
  random: () => number
): { damaged: BitMatrix; mask: Uint8Array } => {
  const words = codewordModules(shapeOf(name));
  const bits = matrix.bits.slice();
  const mask = new Uint8Array(bits.length);
  const picked = new Set<number>();
  while (picked.size < count) picked.add(below(random, words.length));
  for (const word of picked) {
    const modules = words[word];
    const change = 1 + below(random, 2 ** modules.length - 1);
    for (const [bit, module] of modules.entries()) {
      bits[module] ^= (change >> bit) & 1;
      mask[module] = 1;
    }
  }
  return { damaged: { ...matrix, bits }, mask };
};

/** How many codewords can be repaired without knowing which they are, by public descriptions of ISO/IEC 18004. */
const REPAIRS: Readonly<Record<Name, number>> = {
  M1: 0,
  "M2-L": 1,
  "M2-M": 2,
  "M3-L": 2,
  "M3-M": 4,
  "M4-L": 3,
  "M4-M": 5,
  "M4-Q": 7
};

describe.each(NAMES)(`the modules of a %s symbol`, (name) => {
  const shape = shapeOf(name);

  it.each([
    [`bwip-js`, encodeWithBwip, CAPACITY],
    // Thirteen letters take all of the 80 bits there are, and it stops at twelve.
    [`etiket`, encodeWithEtiket, { ...CAPACITY, "M4-Q": [21, 12, 9] }]
  ] as const)(
    `are read as %s writes them, under every mask, in every mode and up to the last character that fits`,
    (_, encode, capacity) => {
      const random = randoms(shape.size + shape.checks);
      for (const [kind, most] of capacity[name].entries()) {
        for (const [i, length] of [1, 2, 3, most - 1, most].entries()) {
          const mask = (i + kind) % 4;
          // Starting with what no other mode has, so that this is the mode it is written in.
          const start = [``, `A`, `a`][kind];
          const rest = textFrom(ALPHABETS[kind], length, random);
          const text = `${start}${rest}`.slice(0, length);
          expect(decode(encode(text, name, mask))).toMatchObject({
            value: text,
            version: shape.version,
            size: shape.size,
            mask,
            segments: [{ mode: MODES[kind] }],
            symbologyIdentifier: `]Q1`,
            textComplete: true
          });
        }
      }
    }
  );

  it(`say their error correction level, or for M1 that there is none`, () => {
    const symbol = decode(encodeWithBwip(`12`, name));
    expect(symbol?.errorCorrectionLevel).toBe(shape.level);
    expect(symbol !== null && `errorCorrectionLevel` in symbol).toBe(
      name !== `M1`
    );
  });

  it(`are read whichever way they are turned, and in a mirror, because nothing but the format field says which way is up`, () => {
    const text = `12`;
    const matrix = encodeWithBwip(text, name);
    const { bits, width: size } = matrix;
    const quarter = (turned: Uint8Array): Uint8Array =>
      turned.map(
        (_, i) => turned[(size - 1 - (i % size)) * size + Math.trunc(i / size)]
      );
    const mirror = bits.map(
      (_, i) => bits[(i % size) * size + Math.trunc(i / size)]
    );
    for (const start of [bits, mirror]) {
      let turned = start;
      for (let turns = 0; turns < 4; turns++) {
        expect(decode({ ...matrix, bits: turned })?.value).toBe(text);
        turned = quarter(turned);
      }
    }
  });

  it(`are repaired up to what can be vouched for, and beyond that give nothing instead of a guess`, () => {
    const random = randoms(shape.data);
    const text = `31`;
    const matrix = encodeWithBwip(text, name);
    for (let round = 0; round < 200; round++) {
      const count = below(random, REPAIRS[name] + 1);
      const { damaged } = damage(matrix, name, count, random);
      expect({ count, value: decode(damaged)?.value }).toStrictEqual({
        count,
        value: text
      });
    }
    for (let round = 0; round < 500; round++) {
      const count = REPAIRS[name] + 1 + below(random, 3);
      const { damaged } = damage(matrix, name, count, random);
      // The damage may be to nothing but filler, which cannot make it say anything else.
      expect([undefined, text]).toContain(decode(damaged)?.value);
    }
  });

  it(`give nothing when their data is random, though the finder, the timing and the format are sound`, () => {
    const random = randoms(shape.size * shape.checks);
    const matrix = encodeWithBwip(`1`, name);
    for (let round = 0; round < 1000; round++) {
      expect(decode(scrambleData(matrix, random))).toBeNull();
    }
  });
});

describe(`the damage a Micro QR symbol survives`, () => {
  it.each(NAMES.filter((name) => name !== `M1`))(
    `is up to three modules of the format field in a %s one, which is all that says what kind it is`,
    (name) => {
      const random = randoms(7);
      const matrix = encodeWithBwip(`42`, name, 2);
      for (let round = 0; round < 300; round++) {
        const places = FORMAT_MODULES.toSorted(() => random() - 0.5).slice(
          0,
          1 + (round % 3)
        );
        expect(decode(flipAt(matrix, places))?.value).toBe(`42`);
      }
    }
  );

  it.each(NAMES.filter((name) => name !== `M1`))(
    `is no more than three modules of the format field in a %s one, because past that it is closer to others`,
    (name) => {
      const random = randoms(19);
      const { version, level } = shapeOf(name);
      const matrix = encodeWithBwip(`42`, name, 1);
      for (let round = 0; round < 100; round++) {
        const places = FORMAT_MODULES.toSorted(() => random() - 0.5).slice(
          0,
          4
        );
        const symbol = decode(flipAt(matrix, places));
        // A short text is the same in another level, whose format may well be nearer.
        expect([
          symbol?.version,
          symbol?.errorCorrectionLevel
        ]).not.toStrictEqual([version, level]);
      }
    }
  );

  it(`is more when it is known where it is`, () => {
    const random = randoms(11);
    const text = `SPOILT`;
    const matrix = encodeWithBwip(text, `M4-Q`);
    let blind = 0;
    for (let round = 0; round < 50; round++) {
      const { damaged, mask } = damage(matrix, `M4-Q`, 10, random);
      expect(decode(damaged, mask)?.value).toBe(text);
      if (decode(damaged) !== null) blind++;
    }
    expect(blind).toBe(0);
  });

  it(`is never so much that nothing is left to vouch for the result, because with enough modules in doubt every block can be repaired`, () => {
    // WHY: a codeword that is known to be wrong costs one check codeword to repair. Without a limit, any fourteen would do for an M4-Q.
    const random = randoms(17);
    for (const name of [`M3-M`, `M4-M`, `M4-Q`] as const) {
      const shape = shapeOf(name);
      const words = codewordModules(shape);
      const matrix = encodeWithBwip(`1`, name);
      for (let round = 0; round < 300; round++) {
        const mask = new Uint8Array(matrix.bits.length);
        for (const modules of words.slice(0, shape.checks)) {
          for (const module of modules) mask[module] = 1;
        }
        expect(decode(scrambleData(matrix, random), mask)).toBeNull();
      }
    }
  });

  it.each(NAMES.filter((name) => name !== `M1`))(
    `is never so much in a %s one that fewer than three check codewords are left to vouch for it, however much is known to be damaged`,
    (name) => {
      // WHY: every codeword that is made up from the others is a check codeword that no longer says anything about the rest.
      const { checks } = shapeOf(name);
      const matrix = encodeWithBwip(`31`, name);
      const spoil = (count: number) => {
        const words = codewordModules(shapeOf(name)).slice(0, count);
        const mask = new Uint8Array(matrix.bits.length);
        const bits = matrix.bits.slice();
        for (const module of words.flat()) {
          mask[module] = 1;
          bits[module] ^= 1;
        }
        return decode({ ...matrix, bits }, mask);
      };
      expect(spoil(checks - 3)?.value).toBe(`31`);
      expect(spoil(checks - 2)).toBeNull();
    }
  );

  it.each([`M2-L`, `M2-M`, `M3-L`, `M4-L`] as const)(
    `is no more in a %s one than its check codewords can tell from a wrong repair, though they would stretch to one more`,
    (name) => {
      // WHY: these keep some of their check codewords for finding damage. One codeword more than they repair is always noticed, and if those were spent on it as well, it would sometimes be repaired into something else.
      const random = randoms(29);
      const matrix = encodeWithBwip(`31`, name);
      const words = codewordModules(shapeOf(name));
      for (let round = 0; round < 300; round++) {
        const { damaged, mask } = damage(
          matrix,
          name,
          REPAIRS[name] + 1,
          random
        );
        expect(decode(damaged)).toBeNull();
        // The same when it is known where the first of it is.
        const known = words.find((modules) => mask[modules[0]] === 1) ?? [];
        const one = mask.map((_, module) => Number(known.includes(module)));
        expect(decode(damaged, one)).toBeNull();
      }
    }
  );

  it(`takes in more codewords in doubt than can be made up from the others, by giving up the ones that are most in doubt`, () => {
    const matrix = encodeWithBwip(`31`, `M2-L`);
    const [first, second, third] = codewordModules(shapeOf(`M2-L`));
    const bits = matrix.bits.slice();
    for (const module of [...first, ...second]) bits[module] ^= 1;
    const mask = bits.map((_, module) =>
      Number([first, second, third].some((word) => word.includes(module)))
    );
    expect(decode({ ...matrix, bits }, mask)?.value).toBe(`31`);
  });

  it(`is repaired without giving up what is in doubt if it can be, because that leaves more to vouch for the result`, () => {
    // WHY: between two symbols there are some that can be repaired into either. This one is five codewords from the first, wherever they are, and ten from the second, if just those ten are in doubt.
    const near = encodeBlock(wordsOf(segment(`numeric`, `417`, 4), 10), 14);
    // Another symbol that differs in 15 codewords, the fewest there can be: one of them changed, and 14 made up to go with it.
    const other = Uint8Array.from(near, (word, i) =>
      i === 1 ? word ^ 4 : word
    );
    const madeUp = Array.from({ length: 14 }, (_, i) => i + 10);
    expect(repairBlock(other, 14, madeUp)).toBe(0);
    expect(decode(withCodewords(`M4-Q`, near))?.value).toBe(`417`);
    expect(decode(withCodewords(`M4-Q`, [...other]))?.value).toBe(`385`);

    const between = near.map((word, i) => (i < 14 ? other[i] : word));
    const words = codewordModules(shapeOf(`M4-Q`)).slice(14);
    const mask = new Uint8Array(17 * 17);
    for (const module of words.flat()) mask[module] = 1;
    expect(decode(withCodewords(`M4-Q`, between), mask)?.value).toBe(`417`);
  });

  it(`is a few modules of the finder, but not a finder that is not there`, () => {
    const matrix = encodeWithBwip(`HANDOKU`, `M4-M`);
    expect(
      decode(
        flipAt(matrix, [
          [0, 0],
          [3, 3],
          [6, 2]
        ])
      )?.value
    ).toBe(`HANDOKU`);
    // A third of the finder and its separator.
    const places = Array.from(
      { length: 64 },
      (_, i) => [i % 8, i >> 3] as const
    ).filter(([x, y]) => (x + y) % 3 === 0);
    expect(decode(flipAt(matrix, places))).toBeNull();
  });
});

describe(`an M1 symbol`, () => {
  it(`is left alone unless asked for, because two codewords are all there is to check it by`, () => {
    const matrix = encodeWithBwip(`123`, `M1`);
    expect(decodeMicroQr(matrix)).toBeNull();
    expect(decodeMicroQr(matrix, undefined, [`M1`])?.value).toBe(`123`);
  });

  it(`has to have every module of its format right, because the check codewords alone let too much through`, () => {
    const matrix = encodeWithBwip(`123`, `M1`);
    for (const place of FORMAT_MODULES) {
      expect(decode(flipAt(matrix, [place]))).toBeNull();
    }
  });
});

describe(`the versions asked for`, () => {
  it(`are the only ones read`, () => {
    for (const name of NAMES) {
      const { version } = shapeOf(name);
      const matrix = encodeWithBwip(`1`, name);
      expect(decodeMicroQr(matrix, undefined, [version])?.value).toBe(`1`);
      expect(
        decodeMicroQr(
          matrix,
          undefined,
          EVERY.filter((other) => other !== version)
        )
      ).toBeNull();
    }
  });
});

/** Every format that a symbol of this size could have. */
const rivals = (name: Name): number[] =>
  Array.from({ length: FORMATS }, (_, index) => index).filter(
    (index) => formatOf(index).shape.size === shapeOf(name).size
  );

describe(`a format that was damaged into another`, () => {
  it.each(NAMES.filter((name) => name !== `M1`))(
    `does not make a sound %s symbol say something else`,
    (name) => {
      // WHY: every check codeword of a lower level is one of the higher level's too. Read as M4-L, an M4-Q is a sound symbol whose last codewords of data are really checks.
      const random = randoms(13);
      const own = NAMES.indexOf(name) * 4;
      for (let round = 0; round < 20; round++) {
        const kind = below(random, 2);
        const text = textFrom(ALPHABETS[kind], CAPACITY[name][kind], random);
        const matrix = encodeWithBwip(text, name);
        for (const index of rivals(name)) {
          if (index === own) continue;
          expect([undefined, text]).toContain(
            decode(withFormat(matrix, index))?.value
          );
        }
      }
    }
  );

  it(`does not make a full M3-M symbol say something else in the one case in 256 where its half codeword can be repaired into place`, () => {
    // WHY: this was read wrongly 41 times in 20,000 until M3 was checked for it like M4.
    const random = randoms(5);
    let sound = 0;
    for (let round = 0; round < 1000; round++) {
      const text = textFrom(ALPHANUMERIC, 11, random);
      const value = decode(
        withFormat(encodeWithBwip(text, `M3-M`), NAMES.indexOf(`M3-L`) * 4)
      )?.value;
      expect([undefined, text]).toContain(value);
      if (value === text) sound++;
    }
    expect(sound).toBeGreaterThan(0);
  });

  it.each([
    [`6971388`, `69713885`],
    [`9794911`, `97949115`],
    [`3655822`, `36558225`]
  ])(
    `does not make %s in M2-M read as %s, though nothing in the symbol looks damaged`,
    (text) => {
      // WHY: M2-M has one check codeword more than M2-L. Read as M2-L, that one is data, and in one full symbol of 200 it happens to say a character.
      const matrix = encodeWithBwip(text, `M2-M`);
      expect(decode(matrix)?.value).toBe(text);
      const swapped = withFormat(matrix, NAMES.indexOf(`M2-L`) * 4);
      expect(decode(swapped)).toBeNull();
      for (const place of FORMAT_MODULES) {
        expect(decode(flipAt(swapped, [place]))).toBeNull();
      }
      for (const modules of codewordModules(shapeOf(`M2-M`))) {
        const places = modules
          .slice(0, 3)
          .map((module) => [module % 13, Math.trunc(module / 13)] as const);
        expect(decode(flipAt(swapped, places))).toBeNull();
      }
    }
  );

  it(`does not make a full M2-M symbol say more, whatever kinds of segments fill it`, () => {
    const random = randoms(23);
    for (let round = 0; round < 2000; round++) {
      const digits = 1 + below(random, 5);
      const letters = [3, 2, 2, 1, 1][digits - 1];
      const first = textFrom(DIGITS, digits, random);
      const second = textFrom(ALPHANUMERIC, letters, random);
      const text = `${first}${second}`;
      const bits = `${segment(`numeric`, first, 2)}${segment(`alphanumeric`, second, 2)}`;
      expect(bits.length).toBeLessThanOrEqual(32);
      const value = decode(
        withFormat(symbolOf(`M2-M`, bits), NAMES.indexOf(`M2-L`) * 4)
      )?.value;
      expect([undefined, text]).toContain(value);
    }
  });

  it(`does not make an M4-Q symbol read as M4-L because it says the same as M4-M, when neither is what it is`, () => {
    // WHY: its checks are data in both, and in one full symbol of several thousand they are a short segment with a terminator after it.
    const text = `182340969458081666354`;
    const matrix = encodeWithBwip(text, `M4-Q`);
    expect(decode(matrix)?.value).toBe(text);
    for (const name of [`M4-L`, `M4-M`] as const) {
      expect(decode(withFormat(matrix, NAMES.indexOf(name) * 4))).toBeNull();
    }
  });

  it(`does not make a full M3-M symbol say more when one of its checks looks like the odd padding of an encoder`, () => {
    // WHY: read as M3-L, its second check codeword is the half one. Taken for padding and set to zero, it hid that the rest of the block is a sound M3-M.
    const text = `4QRSKYR.:DE`;
    const matrix = encodeWithBwip(text, `M3-M`);
    const words = codewordModules(shapeOf(`M3-L`)).slice(8, 11);
    const mask = new Uint8Array(15 * 15);
    for (const module of words.flat()) mask[module] = 1;
    expect(decode(matrix)?.value).toBe(text);
    const swapped = withFormat(matrix, NAMES.indexOf(`M3-L`) * 4);
    expect([undefined, text]).toContain(decode(swapped, mask)?.value);
  });
});

describe(`a sound M2-L symbol`, () => {
  it(`is read in the one case in 256 where it passes for an M2-M, because what does not end where that has to end cannot be one`, () => {
    // WHY: to refuse whatever passes would lose one full symbol of 256 with a single module of its format damaged.
    const random = randoms(31);
    let passing = 0;
    for (let round = 0; round < 3000; round++) {
      const kind = below(random, 2);
      const text = textFrom(ALPHABETS[kind], CAPACITY[`M2-L`][kind], random);
      const block = encodeBlock(wordsOf(segment(MODES[kind], text, 2), 5), 5);
      // With all of them held back, only a block that is sound as it is gets through.
      if (repairBlock(Uint8Array.from(block), 6, [], 6) !== 0) continue;
      const matrix = withCodewords(`M2-L`, block);
      passing++;
      expect(decode(matrix)?.value).toBe(text);
      expect(decode(flipAt(matrix, [FORMAT_MODULES[3]]))?.value).toBe(text);
    }
    expect(passing).toBeGreaterThan(5);
  });
});

const values = (name: Name, bits: string) => decode(symbolOf(name, bits));

describe(`the bits of a Micro QR symbol`, () => {
  it(`hold Kanji in M3 and M4, two bytes to a character in Shift JIS`, () => {
    // The first Kanji of the example in the standard for QR, 点 and 茗.
    const m3 = bitsOf([0b11, 2], [2, 3], [0x0d9f, 13], [0x1aaa, 13]);
    expect(values(`M3-L`, m3)).toMatchObject({
      value: `点茗`,
      segments: [{ mode: `kanji` }]
    });
    const m4 = bitsOf([0b011, 3], [2, 4], [0x0d9f, 13], [0x1aaa, 13]);
    expect(values(`M4-L`, m4)?.value).toBe(`点茗`);
  });

  it(`change mode as often as they like`, () => {
    const mixed = bitsOf(
      [0b000, 3],
      [3, 6],
      [123, 10],
      [0b001, 3],
      [2, 5],
      [10 * 45 + 11, 11],
      [0b010, 3],
      [2, 5],
      [0xc3, 8],
      [0xa9, 8]
    );
    expect(values(`M4-L`, mixed)).toMatchObject({
      value: `123ABé`,
      segments: [
        { mode: `numeric` },
        { mode: `alphanumeric` },
        { mode: `byte` }
      ]
    });
  });

  it(`may end in what fits of a terminator, but not in anything else`, () => {
    // 24 digits would take 85 bits of 84. 23 take 77 and a header of 7, which is all of them.
    expect(decode(encodeWithBwip(`1`.repeat(23), `M3-L`))?.value).toHaveLength(
      23
    );
    // One character of 11 bits short of full, with 4 bits left over.
    const bits = bitsOf([0b1, 1], [6, 3], [1, 11], [1, 11], [1, 11]);
    expect(values(`M2-L`, `${bits}000`)?.value).toBe(`010101`);
    expect(values(`M2-L`, `${bits}001`)).toBeNull();
  });

  it.each<[string, Name, string]>([
    [
      `a run of letters without any letters`,
      `M4-L`,
      bitsOf([0, 3], [1, 6], [7, 4], [0b001, 3], [0, 5])
    ],
    [`a mode there is none of`, `M4-L`, bitsOf([0b100, 3], [3, 6])],
    [
      `more characters than there are bits`,
      `M2-L`,
      bitsOf([0, 1], [15, 4], [1, 10])
    ],
    [
      `three digits that are more than 999`,
      `M4-L`,
      bitsOf([0, 3], [3, 6], [1000, 10])
    ],
    [
      `two letters that are more than any two`,
      `M4-L`,
      bitsOf([1, 3], [2, 5], [2047, 11])
    ],
    [`nothing at all`, `M4-L`, ``]
  ])(
    `are refused with %s, which is what a wrong repair looks like`,
    (_, name, bits) => {
      expect(values(name, bits)).toBeNull();
    }
  );
});

/** "1" in M3-L, and what the half codeword is taken to be for the checks. */
const symbolWith = (last: number): BitMatrix => {
  const words = [
    ...Array.from({ length: 10 }, (_, i) =>
      Number.parseInt(
        bitsOf([0, 2], [1, 5], [1, 4], [0, 77]).slice(i * 8, i * 8 + 8),
        2
      )
    ),
    last
  ];
  return withCodewords(`M3-L`, encodeBlock(words, 6));
};

describe(`the half codeword at the end of the data of M1 and M3`, () => {
  it(`is the high half of a whole one whose other half is zeros`, () => {
    expect(decode(symbolWith(0x00))?.value).toBe(`1`);
    expect(decode(symbolWith(0x05))).toBeNull();
  });

  it(`may be 255 in the checks and zeros in print, as an encoder in use has it`, () => {
    // WHY: two of the nine photographs in ZXing-C++'s set are by it. The modules are all in place, and without this they say nothing.
    const matrix = symbolWith(0xff);
    const modules = codewordModules(shapeOf(`M3-L`))[10];
    const blank = codewordModules(shapeOf(`M3-L`))[10].map(
      (module) => symbolWith(0x00).bits[module]
    );
    const bits = matrix.bits.slice();
    for (const [i, module] of modules.entries()) bits[module] = blank[i];
    expect(decode({ ...matrix, bits })?.value).toBe(`1`);
  });
});

describe(`a matrix that is no Micro QR symbol`, () => {
  it.each([
    [9, 9],
    [12, 12],
    [19, 19],
    [21, 21],
    [11, 13]
  ])(`gives nothing at %i by %i modules`, (width, height) => {
    const bits = new Uint8Array(width * height).fill(1);
    expect(decode({ bits, width, height })).toBeNull();
  });

  it(`gives nothing when the format is that of another size`, () => {
    const matrix = encodeWithBwip(`1`, `M3-L`);
    for (let index = 0; index < FORMATS; index++) {
      if (formatOf(index).shape.size === 15) continue;
      expect(decode(withFormat(matrix, index))).toBeNull();
    }
  });
});
