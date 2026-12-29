/**
 * Reed-Solomon error correction.
 *
 * This is what makes a symbol readable when part of it is scratched, glared out,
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
 *
 * Everything here takes the {@link Field} the symbology is defined in, and assumes QR's when not told.
 */

import { QR_FIELD, type Field } from "./galois.js";
import { Polynomial } from "./polynomial.js";

/** Raised when a block is damaged beyond what its check codewords can repair. */
export class ReedSolomonError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReedSolomonError";
  }
}

/** Codewords as they were read. Fields of more than 256 elements need the wider array. */
type Block = Uint8Array | Uint16Array;

/** Evaluate a block at each of the points where an intact one is zero. All zero means nothing changed. */
export const syndromesOf = (
  block: Block,
  checks: number,
  field: Field
): Uint16Array | null => {
  const syndromes = new Uint16Array(checks);
  let damaged = 0;
  for (let i = 0; i < checks; i++) {
    const root = field.firstRoot + i;
    let value = 0;
    for (const codeword of block) {
      value = field.add(field.shift(value, root), codeword);
    }
    syndromes[i] = value;
    damaged |= value;
  }
  return damaged === 0 ? null : syndromes;
};

/** Evaluate a polynomial, lowest degree first, at a power of the field's generator. */
const evaluateAt = (
  coefficients: Uint16Array,
  power: number,
  field: Field
): number => {
  let value = 0;
  for (let i = coefficients.length - 1; i >= 0; i--) {
    value = field.add(field.shift(value, power), coefficients[i]);
  }
  return value;
};

/** Codewords worked through between two looks at the clock. */
const LOOK_EVERY = 64;

const never = (): boolean => false;

/**
 * Repair a block in place, given the positions of any codewords known to be bad.
 *
 * An **erasure** is damage whose position is known and whose value is not. It costs one check codeword to repair where an unknown error costs two, because the decoder does not have to find it.
 *
 * `reserved` check codewords are held back to catch damage that is past repair, so fewer errors and erasures are accepted.
 *
 * The time it takes grows with the square of `checks`: next to nothing for QR, and tens of milliseconds for the largest Aztec symbols. If `expired` turns true meanwhile, the block is given up as one that cannot be repaired.
 *
 * `syndromes` are those of the block, for a caller that tries it with one set of erasures after another.
 *
 * Returns how many errors it found beyond the erasures, or -1 when the block cannot be repaired, in which case the block is left as it was. A return of 0 or more means the block is now a valid codeword. It does not mean it is the one that was printed, and {@link certainty} says how far to trust that.
 */
