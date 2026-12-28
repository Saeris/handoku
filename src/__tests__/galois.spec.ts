import { describe, expect, it } from "vite-plus/test";
import { PDF417_FIELD } from "../pdf417/field.js";
import { BinaryField, QR_FIELD } from "../qr/galois.js";

/** Every field a symbology this package reads is defined in, with its polynomial if it is a binary one. */
const FIELDS = [
  [`QR`, QR_FIELD, 256],
  [`Data Matrix`, new BinaryField(0x12d, 1), 256],
  [`Aztec mode message`, new BinaryField(0x13, 1), 16],
  [`Aztec, up to 2 layers`, new BinaryField(0x43, 1), 64],
  [`Aztec, up to 22 layers`, new BinaryField(0x409, 1), 1024],
  [`Aztec, up to 32 layers`, new BinaryField(0x1069, 1), 4096],
  [`PDF417`, PDF417_FIELD, 929]
] as const;

/**
 * These verify FIELD AXIOMS, not chosen examples.
 *
 * A wrong table here does not crash — it silently corrects errors into the
 * wrong bytes, and a symbol decodes to plausible garbage. Exhaustive checks over
 * all the elements are cheap and are the only way to be sure the generated
 * tables are the field the standard specifies. Pairs are exhaustive up to 256
 * elements and sampled above that, where there are millions.
 */
describe.each(FIELDS)(`the field of %s`, (_, field, size) => {
  /** Scales a stride written for 256 elements to this field. Odd, so that a sample is not all multiples of a power of two. */
  const every = (stride: number): number =>
    Math.floor((stride * size) / 256) | 1;

  it(`has the size its symbology's codewords need`, () => {
    // WHY: the size is read off the polynomial, and everything else here would hold just as well in a field of the wrong size.
    expect(field.size).toBe(size);
  });

  it(`makes subtraction undo addition`, () => {
    // WHY: in a binary field the two are the same, and in a prime one they are not. Reed-Solomon that mixes them up works for every symbology but PDF417.
    for (let a = 0; a < size; a += every(1)) {
      for (let b = 0; b < size; b += every(1)) {
        expect(field.subtract(field.add(a, b), b)).toBe(a);
      }
    }
  });

  it(`repeats an element as if adding it to itself`, () => {
    // WHY: in a binary field an even number of times makes nothing and an odd number the element. The size of an error is worked out with this, so a field that is wrong here finds every error and corrects none.
    for (let a = 0; a < size; a += every(5)) {
      let sum = 0;
      for (let count = 0; count < 20; count++) {
        expect(field.repeat(a, count)).toBe(sum);
        sum = field.add(sum, a);
      }
    }
  });

  it(`treats 1 as the multiplicative identity`, () => {
    for (let a = 0; a < size; a++) expect(field.multiply(a, 1)).toBe(a);
  });

  it(`annihilates with zero`, () => {
    // WHY: zero has no logarithm. A table lookup that forgot this would read
    // LOG[0] and return a plausible non-zero product.
    for (let a = 0; a < size; a++) expect(field.multiply(a, 0)).toBe(0);
  });

  it(`makes division undo multiplication`, () => {
    // WHY: every non-zero pair, 65k of them in a field of 256, and the property
    // that Reed-Solomon's syndrome evaluation depends on most directly.
    for (let a = 1; a < size; a += every(1)) {
      for (let b = 1; b < size; b += every(1)) {
        expect(field.divide(field.multiply(a, b), b)).toBe(a);
      }
    }
  });

  it(`gives every non-zero element an inverse`, () => {
    for (let a = 1; a < size; a++) {
      expect(field.multiply(a, field.inverse(a))).toBe(1);
    }
  });

  it(`is commutative and associative under multiplication`, () => {
    for (let a = 0; a < size; a += every(7)) {
      for (let b = 0; b < size; b += every(11)) {
        expect(field.multiply(a, b)).toBe(field.multiply(b, a));
        for (let c = 0; c < size; c += every(13)) {
          expect(field.multiply(field.multiply(a, b), c)).toBe(
            field.multiply(a, field.multiply(b, c))
          );
        }
      }
    }
  });

  it(`distributes multiplication over addition`, () => {
    // WHY: distributivity is what lets polynomial arithmetic work at all. It
    // is also the axiom most likely to survive a wrong polynomial,
    // so it is checked against the others rather than alone.
    for (let a = 0; a < size; a += every(5)) {
      for (let b = 0; b < size; b += every(9)) {
        for (let c = 0; c < size; c += every(17)) {
          expect(field.multiply(a, field.add(b, c))).toBe(
            field.add(field.multiply(a, b), field.multiply(a, c))
          );
        }
      }
    }
  });

  it(`cycles the generator through every non-zero element`, () => {
    // WHY: the generator must be primitive — it has to visit every non-zero
    // element before repeating. A non-primitive polynomial produces a shorter
    // cycle, which collapses the field and breaks error correction in ways
    // that only show up on specific data.
    const seen = new Set<number>();
    for (let i = 0; i < size - 1; i++) seen.add(field.exp(i));

    expect(seen.size).toBe(size - 1);
    expect(seen.has(0)).toBe(false);
    expect(field.exp(0)).toBe(1);
    expect(field.exp(size - 1)).toBe(1);
  });

  it(`shifts by a power as if multiplying by it`, () => {
    // WHY: the inner loops of Reed-Solomon shift rather than multiply, right up to the last power and starting from zero, and nothing in them checks the result.
    for (let power = 0; power < size - 1; power += every(1)) {
      for (let a = 0; a < size; a += every(3)) {
        expect(field.shift(a, power)).toBe(field.multiply(a, field.exp(power)));
      }
    }
    expect(field.shift(size - 1, size - 2)).toBe(
      field.multiply(size - 1, field.exp(size - 2))
    );
  });

  it(`refuses division and inversion by zero`, () => {
    // WHY: loudly, rather than returning 0 and corrupting a codeword. A silent
    // wrong answer here is indistinguishable from data that failed to correct.
    expect(() => field.divide(1, 0)).toThrow(/zero/iu);
    expect(() => field.inverse(0)).toThrow(/zero/iu);
  });
});
