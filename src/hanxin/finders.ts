/**
 * Finding the corner patterns of Han Xin symbols in a thresholded image.
 *
 * They are found as QR's finders are, wherever they are in the image: by how long the runs of dark and light are along rows and columns. A corner pattern is a dark square of three modules, and on two of its sides are two dark lines, each a module wide and a module from the next. So from one side of the square to the other the runs are 3, 1, 1, 1 and 1 modules long, or the other way about.
 *
 * How its square is turned gives a pattern two axes of its own. The lines are looked for along those, on each side of the square. Which two sides they are on is what tells four patterns that make a symbol from any other four.
 */

import type { BitMatrix } from "../types.js";

/** One of the ways that a corner pattern lies: a direction in the image, and how many pixels a module has along it. */
export interface Axis {
  readonly dx: number;
  readonly dy: number;
  readonly module: number;
}

/** A possible corner pattern, in the pixels of the matrix it was found in. */
export interface CornerCandidate {
  /** The middle of its square. */
  readonly x: number;
  readonly y: number;
  /** Outwards through its lines, on the one side that has them and on the next one clockwise. */
  readonly sides: readonly [Axis, Axis];
  /** How well the lines are where they should be, up to 1. */
  readonly quality: number;
}

/** From the middle of the square to its edge and to the edges of the lines, in modules. */
const EDGES = [1.5, 2.5, 3.5, 4.5, 5.5] as const;

const RAYS = 32;
const COS = Array.from({ length: RAYS }, (_, i) =>
  Math.cos((i * 2 * Math.PI) / RAYS)
);
const SIN = Array.from({ length: RAYS }, (_, i) =>
  Math.sin((i * 2 * Math.PI) / RAYS)
);

/** Where to walk through the lines on a side, in modules from the middle of it, so that one speck does not decide it. */
const WALKS = [-1, -0.5, 0, 0.5, 1] as const;
/** Below this a candidate is texture. Blur or a stain takes some of the lines. */
const MIN_QUALITY = 0.3;
/** What share of the best quality is enough for two other sides of a square to be a candidate as well. */
const CLOSE = 0.75;
/** Rows or columns that must cross a pattern, per pixel of module size. Its square is three modules high. */
const MIN_CROSSINGS = 0.8;
/** How far to look for the edge of the square, in modules. In a symbol that is turned a module is longer along a row, and leaning away makes some modules larger than others. */
const SQUARE_REACH = 5;
/** How far to look for the last edge of the lines, in modules along the way there. */
const LINES_REACH = 7;

/** Walk outwards from inside the square, recording the distance to each change of colour until all edges are found. Returns how many were. */
const walk = (
  { bits, width, height }: BitMatrix,
  x: number,
  y: number,
  dx: number,
  dy: number,
  reach: number,
  edges: Float64Array
): number => {
  let expected = 1;
  let found = 0;
  for (let distance = 0.5; distance < reach; distance += 0.5) {
    const px = Math.floor(x + dx * distance);
    const py = Math.floor(y + dy * distance);
    if (px < 0 || py < 0 || px >= width || py >= height) {
      // Without any paper round the symbol, the last line ends where the image does.
      if (found === edges.length - 1) edges[found++] = distance - 0.25;
      return found;
    }
    if (bits[py * width + px] === expected) continue;
    edges[found++] = distance - 0.25;
    if (found === edges.length) return found;
    expected ^= 1;
  }
  return found;
};

/** Module size along one direction by the edges on that side, or `null` if they are not those of the lines. */
const moduleBy = (edges: Float64Array): { module: number; off: number } => {
  let sum = 0;
  let squares = 0;
  for (const [i, edge] of EDGES.entries()) {
    sum += edges[i] * edge;
    squares += edge * edge;
  }
  const module = sum / squares;
  let off = 0;
  for (const [i, edge] of EDGES.entries()) {
    off = Math.max(off, Math.abs(edges[i] / module - edge));
  }
  return { module, off };
};

/** An edge farther from its place than this, in modules, is another one. */
const MAX_OFF = 0.75;

/** Where rows or columns crossed something shaped like a pattern. */
interface Sighting {
  x: number;
  y: number;
  module: number;
  count: number;
}

