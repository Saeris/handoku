import { describe, expect, it } from "vite-plus/test";
import { invertGray } from "../binarize.js";

const VALUES = Array.from({ length: 256 }, (_, value) => value);
const NEGATIVE = VALUES.map((value) => 255 - value);

describe(`invertGray`, () => {
  it.each<[string, Uint8ClampedArray | Uint8Array]>([
    [`a Uint8ClampedArray`, Uint8ClampedArray.from(VALUES)],
    [`a Uint8Array`, Uint8Array.from(VALUES)],
    [`a Buffer`, Buffer.from(VALUES)]
  ])(
    `turns over every value there is in %s, and leaves the image it was given alone, which the caller goes on using`,
    (_, data) => {
      // WHY: every reader shares this, and a slice of a Buffer is the same memory and not a copy.
      const inverted = invertGray({
        data: data as Uint8ClampedArray,
        width: 16,
        height: 16
      });
      expect([...inverted.data]).toStrictEqual(NEGATIVE);
      expect([...data]).toStrictEqual(VALUES);
      expect(inverted).toMatchObject({ width: 16, height: 16 });
    }
  );
});
