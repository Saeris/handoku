import { encodeQR } from "etiket/qr";
import { describe, expect, it } from "vite-plus/test";
import { decodeModules } from "../datamatrix/decode-matrix.js";
import { placement } from "../datamatrix/placement.js";
import { symbolSize } from "../datamatrix/sizes.js";
import { GUESSING, Attempts } from "../patches.js";
import { decodeMatrix } from "../qr/decode-matrix.js";
import { createQrDecoder } from "../qr/decoder.js";
import { certainty, encode, repairBlock } from "../qr/reed-solomon.js";
import {
  decodeSoft,
  planOf,
  type RepairedBlocks,
  type SoftReading
} from "../qr/soft-decode.js";
import type { ErrorCorrectionLevel } from "../qr/format.js";
import type { BitMatrix } from "../types.js";
import { encodeWithBwip as encodeDataMatrix } from "./helpers/data-matrix.js";
import { noise, render, scramble } from "./render.js";

const never = (): boolean => false;

/** Read a symbol in every way there is, which includes guesses at what lies over it. */
const decodeWhole = (soft: Float32Array, size: number): SoftReading | null =>
  decodeSoft(soft, size, new Map(), never, new Attempts());

/** A symbol as soft modules: 1 for dark, -1 for light. */
const softOf = (matrix: readonly (readonly boolean[])[]): Float32Array =>
  Float32Array.from(matrix.flat(), (isDark) => (isDark ? 1 : -1));

/** Repeatable numbers from 0 to 1. A seed names a grid here, so this must not change. */
const mulberry = (seed: number): (() => number) => {
  let state = Math.imul(seed + 1, 0x9e3779b1) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let z = state;
    z = Math.imul(z ^ (z >>> 15), z | 1);
    z ^= z + Math.imul(z ^ (z >>> 7), z | 61);
    return ((z ^ (z >>> 14)) >>> 0) / 2 ** 32;
  };
};

/** Make the format field of a symbol so many times as sure. */
const fade = (soft: Float32Array, size: number, strength: number): void => {
  for (let i = 0; i < size; i++) {
    if (i === 6 || (i > 8 && i < size - 8)) continue;
    soft[8 * size + i] *= strength;
    if (i !== 8) soft[i * size + 8] *= strength;
  }
};

/** A symbol with a square of it replaced by random modules, as a sticker or another symbol would. The finders, timing and format stay. */
const stickered = (
  matrix: readonly (readonly boolean[])[],
  seed: number
): Float32Array => {
  const random = mulberry(seed);
  const size = matrix.length;
  const soft = softOf(matrix);
  const width = 6 + Math.floor(random() * 7);
  const left = Math.floor(random() * (size - width));
  const top = Math.floor(random() * (size - width));
  for (let y = top; y < top + width; y++) {
    for (let x = left; x < left + width; x++) {
      const isFixed =
        x === 6 ||
        y === 6 ||
        (y < 9 && (x < 9 || x > size - 9)) ||
        (x < 9 && y > size - 9);
      if (isFixed) continue;
      soft[y * size + x] = (random() < 0.5 ? 1 : -1) * random();
    }
  }
  return soft;
};

/**
 * A symbol either reads or it does not. It must never read as something else.
 *
 * Reed-Solomon on its own does not promise that. Damage a block past its limit and there is a fair chance that it lands within reach of another valid block, which is then "repaired" without complaint. The decoder makes many attempts at every block, so without a guard it would find those.
 */
/** The modules of one symbol above a row and of the other below it, or left and right of a column. */
const joined = (
  one: Uint8Array,
  other: Uint8Array,
  isAcross: boolean,
  cut: number
): Uint8Array => {
  const size = Math.sqrt(one.length);
  return one.map((module, i) =>
    (isAcross ? Math.trunc(i / size) : i % size) < cut ? module : other[i]
  );
};

