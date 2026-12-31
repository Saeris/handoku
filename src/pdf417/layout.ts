/**
 * Where everything in a symbol is: one grid that is laid over the whole of it by the patterns that its rows start and end with.
 *
 * Those two patterns are all that is printed on every symbol. The grid goes through both of them, and what is between follows from it: where each codeword starts, how wide it is, and how lines along the rows run. Nothing that is read between them has a say in that. A label that is bent is laid over the shapes in `shapes.ts` in turn.
 */

import { invertGray } from "../binarize.js";
import {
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
  type Pairs
} from "../shapes.js";
import type { GrayImage, Point } from "../types.js";
import { followSide, widthOf, type Edge } from "./ends.js";
import { MODULES, START, STOP, STOP_MODULES } from "./patterns.js";
import type { Sides } from "./sides.js";
import { between, type Shape } from "./survey.js";

/** Modules that a row is taken to be high. How high it is in fact is up to who prints it, and is found with the camera. */
export const ROW = 3;

/** Which patterns there are to lay a symbol by. A compact one is made without the pattern that rows end with, and either may be torn off. */
type Ends = "both" | "start" | "stop";

/** A symbol of some size, to be laid. */
export interface Plan {
  readonly shape: Shape;
  readonly ends: Ends;
  /** In modules. */
  readonly extent: Extent;
}

/** How high rows may be, as a share of {@link ROW}. That is the least that is recommended, and there is no most that we know of. This leaves room for print that was squeezed to half of it and for rows of 15 modules, and keeps a guess from making up rows as high as the symbol is wide. */
const HEIGHTS = [0.5, 5] as const;

const planOf = (shape: Shape, ends: Ends): Plan => ({
  shape,
  ends,
  extent: {
    // A side that is missing is laid all the same.
    columns: MODULES * (shape.columns + 4) + 1,
    rows: ROW * shape.rows,
    stretches: HEIGHTS
  }
});

/** Where the lines through two pairs of points meet. */
const crossing = (
  [a, b]: readonly [Point, Point],
  [c, d]: readonly [Point, Point]
): Point | null => {
  const [ux, uy, vx, vy] = [b.x - a.x, b.y - a.y, d.x - c.x, d.y - c.y];
  const size = ux * vy - uy * vx;
  if (Math.abs(size) < 1e-9) return null;
  const share = ((c.x - a.x) * vy - (c.y - a.y) * vx) / size;
  return { x: a.x + ux * share, y: a.y + uy * share };
};

/** The corners of both patterns, to lay a grid by, as they are where the first row and the last run straight from one side to the other. */
const marksBetween = (
  { extent: { columns, rows } }: Plan,
  start: Edge,
  stop: Edge
): readonly Landmark[] | null => {
  const marks: Landmark[] = [];
  for (const end of [0, 1] as const) {
    const [first, last] = [start.ends[end], stop.ends[end]];
    for (const [side, column] of [
      [start.guard.outer, 0],
      [start.guard.inner, MODULES],
      [stop.guard.inner, columns - STOP_MODULES],
      [stop.guard.outer, columns]
    ] as const) {
      const mark = crossing([first.at, last.at], side);
      if (mark === null) return null;
      marks.push({ column, row: end * rows, ...mark });
    }
  }
  return marks;
};

const coloursOf = (widths: readonly number[]): readonly number[] =>
  widths.flatMap((width, i) =>
    Array.from({ length: width }, () => (i + 1) % 2)
  );
const START_COLOURS = /* @__PURE__ */ coloursOf(START);
const STOP_COLOURS = /* @__PURE__ */ coloursOf(STOP);

/** How many places to settle a grid on, and how much more those at the ends of the patterns count, which are few and say how the rows run. */
const MOST_PAIRS = 130;
const AT_ENDS = 6;

