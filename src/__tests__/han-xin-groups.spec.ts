import { describe, expect, it } from "vite-plus/test";
import {
  searchCorners,
  type Axis,
  type CornerCandidate
} from "../hanxin/finders.js";
import { placeMissing } from "../hanxin/grid.js";
import { groupCorners, type Group } from "../hanxin/groups.js";
import { randoms } from "./helpers/linear.js";

/** Where a symbol lies and how large it is, in modules of so many pixels. */
interface Laid {
  readonly x?: number;
  readonly y?: number;
  /** In degrees. */
  readonly turn?: number;
  readonly columns: number;
  readonly rows?: number;
  readonly module?: number;
}

const QUARTER = Math.PI / 2;

/** The four corner patterns of a symbol, from the top left clockwise, as the search finds them. */
const patternsOf = ({
  x = 0,
  y = 0,
  turn = 0,
  columns,
  rows = columns,
  module = 4
}: Laid): CornerCandidate[] => {
  const angle = (turn * Math.PI) / 180;
  // The middle of each square, and how many quarter turns from the right the first of its sides with lines is.
  const places = [
    [5.5, 5.5, 2],
    [columns - 5.5, 5.5, 3],
    [columns - 5.5, rows - 5.5, 0],
    [1.5, rows - 1.5, 3]
  ];
  return places.map(([column, row, first]) => {
    const side = (quarters: number): Axis => ({
      dx: Math.cos(angle + quarters * QUARTER),
      dy: Math.sin(angle + quarters * QUARTER),
      module
    });
    return {
      x: x + module * (column * Math.cos(angle) - row * Math.sin(angle)),
      y: y + module * (column * Math.sin(angle) + row * Math.cos(angle)),
      sides: [side(first), side(first + 1)],
      quality: 1
    };
  });
};

const costOf = (patterns: readonly CornerCandidate[]): number =>
  groupCorners(patterns)[0].cost;

const isWhole = ({ corners }: Group): boolean => !corners.includes(null);

