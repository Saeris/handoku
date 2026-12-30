import { encodeQR } from "etiket/qr";
import { describe, expect, it } from "vite-plus/test";
import { createLayers, laidThrough, findersOf, outlineOn } from "../qr/grid.js";
import type { Pose } from "../qr/pose.js";
import { placeOn, type Grid } from "../shapes.js";
import type { GrayImage, Point } from "../types.js";
import { photographWrapped, wrap, type Wrapping } from "./render.js";

const MODULE = 5;
const never = (): boolean => false;

/** A symbol wrapped round something, and where its finders are seen, which is all that `createLayers` is told. */
const wrapped = (
  version: number,
  curve: Pick<Wrapping, "way" | "turn">
): {
  readonly image: GrayImage;
  readonly size: number;
  readonly trio: Readonly<Record<"topLeft" | "topRight" | "bottomLeft", Pose>>;
  readonly poseAt: (column: number, row: number, shifted?: number) => Pose;
  /** How far the worst of the four corners is from where it is seen, in modules. */
  readonly offBy: (corners: readonly Point[]) => number;
} => {
  const matrix = encodeQR(`HANDOKU 7`, { version });
  const size = matrix.length;
  const wrapping = { module: MODULE, ...curve };
  const image = photographWrapped(matrix, wrapping);
  const seenAt = (column: number, row: number): Point => {
    const half = size / 2;
    const at = wrap(column - half, row - half, half, wrapping);
    return { x: at.x + image.width / 2, y: at.y + image.height / 2 };
  };
  const poseAt = (column: number, row: number, shifted = 0): Pose => {
    const middle = seenAt(column, row);
    const [left, right] = [-0.5, 0.5].map((by) => seenAt(column + by, row));
    const [above, below] = [-0.5, 0.5].map((by) => seenAt(column, row + by));
    return {
      x: middle.x - 0.5 + shifted * MODULE,
      y: middle.y - 0.5,
      ux: right.x - left.x,
      uy: right.y - left.y,
      vx: below.x - above.x,
      vy: below.y - above.y,
      score: 1
    };
  };
  return {
    image,
    size,
    poseAt,
    trio: {
      topLeft: poseAt(3.5, 3.5),
      topRight: poseAt(size - 3.5, 3.5),
      bottomLeft: poseAt(3.5, size - 3.5)
    },
    offBy: (corners) => {
      const seen = [
        seenAt(0, 0),
        seenAt(size, 0),
        seenAt(size, size),
        seenAt(0, size)
      ];
      const off = corners.map(({ x, y }, i) =>
        Math.hypot(x - seen[i].x, y - seen[i].y)
      );
      return Math.max(...off) / MODULE;
    }
  };
};

const cornersOf = (grid: Grid | undefined): readonly Point[] => {
  if (grid === undefined) throw new Error(`No camera sees it like that`);
  const { columns, rows } = grid;
  return [
    placeOn(grid, 0, 0),
    placeOn(grid, columns, 0),
    placeOn(grid, columns, rows),
    placeOn(grid, 0, rows)
  ];
};

describe(`laying a QR code by its finders`, () => {
  it.each([
    [
      `far enough from where a flat grid has it, or a curve hides most of them`,
      14,
      { way: 1.6, turn: 0.8 }
    ],
    [
      `no farther than that, or data that resembles one is taken for it`,
      10,
      { way: 0.4, turn: 0.5 }
    ]
  ])(`looks for each alignment pattern %s`, (_, version, curve) => {
    const { image, size, trio, offBy } = wrapped(version, curve);
    const [layer] = createLayers(image, trio, size, [], never);
    const across = Math.cos(curve.way);
    const down = Math.sin(curve.way);
    const laid = layer({ across, down, turn: curve.turn });
    expect(offBy(cornersOf(laid?.grid))).toBeLessThan(0.5);
  });

  it(`does without the alignment pattern as well, because what was found where it should be can be something else`, () => {
    const { image, size, trio, poseAt, offBy } = wrapped(3, {
      way: 0,
      turn: 0.01
    });
    const middle = size - 6.5;
    const pose = poseAt(middle, middle, 4);
    const elsewhere = { pose, column: middle, row: middle, reach: 2 };
    const off = createLayers(image, trio, size, [elsewhere], never).map(
      (layer) => offBy(cornersOf(layer(null)?.grid))
    );
    expect(off).toHaveLength(2);
    expect(Math.max(...off)).toBeGreaterThan(1);
    expect(Math.min(...off)).toBeLessThan(0.1);
  });
});

describe(`the outline of a QR code`, () => {
  it(`is moved to the edges of what is printed, because the patterns show as well through a grid that is a little off`, () => {
    const { image, size, trio, offBy } = wrapped(3, { way: 0, turn: 0.01 });
    const aside = Object.values(trio).map(({ x, ...pose }) => ({
      ...pose,
      x: x + 0.2 * MODULE
    }));
    const [topLeft, topRight, bottomLeft] = aside;
    const finders = findersOf({ topLeft, topRight, bottomLeft }, size);
    const grid = laidThrough(image, finders, size, null);
    if (grid === null) throw new Error(`No camera sees it like that`);
    expect(offBy(cornersOf(grid))).toBeGreaterThan(0.15);
    expect(offBy(outlineOn(image, trio, grid))).toBeLessThan(0.05);
  });
});