/** What is printed at the sides of every symbol of a size. */
const printOf = ({ extent, ends }: Pick<Plan, "extent" | "ends">): Pairs => {
  const { columns, rows } = extent;
  const hasStart = ends !== `stop`;
  const hasStop = ends === `both` || ends === `stop`;
  const inPattern = (x: number): number => {
    if (hasStart && x < MODULES) return START_COLOURS[x] ?? 0;
    if (hasStop && x >= columns - STOP_MODULES) {
      return STOP_COLOURS[x - columns + STOP_MODULES] ?? 0;
    }
    return 2;
  };
  const colourOf = (x: number, y: number): number => {
    const colour = inPattern(x);
    return colour === 1 && (y < 0 || y >= rows) ? 0 : colour;
  };
  const isEnd = (y: number): boolean => y === 0 || y === rows - 1;
  const step = Math.max(1, Math.round((rows * 32) / MOST_PAIRS));
  return pairsOf(
    extent,
    colourOf,
    MOST_PAIRS,
    (_, y) => (isEnd(y) ? AT_ENDS : 1),
    (_, y) => (isEnd(y) ? 1 : step)
  );
};

/** Rounds of settling a grid on the patterns at the sides, and how often a bent one is then moved to where their edges are: at first, and again before it is read through. How far the rows bow shows only in how the ends of the patterns lean, which takes that long. */
const LAYING = { rounds: 6, passes: 3 } as const;

/** The corners of a flat grid for the same symbol whose middle is so many modules nearer to its end. How far the lines along the rows run together says where the middle is, and an end of a side that is off by a module can put that off by two. Where the rows are is read from the symbol, so the ends of the sides are what gives. */
const marksPulled = (
  grid: Grid,
  { extent: { columns, rows } }: Plan,
  modules: number
): readonly Landmark[] => {
  const share = (2 * modules) / columns;
  return ([0, columns] as const).flatMap((column) =>
    [0, rows].map((row) => {
      const by = 1 + (column === 0 ? share : -share);
      return {
        column,
        row,
        ...placeOn(grid, column, rows / 2 + (row - rows / 2) * by)
      };
    })
  );
};

/** The outer and the inner corner of the pattern of a side, where the first row begins and where the last one ends. */
export type Corners = readonly [
  top: readonly [Point, Point],
  bottom: readonly [Point, Point]
];

/** The corners of the pattern of one side alone, as it was found, and as a grid that is laid over it has them, which says better how the rows run unless there is grain. `image` is one with dark bars. */
const cornersOf = (
  image: GrayImage,
  { guard, ends: [first, last], contrast }: Edge,
  expired: () => boolean
): readonly Corners[] => {
  const { isStart, module } = guard;
  const columns = widthOf(guard);
  const length = Math.hypot(last.at.x - first.at.x, last.at.y - first.at.y);
  const rows = Math.max(3, Math.round(length / module));
  const place = (across: number): number =>
    isStart ? across : columns - across;
  const marks: Landmark[] = [];
  for (const [row, end] of [
    [0, first],
    [rows, last]
  ] as const) {
    const [outer, inner] = end.across;
    marks.push(
      { column: place(0), row, ...outer },
      { column: place(columns), row, ...inner }
    );
  }
  const [outerTop, innerTop, outerBottom, innerBottom] = marks;
  const found: Corners = [
    [outerTop, innerTop],
    [outerBottom, innerBottom]
  ];
  const extent = { columns, rows };
  const start = gridThrough(image, extent, null, marks);
  if (start === null) return [found];
  const pairs = printOf({ extent, ends: isStart ? `start` : `stop` });
  const { grid } = settle(image, start, pairs, contrast, LAYING.rounds);
  if (expired()) return [found];
  const settled = settleOnEdges(image, grid, pairs, contrast);
  const corner = (across: number, row: number): Point =>
    placeOn(settled, place(across), row);
  return [
    found,
    [
      [corner(0, 0), corner(columns, 0)],
      [corner(0, rows), corner(columns, rows)]
    ]
  ];
};

/** How far the lines along the rows of a symbol may run together, as the most that its far end may be off from where it would be if they did not, as a share of its length, and by how many modules to go on each time. */
const MOST_AWAY = 0.6;
const AWAY_STEP = 2.5;

