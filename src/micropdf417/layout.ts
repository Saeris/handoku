/**
 * Where everything in a symbol is: one grid that is laid over the whole of it by its row address patterns.
 *
 * Two sides that count on together say which size a symbol is and where its rows are. From then on it is known what all of its address patterns look like, in every row, and the grid is moved to where all of them show best. Where the codewords are follows from it, and nothing that is read of them has a say in that. A label that is bent is laid over the shapes in `shapes.ts`.
 */

import {
  grayAt,
  gridThrough,
  layShapes,
  pairsOf,
  placeOn,
  settle,
  settleOnEdges,
  type Extent,
  type Grid,
  type Landmark,
  type Layer,
  type Pairs,
  type Settled
} from "../shapes.js";
import type { GrayImage, Point } from "../types.js";
import { stepsBetween, type Side } from "./finder.js";
import {
  ADDRESSES,
  ADDRESS_MODULES,
  SIZES,
  addressIn,
  partsOf,
  type Parts,
  type Role,
  type Size
} from "./sizes.js";

/** Modules that a row is taken to be high, which is the least that is allowed and what encoders draw. How high it is in fact is up to who prints it, and is found with the camera. */
export const ROW = 2;
/** How high rows may be, as a share of that. */
const HEIGHTS = [0.75, 7.5] as const;

/** What a symbol of a size has printed on it, whatever it says. */
export interface Plan {
  readonly size: Size;
  readonly parts: Parts;
  /** In modules. */
  readonly extent: Extent;
  readonly pairs: Pairs;
}

/** How many places to settle a grid on. */
const MOST_PAIRS = 260;

const planOf = (size: Size): Plan => {
  const parts = partsOf(size.columns);
  const extent = {
    columns: parts.width,
    rows: ROW * size.rows,
    stretches: HEIGHTS
  };
  /** By row, what is known of each of its modules: 1 for dark, 0 for light and 2 for one that is in a codeword. */
  const known = Array.from({ length: size.rows }, (_, row) => {
    const modules = new Uint8Array(parts.width).fill(2);
    modules[parts.width - 1] = 1;
    for (const [role, start] of parts.addresses) {
      modules.set(addressIn(size, role, row), start);
    }
    return modules;
  });
  const colourOf = (x: number, y: number): number => {
    if (x < 0 || x >= parts.width) return 0;
    const row = Math.floor(y / ROW);
    if (row >= 0 && row < size.rows) return known[row][x];
    // Above and below is the margin, next to what the first row has there and the last.
    return known[row < 0 ? 0 : size.rows - 1][x] === 2 ? 2 : 0;
  };
  const pairs = pairsOf(extent, colourOf, MOST_PAIRS, () => 1);
  return { size, parts, extent, pairs };
};

const plans = new Map<Size, Plan>();

/** The plan of a size, which is the same for every symbol of it. */
const planFor = (size: Size): Plan => {
  const plan = plans.get(size) ?? planOf(size);
  plans.set(size, plan);
  return plan;
};

/** A symbol that two sides may belong to. */
export interface Candidate {
  readonly plan: Plan;
  /** Points on the patterns of those sides, to lay a grid by: first all on one, and then as many on the other. */
  readonly marks: readonly Landmark[];
  /** Roughly where its middle is, and how many pixels it is high or wide, whichever is less. */
  readonly middle: Point;
  readonly least: number;
  readonly isInverted: boolean;
  /** How much wider bars are than they should be, in modules. */
  readonly spread: number;
  /** How much was seen of it. */
  readonly sights: number;
  /** Whether its sides fit symbols of other sizes as well, which happens where not all rows were seen. */
  readonly isGuess: boolean;
}

/** The share of what was seen of a side that has to be in the rows that a size has. */
const MIN_INSIDE = 0.75;
/** How much farther apart two sides may be than their modules say, or nearer. */
const MAX_APART = 1.5;
/** How far the rows may lean from straight across the sides, as the cosine between the two. */
const MAX_LEAN = 0.8;
/** How many places on each side to lay a grid by. */
const MARKS = 9;

/** Where the first row of a size is by the count of a side, or `null` if the side is not one of its. */
const firstRowIn = (size: Size, side: Side): number | null => {
  const { seen } = side;
  const middle = seen[seen.length >> 1];
  const first = size.first[side.role];
  if (first < 0) return null;
  const row = (stepsBetween(first, middle) + ADDRESSES) % ADDRESSES;
  const from = middle - row;
  const inside = seen.filter((one) => one >= from && one < from + size.rows);
  return inside.length >= MIN_INSIDE * seen.length ? from : null;
};

/** The place in modules of a pattern in a row. */
const startOf = ({ addresses }: Parts, role: Role): number =>
  addresses.find(([one]) => one === role)?.[1] ?? 0;

