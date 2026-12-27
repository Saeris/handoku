/**
 * The outlines of the dark shapes in a thresholded image.
 *
 * The solid finder of a Data Matrix is one connected shape, with whatever data touches it, and its two outer edges are on that shape's outline however the symbol is turned.
 */

import type { BitMatrix, Point } from "../types.js";

/** The eight neighbours, clockwise as seen in the image, starting from the right. */
const DX = [1, 1, 0, -1, -1, -1, 0, 1];
const DY = [0, 1, 1, 1, 0, -1, -1, -1];
const LEFT = 4;

/** The leftmost and rightmost pixel of a shape on each row it reaches, which is all its convex hull depends on. */
interface Extent {
  readonly top: number;
  readonly lefts: readonly number[];
  readonly rights: readonly number[];
}

/** A dark shape, by its outside. */
export interface Shape {
  /** Clockwise as seen in the image, through the corners of its pixels. */
  readonly hull: readonly Point[];
  /** The column and row of every pixel along the outside in order, clockwise: `x, y, x, y`. Numbers and not points, because a large image can have millions. */
  readonly outline: Int32Array;
}

/** Turn direction from `a` over `b` to `c`: positive is clockwise as seen in the image. */
const turn = (a: Point, b: Point, c: Point): number =>
  (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);

/** The points that a string pulled tight round the outside would touch. */
const chain = (points: readonly Point[]): Point[] => {
  const kept: Point[] = [];
  for (const point of points) {
    for (;;) {
      const [before, last] = kept.slice(-2);
      if (kept.length < 2 || turn(before, last, point) > 0) break;
      kept.pop();
    }
    kept.push(point);
  }
  return kept;
};

/** The convex hull of a shape, clockwise as seen in the image, through the corners of its pixels and not their centres. */
const hullOf = ({ top, lefts, rights }: Extent): Point[] => {
  const right: Point[] = [];
  const left: Point[] = [];
  for (const [i, x] of rights.entries()) {
    right.push({ x: x + 1, y: top + i }, { x: x + 1, y: top + i + 1 });
  }
  for (const [i, x] of lefts.entries()) {
    left.push({ x, y: top + i }, { x, y: top + i + 1 });
  }
  return [...chain(right), ...chain(left.toReversed())];
};

/** Pixels of an outline to follow between looks at the clock. A comb of fine lines has one outline as long as all of its teeth. */
const PIXELS_PER_LOOK = 4096;

/**
 * Follow the outline that `start` is on. Returns `null` for the outline of a hole, and for a shape smaller than `least` pixels both ways, and `undefined` if time runs out.
 *
 * `start` is a dark pixel with a light one to its left.
 */
const follow = (
  { bits, width, height }: BitMatrix,
  seen: Uint8Array,
  start: number,
  least: number,
  expired: () => boolean
): Shape | null | undefined => {
  const x0 = start % width;
  const y0 = (start - x0) / width;
  const isDark = (x: number, y: number): boolean =>
    x >= 0 && y >= 0 && x < width && y < height && bits[y * width + x] === 1;

  let x = x0;
  let y = y0;
  /** The direction the last light neighbour lay in. */
  let from = LEFT;
  let first = -1;
  let area = 0;
  let top = y0;
  let bottom = y0;
  let leftmost = x0;
  let rightmost = x0;
  const path: number[] = [];

  for (;;) {
    const at = y * width + x;
    seen[at] = 1;
    path.push(at);
    if (path.length % PIXELS_PER_LOOK === 0 && expired()) {
      return undefined;
    }
    let next = -1;
    for (let i = 1; i <= 8; i++) {
      const direction = (from + i) & 7;
      if (isDark(x + DX[direction], y + DY[direction])) {
        next = direction;
        break;
      }
    }
    if (next < 0) break;
    if (at === start && path.length > 1 && next === first) break;
    if (first < 0) first = next;

    const nx = x + DX[next];
    const ny = y + DY[next];
    area += x * ny - nx * y;
    x = nx;
    y = ny;
    // The neighbour before the one stepped to was light, and this is where it lies as seen from there.
    from = (next + ((next & 1) === 0 ? 6 : 5)) & 7;
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
    leftmost = Math.min(leftmost, x);
    rightmost = Math.max(rightmost, x);
  }

  if (area < 0) return null;
  if (Math.max(rightmost - leftmost, bottom - top) < least) return null;

  const rows = bottom - top + 1;
  const lefts = Array.from({ length: rows }, () => width);
  const rights = Array.from({ length: rows }, () => -1);
  const outline = new Int32Array(2 * path.length);
  for (const [i, at] of path.entries()) {
    const px = at % width;
    const py = (at - px) / width;
    lefts[py - top] = Math.min(lefts[py - top], px);
    rights[py - top] = Math.max(rights[py - top], px);
    outline[2 * i] = px;
    outline[2 * i + 1] = py;
  }
  return {
    hull: hullOf({ top, lefts, rights }),
    outline
  };
};

/** Every dark shape at least `least` pixels long. */
export const findShapes = (
  matrix: BitMatrix,
  least: number,
  expired: () => boolean
): Shape[] => {
  const { bits, width, height } = matrix;
  const seen = new Uint8Array(bits.length);
  const shapes: Shape[] = [];
  for (let y = 0; y < height; y++) {
    if ((y & 31) === 0 && expired()) return shapes;
    const row = y * width;
    let before = 0;
    for (let at = row; at < row + width; at++) {
      const bit = bits[at];
      if (bit === 1 && before === 0 && seen[at] === 0) {
        const shape = follow(matrix, seen, at, least, expired);
        if (shape === undefined) return shapes;
        if (shape !== null) shapes.push(shape);
      }
      before = bit;
    }
  }
  return shapes;
};