/** The point so many modules from the edge of a symbol on a line along its rows. `vanishing` is how far along that line rows meet, or infinite. */
const alongRow = (
  from: Point,
  to: Point,
  width: number,
  vanishing: number,
  modules: number
): Point => {
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  const share = Number.isFinite(vanishing)
    ? (vanishing * modules) /
      (modules + width * (vanishing / length - 1)) /
      length
    : modules / width;
  return {
    x: from.x + (to.x - from.x) * share,
    y: from.y + (to.y - from.y) * share
  };
};

/** The corners of the pattern of the one side there is, and of the far end of a symbol, for every way that its rows could run on from there: straight on first, and then further and further from that, to either side in turn. */
function* marksBeside(
  { extent: { columns, rows } }: Plan,
  { guard }: Edge,
  [[outerTop, innerTop], [outerBottom, innerBottom]]: Corners
): Generator<readonly Landmark[]> {
  const width = widthOf(guard);
  const outer = between([outerTop, outerBottom], 0.5);
  const inner = between([innerTop, innerBottom], 0.5);
  const module = Math.hypot(inner.x - outer.x, inner.y - outer.y) / width;
  const ahead = {
    x: (inner.x - outer.x) / width / module,
    y: (inner.y - outer.y) / width / module
  };
  const reach = Math.trunc((MOST_AWAY * columns) / AWAY_STEP);
  const length = columns * module;
  for (let way = 0; way <= 2 * reach; way++) {
    const away = way % 2 === 0 ? way / 2 : -(way + 1) / 2;
    const far = away === 0 ? Infinity : (length * columns) / (away * AWAY_STEP);
    const marks: Landmark[] = [];
    for (const row of [0, rows]) {
      const from = row === 0 ? outerTop : outerBottom;
      const goal = Number.isFinite(far)
        ? { x: outer.x + ahead.x * far, y: outer.y + ahead.y * far }
        : { x: from.x + ahead.x, y: from.y + ahead.y };
      const to = crossing([from, goal], guard.inner);
      if (to === null) return;
      const sign =
        (goal.x - from.x) * ahead.x + (goal.y - from.y) * ahead.y < 0 ? -1 : 1;
      const vanishing = Number.isFinite(far)
        ? sign * Math.hypot(goal.x - from.x, goal.y - from.y)
        : Infinity;
      for (const modules of [0, width, columns]) {
        const at = alongRow(from, to, width, vanishing, modules);
        marks.push({
          column: guard.isStart ? modules : columns - modules,
          row,
          ...at
        });
      }
    }
    yield marks;
  }
}

/** Where the codewords of a layout start, the pattern before them and the end of what follows them included. */
export const columnsOf = ({ extent, shape }: Plan): number[] => [
  0,
  ...Array.from({ length: shape.columns + 3 }, (_, i) => MODULES * (i + 1)),
  extent.columns
];

/** A line along the rows of a symbol, so many modules down from its first, by where its codewords start. */
export const lineOn = (
  grid: Grid,
  starts: readonly number[],
  row: number
): Point[] => starts.map((column) => placeOn(grid, column, row));

/** Bent grids to read a symbol through that would not read flat. */
const MOST_BENT = 4;

/** How far off the middle of a flat symbol to look for it when it is not where the sides have it, in modules. Edges are looked for farther from their place than looks are, so fewer will do. */
const PULLS = {
  byEdges: [1.8, -1.8],
  byLooks: [0.8, -0.8, 1.6, -1.6]
} as const;

/** A way that a symbol may lie. */
export interface Layout {
  readonly plan: Plan;
  readonly grid: Grid;
  /** Whether it is one of several that there is no telling between but by what is read. */
  readonly isGuess: boolean;
  /** Where the pattern of the side is that it goes on from, if there is only one. All that go on from the same have their rows in the same places next to it. */
  readonly beside?: Corners;
}

