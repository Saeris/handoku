/**
 * Arithmetic over the finite fields that Reed-Solomon error correction is defined in.
 *
 * Every codeword of a symbol's error correction is a field element, and Reed-Solomon decoding is polynomial algebra over that field. Doing it with ordinary integer maths does not work: the field's rules are different, and the whole error-correcting property depends on them.
 *
 * Symbologies do not agree on the field. QR and Data Matrix both use 256 elements and still differ in the polynomial that defines multiplication, so a block of one is noise in the other. So a field is a value here, and everything built on it is handed one.
 */

/** What Reed-Solomon needs of a field. Everything above this is written with these operations alone, never with `^`, so that a prime field, where addition is not XOR and subtraction is not addition, only has to implement them. */
export interface Field {
  /** How many elements there are. */
  readonly size: number;
  /** How many of them are powers of the generator, which is all but zero. No block can be longer. */
  readonly order: number;
  /** The power of the generator that is the first root of the generator polynomial. A property of the code rather than of the field, kept here because a symbology that fixes one fixes the other. */
  readonly firstRoot: number;
  add: (a: number, b: number) => number;
  subtract: (a: number, b: number) => number;
  multiply: (a: number, b: number) => number;
  /** Divide two elements. `b` must be non-zero. */
  divide: (a: number, b: number) => number;
  /** The multiplicative inverse of `a`, which must be non-zero. */
  inverse: (a: number) => number;
  /** `a` added to itself until there are `count` of it, which differentiating a polynomial calls for. Not multiplication: `count` is an ordinary integer. */
  repeat: (a: number, count: number) => number;
  /** Raise the generator to a power, which must not be negative. */
  exp: (power: number) => number;
  /** Multiply by the generator raised to a power less than `order`: `multiply(a, exp(power))` without the lookup and the modulo, which is what the inner loops spend their time on. */
  shift: (a: number, power: number) => number;
}

/**
 * A field of 2^n elements, whose elements are n-bit numbers.
 *
 * Two rules are worth internalising before reading anything built on it:
 *
 * - **Addition is XOR.** There is no carry, so addition and subtraction are the same operation, and `a + a === 0` for every `a`.
 * - **Multiplication is addition of logarithms**, in a field where the logarithms happen to be exponents of a generator element.
 *
 * The tables are built rather than written out as literals: 512 entries of magic numbers cannot be reviewed, but eight lines that generate them can. They have the same element type whatever the size of the field, so that reading one symbology does not slow the lookups of another.
 */
export class BinaryField implements Field {
  readonly size: number;
  readonly order: number;
  readonly firstRoot: number;
  /** `#exp[i]` is the generator raised to `i`. Doubled so that two logarithms can be added without a modulo. */
  readonly #exp: Uint16Array;
  /** `#log[v]` is the exponent that produces `v`. `#log[0]` is meaningless and unused. */
  readonly #log: Uint16Array;

  /** `polynomial` is the field's defining polynomial, one bit per coefficient. Its highest bit is what sets the size. */
  constructor(polynomial: number, firstRoot: number) {
    this.size = 2 ** (31 - Math.clz32(polynomial));
    this.order = this.size - 1;
    this.firstRoot = firstRoot;
    this.#exp = new Uint16Array(this.order * 2);
    this.#log = new Uint16Array(this.size);

    let x = 1;
    for (let i = 0; i < this.order; i++) {
      this.#exp[i] = x;
      this.#exp[i + this.order] = x;
      this.#log[x] = i;
      // Multiply by the generator (2), reducing modulo the field polynomial whenever the result would not fit.
      x <<= 1;
      if (x >= this.size) x ^= polynomial;
    }
  }

  add(a: number, b: number): number {
    return a ^ b;
  }

  subtract(a: number, b: number): number {
    return a ^ b;
  }

  multiply(a: number, b: number): number {
    // Zero has no logarithm, so it is handled before the table lookup rather than producing a wrong answer from `#log[0]`.
    return a === 0 || b === 0 ? 0 : this.#exp[this.#log[a] + this.#log[b]];
  }

  divide(a: number, b: number): number {
    if (b === 0) throw new Error(`Division by zero in GF(${this.size})`);
    if (a === 0) return 0;
    // Adding the order keeps the index non-negative, and the doubled table makes that safe without a modulo.
    return this.#exp[this.#log[a] + this.order - this.#log[b]];
  }

  inverse(a: number): number {
    if (a === 0) throw new Error(`Zero has no inverse in GF(${this.size})`);
    return this.#exp[this.order - this.#log[a]];
  }

  repeat(a: number, count: number): number {
    // Pairs cancel.
    return count % 2 === 0 ? 0 : a;
  }

  exp(power: number): number {
    return this.#exp[power % this.order];
  }

  shift(a: number, power: number): number {
    return a === 0 ? 0 : this.#exp[this.#log[a] + power];
  }
}

/**
 * QR's field: x^8 + x^4 + x^3 + x^2 + 1, with roots from the zeroth power.
 *
 * Fixed by ISO/IEC 18004 §7.5.2 — not a tunable. A different primitive polynomial gives a different (valid, but incompatible) field, and every codeword would decode to noise.
 */
export const QR_FIELD: Field = new BinaryField(0x11d, 0);
