/**
 * Finding the solid half of the finder pattern: two straight dark edges that meet.
 *
 * The convex hull of the shape holding them keeps both edges whole whatever the data does, because the symbol lies between them and everything else is inside. The hull has other long edges, across the open side, and those are told apart by looking just inside: a leg is dark from end to end.
 */

import type { BitMatrix, Point } from "../types.js";

/** Two legs that may be the solid edges of a symbol, as their outer edges. */
export interface Legs {
  readonly corner: Point;
  /** The far ends, clockwise from the corner as seen in the image: in a symbol that is not mirrored, up the left edge and then along the bottom. */
  readonly first: Point;
  readonly second: Point;
  /** The thickness of a leg, which is one module as far as the ink went. */
  readonly module: number;
}

/** Hull edges to pair up. A symbol has at most five that are long. */
const MAX_EDGES = 7;
/** Shortest leg against the longest, as a square of the narrowest rectangle (8x144) lying flat. */
const MIN_RATIO = 1 / 24;
/** How much of a leg has to be dark. */
const MIN_SOLID = 0.8;
/** Sines between two legs: a right angle seen from the side. */
const MIN_SINE = 0.5;
/** The fewest and the most modules along a leg, allowing for a thickness that is off by a third. */
const MIN_MODULES = 5.5;
const MAX_MODULES = 200;

const distance = (a: Point, b: Point): number =>
  Math.hypot(b.x - a.x, b.y - a.y);

/** Drop the vertices that hardly bend a polygon, the least important first. */
const simplify = (hull: readonly Point[], tolerance: number): Point[] => {
  const points = hull.slice();
  const bend = (i: number): number => {
    const before = points[(i + points.length - 1) % points.length];
    const after = points[(i + 1) % points.length];
    const span = distance(before, after);
    const area = Math.abs(
      (after.x - before.x) * (points[i].y - before.y) -
        (after.y - before.y) * (points[i].x - before.x)
    );
    return span === 0 ? 0 : area / span;
  };
  while (points.length > 3) {
    let least = Infinity;
    let at = 0;
    for (let i = 0; i < points.length; i++) {
      const size = bend(i);
      if (size < least) {
        least = size;
        at = i;
      }
    }
    if (least > tolerance) break;
    points.splice(at, 1);
  }
  return points;
};

interface Edge {
  readonly from: Point;
  readonly to: Point;
  readonly length: number;
}

/** Where the lines through two edges cross. */
const crossing = (a: Edge, b: Edge): Point | null => {
  const ax = a.to.x - a.from.x;
  const ay = a.to.y - a.from.y;
  const bx = b.to.x - b.from.x;
  const by = b.to.y - b.from.y;
  const cross = ax * by - ay * bx;
  if (Math.abs(cross) < MIN_SINE * a.length * b.length) return null;
  const t = ((b.from.x - a.from.x) * by - (b.from.y - a.from.y) * bx) / cross;
  return { x: a.from.x + t * ax, y: a.from.y + t * ay };
};

const STEPS = 48;

/**
 * How thick the dark band along the inside of a leg is, or 0 if there is no unbroken one.
 *
 * Data against the leg makes it look thicker in places, never thinner, so a low quantile is the leg itself.
 */
const thickness = (
  { bits, width, height }: BitMatrix,
  from: Point,
  to: Point,
  /** Unit vector into the symbol. */
  inward: Point
): number => {
  const longest = distance(from, to) / MIN_MODULES;
  const depths: number[] = [];
  let solid = 0;
  for (let i = 0; i < STEPS; i++) {
    const t = (i + 0.5) / STEPS;
    const x = from.x + t * (to.x - from.x);
    const y = from.y + t * (to.y - from.y);
    let entered = -1;
    let depth = 0;
    // The first pixels may miss, where the edge is ragged or the hull leaves it by a little.
    for (let d = 0.5; d < longest + 2; d += 0.5) {
      const px = Math.floor(x + d * inward.x);
      const py = Math.floor(y + d * inward.y);
      const isDark =
        px >= 0 &&
        py >= 0 &&
        px < width &&
        py < height &&
        bits[py * width + px] === 1;
      if (isDark) {
        if (entered < 0) entered = d;
        depth = d;
      } else if (entered >= 0 || d > 2 + longest / 4) {
        break;
      }
    }
    if (entered < 0) continue;
    solid++;
    depths.push(depth - entered + 0.5);
  }
  if (solid < MIN_SOLID * STEPS) return 0;
  depths.sort((a, b) => a - b);
  return depths[Math.floor(depths.length * 0.2)];
};

/** The pairs of legs on one hull, the longest first. */
export const findLegs = (
  matrix: BitMatrix,
  hull: readonly Point[],
  least: number
): Legs[] => {
  let reach = 0;
  for (const point of hull) reach = Math.max(reach, distance(hull[0], point));
  const points = simplify(hull, Math.max(1, reach * 0.018));
  const edges = points
    .map((from, i): Edge => {
      const to = points[(i + 1) % points.length];
      return { from, to, length: distance(from, to) };
    })
    .toSorted((a, b) => b.length - a.length)
    .slice(0, MAX_EDGES)
    .filter(({ length }) => length >= least);

  const solid = new Map<Edge, number>();
  const thicknessOf = (edge: Edge): number => {
    const known = solid.get(edge);
    if (known !== undefined) return known;
    // The hull runs clockwise, so its inside is on the right.
    const inward = {
      x: -(edge.to.y - edge.from.y) / edge.length,
      y: (edge.to.x - edge.from.x) / edge.length
    };
    const found = thickness(matrix, edge.from, edge.to, inward);
    solid.set(edge, found);
    return found;
  };

  const legs: Array<Legs & { readonly length: number }> = [];
  for (const [i, a] of edges.entries()) {
    for (const b of edges.slice(i + 1)) {
      if (b.length < a.length * MIN_RATIO) break;
      // Along the hull, the leg that arrives at the corner and then the one that leaves it.
      for (const [arriving, leaving] of [
        [a, b],
        [b, a]
      ]) {
        const corner = crossing(arriving, leaving);
        if (corner === null) continue;
        const slack = 0.15 * Math.min(arriving.length, leaving.length) + 1;
        if (
          distance(corner, arriving.to) > slack ||
          distance(corner, leaving.from) > slack
        ) {
          continue;
        }
        const along = thicknessOf(arriving);
        const across = thicknessOf(leaving);
        if (along === 0 || across === 0) continue;
        const module = Math.min(along, across);
        const shortest = Math.min(arriving.length, leaving.length);
        const longest = Math.max(arriving.length, leaving.length);
        if (shortest < MIN_MODULES * module) continue;
        if (longest > MAX_MODULES * module) continue;
        // The hull goes clockwise and so arrives along the bottom, running left, and leaves up the left edge.
        legs.push({
          corner,
          first: leaving.to,
          second: arriving.from,
          module,
          length: shortest + longest
        });
      }
    }
  }
  return legs.toSorted((a, b) => b.length - a.length);
};