/** Those of a flat symbol with both sides. The first is as its sides were found, where the ends are known well enough unless the image is blurred. The next is settled on their patterns. */
function* flatBetween(
  image: GrayImage,
  dark: GrayImage,
  plan: Plan,
  [start, stop]: readonly [Edge, Edge],
  isBlurred: boolean,
  expired: () => boolean
): Generator<Layout> {
  const marks = marksBetween(plan, start, stop);
  const flat = marks && gridThrough(image, plan.extent, null, marks);
  if (flat === null) return;
  yield { plan, grid: flat, isGuess: false };
  const pairs = printOf(plan);
  const contrast = (start.contrast + stop.contrast) / 2;
  const { grid } = settle(dark, flat, pairs, contrast, LAYING.rounds);
  if (expired()) return;
  const settled = settleOnEdges(dark, grid, pairs, contrast);
  yield { plan, grid: settled, isGuess: false };
  for (const modules of isBlurred ? PULLS.byLooks : PULLS.byEdges) {
    const pulled = marksPulled(settled, plan, modules);
    const other = gridThrough(image, plan.extent, null, pulled);
    if (other) yield { plan, grid: other, isGuess: true };
  }
}

/** Those of a bent symbol with both sides, by how well the patterns at the sides show through them. */
function* bentBetween(
  dark: GrayImage,
  plan: Plan,
  [start, stop]: readonly [Edge, Edge],
  expired: () => boolean
): Generator<Layout> {
  const marks = marksBetween(plan, start, stop);
  if (marks === null) return;
  const { extent } = plan;
  const pairs = printOf(plan);
  const contrast = (start.contrast + stop.contrast) / 2;
  const layer: Layer = (curve) => {
    const laid = gridThrough(dark, extent, curve, marks);
    if (laid === null) return null;
    const { grid } = settle(dark, laid, pairs, contrast, LAYING.rounds);
    const nearer = settleOnEdges(dark, grid, pairs, contrast, LAYING.passes);
    return settle(dark, nearer, pairs, contrast, 1);
  };
  const bent = layShapes(extent, [layer], [], expired);
  for (const { grid: laid } of bent.slice(0, MOST_BENT)) {
    if (expired()) return;
    const grid = settleOnEdges(dark, laid, pairs, contrast, LAYING.passes);
    yield { plan, grid, isGuess: true };
  }
}

/** Those of a flat symbol with one side. Straight on is tried from where it was found as well. */
function* flatFrom(
  image: GrayImage,
  dark: GrayImage,
  plan: Plan,
  edge: Edge,
  expired: () => boolean
): Generator<Layout> {
  let isGuess = false;
  const all = cornersOf(dark, edge, expired);
  for (const beside of all) {
    for (const marks of marksBeside(plan, edge, beside)) {
      const grid = gridThrough(image, plan.extent, null, marks);
      if (grid) yield { plan, grid, isGuess, beside };
      isGuess = true;
      if (beside !== all.at(-1)) break;
    }
  }
}

/** Every way to lay a symbol of a size by its sides, the likeliest first: flat, or, if it `isBent`, over the shapes. One side alone does not say how a symbol is bent. `isBlurred` is for a symbol that is read by looks. */
export function* layoutsOf(
  image: GrayImage,
  { start, stop }: Sides,
  shape: Shape,
  { isBent, isBlurred }: { isBent: boolean; isBlurred: boolean },
  expired: () => boolean
): Generator<Layout> {
  const side = start ?? stop;
  if (side === null) return;
  const first = start && followSide(image, start, expired);
  const last = stop && followSide(image, stop, expired);
  // Grids are settled on dark bars.
  const dark = side.isInverted ? invertGray(image) : image;
  if (start && stop) {
    if (first === null || last === null) return;
    const plan = planOf(shape, `both`);
    yield* isBent
      ? bentBetween(dark, plan, [first, last], expired)
      : flatBetween(image, dark, plan, [first, last], isBlurred, expired);
    return;
  }
  const edge = first ?? last;
  if (edge === null || isBent) return;
  const plan = planOf(shape, start ? `start` : `stop`);
  yield* flatFrom(image, dark, plan, edge, expired);
}
