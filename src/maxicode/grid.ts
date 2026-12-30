/**
 * Laying the grid of hexagons over a symbol, by what is printed on every one.
 *
 * All of that is in the middle, and it says how the whole symbol lies: one camera is moved until the edges of the rings and of the groups round them are where the image has them. What data there is has no say in it. But what is a hair off in the middle is far off at the edge, and a label that is not flat looks nearly flat there. So there is a fixed fan of other grids round the one that comes of it, each laid over the whole symbol at once, and error correction says whether one of them is right.
 */

import { brightness } from "../datamatrix/grid.js";
import type { Transform } from "../qr/sample.js";
import {
  gridThrough,
  placeOn,
  settle,
  settleOnLines,
  shapesOf,
  type Edges,
  type Grid,
  type Landmark,
  type Settled,
  type Shape
} from "../shapes.js";
import type { GrayImage, Point } from "../types.js";
import { COLUMNS, DATA_MODULES, MARKS, ROWS, placeOf } from "./layout.js";
import { EXTENT, LOOSE, edgesOf, fromCorner, pairsBeside } from "./print.js";
import type { Rings } from "./rings.js";

/** Numbers for the modules, of which some stand for nothing. */
export const MODULES = ROWS * COLUMNS;

/** The colour of every module as far as it is the same in all symbols: 1 for dark, 0 for light, 2 for data and 3 for what is under the rings or not there. */
export const KNOWN = new Uint8Array(MODULES).fill(3);
for (const module of DATA_MODULES) KNOWN[module] = 2;
for (const [module, colour] of MARKS) KNOWN[module] = colour;

/** The modules that there are. */
export const EVERY = Uint16Array.from(
  [...KNOWN.keys()].filter((module) => KNOWN[module] !== 3)
);
const PLACES = Array.from({ length: MODULES }, (_, module) =>
  fromCorner(placeOf(module))
);

/** The grid turned about the middle of the rings, and turned over as well if it is mirrored. */
export const turn = (
  grid: Transform,
  angle: number,
  isMirrored: boolean
): Transform => {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const flip = isMirrored ? -1 : 1;
  return {
    a11: flip * (cos * grid.a11 + sin * grid.a21),
    a12: flip * (cos * grid.a12 + sin * grid.a22),
    a13: flip * (cos * grid.a13 + sin * grid.a23),
    a21: cos * grid.a21 - sin * grid.a11,
    a22: cos * grid.a22 - sin * grid.a12,
    a23: cos * grid.a23 - sin * grid.a13,
    a31: grid.a31,
    a32: grid.a32,
    a33: grid.a33
  };
};

/** Where a point is in the image that is given from the middle of the rings. */
const project = (grid: Transform, { x, y }: Point): Point => {
  const w = grid.a13 * x + grid.a23 * y + grid.a33;
  return {
    x: (grid.a11 * x + grid.a21 * y + grid.a31) / w,
    y: (grid.a12 * x + grid.a22 * y + grid.a32) / w
  };
};

/** The modules that say which way up a symbol is, without the two in the corner, which are too far out to be anywhere near yet. */
const ROUND_RINGS = MARKS.flatMap(([module, colour]) => {
  const place = placeOf(module);
  return Math.hypot(place.x, place.y) > 8 ? [] : [{ place, colour }];
});

/** How well the modules that say which way up a symbol is go with a grid: up to 1. */
export const agreement = (
  image: GrayImage,
  grid: Transform,
  dark: number,
  light: number
): number => {
  const middle = (dark + light) / 2;
  const half = (light - dark) / 2;
  let sum = 0;
  for (const { place, colour } of ROUND_RINGS) {
    const at = project(grid, place);
    const darkness = (middle - brightness(image, at.x, at.y)) / half;
    sum += Math.max(-1, Math.min(1, colour === 1 ? darkness : -darkness));
  }
  return sum / ROUND_RINGS.length;
};

/** How far from the middle of a module it is looked at. */
const SPREAD = 0.27;
/** Where that is: in the middle and at six places round it. */
const LOOKS: readonly Point[] = [
  { x: 0, y: 0 },
  ...Array.from({ length: 6 }, (_, i) => ({
    x: Math.cos((Math.PI * i) / 3),
    y: Math.sin((Math.PI * i) / 3)
  }))
];

