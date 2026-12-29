import { describe, expect, it, vi } from "vite-plus/test";
import { decodeAztec, decodeData, formatOf } from "../aztec/decode-matrix.js";
import {
  POSES,
  dataModules,
  fieldOf,
  marksOf,
  modeModules,
  posed,
  shapeOf,
  type AztecShape
} from "../aztec/layout.js";
import { Attempts, GUESSING } from "../patches.js";
import { encode as encodeBlock } from "../qr/reed-solomon.js";
import type { AztecMode, BitMatrix } from "../types.js";
import {
  EVERY_SHAPE,
  encodeWithBwip,
  encodeWithEtiket,
  scrambleData
} from "./helpers/aztec.js";
import { randoms } from "./helpers/linear.js";

/**
 * Verified by round trip against two encoders that share no code.
 *
 * One would not do: an encoder and a decoder that misread the standard in the same way agree with each other perfectly.
 */

const below = (random: () => number, limit: number): number =>
  Math.floor(random() * limit);

/** What each set has that no other does, or that no other writes shorter. */
const ALPHABETS: readonly (readonly [AztecMode, string])[] = [
  [`upper`, `ABCDEFGHIJKLMNOPQRSTUVWXYZ`],
  [`lower`, `abcdefghijklmnopqrstuvwxyz`],
  [
    `mixed`,
    `\u0001\u0002\u0003\u0004\u0005\u0006\u0007\b\t\n\v\f\u001B\u001C\u001D\u001E\u001F@\\^_\`|~\u007F`
  ],
  [`punct`, `!"#$%&'()*+-/:;<=>?[]{}`],
  [`digit`, `0123456789`],
  [`binary`, `\u0080\u0090\u00A0\u00C4\u00E9\u00FF`]
];

const textFrom = (
  alphabet: string,
  length: number,
  random: () => number
): string =>
  Array.from({ length }, () => alphabet[below(random, alphabet.length)]).join(
    ``
  );

/** Change some codewords of a symbol by at least one module each, returning a mask of every module in them. */
const damage = (
  matrix: BitMatrix,
  shape: AztecShape,
  count: number,
  random: () => number
): { damaged: BitMatrix; mask: Uint8Array } => {
  const { words, wordBits, bits: total } = shape;
  const modules = dataModules(shape);
  const bits = matrix.bits.slice();
  const mask = new Uint8Array(bits.length);
  const picked = new Set<number>();
  while (picked.size < count) picked.add(below(random, words));
  for (const word of picked) {
    const change = 1 + below(random, 2 ** wordBits - 1);
    for (let bit = 0; bit < wordBits; bit++) {
      const module = modules[total - (words - word) * wordBits + bit];
      bits[module] ^= (change >> bit) & 1;
      mask[module] = 1;
    }
  }
  return { damaged: { ...matrix, bits }, mask };
};

/** Turn over the modules at these offsets from the middle. */
const flip = (
  matrix: BitMatrix,
  offsets: readonly (readonly [x: number, y: number])[]
): BitMatrix => {
  const bits = matrix.bits.slice();
  const middle = (matrix.width - 1) / 2;
  for (const [x, y] of offsets) {
    bits[(middle + y) * matrix.width + middle + x] ^= 1;
  }
  return { ...matrix, bits };
};

/** Data codewords that the mode message of an upright symbol speaks of. */
const dataWordsOf = ({ bits, width }: BitMatrix, { kind }: AztecShape) => {
  const middle = (width - 1) / 2;
  const [skip, take] = kind === `compact` ? [2, 6] : [5, 11];
  return (
    modeModules(kind)
      .slice(skip, skip + take)
      .reduce(
        (sum, [x, y]) => sum * 2 + bits[(middle + y) * width + middle + x],
        0
      ) + 1
  );
};

/** The words of the mode message that says this: how many layers there are and how many codewords are data. */
const modeWords = (
  { kind, layers }: AztecShape,
  dataWords: number
): number[] => {
  const [digits, countBits, checks] =
    kind === `compact` ? [2, 6, 5] : [4, 11, 6];
  const message = (layers - 1) * 2 ** countBits + dataWords - 1;
  return encodeBlock(
    Array.from(message.toString(16).padStart(digits, `0`), (digit) =>
      Number.parseInt(digit, 16)
    ),
    checks,
    fieldOf(4)
  );
};