export const repairBlock = (
  block: Block,
  checks: number,
  erasures: readonly number[] = [],
  reserved = 0,
  field: Field = QR_FIELD,
  expired: () => boolean = never,
  syndromes = syndromesOf(block, checks, field)
): number => {
  if (syndromes === null) return 0;
  const erased = erasures.length;
  if (erased > checks - reserved) return -1;

  // Berlekamp-Massey, started from the locator of the erasures. Coefficients are lowest degree first, unlike `Polynomial`.
  let locator = new Uint16Array(checks + 1);
  locator[0] = 1;
  for (const [i, index] of erasures.entries()) {
    if (i % LOOK_EVERY === 0 && expired()) return -1;
    const power = block.length - 1 - index;
    for (let j = checks; j > 0; j--) {
      locator[j] = field.subtract(
        locator[j],
        field.shift(locator[j - 1], power)
      );
    }
  }
  const correction = locator.slice();
  let length = erased;
  for (let step = erased; step < checks; step++) {
    if (step % LOOK_EVERY === 0 && expired()) return -1;
    let discrepancy = 0;
    for (let i = 0; i <= step; i++) {
      discrepancy = field.add(
        discrepancy,
        field.multiply(locator[i], syndromes[step - i])
      );
    }
    correction.copyWithin(1, 0, checks);
    correction[0] = 0;
    if (discrepancy === 0) continue;

    const next = locator.slice();
    for (let i = 0; i <= checks; i++) {
      next[i] = field.subtract(
        next[i],
        field.multiply(discrepancy, correction[i])
      );
    }
    if (2 * length <= step + erased) {
      length = step + 1 + erased - length;
      const scale = field.inverse(discrepancy);
      for (let i = 0; i <= checks; i++) {
        correction[i] = field.multiply(locator[i], scale);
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

  const evaluator = new Uint16Array(checks);
  for (let i = 0; i < checks; i++) {
    for (let j = 0; j <= i; j++) {
      evaluator[i] = field.add(
        evaluator[i],
        field.multiply(locator[j], syndromes[i - j])
      );
    }
  }
  const derivative = new Uint16Array(checks);
  for (let i = 0; i < checks; i++) {
    derivative[i] = field.repeat(locator[i + 1], i + 1);
  }

  // Chien search for the positions, and Forney's formula for how much to add to each one to undo its damage.
  const changes: Array<readonly [index: number, amount: number]> = [];
  for (let index = 0; index < block.length; index++) {
    if (index % LOOK_EVERY === 0 && expired()) return -1;
    const power = block.length - 1 - index;
    const back = (field.order - power) % field.order;
    if (evaluateAt(locator, back, field) !== 0) continue;

    const slope = evaluateAt(derivative, back, field);
    if (slope === 0) return -1;
    const rise = field.divide(evaluateAt(evaluator, back, field), slope);
    // Starting the roots at the first root rather than at zero multiplies every error by its position that many times over, which is undone here. `back` is that position's inverse.
    const scale = field.exp(power + back * field.firstRoot);
    changes.push([index, field.multiply(scale, rise)]);
  }
  if (changes.length !== degree) return -1;

  for (const [index, amount] of changes) {
    block[index] = field.add(block[index], amount);
  }
  if (syndromesOf(block, checks, field) === null) return errors;
  for (const [index, amount] of changes) {
    block[index] = field.subtract(block[index], amount);
  }
  return -1;
};

/**
 * How unlikely a repair is to have happened by chance, in bits: 20 means that a random block would be "repaired" this way once in a million.
 *
 * Every check codeword is eight bits of evidence, or as many as the field has. An erasure spends one, and an error spends one for its value and the choice of its position besides. What is left over is what vouches for the result. A repair at the limit of the code leaves nothing, which is why the decoder does not go there.
 */
export const certainty = (
  length: number,
  checks: number,
  erasures: number,
  errors: number,
  field: Field = QR_FIELD
): number => {
  let bits = Math.log2(field.size) * (checks - erasures - errors);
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
  reserved = 0,
  field: Field = QR_FIELD
): number[] => {
  const dataLength = received.length - errorCodewordCount;
  if (dataLength <= 0) {
    throw new ReedSolomonError(`Block is shorter than its error correction`);
  }

  const block =
    field.size > 256 ? Uint16Array.from(received) : Uint8Array.from(received);
  const known = [
    ...new Set(erasures.filter((i) => i >= 0 && i < received.length))
  ];
  if (repairBlock(block, errorCodewordCount, known, reserved, field) < 0) {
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
export const generatorPolynomial = (
  count: number,
  field: Field = QR_FIELD
): Polynomial => {
  let generator = new Polynomial([1], field);
  for (let i = 0; i < count; i++) {
    const root = field.exp(field.firstRoot + i);
    generator = generator.multiply(
      new Polynomial([1, field.subtract(0, root)], field)
    );
  }
  return generator;
};

/** Encode data codewords, appending `count` check codewords. */
export const encode = (
  data: readonly number[],
  count: number,
  field: Field = QR_FIELD
): number[] => {
  const generator = generatorPolynomial(count, field);
  const info = new Polynomial([...data], field).multiplyMonomial(count, 1);
  const { remainder } = info.divide(generator);

  // The remainder can be shorter than `count` when its leading coefficients
  // are zero. Those zeroes are significant here and have to be restored.
  const check = remainder.coefficients.map((c) => field.subtract(0, c));
  const padding = Math.max(0, count - check.length);
  return [
    ...data,
    ...Array.from<number>({ length: padding }).fill(0),
    ...check
  ];
};