/** Average brightness of every module, over the middle of each. */
export const sample = (image: GrayImage, grid: Grid): Float32Array => {
  const grays = new Float32Array(MODULES);
  for (const module of EVERY) {
    const { x, y } = PLACES[module];
    const at = placeOn(grid, x, y);
    // Across so little of the symbol it is as good as flat.
    const right = placeOn(grid, x + SPREAD, y);
    const below = placeOn(grid, x, y + SPREAD);
    let sum = 0;
    for (const look of LOOKS) {
      sum += brightness(
        image,
        at.x + look.x * (right.x - at.x) + look.y * (below.x - at.x),
        at.y + look.x * (right.y - at.y) + look.y * (below.y - at.y)
      );
    }
    grays[module] = sum / LOOKS.length;
  }
  return grays;
};

/** Points in the part of the symbol that the rings and the groups round them take up, from the middle of the rings. They stand for how a grid lies there. */
const HOLD_AT: readonly Point[] = [
  { x: 0, y: 0 },
  ...[3, 6.5].flatMap((radius) =>
    Array.from({ length: 6 }, (_, i) => ({
      x: radius * Math.cos((Math.PI * i) / 3),
      y: radius * Math.sin((Math.PI * i) / 3)
    }))
  )
];
const landmarksOf = (locate: (point: Point) => Point): Landmark[] =>
  HOLD_AT.map((point) => {
    const { x: column, y: row } = fromCorner(point);
    return { column, row, ...locate(point) };
  });

/** Times that the camera is moved to the edges. */
const PASSES = 4;

/** A symbol whose rings and marks were found, taken to be flat. */
export interface Flat {
  /** The grid that all of the fixed patterns together give. */
  readonly settled: Grid;
  /** The one they give if the rings are taken to be as large as they should be next to the modules. In a blurred image there is no telling. */
  readonly ideal: Grid;
  /** The edges that the first was laid by, with the rings as large as they turned out to be. */
  readonly edges: Edges;
}

/** Lay a flat grid by the fixed patterns, or return `null` if no camera sees one like that. */
export const layFlat = (
  image: GrayImage,
  { grid, radii }: Rings,
  contrast: number
): Flat | null => {
  const start = gridThrough(
    image,
    EXTENT,
    null,
    landmarksOf((point) => project(grid, point))
  );
  if (start === null) return null;
  const settleWith = (loose?: typeof LOOSE): ReturnType<typeof settleOnLines> =>
    settleOnLines(image, start, edgesOf(radii), contrast, PASSES, {
      mayBleed: true,
      loose
    });
  const { grid: settled, edges } = settleWith(LOOSE);
  return { settled, ideal: settleWith().grid, edges };
};

/** How much nearer one side of a symbol is than a grid has it: how many modules that moves a point which is {@link HALF} from the middle of the rings, to the right and down. */
type Lean = readonly [across: number, down: number];
/** Half the width of a symbol, in modules. */
const HALF = 15;
/** Between one lean and the next. In the image a module at the edge that is off by half of this still reads. */
const LEAN = 0.45;
/** What is left open by the rings and the marks of a flat symbol is mostly how it leans, because that hardly shows so near the middle. These are the leans to guess at, the least first. */
const LEANS: readonly Lean[] = [-2, -1, 0, 1, 2]
  .flatMap((down) =>
    [-2, -1, 0, 1, 2].map((across): Lean => [across * LEAN, down * LEAN])
  )
  .filter((lean) => Math.hypot(...lean) > 0)
  .toSorted((a, b) => Math.hypot(...a) - Math.hypot(...b));
/** How many of them there are right round a grid. */
const NEAREST = 8;

/** How strong to take the lens to be that looks at a surface. The rings and the marks do not show it. */
const LENS = 0.3;