/** The same symbol with a mode message that claims so many codewords of data. */
const claim = (
  matrix: BitMatrix,
  shape: AztecShape,
  dataWords: number
): BitMatrix => {
  const { bits, width } = matrix;
  const middle = (width - 1) / 2;
  const words = modeWords(shape, dataWords);
  return flip(
    matrix,
    modeModules(shape.kind).filter(
      ([x, y], i) =>
        bits[(middle + y) * width + middle + x] !==
        ((words[i >> 2] >> (3 - (i % 4))) & 1)
    )
  );
};

/** A compact symbol of one layer that holds these letters without the stuffing that keeps a codeword from being all dark or all light. */
const withoutStuffing = (letters: string): BitMatrix => {
  const shape = shapeOf(`compact`, 1)!;
  const bits = Array.from(letters, (letter) =>
    (ALPHABETS[0][1].indexOf(letter) + 2 || 1).toString(2).padStart(5, `0`)
  ).join(``);
  const data = (bits.match(/.{1,6}/g) ?? []).map((word) =>
    Number.parseInt(word.padEnd(6, `1`), 2)
  );
  const words = encodeBlock(data, shape.words - data.length, fieldOf(6));
  const symbol = claim(
    encodeWithBwip(`HI`, { format: `compact`, layers: 1 }),
    shape,
    data.length
  );
  const spare = shape.bits - 6 * shape.words;
  for (const [i, module] of dataModules(shape).slice(spare).entries()) {
    symbol.bits[module] = (words[Math.trunc(i / 6)] >> (5 - (i % 6))) & 1;
  }
  return symbol;
};