describe(`which corner patterns are of one Han Xin symbol`, () => {
  it.each([0, 45, 200])(
    `is seen in how each lies to its neighbours, with the symbol turned by %i degrees`,
    (turn) => {
      const patterns = patternsOf({ columns: 41, turn });
      const [whole, ...parts] = groupCorners(patterns.toReversed());
      expect(whole.corners).toStrictEqual(patterns);
      expect(whole.size).toBeCloseTo(41);
      // And each corner can be the one that is missing.
      expect(
        parts
          .map(({ corners }) => corners.indexOf(null))
          .toSorted((a, b) => a - b)
      ).toEqual([0, 1, 2, 3]);
      for (const { corners, size } of parts) {
        expect(size).toBeCloseTo(41);
        for (const [i, corner] of corners.entries()) {
          if (corner !== null) expect(corner).toBe(patterns[i]);
        }
      }
    }
  );

  it(`is not mixed up between the labels on a table, because each group that is not a symbol takes from the time for those that are`, () => {
    const labels = [
      { x: 0, y: 0, turn: 10, columns: 35 },
      { x: 400, y: 20, turn: 75, columns: 35 },
      { x: 60, y: 420, turn: 200, columns: 35 },
      { x: 420, y: 430, turn: 320, columns: 35 }
    ].map(patternsOf);
    const groups = groupCorners(labels.flat());
    expect(groups.filter(isWhole)).toHaveLength(labels.length);
    for (const { corners } of groups) {
      const own = corners.filter((corner) => corner !== null);
      expect(
        labels.some((label) => own.every((corner) => label.includes(corner)))
      ).toBe(true);
    }
  });

  it(`is nothing where the patterns lie as they do at other corners`, () => {
    const [a, b, c, d] = patternsOf({ columns: 41 });
    const swapped = [
      { ...a, sides: c.sides },
      { ...b, sides: d.sides },
      { ...c, sides: a.sides },
      { ...d, sides: a.sides }
    ];
    expect(groupCorners(swapped)).toEqual([]);
  });

  it.each([
    [`smaller than the smallest`, { columns: 17 }],
    [`larger than the largest`, { columns: 225 }],
    [`half as high as it is wide`, { columns: 80, rows: 40 }]
  ])(
    `is nothing where the symbol would be %s, because there is no such version`,
    (_, laid) => {
      expect(groupCorners(patternsOf(laid))).toEqual([]);
    }
  );

  it(`goes round, so that a second pattern in the place of one makes a second group and no more`, () => {
    const patterns = patternsOf({ columns: 41 });
    const second = { ...patterns[0], x: patterns[0].x + 1 };
    const groups = groupCorners([second, ...patterns]).filter(isWhole);
    expect(groups.map(({ corners }) => corners[0])).toEqual([
      patterns[0],
      second
    ]);
  });

  it(`comes later the less it is like one, because the time can be over before the last of them is gone into`, () => {
    const [a, b, c, d] = patternsOf({ columns: 23 });
    expect(costOf([a, b, c, d])).toBeCloseTo(0);
    // Wider than it is high.
    const wide = patternsOf({ columns: 47, rows: 41 });
    expect(costOf(wide)).toBeGreaterThan(0.2);
    // As long on every side, but not as its patterns lie.
    const [skewed, more] = [c, d].map((one) => ({ ...one, x: one.x + 10 }));
    expect(costOf([a, b, skewed, more])).toBeGreaterThan(0.2);
    // A stain can look like a pattern.
    const stained = { ...c, quality: 0.4 };
    expect(costOf([a, b, stained, d])).toBeGreaterThan(0.2);
  });

  it(`is no more than a few of those that look most like one, in a picture that is tiled with patterns`, () => {
    const tiles = [0, 1, 2].flatMap((i) =>
      [0, 1, 2].flatMap((j) =>
        patternsOf({ x: 170 * i, y: 170 * j, columns: 35 })
      )
    );
    const groups = groupCorners(tiles);
    expect(groups.filter(isWhole)).toHaveLength(8);
    expect(groups).toHaveLength(16);
  });
});

describe(`the place of a corner pattern that is missing`, () => {
  /** A symbol of 41 modules a side seen at a slant that leaves its sides parallel, by where the squares of its patterns are. */
  const seen = [
    [5.5, 5.5],
    [35.5, 5.5],
    [35.5, 35.5],
    [1.5, 39.5]
  ].map(([column, row]) => ({
    column,
    row,
    x: 200 + 5 * column - 2 * row,
    y: 90 + 1.5 * column + 4 * row
  }));

  it.each([0, 1, 2, 3])(
    `is worked out from the other three when it is number %i, so that it is looked for where it is`,
    (missing) => {
      const found = seen.map((corner, i) => (i === missing ? null : corner));
      const placed = placeMissing(found, 41);
      expect(placed).toMatchObject({
        column: seen[missing].column,
        row: seen[missing].row
      });
      expect(placed?.x).toBeCloseTo(seen[missing].x, 9);
      expect(placed?.y).toBeCloseTo(seen[missing].y, 9);
    }
  );

  it(`is nowhere when none is missing, or more than one, because two do not say how the symbol lies`, () => {
    expect(placeMissing(seen, 41)).toBeNull();
    expect(placeMissing([null, null, seen[2], seen[3]], 41)).toBeNull();
  });
});

describe(`what is taken for a corner pattern of a Han Xin symbol`, () => {
  it(`is hardly anything in a picture of random squares, because whatever is takes time to group`, () => {
    const random = randoms(5);
    const [cells, module] = [100, 4];
    const isDark = Array.from({ length: cells * cells }, () => random() < 0.5);
    const width = cells * module;
    const bits = Uint8Array.from({ length: width * width }, (_, i) => {
      const column = Math.trunc((i % width) / module);
      const row = Math.trunc(Math.trunc(i / width) / module);
      return Number(isDark[row * cells + column]);
    });
    const found = searchCorners({ bits, width, height: width });
    expect(found.length).toBeLessThan(12);
  });
});
