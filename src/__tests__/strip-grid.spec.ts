import { describe, expect, it } from "vite-plus/test";
import { fitThrough, settle } from "../aztec/grid.js";
import { softModules } from "../qr/soft-modules.js";
import type { GrayImage } from "../types.js";
import { randoms } from "./helpers/linear.js";

/**
 * The parts that QR and Aztec share with rMQR were written for squares.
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

/** Settle a grid of these colours on the whole of an image, and count how often a pixel is read. */
const settled = (
  { data, width, height }: GrayImage,
  colours: Uint8Array,
  columns: number,
  points?: number
): { score: number; reads: number } => {
  let reads = 0;
  const watched = new Proxy(data, {
    get: (target, key) => {
      reads++;
      return Reflect.get(target, key) as unknown;
    }
  });
  const fit = fitThrough(
    columns,
    [
      { x: 0, y: 0 },
      { x: width, y: 0 },
      { x: width, y: height },
      { x: 0, y: height }
    ],
    undefined,
    colours.length / columns
  );
  if (fit === null) throw new Error(`No such grid`);
  const { score } = settle(
    { data: watched, width, height },
    fit,
    colours,
    140,
    [],
    -1,
    false,
    () => false,
    points
  );
  return { score, reads };
};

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

  /** An image of a pattern at 4 pixels a module with grain on it, and how well a grid goes with that before it is moved. */
  const image = ((): GrayImage => {
    const random = randoms(8);
    const [width, height] = [COLUMNS * 4, ROWS * 4];
    return {
      width,
      height,
      data: new Uint8ClampedArray(width * height).map((_, i) => {
        const x = Math.trunc((i % width) / 4);
        const y = Math.trunc(i / width / 4);
        return ((x + y) % 2 === 0 ? 60 : 200) + 50 * random();
      })
    };
  })();
  const known = Uint8Array.from({ length: COLUMNS * ROWS }, (_, i) =>
    // The far half says one thing and the near half another, so that each counts.
    i % COLUMNS < 13 ? 2 : (1 + i) % 2
  );
  it(`goes with a grid as well when it stands as when it lies, because the edge that is furthest down is what holds the grid there`, () => {
    const lying = settled(image, known, COLUMNS, 1e6);
    const standing = settled(
      {
        data: across(image.data, image.width),
        width: image.height,
        height: image.width
      },
      across(known, COLUMNS),
      ROWS,
      1e6
    );
    expect(standing.score).toBeCloseTo(lying.score, 4);
    expect(standing.reads).toBe(lying.reads);
  });

  it(`is judged by as few points as are asked for, because a strip is settled on dozens of times on the way to its far end`, () => {
    expect(settled(image, known, COLUMNS, 50).reads).toBeLessThan(
      settled(image, known, COLUMNS).reads / 5
    );
  });
});
