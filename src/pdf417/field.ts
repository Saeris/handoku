/**
 * The field PDF417's error correction is defined in: the whole numbers below 929, which is prime.
 *
 * A codeword has 929 values and not a power of two, so nothing here is XOR. Adding wraps round, and subtracting is not the same as adding. The steps of Reed-Solomon do not change (see `qr/reed-solomon.ts`), only what they are made of.
 */

import type { Field } from "../qr/galois.js";

/** How many values a codeword has. */
export const CODEWORDS = 929;

/** What each value is the power of. Public descriptions give 3, and both encoders the tests use agree. */
const GENERATOR = 3;

class PrimeField implements Field {
  readonly size = CODEWORDS;
  readonly order = CODEWORDS - 1;
  readonly firstRoot = 1;
  /** `#exp[i]` is the generator raised to `i`. */
  readonly #exp = new Uint16Array(this.order);
  /** `#inverse[v]` times `v` is 1. The entry for 0 is meaningless and unused. */
  readonly #inverse = new Uint16Array(this.size);

  constructor() {
    let x = 1;
    for (let i = 0; i < this.order; i++) {
      this.#exp[i] = x;
      x = (x * GENERATOR) % this.size;
    }
    for (let i = 0; i < this.order; i++) {
      this.#inverse[this.#exp[i]] = this.#exp[(this.order - i) % this.order];
    }
  }

  add(a: number, b: number): number {
    const sum = a + b;
    return sum < this.size ? sum : sum - this.size;
  }

  subtract(a: number, b: number): number {
    return a < b ? a + this.size - b : a - b;
  }

  multiply(a: number, b: number): number {
    return (a * b) % this.size;
  }

  divide(a: number, b: number): number {
    return this.multiply(a, this.inverse(b));
  }

  inverse(a: number): number {
    if (a === 0) throw new Error(`Zero has no inverse in GF(${this.size})`);
    return this.#inverse[a];
  }

  repeat(a: number, count: number): number {
    return (a * count) % this.size;
  }

  exp(power: number): number {
    return this.#exp[power % this.order];
  }

  shift(a: number, power: number): number {
    return (a * this.#exp[power]) % this.size;
  }
}

/** PDF417's field, with roots from the first power of 3. */
export const PDF417_FIELD: Field = /* @__PURE__ */ new PrimeField();