const marksOn = (side: Side, from: number, parts: Parts): Landmark[] => {
  const [first, last] = side.lines;
  const start = startOf(parts, side.role);
  return Array.from({ length: MARKS }, (_, i) => {
    const line = first + ((last - first) * i) / (MARKS - 1);
    // A pattern that is counted as a whole number is seen in the middle of its row.
    const row = (side.addressAt(line) - from + 0.5) * ROW;
    return [
      { column: start, row, ...side.startAt(line) },
      { column: start + ADDRESS_MODULES, row, ...side.endAt(line) }
    ];
  }).flat();
};

const between = (a: Point, b: Point): Point => ({ x: b.x - a.x, y: b.y - a.y });
const lengthOf = ({ x, y }: Point): number => Math.hypot(x, y);
const dot = (a: Point, b: Point): number => a.x * b.x + a.y * b.y;

/** Whether two sides can be of the same symbol at all: both face the same way, with the second ahead of the first. */
const isPair = (one: Side, other: Side): boolean => {
  if (one.isInverted !== other.isInverted) return false;
  const [a, b] = [one, other].map(({ lines, startAt, endAt }) => {
    const line = (lines[0] + lines[1]) / 2;
    return {
      start: startAt(line),
      across: between(startAt(line), endAt(line))
    };
  });
  const span = between(a.start, b.start);
  return dot(a.across, span) > 0 && dot(b.across, span) > 0;
};

/** The symbols that two sides may be of, one for each size that they fit. */
const fitting = (one: Side, other: Side): Candidate[] => {
  const module = (one.module + other.module) / 2;
  const found: Candidate[] = [];
  for (const size of SIZES) {
    const [from, otherFrom] = [firstRowIn(size, one), firstRowIn(size, other)];
    if (from === null || otherFrom === null) continue;
    const plan = planFor(size);
    const marks = [
      ...marksOn(one, from, plan.parts),
      ...marksOn(other, otherFrom, plan.parts)
    ];
    // How the rows run, from the middle of what was seen of one side to the same row on the other.
    const near = marks[MARKS - 1];
    const along = between(marks[0], marks[2 * MARKS - 2]);
    const rowsAlong = marks[2 * MARKS - 2].row - marks[0].row;
    const far = marks[3 * MARKS - 1];
    const farAlong = between(marks[2 * MARKS], marks[4 * MARKS - 2]);
    const farRows = marks[4 * MARKS - 2].row - marks[2 * MARKS].row;
    // Both have to count the same way.
    if (dot(along, farAlong) * rowsAlong * farRows <= 0) continue;
    const shift = (near.row - far.row) / farRows;
    const across = between(near, {
      x: far.x + farAlong.x * shift,
      y: far.y + farAlong.y * shift
    });
    const modules =
      startOf(plan.parts, other.role) - startOf(plan.parts, one.role);
    const ratio = lengthOf(across) / module / modules;
    if (ratio > MAX_APART || ratio < 1 / MAX_APART) continue;
    const lean =
      Math.abs(dot(across, along)) / lengthOf(across) / lengthOf(along);
    if (lean > MAX_LEAN) continue;
    const { columns, rows } = plan.extent;
    const right = (columns / 2 - near.column) / modules;
    const down = (rows / 2 - near.row) / rowsAlong;
    found.push({
      plan,
      marks,
      middle: {
        x: near.x + across.x * right + along.x * down,
        y: near.y + across.y * right + along.y * down
      },
      least: Math.min(
        (lengthOf(across) * columns) / modules,
        Math.abs((lengthOf(along) * rows) / rowsAlong)
      ),
      isInverted: one.isInverted,
      spread: (one.spread + other.spread) / 2,
      sights: (one.seen.length + other.seen.length) * (1 - lean / 2),
      isGuess: false
    });
  }
  return found.length > 1
    ? found.map((candidate) => ({ ...candidate, isGuess: true }))
    : found;
};

/** Whether two candidates can be of the same symbol: of one size, and with their middles nearer than those of two symbols side by side. */
export const isAlike = (one: Candidate, other: Candidate): boolean =>
  one.plan === other.plan &&
  one.isInverted === other.isInverted &&
  lengthOf(between(one.middle, other.middle)) <
    Math.min(one.least, other.least);

/** The most sides to pair up. */
const MOST_SIDES = 40;

/** What symbols there may be, by the sides that were found, the ones that most was seen of first. */
export const candidatesIn = (sides: readonly Side[]): Candidate[] => {
  const longest = sides
    .toSorted((a, b) => b.seen.length - a.seen.length)
    .slice(0, MOST_SIDES);
  return longest
    .flatMap((one) =>
      longest
        .filter(
          (other) =>
            one.role !== `right` &&
            other.role !== `left` &&
            one.role !== other.role &&
            isPair(one, other)
        )
        .flatMap((other) => fitting(one, other))
    )
    .toSorted((a, b) => b.sights - a.sights);
};

