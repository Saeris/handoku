/**
 * Finding the solid half of the finder pattern: two straight dark edges that meet.
 *
 * The convex hull of the shape holding them keeps both edges whole whatever the data does, because the symbol lies between them and everything else is inside. The hull has other long edges, across the open side, and those are told apart by looking just inside: a leg is dark from end to end.
 */

import type { BitMatrix, Point } from "../types.js";
import type { Shape } from "./contours.js";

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

/** Pixels of an outline that go in one box. */
const PIXELS_PER_BOX = 128;
/** Boxes to go through between looks at the clock. */
const BOXES_PER_LOOK = 1024;

/** The smallest upright box round each run of pixels along an outline, as its left, top, right and bottom. */
const boxesOf = (outline: Int32Array): Int32Array => {
  const boxes = new Int32Array(
    4 * Math.ceil(outline.length / 2 / PIXELS_PER_BOX)
  );
  for (let i = 0; i < outline.length; i += 2) {
    const x = outline[i];
    const y = outline[i + 1];
    const box = 4 * Math.trunc(i / 2 / PIXELS_PER_BOX);
    const isFirst = (i / 2) % PIXELS_PER_BOX === 0;
    boxes[box] = isFirst ? x : Math.min(boxes[box], x);
    boxes[box + 1] = isFirst ? y : Math.min(boxes[box + 1], y);
    boxes[box + 2] = isFirst ? x : Math.max(boxes[box + 2], x);
    boxes[box + 3] = isFirst ? y : Math.max(boxes[box + 3], y);
  }
  return boxes;
};

/**
 * Cut a closed outline into straight edges, dropping whatever stays within `tolerance` of them. Returns `null` if time runs out.
 *
 * Each cut is at the pixel furthest from the line between two others. In a comb the tips of the teeth are all as far, so each cut takes off one tooth and leaves the rest to be gone through again. What keeps that affordable is passing over a whole box of pixels when no corner of it is further off than a pixel already found, because then nothing inside it is either.
 */
const straighten = (
  outline: Int32Array,
  tolerance: number,
  expired: () => boolean
): Point[] | null => {
  const count = outline.length / 2;
  const boxes = boxesOf(outline);
  const at = (i: number): Point => ({
    x: outline[2 * (i % count)] + 0.5,
    y: outline[2 * (i % count) + 1] + 0.5
  });
  const origin = at(0);
  let furthest = 0;
  let reach = 0;
  for (let i = 1; i < count; i++) {
    const away = distance(origin, at(i));
    if (away <= reach) continue;
    reach = away;
    furthest = i;
  }
  const kept = new Set([0, furthest]);
  const pending: Array<[number, number]> = [
    [0, furthest],
    [furthest, count]
  ];
  let looked = 0;
  for (let span = pending.pop(); span !== undefined; span = pending.pop()) {
    const [start, end] = span;
    const from = at(start);
    const to = at(end);
    const length = distance(from, to);
    /** How far the middle of a pixel is from the line. */
    const off = (column: number, row: number): number => {
      const x = column + 0.5 - from.x;
      const y = row + 0.5 - from.y;
      return length === 0
        ? Math.hypot(x, y)
        : Math.abs((to.x - from.x) * y - (to.y - from.y) * x) / length;
    };
    let most = tolerance;
    let split = -1;
    for (let next = start + 1; next < end;) {
      if (++looked % BOXES_PER_LOOK === 0 && expired()) return null;
      const box = Math.trunc(next / PIXELS_PER_BOX);
      const stop = Math.min(end, (box + 1) * PIXELS_PER_BOX);
      const left = boxes[4 * box];
      const top = boxes[4 * box + 1];
      const right = boxes[4 * box + 2];
      const bottom = boxes[4 * box + 3];
      if (
        off(left, top) > most ||
        off(right, top) > most ||
        off(left, bottom) > most ||
        off(right, bottom) > most
      ) {
        for (let i = next; i < stop; i++) {
          const away = off(outline[2 * i], outline[2 * i + 1]);
          if (away > most) {
            most = away;
            split = i;
          }
        }
      }
      next = stop;
    }
    if (split < 0) continue;
    kept.add(split);
    pending.push([start, split], [split, end]);
  }
  return [...kept].toSorted((a, b) => a - b).map(at);
};