const qrPair = (
  texts: readonly [string, string],
  version: number,
  ecLevel: ErrorCorrectionLevel
): readonly [Uint8Array, Uint8Array] => {
  const [one, other] = texts.map((text) =>
    Uint8Array.from(
      encodeQR(text, { ecLevel, version, mask: 2 }).flat(),
      Number
    )
  );
  return [one, other];
};

const softly = (modules: Uint8Array): Float32Array =>
  Float32Array.from(modules, (module) => (module === 1 ? 1 : -1));

/** What is read of two symbols wherever they meet, and how often. */
const readsOf = (
  [one, other]: readonly [Uint8Array, Uint8Array],
  read: (modules: Uint8Array) => string | undefined
): Map<string | undefined, number> => {
  const size = Math.sqrt(one.length);
  const reads = new Map<string | undefined, number>();
  for (const isAcross of [false, true]) {
    for (let cut = 9; cut < size - 8; cut++) {
      const text = read(joined(one, other, isAcross, cut));
      reads.set(text, (reads.get(text) ?? 0) + 1);
    }
  }
  return reads;
};

describe(`never returning the wrong text`, () => {
  it(`rejects noise laid out as a symbol`, () => {
    // WHY: with real function patterns and a perfect format, the codewords are the only thing left to object. Version 1-L has the fewest check codewords, 7 of 26. Spent to the last on three errors they pass about 1 random grid in 1,500 per attempt, and there are several attempts to a grid.
    const matrix = encodeQR(`HANDOKU`, { ecLevel: `L`, version: 1 });
    const random = noise(11);
    let accepted = 0;
    for (let trial = 0; trial < 20_000; trial++) {
      const soft = softOf(scramble(matrix, random));
      for (let i = 0; i < soft.length; i++) soft[i] *= Math.abs(random());
      if (decodeWhole(soft, matrix.length) !== null) accepted++;
    }
    expect(accepted).toBe(0);
  });

  it(`returns the right text or nothing as damage grows past what can be repaired`, () => {
    const text = `HANDOKU`;
    const matrix = encodeQR(text, { ecLevel: `L`, version: 1 });
    const clean = softOf(matrix);
    const random = noise(5);
    const outcomes = { right: 0, nothing: 0, wrong: 0 };
    for (let trial = 0; trial < 6000; trial++) {
      const soft = clean.slice();
      const flips = trial % 30;
      for (let i = 0; i < flips; i++) {
        const at = Math.floor(((random() + 1) / 2) * soft.length) % soft.length;
        soft[at] = random();
      }
      const value = decodeWhole(soft, matrix.length)?.payload.value;
      if (value === undefined) outcomes.nothing++;
      else if (value === text) outcomes.right++;
      else outcomes.wrong++;
    }
    expect(outcomes.wrong).toBe(0);
    // The guard must not get there by refusing everything.
    expect(outcomes.right).toBeGreaterThan(1500);
    expect(outcomes.nothing).toBeGreaterThan(500);
  });

  it.each<[number, ErrorCorrectionLevel, number]>([
    // Each is read as other text if a guess at what lies over the symbol needs no more to vouch for it than a repair without one. Found by trying millions.
    [1, `M`, 3_165_527],
    [2, `L`, 5_388_579],
    [2, `M`, 3_255_143]
  ])(
    `returns the right text or nothing under a sticker over version %i-%s, seed %i`,
    (version, ecLevel, seed) => {
      // WHY: scattered damage does not test the guard. A patch of confident nonsense over part of a small symbol is what lands near another valid block, about once in ten million grids with the guard and dozens of times that without.
      const text = `HANDOKU`;
      const matrix = encodeQR(text, { ecLevel, version });
      const soft = stickered(matrix, seed);
      expect(decodeWhole(soft, matrix.length)?.payload.value ?? text).toBe(
        text
      );
    }
  );

  it(`honours the check codewords that small symbols hold back, so that 1-L repairs two errors and not three`, () => {
    // WHY: ISO/IEC 18004 reserves them against exactly this. A third error can be repaired, and the result cannot be told from a different message.
    const matrix = encodeQR(`HANDOKU`, { ecLevel: `L`, version: 1 });
    const size = matrix.length;
    // One module in each of three codewords that are far apart, so that nothing laid over the symbol has two of them under it. Only the reserve is left to refuse the third.
    const apart = [
      [size - 1, size - 1],
      [12, 0],
      [0, 9]
    ];
    const wrong = (codewords: number): Float32Array => {
      const soft = softOf(matrix);
      for (const [x, y] of apart.slice(0, codewords)) soft[y * size + x] *= -1;
      return soft;
    };
    expect(decodeWhole(wrong(2), size)?.payload.value).toBe(`HANDOKU`);
    expect(decodeWhole(wrong(3), size)).toBeNull();

    const asBits = (soft: Float32Array): BitMatrix => ({
      bits: Uint8Array.from(soft, (value) => (value > 0 ? 1 : 0)),
      width: size,
      height: size
    });
    expect(decodeMatrix(asBits(wrong(2)))?.value).toBe(`HANDOKU`);
    expect(decodeMatrix(asBits(wrong(3)))).toBeNull();
  });

  it(`does not take a thin repair on the strength of a format it can hardly see`, () => {
    // WHY: the format is a second opinion on whether this is a symbol at all. A quarter of the grids laid over photographs without one get that far.
    const matrix = encodeQR(`HANDOKU`, { ecLevel: `L`, version: 1 });
    const size = matrix.length;
    const fading = (strength: number): Float32Array => {
      const soft = softOf(matrix);
      for (const row of [size - 1, size - 5]) soft[row * size + size - 1] *= -1;
      fade(soft, size, strength);
      return soft;
    };
    expect(decodeWhole(fading(0.5), size)?.payload.value).toBe(`HANDOKU`);
    expect(decodeWhole(fading(0.4), size)).toBeNull();
  });

  it.skipIf(!GUESSING.isOn)(
    `does not guess at what lies over a symbol whose format it can hardly see`,
    () => {
      // WHY: guessing takes the longest of all, and it would be done for each of the grids laid over photographs without a symbol that get that far.
      const matrix = encodeQR(`HANDOKU`, { ecLevel: `Q`, version: 5 });
      const size = matrix.length;
      const reads = (side: number, strength: number): boolean => {
        const soft = softOf(matrix);
        for (let y = size - side; y < size; y++) {
          soft.fill(1, y * size + size - side, (y + 1) * size);
        }
        fade(soft, size, strength);
        return decodeWhole(soft, size)?.payload.value === `HANDOKU`;
      };
      expect(reads(17, 0.5)).toBe(true);
      expect(reads(17, 0.4)).toBe(false);
      // With no need to guess, sound blocks are enough.
      expect(reads(4, 0.4)).toBe(true);
    }
  );

  describe(`where one label is stuck over part of another in the same grid`, () => {
    const LOTS = [
      `LOT 17 OF THE FIRST HUNDRED BARRELS, BEST BEFORE MAY 2027, KEEP COLD, THIS SIDE UP`,
      `LOT 18 OF THE FIRST HUNDRED BARRELS, BEST BEFORE JUN 2027, KEEP COLD, THIS SIDE UP`
    ] as const;

    it.each<[string, (modules: Uint8Array) => string | undefined]>([
      [
        `with guesses at what lies over it`,
        (modules) => decodeWhole(softly(modules), 41)?.payload.value
      ],
      [
        `by error correction alone`,
        (modules) => decodeSoft(softly(modules), 41)?.payload.value
      ],
      [
        `from modules that are dark or light`,
        (bits) => decodeMatrix({ bits, width: 41, height: 41 })?.value
      ]
    ])(
      `reads a QR code %s as the one or the other or not at all, because some blocks can be repaired to what the one says and some to what the other does`,
      (_, read) => {
        // WHY: every block is sound then. In each of these ways there is a row to cut at where this said "LOT 18" and "MAY".
        const reads = readsOf(qrPair(LOTS, 6, `M`), read);
        reads.delete(undefined);
        expect(new Set(reads.keys())).toStrictEqual(new Set(LOTS));
        for (const count of reads.values()) expect(count).toBeGreaterThan(8);
      }
    );

    it(`reads two QR codes that show in turns, strip by strip, as the one or the other or not at all, because a screen that changes its code while the picture is taken shows both`, () => {
      // WHY: every block is wrong here and there all over the symbol, and those of the other label right beside that are not. Without a look at that six of these say "LOT 18" and "MAY" or the like.
      const [one, other] = qrPair(LOTS, 6, `M`);
      const reads = new Set<string | undefined>();
      for (let width = 4; width <= 12; width++) {
        for (let from = 0; from < 2 * width; from++) {
          const modules = one.map((module, i) =>
            Math.trunc(((i % 41) + from) / width) % 2 === 0 ? module : other[i]
          );
          reads.add(decodeWhole(softly(modules), 41)?.payload.value);
        }
      }
      reads.delete(undefined);
      expect(reads).toStrictEqual(new Set(LOTS));
    });

    it(`wants less evidence of two labels after a guess, because the guess was chosen for making all blocks sound`, () => {
      // Found by trying labels at random. With as much allowed as without a guess, four of these sixteen say what the one label does in two places and what the other does in the third.
      const labels = [
        `93DYKW20QB4H1V6ARLHBVPW651NG0VA1G4GQN2QYUAER2H30TCERJAEZBKXC1BC203942CM24B5WC9G0UHPAHV99U5MX0UHYK1J7B6Q8B63D4PV8T85FGK4M19F1DEN8FH5HJBTXLAZKBPRQR`,
        `93DYKW20QB4H1V6ARLHBVPW651NG0VARG4GQN2QYUAER2H38TCERJAEZBKXC1BC203942CM24B5WC9G0UHPAHV99U5MX0UHYK1J7B6Q8B63D4PV8T85FGK4M19F1DEN8FH5HZBTXLAZKBPRQR`
      ] as const;
      const [one, other] = qrPair(labels, 6, `M`);
      for (let from = 0; from < 16; from++) {
        const modules = one.map((module, i) =>
          Math.trunc((Math.trunc(i / 41) + from) / 8) % 2 === 0
            ? module
            : other[i]
        );
        expect([undefined, ...labels]).toContain(
          decodeWhole(softly(modules), 41)?.payload.value
        );
      }
    });

    it(`goes on refusing when the next grid is laid badly, because blocks stay repaired and under such a grid everything is wrong everywhere`, () => {
      const labels = qrPair(LOTS, 6, `M`);
      const random = mulberry(5);
      const askew = softly(labels[0]).map((module) =>
        random() < 1 / 6 ? -module : module
      );
      let refused = 0;
      const reads = readsOf(labels, (modules) => {
        const repaired: RepairedBlocks = new Map();
        const attempts = new Attempts();
        const read = (soft: Float32Array): string | undefined =>
          decodeSoft(soft, 41, repaired, never, attempts)?.payload.value;
        const first = read(softly(modules));
        if (first !== undefined) return undefined;
        const [solved] = repaired.values();
        if (solved.repairs.filter(Boolean).length === 4) refused++;
        return read(askew);
      });
      expect(refused).toBeGreaterThan(0);
      reads.delete(undefined);
      expect(new Set(reads.keys()).difference(new Set(LOTS))).toStrictEqual(
        new Set()
      );
    });

    describe(`going by the reading with the fewest mistakes`, () => {
      const matrix = encodeQR(LOTS[0], { ecLevel: `M`, version: 6 });
      const { placeOf, moduleOf } = planOf(41, `M`);
      type Damage = readonly [
        where: `left` | `right` | `anywhere`,
        codewords: number
      ];
      /** The symbol with some codewords of each block wrong. Eight are as many as can be repaired. */
      const read = (
        repaired: RepairedBlocks,
        ...damage: readonly Damage[]
      ): string | undefined => {
        const soft = softOf(matrix);
        const random = mulberry(3);
        for (const [block, [where, count]] of damage.entries()) {
          const order = Array.from(placeOf.keys(), (codeword) => {
            const across = moduleOf[8 * codeword] % 41;
            const by = { left: across, right: -across, anywhere: random() };
            return { codeword, by: by[where] };
          }).toSorted((a, b) => a.by - b.by);
          const own = order.filter(
            ({ codeword }) => placeOf[codeword][0] === block
          );
          for (const { codeword } of own.slice(0, count)) {
            // Half of the modules, as if another label showed there, or one, which is grain.
            for (const bit of where === `anywhere` ? [3] : [0, 2, 3, 6]) {
              soft[moduleOf[8 * codeword + bit]] *= -1;
            }
          }
        }
        return decodeSoft(soft, 41, repaired)?.payload.value;
      };
      const apart: readonly Damage[] = [
        [`left`, 6],
        [`left`, 6],
        [`right`, 8],
        [`right`, 8]
      ];
      const anywhere = Array.from({ length: 4 }, (): Damage => [`anywhere`, 8]);

      it(`reads a symbol after all when a better grid is laid, because it may have been refused for damage that was only in how it was seen`, () => {
        const repaired: RepairedBlocks = new Map();
        expect(read(repaired, ...apart)).toBeUndefined();
        const none = apart.map(([where]): Damage => [where, 0]);
        expect(read(repaired, ...none)).toBe(LOTS[0]);
      });

      it(`goes on refusing when a worse one is, because everything looks wrong everywhere under that`, () => {
        const repaired: RepairedBlocks = new Map();
        expect(read(new Map(), ...anywhere)).toBe(LOTS[0]);
        expect(read(repaired, ...apart)).toBeUndefined();
        expect(read(repaired, ...anywhere)).toBeUndefined();
      });

      it(`goes by the best of all readings that were refused, and not by the first`, () => {
        const repaired: RepairedBlocks = new Map();
        const better = apart.map(([where]): Damage => [where, 5]);
        const between = anywhere.map(([where]): Damage => [where, 6]);
        expect(read(repaired, ...apart)).toBeUndefined();
        expect(read(repaired, ...better)).toBeUndefined();
        expect(read(repaired, ...between)).toBeUndefined();
      });

      it(`does so for blocks that were repaired while others could not be, because by the time those are the grid is another`, () => {
        const repaired: RepairedBlocks = new Map();
        const [one, two] = apart;
        // With more wrong than that, the next reading would be the better one.
        const nearly: Damage = [`right`, 9];
        expect(read(repaired, one, two, nearly, nearly)).toBeUndefined();
        const [{ repairs }] = repaired.values();
        expect(repairs.filter(Boolean)).toHaveLength(2);
        expect(read(repaired, ...anywhere)).toBeUndefined();
      });
    });

    it(`goes on to the second likeliest format when the blocks of the likeliest do not agree, because those of that one may have been repaired already`, () => {
      // The format is a little nearer to that of two labels than to that of a symbol that was read before.
      const known = softOf(
        encodeQR(`HANDOKU`, { ecLevel: `M`, version: 6, mask: 5 })
      );
      const outside = new Float32Array(41 * 41).fill(1);
      fade(outside, 41, 0);
      let refused = 0;
      readsOf(qrPair(LOTS, 6, `M`), (modules) => {
        const soft = softly(modules).map((value, i) =>
          outside[i] === 0 ? 0.55 * value + 0.45 * known[i] : value
        );
        const alone: RepairedBlocks = new Map();
        const text = decodeSoft(soft, 41, alone)?.payload.value;
        const [{ repairs }] = alone.values();
        if (text !== undefined || !repairs.every(Boolean)) return undefined;
        refused++;
        const repaired: RepairedBlocks = new Map();
        decodeSoft(known, 41, repaired);
        expect(decodeSoft(soft, 41, repaired)?.payload.value).toBe(`HANDOKU`);
        return undefined;
      });
      expect(refused).toBeGreaterThan(0);
    });

    it(`takes one place for what lies over a symbol, because blocks that are repaired by guesses at different ones can be of two labels that have nothing in common`, () => {
      const texts = [
        `THE LABEL THAT WAS THERE FIRST`,
        `ANOTHER ONE STUCK OVER IT NOW`
      ] as const;
      const reads = readsOf(
        qrPair(texts, 5, `H`),
        (modules) => decodeWhole(softly(modules), 37)?.payload.value
      );
      reads.delete(undefined);
      expect(new Set(reads.keys())).toStrictEqual(new Set(texts));
    });

    it(`reads a Data Matrix as the one or the other or not at all, because the larger ones have several blocks as well`, () => {
      const texts = [
        `LOT 1031 OF THE FIRST HUNDRED BARRELS, BEST BEFORE MAY`,
        `LOT 1217 OF THE FIRST HUNDRED BARRELS, BEST BEFORE JUN`
      ] as const;
      const [one, other] = texts.map(
        (text) => encodeDataMatrix(text, { version: `72x72` }).bits
      );
      const size = symbolSize(72, 72);
      if (size === null) throw new Error(`No such size`);
      const read = (modules: Uint8Array): string | undefined =>
        decodeModules(modules, size, { attempts: new Attempts() })?.value;
      const reads = readsOf([one, other], read);
      reads.delete(undefined);
      expect(new Set(reads.keys())).toStrictEqual(new Set(texts));

      // Cuts are repaired to one label nearly always. With each codeword from either at random, half of what is repaired is on neither.
      const random = mulberry(8);
      const modulesOf = placement(size);
      const mixed = new Set<string | undefined>();
      for (let trial = 0; trial < 60; trial++) {
        const modules = one.slice();
        for (let i = 0; i < modulesOf.length; i += 8) {
          if (random() < 0.5) continue;
          for (const module of modulesOf.slice(i, i + 8)) {
            modules[module] = other[module];
          }
        }
        mixed.add(read(modules));
      }
      mixed.delete(undefined);
      expect(
        mixed.difference(new Set<string | undefined>(texts))
      ).toStrictEqual(new Set());
    });
  });

  it(`refuses a repair that spent every check codeword, since any block at all can be repaired that way`, () => {
    // WHY: this is the trap in decoding with erasures. Give up as many codewords as there are checks and the equations always have a solution.
    const block = Uint8Array.from(
      encode(
        Array.from({ length: 16 }, () => 7),
        10
      )
    );
    const random = noise(2);
    for (let i = 0; i < block.length; i++) {
      block[i] = Math.floor(((random() + 1) / 2) * 256);
    }
    const erased = Array.from({ length: 10 }, (_, i) => i);
    expect(repairBlock(block, 10, erased)).toBeGreaterThanOrEqual(0);
    expect(certainty(block.length, 10, 10, 0)).toBeLessThanOrEqual(0);
  });

  it(
    `finds nothing in grain, or in a symbol whose data is noise, however long it looks`,
    { timeout: 60_000 },
    () => {
      const decoder = createQrDecoder({ timeBudgetMs: 0 });
      const random = noise(9);
      const width = 240;
      const data = Uint8ClampedArray.from(
        { length: width * width },
        () => 128 + 127 * random()
      );
      expect(decoder.decode({ data, width, height: width })).toBeNull();

      const matrix = encodeQR(`HANDOKU`, { ecLevel: `L`, version: 1 });
      for (let trial = 0; trial < 3; trial++) {
        const image = render(scramble(matrix, random), 5);
        expect(decoder.decode(image)).toBeNull();
      }
    }
  );
});
