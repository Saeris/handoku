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
