/**
 * Reed-Solomon error correction.
 *
 * This is what makes a QR readable when part of it is scratched, glared out,
 * or covered by a logo. The encoder appends check codewords chosen so that the
 * whole block, read as a polynomial, evaluates to zero at a known set of
 * points. If any evaluation comes back non-zero, something changed in transit.
 *
 * The decode runs in four steps, each answering one question:
 *
 * 1. **Syndromes** — did anything change? (evaluate at the known points)
 * 2. **Berlekamp-Massey** — where, as the roots of a polynomial?
 * 3. **Chien search** — which positions? (find those roots)
 * 4. **Forney** — what were those codewords originally? (magnitudes)
 *
 * A block with `n` check codewords corrects `n / 2` errors, or fewer in the small symbols that hold some back. Past that the algebra can still produce an answer, and it is the wrong one, so a successful return means "repaired if repairable".
 */

import { exp, inverse, log, multiply } from "./galois.js";
import { Polynomial } from "./polynomial.js";

/** Raised when a block is damaged beyond what its check codewords can repair. */
export class ReedSolomonError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReedSolomonError";
  }
}

/** Evaluate a block at each of the points where an intact one is zero. All zero means nothing changed. */
const syndromesOf = (block: Uint8Array, checks: number): Uint8Array | null => {
  const syndromes = new Uint8Array(checks);
  let damaged = 0;
  for (let i = 0; i < checks; i++) {
    let value = 0;
    for (const codeword of block) {
      value = (value === 0 ? 0 : exp(log(value) + i)) ^ codeword;
    }
    syndromes[i] = value;
    damaged |= value;
  }
  return damaged === 0 ? null : syndromes;
};

/**
 * Repair a block in place, given the positions of any codewords known to be bad.
 *
 * An **erasure** is damage whose position is known and whose value is not. It costs one check codeword to repair where an unknown error costs two, because the decoder does not have to find it.
 *
 * `reserved` check codewords are held back to catch damage that is past repair, so fewer errors and erasures are accepted.
 *
 * Returns how many errors it found beyond the erasures, or -1 when the block cannot be repaired, in which case the block is left as it was. A return of 0 or more means the block is now a valid codeword. It does not mean it is the one that was printed, and {@link certainty} says how far to trust that.
 */
export const repairBlock = (
  block: Uint8Array,
  checks: number,
  erasures: readonly number[] = [],
  reserved = 0
): number => {
  const syndromes = syndromesOf(block, checks);
  if (syndromes === null) return 0;
  const erased = erasures.length;
  if (erased > checks - reserved) return -1;

  // Berlekamp-Massey, started from the locator of the erasures. Coefficients are lowest degree first, unlike `Polynomial`.
  let locator = new Uint8Array(checks + 1);
  locator[0] = 1;
  for (const index of erasures) {
    const power = block.length - 1 - index;
    for (let j = checks; j > 0; j--) {
      if (locator[j - 1] !== 0) {
        locator[j] ^= exp(log(locator[j - 1]) + power);
      }
    }
  }
  const correction = locator.slice();
  let length = erased;
  for (let step = erased; step < checks; step++) {
    let discrepancy = 0;
    for (let i = 0; i <= step; i++) {
      discrepancy ^= multiply(locator[i], syndromes[step - i]);
    }
    correction.copyWithin(1, 0, checks);
    correction[0] = 0;
    if (discrepancy === 0) continue;

    const next = locator.slice();
    for (let i = 0; i <= checks; i++) {
      next[i] ^= multiply(discrepancy, correction[i]);
    }
    if (2 * length <= step + erased) {
      length = step + 1 + erased - length;
      const scale = inverse(discrepancy);
      for (let i = 0; i <= checks; i++) {
        correction[i] = multiply(locator[i], scale);
      }
    }
    locator = next;
  }

  const degree = locator.findLastIndex((coefficient) => coefficient !== 0);
  const errors = degree - erased;
  if (
    degree === 0 ||
    degree !== length ||
    2 * errors + erased > checks - reserved
  ) {
    return -1;
  }

  const evaluator = new Uint8Array(checks);
  for (let i = 0; i < checks; i++) {
    for (let j = 0; j <= i; j++) {
      evaluator[i] ^= multiply(locator[j], syndromes[i - j]);
    }
  }

  // Chien search for the positions, and Forney's formula for how much each one changed.
  const changes: Array<readonly [index: number, magnitude: number]> = [];
  for (let index = 0; index < block.length; index++) {
    const power = block.length - 1 - index;
    const back = (255 - power) % 255;
    const evaluate = (
      coefficients: Uint8Array,
      from: number,
      stride: number
    ): number => {
      let value = 0;
      for (let i = from; i < coefficients.length; i += stride) {
        if (coefficients[i] === 0) continue;
        value ^= exp(log(coefficients[i]) + back * (i - from));
      }
      return value;
    };
    if (evaluate(locator, 0, 1) !== 0) continue;

    // In GF(256) the even powers differentiate away.
    const slope = evaluate(locator, 1, 2);
    if (slope === 0) return -1;
    const rise = multiply(evaluate(evaluator, 0, 1), inverse(slope));
    changes.push([index, multiply(exp(power), rise)]);
  }
  if (changes.length !== degree) return -1;

  for (const [index, magnitude] of changes) block[index] ^= magnitude;
  if (syndromesOf(block, checks) === null) return errors;
  for (const [index, magnitude] of changes) block[index] ^= magnitude;
  return -1;
};

