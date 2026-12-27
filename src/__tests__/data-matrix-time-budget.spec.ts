import { describe, expect, it } from "vite-plus/test";
import { binarize } from "../binarize.js";
import { findShapes } from "../datamatrix/contours.js";
import { findLegs } from "../datamatrix/finder.js";
import {
  gridThrough,
  knownModules,
  placeGrid,
  settleGrid,
  type Corners
} from "../datamatrix/grid.js";
import { SYMBOL_SIZES } from "../datamatrix/sizes.js";
import { followTiming } from "../datamatrix/timing.js";
import { bendToFinder, bendToModules, flatWarp } from "../datamatrix/warp.js";
import type { BitMatrix, GrayImage } from "../types.js";
import { encodeWithBwip } from "./helpers/data-matrix.js";
import { noise, photograph } from "./render.js";

const never = (): boolean => false;

/** Counts what is read from the arrays it watches, and the most of it between two looks at the clock. */
const makeMeter = (stopAt = Infinity) => {
  let total = 0;
  let since = 0;
  let longest = 0;
  let looks = 0;
  let late = 0;
  const watch = <T extends Uint8Array | Uint8ClampedArray | Int32Array>(
    array: T
  ): T =>
    new Proxy(array, {
      get: (target, key) => {
        total++;
        since++;
        if (looks >= stopAt) late++;
        longest = Math.max(longest, since);
        return Reflect.get(target, key) as unknown;
      }
    });
  return {
    expired: (): boolean => {
      since = 0;
      return ++looks >= stopAt;
    },
    watchImage: (image: GrayImage): GrayImage => ({
      ...image,
      data: watch(image.data)
    }),
    watchMatrix: (matrix: BitMatrix): BitMatrix => ({
      ...matrix,
      bits: watch(matrix.bits)
    }),
    watch,
    read: () => ({ total, longest, looks, late })
  };
};
type Meter = ReturnType<typeof makeMeter>;

/** Bars joined at the left. One outline goes round all of them, and cutting it at the tip of one leaves the rest as they were. */
const comb = (teeth: number, length: number): BitMatrix => {
  const width = length + 8;
  const height = teeth * 4 + 8;
  const bits = Uint8Array.from({ length: width * height }, (_, i) => {
    const x = (i % width) - 4;
    const y = Math.trunc(i / width) - 4;
    if (x < 0 || x >= length || y < 0 || y >= teeth * 4 - 2) return 0;
    return x < 2 || y % 4 < 2 ? 1 : 0;
  });
  return { bits, width, height };
};

const random = noise(7);
const SPECKLED = binarize({
  data: new Uint8ClampedArray(120 * 1200).map(() => 128 + 127 * random()),
  width: 120,
  height: 1200
});
const COMB = comb(200, 200);

const MODULE = 6;
const SIDE = 32;
const CORNERS: Corners = [
  { x: 20, y: 20 },
  { x: 20 + SIDE * MODULE, y: 20 },
  { x: 20 + SIDE * MODULE, y: 20 + SIDE * MODULE },
  { x: 20, y: 20 + SIDE * MODULE }
];
const [TOP_LEFT, , BOTTOM_RIGHT, BOTTOM_LEFT] = CORNERS;
const symbol = encodeWithBwip(`HANDOKU 7`, { version: `32x32` });
const IMAGE = photograph(
  Array.from({ length: SIDE }, (_, y) =>
    Array.from({ length: SIDE }, (__, x) => symbol.bits[y * SIDE + x] === 1)
  ),
  { width: 40 + SIDE * MODULE, height: 40 + SIDE * MODULE, corners: CORNERS }
);

const sizeOf = (side: number) => {
  const size = SYMBOL_SIZES.find(
    ({ rows, columns }) => rows === side && columns === side
  );
  if (size === undefined) throw new Error(`There is no such size`);
  return size;
};
const SIZE = sizeOf(SIDE);
const KNOWN = knownModules(SIZE);
const gridOf = (corners: Corners) => {
  const grid = gridThrough(SIZE, corners);
  if (grid === null) throw new Error(`The corners are not a quadrilateral`);
  return grid;
};
const GRID = gridOf(CORNERS);
const FIT = { corners: CORNERS, grid: GRID, score: 0 };
/** Nodes the grid is bent at, along a side of it. */
const NODES = flatWarp(SIZE).nodesAcross;
const SOFT = Float32Array.from(symbol.bits, (bit) => bit * 2 - 1);

/** How many times over an outline is read while the legs along a comb are looked for. */
const passesOver = (teeth: number): number => {
  const matrix = comb(teeth, 200);
  const [shape] = findShapes(matrix, 12, never);
  const { watch, read } = makeMeter();
  const outline = watch(shape.outline);
  findLegs(matrix, { ...shape, outline }, 12, never);
  return read().total / shape.outline.length;
};

