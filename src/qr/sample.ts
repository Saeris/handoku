/** Fitting a projective transform to measured points. */

import type { Point } from "../types.js";

/**
 * A projective (homography) transform between two quadrilaterals.
 *
 * Affine is not enough. An affine transform preserves parallel lines, and
 * perspective does not — the far edge of a tilted square is genuinely shorter
 * than the near one. Only a projective transform models that, which is why
 * this carries the two extra terms an affine matrix lacks.
 */
export interface Transform {
  readonly a11: number;
  readonly a12: number;
  readonly a13: number;
  readonly a21: number;
  readonly a22: number;
  readonly a23: number;
  readonly a31: number;
  readonly a32: number;
  readonly a33: number;
}

/**
 * Fit a transform to four or more correspondences by least squares.
 *
 * Solved by the Direct Linear Transform: each correspondence contributes two rows, and the resulting system is reduced through its normal equations. Eight unknowns makes that an 8x8 solve, which is small enough that the numerical cost of normal equations does not matter and their simplicity does.
 *
 * Returns `null` when the system is singular, as it is when the points are collinear.
 */
export const fitTransform = (
  correspondences: ReadonlyArray<{
    /** Position in the symbol, in units of its side. */
    readonly source: Point;
    /** Where that lands in the image. */
    readonly target: Point;
  }>
): Transform | null => {
  if (correspondences.length < 4) return null;

  // Normal equations: an 8x8 system with a right-hand column.
  const normal = Array.from({ length: 8 }, () => new Float64Array(9));

  const accumulate = (row: readonly number[]): void => {
    for (let i = 0; i < 8; i++) {
      for (let j = 0; j < 8; j++) normal[i][j] += row[i] * row[j];
      normal[i][8] += row[i] * row[8];
    }
  };

  for (const { source, target } of correspondences) {
    accumulate([
      source.x,
      source.y,
      1,
      0,
      0,
      0,
      -source.x * target.x,
      -source.y * target.x,
      target.x
    ]);
    accumulate([
      0,
      0,
      0,
      source.x,
      source.y,
      1,
      -source.x * target.y,
      -source.y * target.y,
      target.y
    ]);
  }

  // Gauss-Jordan with partial pivoting.
  for (let column = 0; column < 8; column++) {
    let pivot = column;
    for (let row = column + 1; row < 8; row++) {
      if (Math.abs(normal[row][column]) > Math.abs(normal[pivot][column])) {
        pivot = row;
      }
    }
    if (Math.abs(normal[pivot][column]) < 1e-12) return null;

    const swap = normal[column];
    normal[column] = normal[pivot];
    normal[pivot] = swap;

    for (let row = 0; row < 8; row++) {
      if (row === column) continue;
      const factor = normal[row][column] / normal[column][column];
      for (let j = column; j < 9; j++) {
        normal[row][j] -= factor * normal[column][j];
      }
    }
  }

  const h = Array.from({ length: 8 }, (_, i) => normal[i][8] / normal[i][i]);
  if (h.some((value) => !Number.isFinite(value))) return null;

  // Transposed relative to the textbook layout:
  // x' = (a11*x + a21*y + a31) / (a13*x + a23*y + a33).
  return {
    a11: h[0],
    a21: h[1],
    a31: h[2],
    a12: h[3],
    a22: h[4],
    a32: h[5],
    a13: h[6],
    a23: h[7],
    a33: 1
  };
};
