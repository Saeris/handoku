import { encodeDataMatrix, encodeGS1DataMatrix } from "etiket/datamatrix";
import { describe, expect, it } from "vite-plus/test";
import {
  decodeDataMatrix,
  decodeModules
} from "../datamatrix/decode-matrix.js";
import { placement } from "../datamatrix/placement.js";
import { SYMBOL_SIZES, type SymbolSize } from "../datamatrix/sizes.js";
import { Attempts, GUESSING } from "../patches.js";
import type { BitMatrix, DataMatrixMode } from "../types.js";
import {
  encodeWithBwip,
  nameOf,
  symbolOf,
  toBitMatrix
} from "./helpers/data-matrix.js";
import { randoms } from "./helpers/linear.js";

/**
 * Verified by round trip against two encoders that share no code.
 *
 * One would not do: an encoder and a decoder that misread the standard in the same way agree with each other perfectly. It has happened here already, in the other direction. The two encoders disagree on how blocks are interleaved, and only one of them can be right.
 */

const EVERY_SIZE = SYMBOL_SIZES.map((size) => [nameOf(size), size] as const);

/**
 * The sizes etiket 0.12 agrees with everyone else on.
 *
 * It gives each block a run of consecutive data codewords where they should be dealt out in turn, so its symbols of more than one block are read by nothing. It also drops one or two modules from two of the extended rectangles, which error correction then has to make up for.
 */
const ETIKET_SIZES = EVERY_SIZE.filter(
  ([name, { blocks }]) => blocks === 1 && name !== `26x40` && name !== `26x48`
);

const below = (random: () => number, limit: number): number =>
  Math.floor(random() * limit);

/** What each mode packs best, so that both encoders pick it. */
const ALPHABETS: readonly (readonly [DataMatrixMode, string])[] = [
  [`ascii`, `0123456789`],
  [`c40`, `ABCDEFGHIJKLMNOPQRSTUVWXYZ`],
  [`text`, `abcdefghijklmnopqrstuvwxyz`],
  [`x12`, `ABCDEFGHIJKLMNOPQRSTUVWXYZ*>\r`],
  [`edifact`, `!"#$%&'()*+,-./:;<=>?@[\\]^`]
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
  size: SymbolSize,
  codewords: readonly number[],
  random: () => number
): { damaged: BitMatrix; mask: Uint8Array } => {
  const modules = placement(size);
  const bits = matrix.bits.slice();
  const mask = new Uint8Array(bits.length);
  for (const codeword of codewords) {
    const change = 1 + below(random, 255);
    for (let bit = 0; bit < 8; bit++) {
      const module = modules[codeword * 8 + bit];
      bits[module] ^= (change >> bit) & 1;
      mask[module] = 1;
    }
  }
  return { damaged: { ...matrix, bits }, mask };
};

/** Distinct codewords of the first block of a symbol, in no order. */
const pick = (
  { dataCodewords, checkCodewords, blocks }: SymbolSize,
  count: number,
  random: () => number
): number[] => {
  const length = Math.floor((dataCodewords + checkCodewords) / blocks);
  const picked = new Set<number>();
  while (picked.size < count) picked.add(below(random, length) * blocks);
  return [...picked];
};

/** Flip a symbol over the diagonal from bottom left to top right, which leaves its finder where it is. */
const flip = ({ bits, width, height }: BitMatrix): BitMatrix => ({
  bits: bits.map(
    (_, i) =>
      bits[
        (height - 1 - (i % height)) * width +
          (width - 1 - Math.floor(i / height))
      ]
  ),
  width: height,
  height: width
});

