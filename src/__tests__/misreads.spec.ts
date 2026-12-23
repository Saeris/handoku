import { encodeQR } from "etiket/qr";
import { describe, expect, it } from "vite-plus/test";
import { decodeMatrix } from "../qr/decode-matrix.js";
import { createQrDecoder } from "../qr/decoder.js";
import { certainty, encode, repairBlock } from "../qr/reed-solomon.js";
import { decodeSoft, isCredible } from "../qr/soft-decode.js";
import type { ErrorCorrectionLevel } from "../qr/format.js";
import type { BitMatrix } from "../types.js";
import { noise, render, scramble } from "./render.js";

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
describe(`never returning the wrong text`, () => {
  it(`rejects noise laid out as a symbol`, () => {
    // WHY: with real function patterns and a perfect format, the codewords are the only thing left to object. Version 1-L has the fewest check codewords, 7 of 26. Spent to the last on three errors they pass about 1 random grid in 1,500 per attempt, and there are several attempts to a grid.
    const matrix = encodeQR(`HANDOKU`, { ecLevel: `L`, version: 1 });
    const random = noise(11);
    let accepted = 0;
    for (let trial = 0; trial < 20_000; trial++) {
      const soft = softOf(scramble(matrix, random));
      for (let i = 0; i < soft.length; i++) soft[i] *= Math.abs(random());
      if (decodeSoft(soft, matrix.length) !== null) accepted++;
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
      const value = decodeSoft(soft, matrix.length)?.payload.value;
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
    // Each is a grid that some weakening of the guard reads as other text, found by trying millions.
    [2, `L`, 1_113_923],
    [2, `L`, 2_269_102]
  ])(
    `returns the right text or nothing under a sticker over version %i-%s, seed %i`,
    (version, ecLevel, seed) => {
      // WHY: scattered damage does not test the guard. A patch of confident nonsense over part of a small symbol is what lands near another valid block, about once in ten million grids with the guard and several times that without.
      const text = `HANDOKU`;
      const matrix = encodeQR(text, { ecLevel, version });
      const soft = stickered(matrix, seed);
      expect(decodeSoft(soft, matrix.length)?.payload.value ?? text).toBe(text);
    }
  );

  it(`honours the check codewords that small symbols hold back, so that 1-L repairs two errors and not three`, () => {
    // WHY: ISO/IEC 18004 reserves them against exactly this. A third error can be repaired, and the result cannot be told from a different message.
    const matrix = encodeQR(`HANDOKU`, { ecLevel: `L`, version: 1 });
    const size = matrix.length;
    // Codewords run up the right edge two modules wide, so four rows are one.
    const wrong = (codewords: number): Float32Array => {
      // One module of each is wrong, which is too little for the image to object to, and the whole codeword looks surest, so that guessing where the damage is does not help. Only the reserve is left to refuse the third.
      const soft = softOf(matrix).map((value) => value * 0.9);
      for (let i = 0; i < codewords; i++) {
        for (let bit = 0; bit < 8; bit++) {
          const row = size - 1 - 4 * i - Math.trunc(bit / 2);
          soft[row * size + size - 1 - (bit % 2)] /= bit === 0 ? -0.9 : 0.9;
        }
      }
      return soft;
    };
    expect(decodeSoft(wrong(2), size)?.payload.value).toBe(`HANDOKU`);
    expect(decodeSoft(wrong(3), size)).toBeNull();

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
      for (let i = 0; i < size; i++) {
        if (i === 6 || (i > 8 && i < size - 8)) continue;
        soft[8 * size + i] *= strength;
        if (i !== 8) soft[i * size + 8] *= strength;
      }
      return soft;
    };
    expect(decodeSoft(fading(0.5), size)?.payload.value).toBe(`HANDOKU`);
    expect(decodeSoft(fading(0.4), size)).toBeNull();
  });

  describe(`what a repair needs to be believed`, () => {
    const checks = 16;
    const codewords = new Uint8Array(44);
    const weights = new Float32Array(44 * 8).fill(1);
    /** A repair that overturned `bits` modules, each as sure as any other. */
    const repaired = (bits: number): Uint8Array =>
      codewords.map(
        (_, i) => 0xff & ~(0xff >> Math.max(0, Math.min(8, bits - 8 * i)))
      );
    // A quarter of the share of the block that is check codewords: 352 * 0.25 * 16 / 44.
    const most = 32;

    it.each([
      [`refuses one of under 18 bits, however well it agrees`, 17.9, 0, false],
      [`accepts one of 18 bits that agrees with the image`, 18, 0, true],
      [`accepts one that overturns as much as true repairs do`, 18, most, true],
      [`refuses one that overturns more`, 18, most + 1, false],
      [`refuses it just short of certain, too`, 27.9, most + 1, false],
      [`accepts one of 28 bits whatever it overturns`, 28, 352, true]
    ])(`%s`, (_, bits, overturned, credible) => {
      expect(
        isCredible({ codewords, weights }, repaired(overturned), checks, bits)
      ).toBe(credible);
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
