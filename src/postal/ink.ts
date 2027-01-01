/**
 * Which pixels are ink, for bars that are a few pixels wide.
 *
 * The shared threshold goes by averages over many blocks, which are mostly paper, and so calls the blurred paper between two bars ink. Here a pixel is compared with a small square round it, which is about half bars and half paper inside a symbol. The pixel itself is an average of three by three, which takes out most of the grain.
 */

import type { BitMatrix, GrayImage } from "../types.js";

/** Half the side of the square that stands for a pixel. */
const NEAR = 1;
const NEAR_COUNT = (2 * NEAR + 1) ** 2;

const ROWS_A_LOOK = 64;

/** What to take for ink. */
export interface Threshold {
  /** Half the side of the square that a pixel is compared with. */
  readonly around: number;
  /** Grey levels that ink has to be darker by. Flat paper would be half ink otherwise. */
  readonly darker: number;
}

/**
 * Tell ink from paper. `invert` looks for light ink on something dark.
 *
 * Returns `null` once `expired` says that time is up, which is looked at every few rows.
 */
export const findInk = (
  { data, width, height }: GrayImage,
  { around: reach, darker: least }: Threshold,
  invert: boolean,
  expired: () => boolean
): BitMatrix | null => {
  const count = (2 * reach + 1) ** 2;
  const bits = new Uint8Array(width * height);
  // Sums down each column over the rows that the two squares cover, which move on by a row at a time. Past an edge, the pixels at the edge go on.
  const near = new Int32Array(width);
  const around = new Int32Array(width);
  const add = (sums: Int32Array, row: number, sign: number): void => {
    const from = Math.min(height - 1, Math.max(0, row)) * width;
    for (let x = 0; x < width; x++) sums[x] += sign * data[from + x];
  };
  for (let y = -reach - 1; y < reach; y++) add(around, y, 1);
  for (let y = -NEAR - 1; y < NEAR; y++) add(near, y, 1);

  const sign = invert ? -1 : 1;
  const enough = least * NEAR_COUNT * count;
  const last = width - 1;
  for (let y = 0; y < height; y++) {
    if (y % ROWS_A_LOOK === 0 && expired()) return null;
    add(around, y + reach, 1);
    add(around, y - reach - 1, -1);
    add(near, y + NEAR, 1);
    add(near, y - NEAR - 1, -1);
    let ofNear = 0;
    let ofAround = 0;
    for (let x = -NEAR - 1; x < NEAR; x++) {
      ofNear += near[Math.min(last, Math.max(0, x))];
    }
    for (let x = -reach - 1; x < reach; x++) {
      ofAround += around[Math.min(last, Math.max(0, x))];
    }
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const isInside = x > reach && x + reach < width;
      if (isInside) {
        ofNear += near[x + NEAR] - near[x - NEAR - 1];
        ofAround += around[x + reach] - around[x - reach - 1];
      } else {
        ofNear +=
          near[Math.min(last, x + NEAR)] - near[Math.max(0, x - NEAR - 1)];
        ofAround +=
          around[Math.min(last, x + reach)] -
          around[Math.max(0, x - reach - 1)];
      }
      const darker = ofAround * NEAR_COUNT - ofNear * count;
      if (sign * darker > enough) bits[row + x] = 1;
    }
  }
  return { bits, width, height };
};