/** Collects what crosses one pattern into one sighting. Texture matches thousands of times in a photograph, so each is compared only with what is near it. */
class Sightings {
  static readonly #CELL = 32;
  readonly #cells = new Map<number, Sighting[]>();
  readonly #across: number;
  readonly all: Sighting[] = [];

  constructor(width: number) {
    this.#across = Math.trunc(width / Sightings.#CELL) + 3;
  }

  #cellOf(x: number, y: number): number {
    const column = Math.trunc(x / Sightings.#CELL) + 1;
    return (Math.trunc(y / Sightings.#CELL) + 1) * this.#across + column;
  }

  add(x: number, y: number, module: number): void {
    const reach = 1.2 * module;
    const span = Math.ceil(reach / Sightings.#CELL);
    const middle = this.#cellOf(x, y);
    for (let j = -span; j <= span; j++) {
      for (let i = -span; i <= span; i++) {
        for (const other of this.#cells.get(middle + j * this.#across + i) ??
          []) {
          if (
            Math.abs(other.x - x) > reach ||
            Math.abs(other.y - y) > reach ||
            other.module > 1.8 * module ||
            module > 1.8 * other.module
          ) {
            continue;
          }
          // It stays filed where it was first seen, which is near enough.
          other.count++;
          other.x += (x - other.x) / other.count;
          other.y += (y - other.y) / other.count;
          other.module += (module - other.module) / other.count;
          return;
        }
      }
    }
    const sighting = { x, y, module, count: 1 };
    this.all.push(sighting);
    const cell = this.#cells.get(middle);
    if (cell === undefined) this.#cells.set(middle, [sighting]);
    else cell.push(sighting);
  }
}

/** Module size of five runs that start with the square, or 0 if they are not those of a pattern. */
const measure = (
  square: number,
  light: number,
  inner: number,
  gap: number,
  outer: number
): number => {
  const module = (square + light + inner + gap) / 6;
  const slack = 0.6 * module + 1;
  return module < 0.8 ||
    square < 1.7 * module ||
    square > 4.2 * module + 0.5 ||
    Math.abs(light - module) > slack ||
    Math.abs(inner - module) > slack ||
    Math.abs(gap - module) > slack ||
    Math.min(light, inner, gap, outer) < 0.35 * module
    ? 0
    : module;
};

/** Check a square that was crossed one way by the other way through its middle: it has to be about as long and end in light on both sides. Returns where its middle is that way, or `null`. */
const confirm = (
  bits: Uint8Array,
  /** The place in `bits`, and how far it is to the next. */
  at: number,
  step: number,
  /** The place along the way, and how many there are. */
  from: number,
  length: number,
  module: number
): number | null => {
  const most = 5 * module + 1;
  let before = 0;
  let after = 0;
  while (from - before > 0 && bits[at - (before + 1) * step] === 1) {
    if (++before > most) return null;
  }
  while (from + after < length - 1 && bits[at + (after + 1) * step] === 1) {
    if (++after > most) return null;
  }
  const long = before + after + 1;
  if (long < 1.6 * module || long > most) return null;
  for (const [out, sign] of [
    [before, -1],
    [after, 1]
  ]) {
    // Half a module of light is enough: the threshold makes some of what is there dark.
    const reach = Math.max(1, Math.round(0.5 * module));
    for (let i = 1; i <= reach; i++) {
      const along = from + sign * (out + i);
      // Only one side can end with the image, and then there are no lines there.
      if (along < 0 || along >= length) break;
      if (bits[at + sign * (out + i) * step] === 1) return null;
    }
  }
  return from + (after - before + 1) / 2;
};

/** Rows to scan between looks at the clock. */
const ROWS_PER_CHECK = 16;
/** Edges to remember: the five runs of a pattern have six. */
const KEPT = 6;

/** Collect every place where a row or a column crosses something shaped like a pattern. */
const sightings = (
  { bits, width, height }: BitMatrix,
  expired: () => boolean
): Sighting[] => {
  const found = new Sightings(width);
  // The last edges of each column, the latest first, all of them in one pass so that memory is read in order.
  const columns = new Int32Array(width * KEPT).fill(-1);
  const row = new Int32Array(KEPT);

  /** Look at the five runs that ended at the latest edge. */
  const look = (
    edges: Int32Array,
    from: number,
    seen: (middle: number, module: number) => void
  ): void => {
    const [a, b, c, d, e, f] = edges.subarray(from, from + KEPT);
    if (f < 0) return;
    // The square last, and the square first.
    for (const isLast of [true, false]) {
      const module = isLast
        ? measure(a - b, b - c, c - d, d - e, e - f)
        : measure(e - f, d - e, c - d, b - c, a - b);
      if (module > 0) seen(isLast ? (a + b) / 2 : (e + f) / 2, module);
    }
  };
  const push = (edges: Int32Array, from: number, at: number): void => {
    edges.copyWithin(from + 1, from, from + KEPT - 1);
    edges[from] = at;
  };

  for (let y = 0; y <= height; y++) {
    if (y % ROWS_PER_CHECK === 0 && expired()) return [];
    const start = y * width;
    row.fill(-1);
    for (let x = 0; x <= width; x++) {
      // Beyond the image everything counts as light.
      const isDark = x < width && y < height && bits[start + x] === 1;
      if (y < height) {
        const wasDark = x > 0 && bits[start + x - 1] === 1;
        if (isDark !== wasDark) {
          push(row, 0, x);
          if (!isDark) {
            look(row, 0, (middle, module) => {
              const column = Math.trunc(middle);
              const at = start + column;
              const across = confirm(bits, at, width, y, height, module);
              if (across !== null) found.add(middle, across, module);
            });
          }
        }
      }
      if (x === width) continue;
      const wasDark = y > 0 && bits[start - width + x] === 1;
      if (isDark === wasDark) continue;
      const from = x * KEPT;
      push(columns, from, y);
      if (isDark) continue;
      look(columns, from, (middle, module) => {
        const line = Math.trunc(middle);
        const at = line * width + x;
        const across = confirm(bits, at, 1, x, width, module);
        if (across !== null) found.add(across, middle, module);
      });
    }
  }
  return found.all;
};

/** How much farther than the middle one an edge of the square counts for when it is centred. What is farther may run on into something else. */
const FARTHEST = 1.5;

/** The two ways that a square lies, from its middle to the middle of a side and to that of the next one clockwise, by how far its edge is in every direction. Seen at a slant it is any parallelogram. */
const axesOf = (
  distances: Float64Array
): readonly [readonly [number, number], readonly [number, number]] => {
  const points = Array.from(distances, (distance, ray) => {
    // It is as far on the other side, and a stain that runs into the square is on one.
    const far = Math.min(distance, distances[(ray + RAYS / 2) % RAYS]);
    return { x: far * COS[ray], y: far * SIN[ray], area: far * far };
  });
  let area = 0;
  let xx = 0;
  let xy = 0;
  let yy = 0;
  for (const point of points) {
    area += point.area;
    xx += (point.area * point.x * point.x) / 2;
    xy += (point.area * point.x * point.y) / 2;
    yy += (point.area * point.y * point.y) / 2;
  }
  xx /= area;
  xy /= area;
  yy /= area;
  // The square root of the spread turns a square that lies straight into this one, but for a turn before that.
  const root = Math.sqrt(Math.max(0, xx * yy - xy * xy));
  const scale = Math.sqrt(xx + yy + 2 * root);
  const [a, b, d] = [(xx + root) / scale, xy / scale, (yy + root) / scale];
  const inverse = a * d - b * b;
  // The turn comes from the corners, which are farther out than the sides.
  let real = 0;
  let imaginary = 0;
  for (const point of points) {
    const x = (d * point.x - b * point.y) / inverse;
    const y = (a * point.y - b * point.x) / inverse;
    const [re, im] = [x * x - y * y, 2 * x * y];
    real -= point.area * (re * re - im * im);
    imaginary -= point.area * 2 * re * im;
  }
  const turn = Math.atan2(imaginary, real) / 4;
  // From the spread of a square to half its side.
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)].map(
    (part) => part * Math.sqrt(3)
  );
  return [
    [a * cos + b * sin, b * cos + d * sin],
    [b * cos - a * sin, d * cos - b * sin]
  ];
};

/** Centre a sighting on its square, see how that is turned, and score it by the lines on every two of its sides that meet. */
const examine = (
  matrix: BitMatrix,
  { x, y, module }: Sighting
): CornerCandidate[] => {
  const reach = module * SQUARE_REACH;
  const distances = new Float64Array(RAYS);
  const edge = new Float64Array(1);
  let cx = x;
  let cy = y;
  for (const isFirst of [true, false]) {
    let shiftX = 0;
    let shiftY = 0;
    for (let ray = 0; ray < RAYS; ray++) {
      const found = walk(matrix, cx, cy, COS[ray], SIN[ray], reach, edge);
      // Every direction ends the square somewhere.
      if (found === 0) return [];
      [distances[ray]] = edge;
    }
    const most = FARTHEST * distances.toSorted()[RAYS >> 1];
    for (const [ray, distance] of distances.entries()) {
      shiftX += (2 * Math.min(distance, most) * COS[ray]) / RAYS;
      shiftY += (2 * Math.min(distance, most) * SIN[ray]) / RAYS;
    }
    if (isFirst && Math.hypot(shiftX, shiftY) < 1.5 * module) {
      cx += shiftX / 2;
      cy += shiftY / 2;
    }
  }

  const [[ax, ay], [bx, by]] = axesOf(distances);
  // Each side of the square clockwise, and one module along it.
  const sides = [
    [ax, ay, bx, by],
    [bx, by, -ax, -ay],
    [-ax, -ay, -bx, -by],
    [-bx, -by, ax, ay]
  ].map(([toX, toY, alongX, alongY]) => {
    const half = Math.hypot(toX, toY);
    const [dx, dy] = [toX / half, toY / half];
    const own = half / EDGES[0];
    const edges = new Float64Array(EDGES.length);
    let sure = 0;
    let sum = 0;
    for (const offset of WALKS) {
      const fromX = cx + (offset * alongX) / EDGES[0];
      const fromY = cy + (offset * alongY) / EDGES[0];
      const far = own * LINES_REACH;
      const found = walk(matrix, fromX, fromY, dx, dy, far, edges);
      if (found < edges.length) continue;
      const measured = moduleBy(edges);
      const weight = Math.max(0, 1 - measured.off / MAX_OFF);
      sure += weight;
      sum += weight * measured.module;
    }
    return {
      dx,
      dy,
      module: sure > 0 ? sum / sure : own,
      sure: sure / WALKS.length
    };
  });
  // The lines are on two sides that go together. Where a stain has taken some of them, data on another can look as much like lines.
  const pairs = sides.map((side, i) => {
    const next = sides[(i + 1) % sides.length];
    const quality = (side.sure + next.sure) / 2;
    return { x: cx, y: cy, sides: [side, next] as const, quality };
  });
  const least = CLOSE * Math.max(...pairs.map(({ quality }) => quality));
  return pairs.filter(({ quality }) => quality >= Math.max(least, MIN_QUALITY));
};

/** Places to consider in the end. */
const LONG_LOOK = 40;
/** Rows and columns can match this often before the frame is taken to be covered in texture or grain. Then only the places that are crossed most are gone into. */
const TEXTURED = 3000;

/** Find the places in a matrix most like a corner pattern, best first. Finds nothing if `expired` turns true on the way. */
export const searchCorners = (
  matrix: BitMatrix,
  expired: () => boolean = () => false
): readonly CornerCandidate[] => {
  const crossed = sightings(matrix, expired)
    .filter(({ count, module }) => count >= MIN_CROSSINGS * module)
    .toSorted((a, b) => b.count / b.module - a.count / a.module)
    .slice(0, TEXTURED);
  const candidates: CornerCandidate[] = [];
  for (const sighting of crossed) {
    if (expired()) return [];
    candidates.push(...examine(matrix, sighting));
  }
  return candidates
    .toSorted((a, b) => b.quality - a.quality)
    .slice(0, LONG_LOOK);
};