describe(`decodeDataMatrix`, () => {
  describe.each(EVERY_SIZE)(`in a %s symbol`, (name, size) => {
    const random = randoms(size.rows * 1000 + size.columns);
    const { dataCodewords, checkCodewords, blocks } = size;

    it(`gives every bit of every codeword a module of its own`, () => {
      // WHY: the walk over the grid has four special cases that depend on its size. One missed leaves a codeword without modules, and one too many gives two codewords the same ones, which error correction can hide.
      const modules = placement(size);
      expect(modules).toHaveLength((dataCodewords + checkCodewords) * 8);
      expect(new Set(modules).size).toBe(modules.length);
    });

    it(`reads any data codewords bwip-js can put in it, filled to any level`, () => {
      // WHY: ASCII characters are one codeword each, so this is exact about where the data ends and the padding starts. One codeword out of place shows.
      for (const length of [1, dataCodewords - 1, dataCodewords]) {
        const text = Array.from({ length }, () =>
          String.fromCharCode(below(random, 128))
        ).join(``);
        const codewords = Array.from(text, (char) => char.charCodeAt(0) + 1);
        const result = decodeDataMatrix(symbolOf(codewords, size));

        expect(result?.value).toBe(text);
        expect([result?.rows, result?.columns]).toStrictEqual([
          size.rows,
          size.columns
        ]);
      }
    });

    it(`repairs as many errors as a block can hold, and never says anything else past that`, () => {
      const text = `HI`;
      const symbol = encodeWithBwip(text, { version: name, dmre: true });
      const limit = Math.floor(checkCodewords / blocks / 2);

      for (let errors = 1; errors <= limit; errors++) {
        const { damaged } = damage(
          symbol,
          size,
          pick(size, errors, random),
          random
        );
        expect(decodeDataMatrix(damaged)?.value).toBe(text);
      }
      for (let trial = 0; trial < 20; trial++) {
        const errors = limit + 1 + below(random, 3);
        const { damaged } = damage(
          symbol,
          size,
          pick(size, errors, random),
          random
        );
        expect(decodeDataMatrix(damaged)?.value ?? text).toBe(text);
      }
    });

    it(`repairs twice as many when told where they are, and still stops short of guessing`, () => {
      // WHY: a block given up entirely can be repaired into anything. The last three check codewords are what is left to say that this is the symbol that was printed.
      const text = `HI`;
      const symbol = encodeWithBwip(text, { version: name, dmre: true });
      const checks = checkCodewords / blocks;

      const within = damage(
        symbol,
        size,
        pick(size, checks - 3, random),
        random
      );
      expect(decodeDataMatrix(within.damaged, within.mask)?.value).toBe(text);

      for (const count of [checks - 2, checks - 1, checks, checks + 1]) {
        const beyond = damage(symbol, size, pick(size, count, random), random);
        expect(
          decodeDataMatrix(beyond.damaged, beyond.mask)?.value ?? text
        ).toBe(text);
      }
    });
  });

  it.each(ETIKET_SIZES)(
    `reads a full %s symbol from etiket`,
    (name, { dataCodewords, rows, columns }) => {
      const random = randoms(rows + columns);
      const text = textFrom(`aB-`, dataCodewords, random);
      const symbol = toBitMatrix(encodeDataMatrix(text, { symbolSize: name }));
      expect(decodeDataMatrix(symbol)?.value).toBe(text);
    }
  );

  describe.each(ALPHABETS)(`in %s mode`, (mode, alphabet) => {
    it.each([
      [
        `etiket`,
        (text: string): BitMatrix => toBitMatrix(encodeDataMatrix(text))
      ],
      [`bwip-js`, (text: string): BitMatrix => encodeWithBwip(text)]
    ])(`reads text of every length from %s`, (encoder, encode) => {
      // WHY: every mode but ASCII packs characters in threes or fours, and what becomes of the odd ones depends on how many there are and on how much of the symbol is left. Lengths up to 60 meet every combination.
      const random = randoms(alphabet.length);
      const modes = new Set<string>();
      for (let length = 1; length <= 60; length++) {
        // etiket fills the last EDIFACT triplet with zero codewords after the unlatch, and 0 is not a codeword.
        const isMalformed =
          encoder === `etiket` && mode === `edifact` && length % 4 < 2;
        if (isMalformed) continue;

        const text = textFrom(alphabet, length, random);
        const result = decodeDataMatrix(encode(text));
        expect(result?.value).toBe(text);
        for (const segment of result?.segments ?? []) modes.add(segment.mode);
      }
      // Otherwise this may have tested ASCII five times.
      expect(modes).toContain(mode);
    });
  });

  it(`follows bwip-js in and out of every mode within one message`, () => {
    // WHY: a mode that ends a codeword early or late garbles whatever comes next, and only a message that goes on shows it.
    const random = randoms(42);
    const modes = new Set<string>();
    for (let trial = 0; trial < 400; trial++) {
      const text = Array.from({ length: 2 + below(random, 6) }, () => {
        const [, alphabet] = ALPHABETS[below(random, ALPHABETS.length)];
        return textFrom(alphabet, 1 + below(random, 14), random);
      }).join(``);
      const result = decodeDataMatrix(encodeWithBwip(text));

      expect(result?.value).toBe(text);
      for (const segment of result?.segments ?? []) modes.add(segment.mode);
    }
    expect([...modes].toSorted()).toStrictEqual(
      ALPHABETS.map(([mode]) => mode).toSorted()
    );
  });

  it.each([1, 2, 248, 249, 250, 251, 499, 500, 1000, 1554])(
    `reads %i bytes in Base 256`,
    (length) => {
      // WHY: the length takes a second codeword from 250 up, and may be left out when the data runs to the end of the symbol.
      const random = randoms(length);
      const text = Array.from({ length }, () =>
        String.fromCharCode(128 + below(random, 128))
      ).join(``);
      const result = decodeDataMatrix(
        encodeWithBwip(text, { binarytext: true })
      );
      expect(String.fromCharCode(...(result?.bytes ?? []))).toBe(text);
      expect(result?.segments.at(-1)?.mode).toBe(
        length < 3 ? `ascii` : `base256`
      );
    }
  );

  it(`reads text in any script, as each encoder writes it`, () => {
    // WHY: etiket declares UTF-8 and bwip-js writes it undeclared, and both are common.
    const text = `10 € 日本語 🍺`;
    const declared = decodeDataMatrix(toBitMatrix(encodeDataMatrix(text)));
    const undeclared = decodeDataMatrix(encodeWithBwip(text));

    expect(declared?.value).toBe(text);
    expect(declared?.segments[0]).toMatchObject({ eci: 26, charset: `utf-8` });
    expect(undeclared?.value).toBe(text);
    expect(undeclared?.segments[0].eci).toBeUndefined();
  });

  it(`reads GS1 element strings from both encoders with their separators`, () => {
    // WHY: the separator is what tells a GS1 parser where a variable-length field ends.
    const input = `(01)09501101530003(17)250101(10)ABC123(21)9`;
    for (const symbol of [
      toBitMatrix(encodeGS1DataMatrix(input)),
      encodeWithBwip(`^FNC101095011015300031725010110ABC123^FNC1219`, {
        parsefnc: true
      })
    ]) {
      expect(decodeDataMatrix(symbol)).toMatchObject({
        value: `01095011015300031725010110ABC123\u001D219`,
        fnc1: { position: 1 },
        symbologyIdentifier: `]d2`
      });
    }
  });

  it(`names the symbology as ISO/IEC 15424 does`, () => {
    const extended = { version: `8x48`, dmre: true, parsefnc: true };
    for (const [text, plain, inExtended] of [
      [`ABC`, `]d1`, `]d7`],
      [`^FNC1ABC`, `]d2`, `]d8`],
      [`A^FNC1BC`, `]d3`, `]d9`]
    ]) {
      expect(
        decodeDataMatrix(encodeWithBwip(text, { parsefnc: true }))
          ?.symbologyIdentifier
      ).toBe(plain);
      expect(
        decodeDataMatrix(encodeWithBwip(text, extended))?.symbologyIdentifier
      ).toBe(inExtended);
    }
  });

  it(`reads a 144x144 whichever block its check codewords start from`, () => {
    // WHY: the one size whose blocks are uneven. bwip-js carries on from the ninth block, where the data stopped, and other encoders go back to the first.
    const size = SYMBOL_SIZES.find(({ rows }) => rows === 144)!;
    const random = randoms(144);
    const text = textFrom(`aB-`, size.dataCodewords, random);
    const symbol = symbolOf(
      Array.from(text, (char) => char.charCodeAt(0) + 1),
      size
    );

    const modules = placement(size);
    const restarted = symbol.bits.slice();
    for (let i = 0; i < size.checkCodewords; i++) {
      const row = Math.floor(i / 10) * 10;
      const from = size.dataCodewords + row + ((i + 2) % 10);
      const to = size.dataCodewords + i;
      for (let bit = 0; bit < 8; bit++) {
        restarted[modules[to * 8 + bit]] = symbol.bits[modules[from * 8 + bit]];
      }
    }

    expect(restarted).not.toStrictEqual(symbol.bits);
    expect(decodeDataMatrix(symbol)?.value).toBe(text);
    expect(decodeDataMatrix({ ...symbol, bits: restarted })?.value).toBe(text);

    if (!GUESSING.isOn) return;
    // Something over it is over other codewords of each block then.
    for (const bits of [symbol.bits, restarted]) {
      const covered = bits.map((bit, i) =>
        i % 144 > 40 && i % 144 < 100 && i > 40 * 144 && i < 100 * 144 ? 0 : bit
      );
      expect(decodeModules(covered, size, {})).toBeNull();
      const attempts = new Attempts();
      expect(decodeModules(covered, size, { attempts })?.value).toBe(text);
    }
  });

  it.each([
    [`square`, `22x22`],
    [`rectangular`, `12x36`]
  ])(
    `leaves a mirrored %s symbol to the caller, who can flip it back`,
    (_, version) => {
      // WHY: this is the contract with the detector. A mirrored symbol must not read as something else, and one flip has to be all it takes.
      const mirrored = flip(encodeWithBwip(`MIRRORED`, { version }));

      expect(decodeDataMatrix(mirrored)).toBeNull();
      expect(decodeDataMatrix(flip(mirrored))?.value).toBe(`MIRRORED`);
    }
  );

  it(`does not let a mark on a good module cost anything`, () => {
    // WHY: whoever sampled the modules marks whatever looks doubtful, and most of it was read correctly. With every module marked there is still nothing wrong with the symbol.
    const symbol = encodeWithBwip(`HI`);
    const everything = new Uint8Array(symbol.bits.length).fill(1);
    expect(decodeDataMatrix(symbol, everything)?.value).toBe(`HI`);
  });

  it(`returns null for grids of one colour, and for ones a repair turns into that`, () => {
    // WHY: codewords that are all 0 satisfy the error correction, so a blank patch of paper is a valid block. Only the meaning of 0 stops it.
    for (const { rows, columns } of SYMBOL_SIZES) {
      const blank: BitMatrix = {
        bits: new Uint8Array(rows * columns),
        width: columns,
        height: rows
      };
      expect(decodeDataMatrix(blank)).toBeNull();
      const speck = blank.bits.slice();
      speck[columns + 1] = 1;
      expect(decodeDataMatrix({ ...blank, bits: speck })).toBeNull();
      expect(
        decodeDataMatrix({ ...blank, bits: blank.bits.map(() => 1) })
      ).toBeNull();
    }
  });

  it(`returns null for a size no symbol has, including one lying on its side`, () => {
    for (const [height, width] of [
      [21, 21],
      [28, 28],
      [18, 8],
      [0, 0]
    ]) {
      const bits = new Uint8Array(width * height);
      expect(decodeDataMatrix({ bits, width, height })).toBeNull();
    }
  });

  it.each(EVERY_SIZE.filter(([, { dataCodewords }]) => dataCodewords <= 16))(
    `reads nothing in %s noise, however much of it is marked unreliable`,
    (_, { rows, columns }) => {
      // WHY: the smallest sizes have the least to vouch for them. Without a floor on what erasures may use up, noise with enough of it marked always reads as something.
      const random = randoms(rows * columns);
      const modules = rows * columns;
      let reads = 0;
      for (let trial = 0; trial < 10_000; trial++) {
        const bits = Uint8Array.from({ length: modules }, () =>
          random() < 0.5 ? 0 : 1
        );
        const share = random();
        const mask = Uint8Array.from({ length: modules }, () =>
          random() < share / 8 ? 1 : 0
        );
        const matrix = { bits, width: columns, height: rows };
        if (decodeDataMatrix(matrix) !== null) reads++;
        if (decodeDataMatrix(matrix, mask) !== null) reads++;
      }
      expect(reads).toBe(0);
    }
  );
});
