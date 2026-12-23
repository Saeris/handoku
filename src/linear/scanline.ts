/**
 * Reading one horizontal line of an already binarized image.
 *
 * For a caller that did its own thresholding and wants a single row of an EAN/UPC symbol. The decoders do not come through here: they turn grey pixels into widths directly, in `rows.ts`.
 */

import type { BitMatrix } from "../types.js";
import { createRowBuffer, reverseRow, rowOfBits } from "./rows.js";
import {
  EAN_UPC_RUNS,
  readEanUpc,
  type LinearMatch
} from "./symbologies/ean-upc.js";

export type { LinearMatch } from "./symbologies/ean-upc.js";

/** A run of one colour, in pixels. */
interface Run {
  readonly dark: boolean;
  readonly length: number;
  /** Where the run starts, so a match can be located in the image. */
  readonly start: number;
}

/** Split a row into runs of constant colour, the ones touching the edges included. */
export const runsInRow = (matrix: BitMatrix, y: number): Run[] => {
  const { width, bits } = matrix;
  const { count, widths, edges } = rowOfBits(bits, y * width, width);
  const runs: Run[] = [];
  for (let i = 0; i < count; i++) {
    if (widths[i] === 0) continue;
    runs.push({ dark: i % 2 === 1, length: widths[i], start: edges[i] });
  }
  return runs;
};

/**
 * Find an EAN/UPC symbol anywhere along one row.
 *
 * Both directions are attempted. The R alphabet is the complement of L and G is R reversed, so a barcode scanned right-to-left produces a valid-looking run sequence — reading the row backwards is how an upside-down label reads without the caller rotating the image.
 */
export const decodeRow = (
  matrix: BitMatrix,
  y: number,
  tolerance?: number
): LinearMatch | null => {
  const { width, bits } = matrix;
  const row = rowOfBits(bits, y * width, width);
  if (row.count < EAN_UPC_RUNS) return null;

  const forward = readEanUpc(row, { tolerance });
  const backward = readEanUpc(reverseRow(row, createRowBuffer(width)), {
    tolerance
  });
  if (backward === null) return forward;
  if (forward !== null && forward.error <= backward.error) return forward;
  // Reported where it sits in the image, not where it sat in the reversed row.
  return {
    ...backward,
    start: width - backward.end,
    end: width - backward.start
  };
};
