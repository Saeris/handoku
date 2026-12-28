import { describe, expect, it } from "vite-plus/test";
import { PDF417_FIELD } from "../pdf417/field.js";
import { BinaryField } from "../qr/galois.js";
import { Polynomial } from "../qr/polynomial.js";
import {
  decode,
  encode,
  generatorPolynomial,
  ReedSolomonError,
  repairBlock
} from "../qr/reed-solomon.js";
import { randoms } from "./helpers/linear.js";

/** Deterministic pseudo-random data, so a failure is reproducible. */
const dataOf = (length: number, seed: number): number[] => {
  const out: number[] = [];
  let x = seed;
  for (let i = 0; i < length; i++) {
    x = (x * 1_103_515_245 + 12_345) & 0x7fffffff;
    out.push((x >> 16) & 0xff);
  }
  return out;
};

/**
 * Verified by round trip: encode, damage, decode, compare.
 *
 * Chosen examples would not catch the failure that matters here. Reed-Solomon
 * does not fail loudly when it is subtly wrong — it returns confidently
 * corrected codewords that are not the originals, and the QR above it decodes
 * to plausible garbage. Only round-tripping real damage proves the repair.
 */
describe(`reed-Solomon`, () => {
  it(`round-trips an undamaged block`, () => {
    const data = dataOf(16, 1);
    const block = encode(data, 10);

    expect(block).toHaveLength(26);
    expect(decode(block, 10)).toEqual(data);
  });

  it(`corrects up to half the check codewords`, () => {
    // WHY: n check codewords correct exactly n/2 errors. This is the
    // guarantee the whole scheme rests on, so it is tested AT the boundary
    // rather than comfortably inside it — an off-by-one in the Euclidean
    // stopping condition passes a weaker test and fails here.
    for (const errorCount of [1, 2, 3, 4, 5]) {
      const data = dataOf(16, errorCount);
      const block = encode(data, 10);

      const damaged = [...block];
      for (let i = 0; i < errorCount; i++) {
        // Spread the damage out; adjacent errors are an easier case.
        damaged[i * 4] ^= 0xff;
      }

      expect(decode(damaged, 10)).toEqual(data);
    }
  });

  it(`corrects damage wherever it lands`, () => {
    // WHY: position arithmetic is indexed from the END of the block, which is
    // the kind of detail that works for errors in the middle and breaks at the
    // edges. Every single-error position is checked.
    const data = dataOf(16, 7);
    const block = encode(data, 10);

    for (let position = 0; position < block.length; position++) {
      const damaged = [...block];
      damaged[position] ^= 0x5a;

      expect(decode(damaged, 10)).toEqual(data);
    }
  });

  it(`corrects across block sizes and correction levels`, () => {
    // WHY: real QR versions use wildly different block geometries — version 1
    // has 7 check codewords, version 40 has 30 per block. A decoder that only
    // works at one size is not usable.
    for (const [dataLength, checkCount] of [
      [9, 7],
      [16, 10],
      [34, 16],
      [64, 22],
      [100, 30]
    ] as const) {
      const data = dataOf(dataLength, dataLength);
      const block = encode(data, checkCount);
      const damaged = [...block];

      for (let i = 0; i < Math.floor(checkCount / 2); i++) {
        damaged[i * 2] ^= 0x3c;
      }

      expect(decode(damaged, checkCount)).toEqual(data);
    }
  });

  it(`builds generator polynomials of the right degree`, () => {
    // WHY: the generator for n check codewords has degree n by construction.
    // A wrong degree here silently changes the code being used, and every
    // block encoded with it is incompatible with every real QR reader.
    for (const count of [7, 10, 13, 16, 22, 30]) {
      expect(generatorPolynomial(count).degree).toBe(count);
    }
  });

  it(`rejects a block shorter than its error correction`, () => {
    expect(() => decode([1, 2, 3], 10)).toThrow(ReedSolomonError);
  });

  it(`does not silently accept damage beyond its limit`, () => {
    // WHY: this is the honest boundary of the scheme. Past n/2 errors the
    // algebra still produces an answer, and it is wrong. It must either throw
    // or return something detectably incorrect — never a confident wrong
    // answer that the layers above trust. Anything the checksum-free algebra
    // cannot catch is caught by format/version verification upstream.
    const data = dataOf(16, 99);
    const block = encode(data, 10);

    const damaged = [...block];
    for (let i = 0; i < 9; i++) damaged[i] ^= 0xff;

    let result: number[] | null = null;
    try {
      result = decode(damaged, 10);
    } catch (error) {
      expect(error).toBeInstanceOf(ReedSolomonError);
    }

    // Either it threw, or it returned something that is not the original.
    if (result !== null) expect(result).not.toEqual(data);
  });

  describe(`erasures`, () => {
    /**
     * An erasure is damage whose POSITION is known but whose value is not.
     * Telling the decoder where to look is worth real capacity — the bound is
     * `2 * errors + erasures <= check codewords` — because finding a damaged
     * codeword costs a check symbol and repairing a known one costs none.
     *
     * That matters for a camera. Glare blows a region to white and shadow
     * crushes one to black; both are visibly untrustworthy, and thresholding
     * them into confident bits throws away exactly the information that would
     * have doubled what the block survives.
     */
    it(`corrects twice as many known positions as unknown ones`, () => {
      // WHY: this is the entire reason to accept erasure positions. Ten check
      // codewords repair five errors or ten erasures, so the boundary is
      // tested from BOTH sides — a decoder that quietly fell back to
      // errors-only would still pass a test that only checked five.
      const data = dataOf(16, 3);
      const block = encode(data, 10);

      const damage = (
        count: number
      ): {
        block: number[];
        positions: number[];
      } => {
        const damaged = [...block];
        const positions: number[] = [];
        for (let i = 0; i < count; i++) {
          positions.push(i * 2);
          damaged[i * 2] ^= 0x5a;
        }
        return { block: damaged, positions };
      };

      const five = damage(5);
      expect(decode(five.block, 10)).toEqual(data);

      const ten = damage(10);
      expect(() => decode(ten.block, 10)).toThrow();
      expect(decode(ten.block, 10, ten.positions)).toEqual(data);
    });

    it(`spends capacity on errors and erasures together`, () => {
      // WHY: the two kinds mix, and the bound is what decides how many of
      // each. A glare blob gives known positions while the rest of the symbol
      // may still hold unknown errors, so the realistic case is both at once —
      // and an implementation that handled only pure erasures would look
      // correct until it met a real photograph.
      const data = dataOf(16, 5);
      const block = encode(data, 10);

      const withBoth = (
        erasureCount: number
      ): {
        block: number[];
        positions: number[];
      } => {
        const damaged = [...block];
        const positions: number[] = [];
        for (let i = 0; i < erasureCount; i++) {
          positions.push(i);
          damaged[i] ^= 0x33;
        }
        // Two more the decoder is NOT told about.
        damaged[20] ^= 0x77;
        damaged[22] ^= 0x11;
        return { block: damaged, positions };
      };

      // 2 * 2 + 6 = 10, exactly the budget.
      const inside = withBoth(6);
      expect(decode(inside.block, 10, inside.positions)).toEqual(data);

      // 2 * 2 + 7 = 11, one past it.
      const outside = withBoth(7);
      expect(() => decode(outside.block, 10, outside.positions)).toThrow();
    });

    it(`ignores erasure positions on an undamaged block`, () => {
      // WHY: the imaging layer guesses which modules are untrustworthy, and it
      // will sometimes flag a region that read correctly anyway. Suspicion
      // must not corrupt a block whose syndromes are already zero, or every
      // glare false-positive would break a scan that was working.
      const data = dataOf(16, 9);
      const block = encode(data, 10);

      expect(decode(block, 10, [0, 1, 2, 3])).toEqual(data);
    });
  });
});