const edgesOf = (points: readonly Point[]): Edge[] =>
  points.map((from, i) => {
    const to = points[(i + 1) % points.length];
    return { from, to, length: distance(from, to) };
  });

/** How far an edge may stray from straight, as a share of the size of the shape. */
const STRAY = 0.018;

/**
 * The pairs of legs on one shape.
 *
 * Looked for on the hull first, where neither the data nor a ragged edge gets in the way, and then along the outline itself, for a symbol that touches something else, such as the frame printed around it. If time runs out, what was found by then is returned.
 */
export const findLegs = (
  matrix: BitMatrix,
  { hull, outline }: Shape,
  least: number,
  expired: () => boolean
): Legs[] => {
  const solid = new Map<Edge, number>();
  const thicknessOf = (edge: Edge): number => {
    const known = solid.get(edge);
    if (known !== undefined) return known;
    // Both run clockwise, so the inside is on the right.
    const inward = {
      x: -(edge.to.y - edge.from.y) / edge.length,
      y: (edge.to.x - edge.from.x) / edge.length
    };
    const found = thickness(matrix, edge.from, edge.to, inward);
    solid.set(edge, found);
    return found;
  };

  const legs: Legs[] = [];
  /** Take the edge that arrives at a corner and the one that leaves it for the legs of a symbol, if they can be. */
  const consider = (arriving: Edge, leaving: Edge): void => {
    const corner = crossing(arriving, leaving);
    if (corner === null) return;
    const shortest = Math.min(arriving.length, leaving.length);
    const longest = Math.max(arriving.length, leaving.length);
    const slack = 0.15 * shortest + 1;
    if (
      distance(corner, arriving.to) > slack ||
      distance(corner, leaving.from) > slack
    ) {
      return;
    }
    const along = thicknessOf(arriving);
    const across = thicknessOf(leaving);
    if (along === 0 || across === 0) return;
    const module = (along + across) / 2;
    if (shortest < MIN_MODULES * module) return;
    if (longest > MAX_MODULES * module) return;
    // Clockwise, it arrives along the bottom, running left, and leaves up the left edge.
    legs.push({ corner, first: leaving.to, second: arriving.from, module });
  };

  let reach = 0;
  for (const point of hull) reach = Math.max(reach, distance(hull[0], point));
  const tolerance = Math.max(1, reach * STRAY);
  const outer = edgesOf(simplify(hull, tolerance))
    .toSorted((a, b) => b.length - a.length)
    .slice(0, MAX_EDGES)
    .filter(({ length }) => length >= least);
  for (const [i, a] of outer.entries()) {
    for (const b of outer.slice(i + 1)) {
      if (b.length < a.length * MIN_RATIO) break;
      consider(a, b);
      consider(b, a);
    }
  }

  const corners = straighten(outline, tolerance, expired);
  if (corners === null) return legs;
  const along = edgesOf(corners);
  for (const [i, arriving] of along.entries()) {
    if (arriving.length < least) continue;
    // A worn corner leaves a short edge of its own between the two.
    for (const skip of [1, 2]) {
      const leaving = along[(i + skip) % along.length];
      if (leaving === arriving || leaving.length < least) continue;
      const ax = arriving.to.x - arriving.from.x;
      const ay = arriving.to.y - arriving.from.y;
      const bx = leaving.to.x - leaving.from.x;
      const by = leaving.to.y - leaving.from.y;
      // The inside of the symbol is in the crook of the two, so the outline turns right.
      if (ax * by - ay * bx > 0) consider(arriving, leaving);
    }
  }
  return legs;
};