describe(`decodeAztec`, () => {
  describe.each(EVERY_SHAPE)(`in a %s symbol`, (_, shape) => {
    const { kind, layers, words, wordBits, bits, size } = shape;
    const random = randoms(size * 100 + layers);
    const options = { format: kind, layers };
    const short = encodeWithBwip(`HI`, options);
    const checks = words - dataWordsOf(short, shape);

    it(`gives every bit a module of its own, clear of the reference grid`, () => {
      const modules = dataModules(shape);
      expect(modules).toHaveLength(bits);
      expect(new Set(modules).size).toBe(bits);
      expect(Math.max(...modules)).toBeLessThan(size * size);
      expect(Math.min(...modules)).toBe(0);
    });

    it.each([
      [`bwip-js`, (text: string) => encodeWithBwip(text, options)],
      [
        `etiket`,
        (text: string) =>
          encodeWithEtiket(text, { layers, compact: kind === `compact` })
      ]
    ])(`reads what %s puts in it, a little or a lot`, (__, encode) => {
      const most = Math.floor((words * wordBits * 0.6) / 5) - 4;
      for (const length of [1, most]) {
        const text = textFrom(`ABCDEFGHIJKLMNOPQRSTUVWXYZ`, length, random);
        expect(decodeAztec(encode(text))).toMatchObject({
          value: text,
          kind,
          layers,
          size
        });
      }
    });

    it(`repairs nearly as many errors as its check codewords allow, and never says anything else past that`, () => {
      // WHY: the last check codewords are not spent on repairs, because they are all there is to say that the result is what was printed.
      const limit = Math.floor((checks - 3) / 2);
      expect(limit).toBeGreaterThan(3);

      for (const errors of [1, 2, limit]) {
        const { damaged } = damage(short, shape, errors, random);
        expect(decodeAztec(damaged)?.value).toBe(`HI`);
      }
      for (let trial = 0; trial < 10; trial++) {
        const { damaged } = damage(
          short,
          shape,
          limit + 1 + below(random, 4),
          random
        );
        expect(decodeAztec(damaged)?.value ?? `HI`).toBe(`HI`);
      }
    });

    it(`repairs twice as many when told where they are, and still stops short of guessing`, () => {
      const within = damage(short, shape, checks - 3, random);
      expect(decodeAztec(within.damaged, within.mask)?.value).toBe(`HI`);

      for (const count of [checks - 1, checks, checks + 1]) {
        const beyond = damage(short, shape, count, random);
        expect(decodeAztec(beyond.damaged, beyond.mask)?.value ?? `HI`).toBe(
          `HI`
        );
      }
      // What is left over has to vouch for the rest, and less than 18 bits of it would pass a random block too often.
      const most = checks - Math.ceil(18 / wordBits);
      const unvouched = damage(short, shape, most + 1, random);
      expect(decodeAztec(unvouched.damaged, unvouched.mask)).toBeNull();
    });
  });

  it.each(ALPHABETS)(`reads %s text of every length`, (mode, alphabet) => {
    // WHY: what fills up the last codeword depends on how much of it is left, and it must neither become a character nor take one away.
    const random = randoms(alphabet.length);
    const modes = new Set<string>();
    for (let length = 1; length <= 70; length++) {
      const text = textFrom(alphabet, length, random);
      const result = decodeAztec(encodeWithBwip(text, { binarytext: true }));
      expect(String.fromCharCode(...(result?.bytes ?? []))).toBe(text);
      for (const segment of result?.segments ?? []) modes.add(segment.mode);
    }
    expect(modes).toContain(mode);
  });

  it(`follows bwip-js from every mode into every other within one message`, () => {
    // WHY: shifts and latches differ from set to set, and one read wrongly garbles whatever comes next. Only a message that goes on shows it.
    const random = randoms(42);
    const met = new Set<string>();
    for (let trial = 0; trial < 500; trial++) {
      const text = Array.from({ length: 2 + below(random, 6) }, () => {
        const [, alphabet] = ALPHABETS[below(random, ALPHABETS.length)];
        return textFrom(alphabet, 1 + below(random, 9), random);
      }).join(``);
      const result = decodeAztec(encodeWithBwip(text, { binarytext: true }));

      expect(String.fromCharCode(...(result?.bytes ?? []))).toBe(text);
      const modes = (result?.segments ?? []).map(({ mode }) => mode);
      for (const [i, mode] of modes.slice(1).entries()) {
        met.add(`${modes[i]} ${mode}`);
      }
    }
    for (const [from] of ALPHABETS) {
      for (const [to] of ALPHABETS) {
        if (from !== to) expect(met).toContain(`${from} ${to}`);
      }
    }
  });

  it(`follows etiket through every set of characters`, () => {
    // WHY: it packs differently from bwip-js. What it gets wrong is left out: the character 0, and bytes after digits or punctuation (see plan/aztec.md).
    const random = randoms(43);
    const sets = ALPHABETS.filter(([mode]) => mode !== `binary`);
    for (let trial = 0; trial < 500; trial++) {
      const text = Array.from({ length: 2 + below(random, 6) }, () => {
        const [, alphabet] = sets[below(random, sets.length)];
        return textFrom(alphabet, 1 + below(random, 5), random);
      }).join(``);
      const result = decodeAztec(encodeWithEtiket(text));
      expect(result?.value).toBe(text);
    }
  });

  it.each([1, 30, 31, 32, 62, 63, 500, 1500])(
    `reads %i bytes in a row, whichever way their number is written`,
    (length) => {
      // WHY: up to 31 the length takes 5 bits, and above that 11 more that count from 31.
      const random = randoms(length);
      const text = textFrom(ALPHABETS[5][1], length, random);
      const result = decodeAztec(encodeWithBwip(text, { binarytext: true }));
      expect(String.fromCharCode(...(result?.bytes ?? []))).toBe(text);
      expect(result?.segments.map(({ mode }) => mode)).toStrictEqual([
        `binary`
      ]);
    }
  );

  it(`reads text in any script, as each encoder writes it`, () => {
    // WHY: etiket declares UTF-8 for what Latin-1 does not have and bwip-js writes it undeclared, and both are common.
    const text = `Ten € 日本語 🍺`;
    const declared = decodeAztec(encodeWithEtiket(text));
    const undeclared = decodeAztec(encodeWithBwip(text));

    expect(declared?.value).toBe(text);
    expect(declared?.segments[0]).toMatchObject({ eci: 26, charset: `utf-8` });
    expect(undeclared?.value).toBe(text);
    expect(undeclared?.segments[0].eci).toBeUndefined();
  });

  it(`reads accented letters an encoder wrote in Latin-1 without saying so, instead of making another script of them`, () => {
    // WHY: it is what etiket does with letters that Latin-1 has. In Shift JIS the same bytes are half-width katakana.
    const result = decodeAztec(encodeWithEtiket(`ÀÁÂÃÄ`));
    expect(result?.value).toBe(`ÀÁÂÃÄ`);
    expect(result?.segments[0]).toMatchObject({ charset: `iso-8859-1` });
    expect(result?.segments[0].eci).toBeUndefined();
  });

  it(`names the symbology as ISO/IEC 15424 does, and gives GS1 element strings their separators`, () => {
    // WHY: the separator is what tells a GS1 parser where a variable-length field ends, and the identifier is what tells an application to use one.
    for (const [text, value, symbologyIdentifier, position] of [
      [`ABC`, `ABC`, `]z0`, undefined],
      [`^FNC110ABC123^FNC1219`, `10ABC123\u001D219`, `]z1`, 1],
      [`A^FNC1BC`, `ABC`, `]z2`, 2],
      [`42^FNC1BC`, `42BC`, `]z2`, 2],
      [`ABC^FNC1D`, `ABC\u001DD`, `]z0`, undefined]
    ] as const) {
      const result = decodeAztec(encodeWithBwip(text, { parsefnc: true }));
      expect(result).toMatchObject({ value, symbologyIdentifier });
      expect(result?.fnc1?.position).toBe(position);
    }
  });

  it.each([
    [`compact`, 2],
    [`full`, 5]
  ] as const)(
    `reads a %s symbol lying any way and in a mirror, because it has no quiet zone to say which way is up`,
    (format, layers) => {
      const symbol = encodeWithBwip(`ANY WAY`, { format, layers });
      const { bits, width: size } = symbol;
      const middle = (size - 1) / 2;
      for (const pose of POSES) {
        const turned = bits.slice();
        for (const [i, bit] of bits.entries()) {
          const [x, y] = posed(
            [(i % size) - middle, Math.trunc(i / size) - middle],
            pose
          );
          turned[(middle + y) * size + middle + x] = bit;
        }
        const matrix = { ...symbol, bits: turned };
        expect(decodeAztec(matrix)?.value).toBe(`ANY WAY`);
        expect(decodeAztec(matrix, new Uint8Array(turned.length))?.value).toBe(
          `ANY WAY`
        );
      }
    }
  );

  it.each([
    [`compact`, 1, 2],
    [`full`, 1, 3]
  ] as const)(
    `reads a %s symbol with damage to the ring that says everything about the rest`,
    (format, layers, repairs) => {
      // WHY: a scratch across the middle takes some of it, and no other part of the symbol says how large it is or which way up.
      const text = `RING`;
      const symbol = encodeWithBwip(text, { format, layers });
      const marks = marksOf(format).map(([at]) => at);
      const mode = modeModules(format);
      const words = Array.from({ length: repairs }, (_, i) => mode[i * 4]);
      expect(decodeAztec(flip(symbol, words))?.value).toBe(text);
      expect(decodeAztec(flip(symbol, marks.slice(0, 2)))?.value).toBe(text);
      expect(decodeAztec(flip(symbol, marks.slice(0, 3)))).toBeNull();
    }
  );

  it(`reads every rune, and none that is damaged`, () => {
    // WHY: 28 modules say all there is, so a repaired rune is as likely to be another one.
    for (let value = 0; value < 256; value++) {
      const rune = encodeWithBwip(String(value), { format: `rune` });
      expect(decodeAztec(rune, undefined, [`rune`])).toMatchObject({
        value: String(value).padStart(3, `0`),
        kind: `rune`,
        layers: 0,
        size: 11,
        symbologyIdentifier: `]zC`
      });
      const [module] = modeModules(`compact`).slice(value % 28);
      expect(decodeAztec(flip(rune, [module]), undefined, [`rune`])).toBeNull();
    }
  });

  it(`reads only the kinds asked for, and no rune unless it is, because any square of 11 modules may look like one`, () => {
    const rune = encodeWithBwip(`42`, { format: `rune` });
    const compact = encodeWithBwip(`A`, { format: `compact`, layers: 2 });
    const full = encodeWithBwip(`A`, { format: `full`, layers: 1 });
    expect(compact.width).toBe(full.width);

    expect(decodeAztec(rune)).toBeNull();
    expect(decodeAztec(compact, undefined, [`full`])).toBeNull();
    expect(decodeAztec(full, undefined, [`compact`])).toBeNull();
    expect(decodeAztec(full, undefined, [`full`])?.value).toBe(`A`);
  });

  it.each([
    { format: `compact`, layers: 1 },
    { format: `full`, layers: 4 }
  ])(
    `gives no text for a $format symbol that holds settings for a scanner`,
    (options) => {
      const symbol = encodeWithBwip(`A1`, { ...options, readerinit: true });
      expect(decodeAztec(symbol)).toBeNull();
      expect(decodeAztec(encodeWithBwip(`A1`, options))?.value).toBe(`A1`);
    }
  );

  it(`refuses a sound symbol whose mode message claims more data than there is`, () => {
    // WHY: what satisfies all the check codewords satisfies the first few of them too, so the block still looks sound, and the rest of its check codewords would come out as text after the real one.
    const shape = shapeOf(`full`, 4)!;
    const middle = (shape.size - 1) / 2;
    const random = randoms(12);
    const options = { format: `full`, layers: 4 };
    for (let length = 20; length < 90; length++) {
      const text = textFrom(ALPHABETS[0][1], length, random);
      const symbol = encodeWithBwip(text, options);
      const longer = encodeWithBwip(`A`.repeat(length + 5), options);
      const differing = modeModules(`full`).filter(([x, y]) => {
        const at = (middle + y) * shape.size + middle + x;
        return symbol.bits[at] !== longer.bits[at];
      });
      expect(decodeAztec(symbol)?.value).toBe(text);
      expect(decodeAztec(flip(symbol, differing))).toBeNull();
    }
  });

  it.each([
    [`compact`, 1, 6],
    [`compact`, 3, 8],
    [`full`, 9, 10],
    [`full`, 23, 12]
  ] as const)(
    `refuses a %s %i-layer symbol, of %i-bit codewords, whose mode message was repaired into one that claims a word or two too many`,
    (format, layers, wordBits) => {
      // WHY: damage to the ring past what it can repair is sometimes "repaired" into another message. The data is sound all the same, and its first check codewords would come out as a letter or two after the text.
      const shape = shapeOf(format, layers)!;
      expect(shape.wordBits).toBe(wordBits);
      const random = randoms(layers);
      const modules = modeModules(format);
      let reads = 0;
      for (let trial = 0; trial < 40; trial++) {
        const text = textFrom(ALPHABETS[0][1], 3 + below(random, 4), random);
        const symbol = encodeWithBwip(text, { format, layers });
        const damaged = [modules[below(random, modules.length)]];
        const claiming = (more: number): BitMatrix =>
          flip(
            claim(symbol, shape, dataWordsOf(symbol, shape) + more),
            damaged
          );
        expect(decodeAztec(claiming(1))).toBeNull();
        expect(decodeAztec(claiming(2))).toBeNull();
        if (decodeAztec(claiming(0))?.value === text) reads++;
      }
      // One in 64 at the most is refused without cause.
      expect(reads).toBeGreaterThan(35);
    }
  );

  it.skipIf(!GUESSING.isOn)(
    `refuses a symbol that claims a word too many if it took a guess to repair it, however clear its mode message is`,
    () => {
      // WHY: with one label over part of another, the ring can be of the one and the data of the other. That read as the text of the second and a letter after it.
      const shape = shapeOf(`full`, 6)!;
      // Of this length the text ends so that what comes after it can be read. After most others it is refused for making no sense.
      const text = textFrom(ALPHABETS[0][1], 86, randoms(6));
      const symbol = encodeWithBwip(text, { format: `full`, layers: 6 });
      const covered = symbol.bits.map((bit, i) =>
        i > 23 * shape.size ? 1 : bit
      );
      const dataWords = dataWordsOf(symbol, shape);
      const readClaiming = (more: number, attempts?: Attempts) =>
        decodeData(
          covered,
          { shape, dataWords: dataWords + more, isRepaired: false },
          { attempts },
          () => false
        )?.value;
      expect(readClaiming(0)).toBeUndefined();
      expect(readClaiming(0, new Attempts())).toBe(text);
      expect(readClaiming(1, new Attempts())).toBeUndefined();
    }
  );

  it.each([
    [`light`, `AO A`],
    [`dark`, `ANZA`]
  ])(
    `refuses a codeword that is all %s, which no encoder writes, so that it is not data whatever it seems to say`,
    (_, letters) => {
      expect(decodeAztec(withoutStuffing(`ABCA`))?.value).toBe(`ABCA`);
      expect(decodeAztec(withoutStuffing(letters))).toBeNull();
    }
  );

  it(`turns down a mode message that leaves no check codewords, before any work goes into its data`, () => {
    for (const [kind, layers] of [
      [`compact`, 1],
      [`full`, 4],
      [`full`, 32]
    ] as const) {
      const shape = shapeOf(kind, layers)!;
      const formatFor = (dataWords: number) =>
        formatOf(shape.kind, {
          words: Uint8Array.from(modeWords(shape, dataWords)),
          errors: 0
        });
      expect(formatFor(shape.words - 1)).toMatchObject({ shape });
      expect(formatFor(shape.words)).toBeNull();
    }
  });

  it(`does not go into the data of a symbol whose mode message is for another size, because a small one could ask for the work of the largest`, () => {
    const small = encodeWithBwip(`HI`, { format: `full`, layers: 1 });
    const claiming = claim(small, shapeOf(`full`, 32)!, 1000);
    let steps = 0;
    const correct = vi.spyOn(fieldOf(12), `shift`).mockImplementation(() => {
      steps++;
      return 0;
    });
    expect(decodeAztec(claiming)).toBeNull();
    correct.mockRestore();
    expect(steps).toBe(0);
  });

  it.each(EVERY_SHAPE)(
    `returns null for a %s symbol with nothing round its mode message`,
    (_, shape) => {
      // WHY: codewords that are all 0 satisfy the error correction, so what is worn off or covered is a sound block. Two things stop it: it satisfies more of it than there is, and no codeword of data is all 0.
      const { kind, layers } = shape;
      const symbol = encodeWithBwip(`HI`, { format: kind, layers });
      expect(decodeAztec(scrambleData(symbol, shape, () => 0))).toBeNull();
    }
  );

  it(`does not let a mark on a good module cost anything`, () => {
    // WHY: whoever sampled the modules marks whatever looks doubtful, and most of it was read correctly.
    const symbol = encodeWithBwip(`HI`);
    const everything = new Uint8Array(symbol.bits.length).fill(1);
    expect(decodeAztec(symbol, everything)?.value).toBe(`HI`);
  });

  it(`returns null for grids of one colour, and for shapes no symbol has`, () => {
    for (const [width, height] of [
      ...EVERY_SHAPE.map(([, { size }]) => [size, size]),
      [11, 11],
      [0, 0],
      [13, 13],
      [19, 23],
      [155, 155]
    ]) {
      for (const colour of [0, 1]) {
        const bits = new Uint8Array(width * height).fill(colour);
        expect(decodeAztec({ bits, width, height })).toBeNull();
      }
    }
  });

  it.each(EVERY_SHAPE.slice(0, 6))(
    `reads nothing in a %s symbol of random data, however much of it is marked unreliable`,
    (_, shape) => {
      // WHY: the smallest sizes have the least to vouch for them. Without a floor on what repairs may use up, noise always reads as something.
      const { kind, layers, size } = shape;
      const random = randoms(size);
      const symbol = encodeWithBwip(`HI`, { format: kind, layers });
      const checks = shape.words - dataWordsOf(symbol, shape);
      let reads = 0;
      for (let trial = 0; trial < 2000; trial++) {
        const matrix = scrambleData(symbol, shape, random);
        // Up to all that could be repaired if none were kept to vouch for it, where the least is left to stop it.
        const marked = checks - below(random, 4);
        const { mask } = damage(matrix, shape, marked, random);
        if (decodeAztec(matrix) !== null) reads++;
        if (decodeAztec(matrix, mask) !== null) reads++;
      }
      expect(reads).toBe(0);
    }
  );
});