/** The same grid with a lean, or one over a surface that lies where it does in the middle. */
const layOver = (
  image: GrayImage,
  grid: Grid,
  shape: Shape | null,
  [across, down]: Lean = [0, 0]
): Grid | null =>
  gridThrough(
    image,
    EXTENT,
    shape,
    landmarksOf(({ x, y }) => {
      const nearer = 1 + (across * x + down * y) / HALF ** 2;
      const at = fromCorner({ x: x / nearer, y: y / nearer });
      return placeOn(grid, at.x, at.y);
    }),
    undefined,
    LENS
  );

function* leaning(
  image: GrayImage,
  grid: Grid,
  leans: readonly Lean[]
): Generator<Grid> {
  for (const lean of leans) {
    const laid = layOver(image, grid, grid.shape, lean);
    if (laid !== null) yield laid;
  }
}

/** The grids to guess at first: the flat one with rings of the size they should be, and those that are hardly different from either. They are the same ones in the same order for every symbol. */
export function* guessNear(
  image: GrayImage,
  { settled, ideal }: Flat
): Generator<Grid> {
  yield ideal;
  yield* leaning(image, settled, LEANS.slice(0, NEAREST));
  yield* leaning(image, ideal, LEANS.slice(0, NEAREST));
}

/** Some of the list of surfaces: these ways to curve with each of these turns, and how many to read once they are laid. */
interface Round {
  readonly ways: readonly number[];
  readonly turns: readonly number[];
  readonly read: number;
}
const EVEN = [0, 2, 4, 6, 8, 10, 12, 14];
const ODD = [1, 3, 5, 7, 9, 11, 13, 15];
const ROUNDS: readonly Round[] = [
  { ways: EVEN, turns: [32, 64], read: 3 },
  { ways: ODD, turns: [32, 64], read: 3 },
  { ways: [...EVEN, ...ODD], turns: [48, 80], read: 6 },
  { ways: [...EVEN, ...ODD], turns: [24, 40, 56, 72], read: 32 }
];
/** How many of the surfaces that show best to come back to in the end. */
const AGAIN = 24;
/** How far to either side of an edge to look at whether it shows, as a share of the way to the middle of the ring. */
const CLOSE = 0.3;

/**
 * The grids to guess at for a symbol that has a primary message and does not read flat: 128 surfaces from the list, the flat ones that lean further, and the best surfaces once more with leans.
 *
 * Each surface is laid whole, with its camera moved once to the edges of the rings and the marks. How well those show through it then says which to read first. They show nearly as well through one that is somewhat off, so all of them have their turn.
 */
export function* guessFar(
  image: GrayImage,
  { settled, ideal, edges }: Flat,
  contrast: number,
  expired: () => boolean
): Generator<Grid> {
  const lay = (shape: Shape): Settled | null => {
    const start = layOver(image, settled, shape);
    if (start === null) return null;
    // How large the rings seem depends on how the symbol curves, so each surface has its own say in that.
    const { grid, edges: printed } = settleOnLines(
      image,
      start,
      edges,
      contrast,
      1,
      { mayBleed: true, isLensHeld: true, loose: LOOSE }
    );
    // One round of settling looks at how they show and moves nothing.
    return settle(image, grid, pairsBeside(printed, CLOSE), contrast, 1);
  };

  const laid: Settled[] = [];
  const isRead = new Set<Settled>();
  function* best(count: number): Generator<Grid> {
    laid.sort((a, b) => b.score - a.score);
    for (const one of laid.filter((it) => !isRead.has(it)).slice(0, count)) {
      isRead.add(one);
      yield one.grid;
    }
  }
  for (const { ways, turns, read } of ROUNDS) {
    const entries = turns.flatMap((turned) =>
      ways.map((way) => [way, turned] as const)
    );
    for (const shape of shapesOf(entries)) {
      if (expired()) return;
      const one = lay(shape);
      if (one !== null) laid.push(one);
    }
    yield* best(read);
  }
  yield* leaning(image, settled, LEANS.slice(NEAREST));
  yield* leaning(image, ideal, LEANS.slice(NEAREST));
  yield* best(Infinity);
  for (const { grid } of laid.slice(0, AGAIN)) {
    if (expired()) return;
    yield* leaning(image, grid, LEANS.slice(0, NEAREST));
  }
}
