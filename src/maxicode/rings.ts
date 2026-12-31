/**
 * Following the rings of a bullseye all the way round, which says how the symbol lies in the image but for which way it is turned.
 *
 * Circles that share a middle do not look as if they did when they are seen at a slant, and how far apart their middles seem gives away the perspective. So the rings alone place a grid well enough to start from.
 */

import { solve } from "../datamatrix/sharpen.js";
import type { Transform } from "../qr/sample.js";
import type { BitMatrix, Point } from "../types.js";
import { OUTER_RADIUS, RINGS } from "./layout.js";

/** Directions to look in from the middle. */
const RAYS = 64;
/** How far the middle of a ring may be from halfway between those of the ones next to it, as a share of the distance between those two. Whatever covers a part of the rings leaves them uneven there. */
const MAX_UNEVEN = 0.15;
/** The widest that a ring may seem compared with how wide it is across the row and column it was found on. */
const MAX_STRETCH = 2.5;
/** Rounds of fitting, each leaving out what the last found too far off. */
const ROUNDS = 3;
/** How far a point may be from its ring, in modules, in each round but the first. */
const MAX_OFF = [Infinity, 0.5, 0.25];
/** The least points to fit to, of 5 to a direction. */
const MIN_POINTS = 120;

/** Unknowns of the fit: three for the shape, two for the middle, one for the size, and two for the perspective. */
const UNKNOWNS = 8;

/** A point in the middle of a ring, how far that is from the middle of them all, and which ring it is, from the inside. */
interface Sighting extends Point {
  readonly distance: number;
  readonly ring: number;
}

/**
 * Points in the middle of a ring, dark or light, relative to the middle of them all and in modules.
 *
 * The middle, halfway between its edges, because ink that has spread and light that has bled move the two in opposite directions.
 */
const sightings = (
  { bits, width, height }: BitMatrix,
  { x: cx, y: cy }: Point,
  module: number
): Sighting[] => {
  const found: Sighting[] = [];
  const longest = 2 * MAX_STRETCH * OUTER_RADIUS * module;
  for (let ray = 0; ray < RAYS; ray++) {
    const angle = (2 * Math.PI * ray) / RAYS;
    const dx = Math.cos(angle) / 2;
    const dy = Math.sin(angle) / 2;
    let colour = 0;
    let ring = -1;
    let last = 0;
    const first = found.length;
    for (let step = 1; step < longest && ring < RINGS; step++) {
      const x = cx + step * dx;
      const y = cy + step * dy;
      if (!(x >= 0 && y >= 0 && x < width && y < height)) break;
      const here = bits[Math.trunc(y) * width + Math.trunc(x)];
      if (here === colour) continue;
      colour = here;
      if (ring >= 0) {
        const middle = (last + step - 1) / 2 / module;
        found.push({
          x: middle * dx,
          y: middle * dy,
          distance: middle / 2,
          ring
        });
      }
      last = step;
      ring++;
    }
    // The outermost says little, because it runs into the modules next to it wherever ink has spread.
    const middles = found.slice(first, first + RINGS - 1);
    const isEven =
      middles.length === RINGS - 1 &&
      [1, 2].every((i) => {
        const [before, own, after] = middles
          .slice(i - 1, i + 2)
          .map(({ distance }) => distance);
        return (
          Math.abs(2 * own - before - after) <=
          2 * MAX_UNEVEN * (after - before)
        );
      });
    if (!isEven) found.length = first;
  }
  return found;
};

/** How far each ring is from the middle, in modules, going by how far the innermost is out compared with the last but one, which is the same from every side. */
const radiiOf = (points: readonly Sighting[]): number[] => {
  const ratios: number[] = [];
  let first = 0;
  for (const { distance, ring } of points) {
    if (ring === 0) first = distance;
    if (ring === RINGS - 2) ratios.push(first / distance);
  }
  ratios.sort((a, b) => a - b);
  const ratio = ratios[ratios.length >> 1] ?? 0;
  // With rings of width w and an outer radius of r, that is r - 9w/2 to r - 3w/2.
  const width = (OUTER_RADIUS * (1 - ratio)) / (4.5 - 1.5 * ratio);
  return Array.from(
    { length: RINGS },
    (_, ring) => OUTER_RADIUS - (RINGS - ring - 0.5) * width
  );
};

/** Rings that have been followed. */
export interface Rings {
  /** From the symbol to the image, but for which way it is turned. */
  readonly grid: Transform;
  /** How far each ring is from the middle, in modules. The first is dark, and every other one. */
  readonly radii: readonly number[];
}

/** The transform from the symbol to the image that puts the rings where they are, however the symbol is turned. `null` if they are not rings. */
export const followRings = (
  matrix: BitMatrix,
  middle: Point,
  module: number
): Rings | null => {
  const points = sightings(matrix, middle, module);
  const radii = radiiOf(points);
  let answer: Float64Array | null = null;

  // A point p of the image is on a ring of radius r if |A(p - c)| = r(1 + g·p). Squared, and without the square of g, which is small, that is linear in what is not known.
  const termsOf = ({ x, y, ring }: Sighting): number[] => {
    const square = radii[ring] ** 2;
    return [x * x, 2 * x * y, y * y, x, y, 1, -2 * square * x, -2 * square * y];
  };
  for (let round = 0; round < ROUNDS; round++) {
    const system = Array.from(
      { length: UNKNOWNS },
      () => new Float64Array(UNKNOWNS + 1)
    );
    let count = 0;
    for (const point of points) {
      // The outermost ring runs into the modules next to it wherever ink has spread, so it has no say until those places can be told.
      if (answer === null && point.ring === RINGS - 1) continue;
      const radius = radii[point.ring];
      const terms = termsOf(point);
      if (answer !== null) {
        let value = -radius * radius;
        for (let i = 0; i < UNKNOWNS; i++) value += terms[i] * answer[i];
        // From a difference of squares to one of radii.
        const off = Math.abs(value) / (2 * radius);
        if (!(off <= MAX_OFF[round])) continue;
      }
      count++;
      const weight = 1 / (radius * radius);
      for (let a = 0; a < UNKNOWNS; a++) {
        for (let b = 0; b < UNKNOWNS; b++) {
          system[a][b] += weight * terms[a] * terms[b];
        }
        system[a][UNKNOWNS] += weight * terms[a] * radius * radius;
      }
    }
    if (count < MIN_POINTS) return null;
    answer = solve(system);
    if (answer === null) return null;
  }
  if (answer === null) return null;

  const [xx, xy, yy, bx, by, , gx, gy] = answer;
  const area = xx * yy - xy * xy;
  if (!(xx > 0 && area > 0)) return null;

  const cx = (xy * by - yy * bx) / (2 * area);
  const cy = (xy * bx - xx * by) / (2 * area);
  // The matrix whose square is the shape, and its inverse: from the symbol to the image.
  const a = Math.sqrt(xx);
  const b = xy / a;
  const d = Math.sqrt(area / xx);
  const m11 = 1 / a;
  const m12 = -b / (a * d);
  const m22 = 1 / d;
  // The same perspective, seen from the symbol.
  const hx = -m11 * gx;
  const hy = -(m12 * gx + m22 * gy);
  const near = 1 + gx * cx + gy * cy;
  const x0 = middle.x + cx * module;
  const y0 = middle.y + cy * module;
  const grid = {
    a11: near * m11 * module + x0 * hx,
    a12: y0 * hx,
    a13: hx,
    a21: near * m12 * module + x0 * hy,
    a22: near * m22 * module + y0 * hy,
    a23: hy,
    a31: x0,
    a32: y0,
    a33: 1
  };
  return { grid, radii };
};