/**
 * How unlikely a repair is to have happened by chance, in bits: 20 means that a random block would be "repaired" this way once in a million.
 *
 * Every check codeword is eight bits of evidence. An erasure spends one, and an error spends one for its value and the choice of its position besides. What is left over is what vouches for the result. A repair at the limit of the code leaves nothing, which is why the decoder does not go there.
 */
export const certainty = (
  length: number,
  checks: number,
  erasures: number,
  errors: number
): number => {
  let bits = 8 * (checks - erasures - errors);
  for (let i = 0; i < errors; i++) {
    bits -= Math.log2((length - erasures - i) / (i + 1));
  }
  return bits;
};

/**
 * Repair a block, returning the corrected data codewords.
 *
 * `received` is data codewords followed by check codewords. The return is the data portion alone, since the check codewords have done their job by this point. `erasures` are indices into `received`, and `reserved` is as for {@link repairBlock}.
 */
export const decode = (
  received: readonly number[],
  errorCodewordCount: number,
  erasures: readonly number[] = [],
  reserved = 0
): number[] => {
  const dataLength = received.length - errorCodewordCount;
  if (dataLength <= 0) {
    throw new ReedSolomonError(`Block is shorter than its error correction`);
  }

  const block = Uint8Array.from(received);
  const known = [
    ...new Set(erasures.filter((i) => i >= 0 && i < received.length))
  ];
  if (repairBlock(block, errorCodewordCount, known, reserved) < 0) {
    throw new ReedSolomonError(`Damage exceeds what the block can repair`);
  }
  return [...block.subarray(0, dataLength)];
};

/**
 * The generator polynomial for `count` error-correction codewords.
 *
 * Exported because the tests need it: proving the decoder repairs damage means
 * being able to produce correctly-encoded blocks to damage.
 */
export const generatorPolynomial = (count: number): Polynomial => {
  let generator = new Polynomial([1]);
  for (let i = 0; i < count; i++) {
    generator = generator.multiply(new Polynomial([1, exp(i)]));
  }
  return generator;
};

/** Encode data codewords, appending `count` check codewords. */
export const encode = (data: readonly number[], count: number): number[] => {
  const generator = generatorPolynomial(count);
  const info = new Polynomial([...data]).multiplyMonomial(count, 1);
  const { remainder } = info.divide(generator);

  // The remainder can be shorter than `count` when its leading coefficients
  // are zero. Those zeroes are significant here and have to be restored.
  const check = remainder.coefficients;
  const padding = Math.max(0, count - check.length);
  return [
    ...data,
    ...Array.from<number>({ length: padding }).fill(0),
    ...check
  ];
};