/**
 * The same guarantees in every field, because two of them are easy to break without QR noticing: QR's roots start at the zeroth power, which makes a wrong first root invisible, and its codewords are bytes, which hides an array too narrow for the others.
 */
describe.each([
  // The longest block and check count each symbology uses, or the longest the field allows.
  [`QR`, new BinaryField(0x11d, 0), 153, 30],
  [`Data Matrix`, new BinaryField(0x12d, 1), 218, 62],
  [`Aztec mode message`, new BinaryField(0x13, 1), 10, 6],
  [`Aztec, up to 2 layers`, new BinaryField(0x43, 1), 48, 15],
  [`Aztec, up to 22 layers`, new BinaryField(0x409, 1), 1023, 60],
  [`Aztec, up to 32 layers`, new BinaryField(0x1069, 1), 1664, 40],
  [`PDF417`, PDF417_FIELD, 928, 64]
])(`reed-Solomon in the field of %s`, (_, field, length, checks) => {
  const random = randoms(length);
  const below = (limit: number): number => Math.floor(random() * limit);
  const newBlock = (): { data: number[]; block: number[] } => {
    const data = Array.from({ length: length - checks }, () =>
      below(field.size)
    );
    return { data, block: encode(data, checks, field) };
  };
  /** Damage distinct positions, every one of them by some non-zero amount. */
  const damage = (
    block: readonly number[],
    count: number
  ): { damaged: number[]; positions: number[] } => {
    const damaged = [...block];
    const positions = new Set<number>();
    while (positions.size < count) positions.add(below(block.length));
    for (const at of positions) {
      damaged[at] = field.add(damaged[at], 1 + below(field.size - 1));
    }
    return { damaged, positions: [...positions] };
  };

  it(`encodes blocks that are zero at every root, starting from the field's first`, () => {
    // WHY: this is the definition of the code, checked without the decoder. An encoder and decoder that agree on the wrong first root repair each other's blocks and no one else's.
    const { block } = newBlock();
    const polynomial = new Polynomial(block, field);
    for (let i = 0; i < checks; i++) {
      expect(polynomial.evaluateAt(field.exp(field.firstRoot + i))).toBe(0);
    }
  });

  it(`repairs any mix of errors and erasures up to the limit of the code`, () => {
    for (let trial = 0; trial < 20; trial++) {
      const { data, block } = newBlock();
      const errors = below(Math.floor(checks / 2) + 1);
      const erasures = checks - 2 * errors;
      const { damaged, positions } = damage(block, errors + erasures);

      expect(
        decode(damaged, checks, positions.slice(0, erasures), 0, field)
      ).toStrictEqual(data);
    }
  });

  it(`refuses one erasure more than the code can carry`, () => {
    const { block } = newBlock();
    const { damaged, positions } = damage(block, checks + 1);
    expect(() => decode(damaged, checks, positions, 0, field)).toThrow(
      ReedSolomonError
    );
  });

  it(`leaves a block it cannot repair as it was, and calls no other one repaired`, () => {
    // WHY: past the limit the repair may land on another valid block, and that cannot be told from a success. What must not happen is reporting success for a block that is still damaged.
    for (let trial = 0; trial < 20; trial++) {
      const { block } = newBlock();
      const { damaged } = damage(block, Math.floor(checks / 2) + 1);
      const attempt =
        field.size > 256 ? Uint16Array.from(damaged) : Uint8Array.from(damaged);
      const errors = repairBlock(attempt, checks, [], 0, field);

      if (errors < 0) {
        expect([...attempt]).toStrictEqual(damaged);
      } else {
        const polynomial = new Polynomial([...attempt], field);
        for (let i = 0; i < checks; i++) {
          expect(polynomial.evaluateAt(field.exp(field.firstRoot + i))).toBe(0);
        }
      }
    }
  });
});
