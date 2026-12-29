import { describe, expect, it } from "vite-plus/test";
import { softModules } from "../qr/soft-modules.js";
import { randoms } from "./helpers/linear.js";

/**
 * The part that the readers of square symbols share with rMQR was written for squares.
 *
 * One that stops at the width when it should stop at the height does nothing wrong in a square, and in a strip it goes about half blind.
 */

/** The same values with rows for columns. */
const across = <T extends Float32Array | Uint8Array | Uint8ClampedArray>(
  values: T,
  columns: number
): T => {
  const rows = values.length / columns;
  return values.map((_, i) => {
    const x = i % rows;
    const y = Math.trunc(i / rows);
    return values[x * columns + y];
  }) as T;
};

const COLUMNS = 27;
const ROWS = 11;

describe(`what is worked out for a strip`, () => {
  it(`is as dark in its last rows as in its last columns, because every module is judged by what is on all sides of it`, () => {
    const random = randoms(5);
    const grays = new Float32Array(COLUMNS * ROWS).map(() => 255 * random());
    const lying = softModules(grays, COLUMNS, ROWS);
    const standing = softModules(across(grays, COLUMNS), ROWS, COLUMNS);
    for (const [i, value] of across(lying, COLUMNS).entries()) {
      expect(standing[i]).toBeCloseTo(value, 4);
    }
  });
});