/**
 * A viewfinder calls the decoder between frames, so running over its budget is a frozen preview.
 *
 * What bounds the overrun is the work done between looks at the clock. That can be counted, where the time it takes depends on the machine and on what else it is doing. The share is of all that a step reads when it is left to finish: without the looks, it would be the whole.
 */
describe(`steps of the Data Matrix decoder that take long enough to overrun`, () => {
  it.each<[string, number, (meter: Meter) => void]>([
    [
      `looking for shapes, every few rows`,
      1 / 16,
      ({ watchMatrix, expired }) =>
        findShapes(watchMatrix(SPECKLED), 12, expired)
    ],
    [
      `following one outline, which can be as long as a page of ruled lines`,
      1 / 8,
      ({ watchMatrix, expired }) => findShapes(watchMatrix(COMB), 12, expired)
    ],
    [
      `following an alternating edge, at every ray`,
      1 / 50,
      ({ watchImage, expired }) =>
        followTiming(
          watchImage(IMAGE),
          BOTTOM_LEFT,
          TOP_LEFT,
          BOTTOM_RIGHT,
          MODULE,
          200,
          expired
        )
    ],
    [
      `placing a grid, for each group of corners`,
      1 / 8,
      ({ watchImage, expired }) =>
        placeGrid(watchImage(IMAGE), SIZE, CORNERS, 200, expired)
    ],
    [
      `settling a grid, for each group of corners`,
      1 / 8,
      ({ watchImage, expired }) =>
        settleGrid(watchImage(IMAGE), SIZE, FIT, 200, expired)
    ],
    [
      `bending a grid to the finder, at every node along the edges`,
      1 / NODES,
      ({ watchImage, expired }) =>
        bendToFinder(
          watchImage(IMAGE),
          SIZE,
          GRID,
          KNOWN,
          { top: null, right: null },
          expired
        )
    ],
    [
      `bending a grid to the modules, at every node`,
      3 / NODES ** 2,
      ({ watchImage, expired }) =>
        bendToModules(
          watchImage(IMAGE),
          SIZE,
          GRID,
          flatWarp(SIZE),
          SOFT,
          KNOWN,
          expired
        )
    ]
  ])(`%s`, (_, share, run) => {
    const patient = makeMeter();
    run(patient);
    const { total, longest, looks } = patient.read();
    expect(longest).toBeLessThanOrEqual(share * total);

    for (const stopAt of [1, 2, Math.floor(looks / 2)]) {
      const hurried = makeMeter(stopAt);
      run(hurried);
      expect(hurried.read().late).toBeLessThanOrEqual(share * total);
    }
  });

  it(`looks at the clock while it cuts an outline into edges, and stops there`, () => {
    const [shape] = findShapes(COMB, 12, never);
    const meter = makeMeter();
    findLegs(COMB, shape, 12, meter.expired);
    // Each tooth is a cut, and each cut passes over what is left of the outline.
    expect(meter.read().looks).toBeGreaterThan(200 / 10);

    const hurried = makeMeter(2);
    findLegs(COMB, shape, 12, hurried.expired);
    expect(hurried.read().looks).toBe(2);
  });

  it(`does not go through a whole outline again for every tooth of a comb, which took seconds on a ruled page`, () => {
    expect(passesOver(200)).toBeLessThan(2 * passesOver(50));
  });
});

describe(`numbers that are not numbers`, () => {
  it(`do not send a node back and forth for ever, because nothing looks at the clock there`, () => {
    let reads = 0;
    const image: GrayImage = {
      ...IMAGE,
      get width() {
        // A loop with no end cannot be timed out from outside, so it is broken from inside.
        if (++reads > 1e6) throw new Error(`It would never have ended`);
        return IMAGE.width;
      }
    };
    const lost = flatWarp(SIZE);
    lost.dx.fill(Number.NaN);
    expect(
      bendToModules(image, SIZE, GRID, lost, SOFT, KNOWN, never)
    ).not.toBeNull();
  });

  it(`do not come of a boundary on the horizon of the grid, where no module can be`, () => {
    // In perspective, the columns close in on x = 10 and never reach it.
    const grid = {
      a11: 1,
      a12: 0,
      a13: 0.1,
      a21: 0,
      a22: 1,
      a23: 0,
      a31: 0,
      a32: 0,
      a33: 1
    };
    const horizon = Array.from({ length: SIDE - 1 }, () => ({ x: 10, y: 5 }));
    const warp = bendToFinder(
      IMAGE,
      SIZE,
      grid,
      KNOWN,
      { top: horizon, right: horizon },
      never
    );
    expect(warp?.dx.every(Number.isFinite)).toBe(true);
    expect(warp?.dy.every(Number.isFinite)).toBe(true);
  });
});