/** How much lighter the light parts of the patterns are than the dark ones, going by a grid that may not be quite right yet: most of either are where they should be. */
const contrastOf = (image: GrayImage, grid: Grid, pairs: Pairs): number => {
  const greys: number[] = [];
  for (let i = 0; i < pairs.length; i += 5) {
    for (const at of [i, i + 2]) {
      const { x, y } = placeOn(grid, pairs[at], pairs[at + 1]);
      greys.push(grayAt(image, x, y));
    }
  }
  greys.sort((a, b) => a - b);
  const share = (of: number): number => greys[Math.trunc(greys.length * of)];
  return share(0.85) - share(0.15);
};

/** The least difference in grey between bars and spaces. */
const LEAST_CONTRAST = 6;
/** How well the patterns have to show through a grid for it to be read through, from 0 to 1. */
const MIN_SHOWN = 0.4;

/** A way that a symbol may lie. */
export interface Layout {
  readonly plan: Plan;
  /** One that it was laid by. */
  readonly candidate: Candidate;
  readonly grid: Grid;
  readonly isInverted: boolean;
  /** How much wider bars are than they should be, in modules. */
  readonly spread: number;
  /** Difference in brightness between dark and light. */
  readonly contrast: number;
  /** How well the patterns show through it, up to 1. */
  readonly score: number;
  /** Whether it is one of several that there is no telling between but by what is read. */
  readonly isGuess: boolean;
}

/** Rounds of settling a grid on the patterns, and how often it is then moved to where their edges are. */
const LAYING = { rounds: 10, passes: 3 } as const;

/** Move a grid that is nearly right to where the edges of the patterns are, and see how well they show through it then. */
const finish = (
  image: GrayImage,
  grid: Grid,
  pairs: Pairs,
  contrast: number
): Settled => {
  const moved = settleOnEdges(image, grid, pairs, contrast, LAYING.passes);
  return settle(image, moved, pairs, contrast, 1);
};

/** Lay a symbol flat by the points on its sides, and settle it on all of its patterns. `image` is one with dark bars. Returns `null` if the patterns are not there. */
export const layFlat = (
  image: GrayImage,
  candidate: Candidate
): Layout | null => {
  const { plan, marks, isInverted, spread, isGuess } = candidate;
  const { extent, pairs } = plan;
  const start = gridThrough(image, extent, null, marks);
  if (start === null) return null;
  const contrast = contrastOf(image, start, pairs);
  if (contrast < LEAST_CONTRAST) return null;
  const { grid, score } = settle(image, start, pairs, contrast, LAYING.rounds);
  if (score < MIN_SHOWN) return null;
  return {
    plan,
    candidate,
    ...finish(image, grid, pairs, contrast),
    isInverted,
    spread,
    contrast,
    isGuess
  };
};

/** Lay a symbol over the shapes, and return the grid that the patterns show best through, or `null` if there is no telling. */
export const layBent = (
  image: GrayImage,
  candidate: Candidate,
  expired: () => boolean
): Layout | null => {
  const { plan, marks, isInverted, spread } = candidate;
  const { extent, pairs } = plan;
  const flat = gridThrough(image, extent, null, marks);
  const contrast = flat === null ? 0 : contrastOf(image, flat, pairs);
  if (contrast < LEAST_CONTRAST) return null;
  const layer: Layer = (curve) => {
    const start = gridThrough(image, extent, curve, marks);
    if (start === null) return null;
    return settle(image, start, pairs, contrast, LAYING.rounds);
  };
  const best = layShapes(extent, [layer], [], expired).at(0);
  if (best === undefined) return null;
  return {
    plan,
    candidate,
    ...finish(image, best.grid, pairs, contrast),
    isInverted,
    spread,
    contrast,
    isGuess: true
  };
};

export type Corners = readonly [Point, Point, Point, Point];

/** How well the patterns show through a grid whose corners are right to a module or two, and to less than one. */
const RIGHT = { nearly: 0.7, surely: 0.76 } as const;
/** Candidates to lay a symbol by for its corners alone. */
const MOST_AGAIN = 3;

/** The corners of a symbol that was read through a layout, clockwise from where the first row starts, or the other way round if it is mirrored. A symbol can read through a flat grid and still be bent, with what is missed repaired, and then a bent grid says better where it ends. `others` are all candidates, and one of those of the same symbol may lead to such a grid where the one that it was read by does not. */
export const cornersOf = (
  image: GrayImage,
  layout: Layout,
  others: readonly Candidate[],
  expired: () => boolean
): Corners => {
  let { grid } = layout;
  if (layout.score < RIGHT.nearly) {
    let best: number = RIGHT.nearly;
    const own = others.filter((other) => isAlike(layout.candidate, other));
    for (const candidate of own.slice(0, MOST_AGAIN)) {
      const bent = layBent(image, candidate, expired);
      if (bent === null || bent.score < best) continue;
      ({ grid, score: best } = bent);
      if (best >= RIGHT.surely) break;
    }
  }
  const { columns, rows } = grid;
  return [
    placeOn(grid, 0, 0),
    placeOn(grid, columns, 0),
    placeOn(grid, columns, rows),
    placeOn(grid, 0, rows)
  ];
};
