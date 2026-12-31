import { afterEach, describe, expect, it } from "vite-plus/test";
import {
  SHAPES,
  apart,
  gridThrough,
  layInTurn,
  layShapes,
  outlineGrid,
  pairsOf,
  placeOn,
  sampleGrid,
  settle,
  settleOnEdges,
  settleOutwards,
  type Grid,
  type Landmark,
  type Print,
  type Layer,
  type Shape
} from "../shapes.js";
import type { GrayImage, Point } from "../types.js";
import { randoms } from "./helpers/linear.js";
import {
  photograph,
  photographWrapped,
  wrap,
  type Wrapping
} from "./render.js";

const never = (): boolean => false;

const SIDE = 25;
const EXTENT = { columns: SIDE, rows: SIDE };

/** A symbol with a frame that every one of its size has, solid on two sides and alternating on the others, a cross through its middle, and anything at all in between. */
const printedAt = (x: number, y: number): number => {
  if (x < 0 || y < 0 || x >= SIDE || y >= SIDE) return 0;
  if (x === 0 || y === SIDE - 1) return 1;
  if (y === 0) return (x + 1) % 2;
  if (x === SIDE - 1) return y % 2;
  if (x === 12) return (y + 1) % 2;
  return y === 12 ? (x + 1) % 2 : 2;
};
const data = randoms(3);
const MATRIX = Array.from({ length: SIDE }, (_, y) =>
  Array.from({ length: SIDE }, (__, x) => {
    const colour = printedAt(x, y);
    return colour === 2 ? data() < 0.5 : colour === 1;
  })
);
const PAIRS = pairsOf(EXTENT, printedAt, 400);
const CONTRAST = 200;

/** On the list are neither the way it curves nor how tightly. */
const WRAPPING: Wrapping = { module: 6, way: 0.3, turn: 0.7 };
const WRAPPED = photographWrapped(MATRIX, WRAPPING);

const seenAt = (column: number, row: number): Point => {
  const at = wrap(column - SIDE / 2, row - SIDE / 2, SIDE / 2, WRAPPING);
  return { x: at.x + WRAPPED.width / 2, y: at.y + WRAPPED.height / 2 };
};
const landmarkAt = (column: number, row: number): Landmark => ({
  column,
  row,
  ...seenAt(column, row)
});
/** Twelve points along the outline and one in the middle. */
const OUTLINE = [
  ...[0, 8, 17].flatMap((i) => [
    landmarkAt(i, 0),
    landmarkAt(SIDE, i),
    landmarkAt(SIDE - i, SIDE),
    landmarkAt(0, SIDE - i)
  ]),
  landmarkAt(12.5, 12.5)
];
const shapeOf = ({ way, turn }: Wrapping): Shape => ({
  across: Math.cos(way),
  down: Math.sin(way),
  turn
});

/** The farthest that a grid is from where the modules are, in modules. */
const offBy = (grid: Grid): number => {
  let most = 0;
  for (let row = 0.5; row < SIDE; row++) {
    for (let column = 0.5; column < SIDE; column++) {
      const at = placeOn(grid, column, row);
      const seen = seenAt(column, row);
      most = Math.max(most, Math.hypot(at.x - seen.x, at.y - seen.y));
    }
  }
  return most / WRAPPING.module;
};
/** The share of the modules that read as the wrong colour. */
const misread = (image: GrayImage, grid: Grid): number =>
  sampleGrid(image, grid).reduce(
    (wrong, gray, i) =>
      gray < 125 === MATRIX[Math.trunc(i / SIDE)][i % SIDE] ? wrong : wrong + 1,
    0
  ) /
  SIDE ** 2;

const laid = (
  shape: Shape | null,
  landmarks: readonly Landmark[] = OUTLINE
): Grid => {
  const grid = gridThrough(WRAPPED, EXTENT, shape, landmarks);
  if (grid === null) throw new Error(`No camera sees it like that`);
  return grid;
};
/** A symbol that curves by so little that a flat grid is nearly as good, seen as faintly as in a photograph, with that and the right one. */
const gently = (turn: number): { print: Print; flat: Grid; right: Grid } => {
  const curve: Wrapping = { module: 6, way: 0, turn };
  const image = photographWrapped(MATRIX, curve);
  const landmarks = OUTLINE.map(({ column, row }) => {
    const at = wrap(column - SIDE / 2, row - SIDE / 2, SIDE / 2, curve);
    const middle = image.width / 2;
    return { column, row, x: middle + at.x, y: middle + at.y };
  });
  const [flat, right] = [null, shapeOf(curve)].map((shape) => {
    const grid = gridThrough(image, EXTENT, shape, landmarks);
    if (grid === null) throw new Error(`No camera sees it like that`);
    return grid;
  });
  const print = { image, pairs: PAIRS, contrast: 1.2 * CONTRAST };
  return { print, flat, right };
};
const PRINT: Print = { image: WRAPPED, pairs: PAIRS, contrast: CONTRAST };
const layer: Layer = (shape) => {
  const grid = gridThrough(WRAPPED, EXTENT, shape, OUTLINE);
  return grid && settle(WRAPPED, grid, PAIRS, CONTRAST);
};

/** The corners of the symbol seen from straight above, with the last of them off by so many modules. */
const cornersOff = (by: number): Landmark[] =>
  [
    [0, 0],
    [SIDE, 0],
    [SIDE, SIDE],
    [0, SIDE]
  ].map(([column, row]) => {
    const off = column + row === 2 * SIDE ? by : 0;
    return {
      column,
      row,
      x: 30 + 6 * (column + off),
      y: 30 + 6 * (row + off)
    };
  });

/** Laid over an image of 100 by 100 so that seven modules and more hang over every side. */
const OVERHANGING = laid(
  null,
  cornersOff(0).map(({ column, row }) => ({
    column,
    row,
    x: 10 * column - 75,
    y: 10 * row - 75
  }))
);

/** The pairs in the first so many rows and columns. */
const within = (reach: number) =>
  pairsOf(
    EXTENT,
    (x, y) => (Math.max(x, y) < reach ? printedAt(x, y) : 2),
    400
  );
/** What pairs count for together. */
const weightOf = (pairs: Float64Array): number =>
  pairs.reduce((sum, value, i) => (i % 5 === 4 ? sum + value : sum), 0);
/** How many grids are laid while the shape of a symbol is guessed. */
const countFor = (image: GrayImage): number => {
  let count = 0;
  layShapes(
    EXTENT,
    [
      (shape) => {
        count++;
        const grid = gridThrough(WRAPPED, EXTENT, shape, OUTLINE);
        return grid && settle(image, grid, PAIRS, CONTRAST);
      }
    ],
    [],
    never
  );
  return count;
};

/** The ways that are gone through first for a symbol of some size, as ten times how far each goes down. */
const ways = (columns: number, rows: number): Set<number> => {
  const seen = new Set<number>();
  layShapes(
    { columns, rows },
    [
      (shape) => {
        if (shape !== null) seen.add(Math.round(10 * shape.down));
        return null;
      }
    ],
    [],
    never
  );
  return seen;
};
/** The tightest turn that a large symbol is laid with. */
const turns = (isThorough: boolean): number => {
  let tightest = 0;
  layShapes(
    { columns: 141, rows: 141 },
    [
      (shape) => {
        tightest = Math.max(tightest, shape?.turn ?? 0);
        return null;
      }
    ],
    [],
    never,
    isThorough
  );
  return tightest;
};

describe(`a grid through landmarks`, () => {
  it(`is right between them as well when the shape is, because the camera is all there is to find`, () => {
    expect(offBy(laid(shapeOf(WRAPPING)))).toBeLessThan(0.05);
    expect(offBy(laid(null))).toBeGreaterThan(0.7);
  });

  it(`has no numbers in it that are not numbers when it curves so little that there is nothing to divide by`, () => {
    const grid = laid({ across: 1, down: 0, turn: 0 });
    expect(grid.camera.every(Number.isFinite)).toBe(true);
    const { x, y } = placeOn(grid, 3, 4);
    expect(Number.isFinite(x) && Number.isFinite(y)).toBe(true);
  });

  it(`only moves the surface, turns it and looks at it from closer by, whatever the landmarks say, because a shape that gives way to them goes through a wrong one just as well`, () => {
    // Squeezed to half its width and with one corner pulled out, as nothing that is wrapped round a cylinder looks.
    const pulled = OUTLINE.map(({ column, row, x, y }) => ({
      column,
      row,
      x: x / 2,
      y: column === SIDE && row === SIDE ? y + 40 : y
    }));
    for (const turn of [-0.9, 0.3, 1.2]) {
      const { camera, pose } = laid({ across: 0.6, down: 0.8, turn }, pulled);
      if (pose === null) throw new Error(`It was laid flat`);
      const { centre, lens } = pose;
      const depth = camera.slice(9);
      const axes = [
        depth.map((value, k) => camera[1 + k] - centre.x * value),
        depth.map((value, k) => camera[5 + k] - centre.y * value),
        depth.map((value) => value / lens)
      ];
      const [size] = axes.map((axis) => Math.hypot(...axis));
      for (const [i, one] of axes.entries()) {
        for (const [j, other] of axes.entries()) {
          const along = one.reduce(
            (sum, value, k) => sum + value * other[k],
            0
          );
          expect(along / size ** 2).toBeCloseTo(i === j ? 1 : 0, 6);
        }
      }
    }
  });

  it(`takes a mirror image of a symbol for one that is hollow where it bulges, because no camera turns the one into the other`, () => {
    const mirrored = OUTLINE.map((at) => ({ ...at, x: WRAPPED.width - at.x }));
    const farthest = (turn: number): number => {
      const grid = laid(shapeOf({ ...WRAPPING, turn }), mirrored);
      return Math.max(
        ...mirrored.map(({ column, row, x, y }) => {
          const at = placeOn(grid, column, row);
          return Math.hypot(at.x - x, at.y - y);
        })
      );
    };
    expect(farthest(-WRAPPING.turn)).toBeLessThan(0.2);
    expect(farthest(WRAPPING.turn)).toBeGreaterThan(1);
  });

  it.each([
    [3, 3],
    [0.7, 0.7],
    [7, 5],
    [0.1, 0.5]
  ])(
    `finds that rows are %f times as high as they were taken to be, but makes them no higher and no lower than they may be`,
    (height, found) => {
      // WHY: how high the rows of a stacked symbol are is up to who prints it. With no limit to it, what is no symbol gets rows that are higher than all of it is wide.
      const curve: Wrapping = { module: 6, way: 0, turn: 0.7 };
      const landmarks = OUTLINE.map(({ column, row }) => {
        const down = (row - SIDE / 2) * height;
        const at = wrap(column - SIDE / 2, down, SIDE / 2, curve);
        return { column, row, x: 100 + at.x, y: 100 + at.y };
      });
      const stretches = [0.5, 5] as const;
      const extent = { ...EXTENT, stretches };
      const grid = gridThrough(WRAPPED, extent, shapeOf(curve), landmarks);
      expect(grid?.pose?.stretch).toBeCloseTo(found, 1);
    }
  );

  it(`is refused where part of the symbol would be behind the camera, where modules are sampled from the other side of the image`, () => {
    const steep = [
      { column: 0, row: 0, x: 0, y: 0 },
      { column: 5, row: 0, x: 100, y: 0 },
      { column: 5, row: 5, x: 100, y: 10 },
      { column: 0, row: 5, x: 0, y: 100 }
    ];
    expect(gridThrough(WRAPPED, EXTENT, null, steep)).toBeNull();
  });

  it(`is refused when all landmarks are in one place`, () => {
    const one = OUTLINE.map((landmark) => ({ ...landmark, x: 9, y: 9 }));
    const grid = gridThrough(WRAPPED, EXTENT, null, one);
    expect(grid?.camera.every(Number.isFinite) ?? true).toBe(true);
  });
});

describe(`settling a grid`, () => {
  /** The symbol lying flat, the grid that is right for it and one that is off by most of a module in one corner. */
  const flat = photograph(MATRIX, {
    width: 210,
    height: 210,
    corners: [
      { x: 30, y: 30 },
      { x: 180, y: 30 },
      { x: 180, y: 180 },
      { x: 30, y: 180 }
    ]
  });
  const right = laid(null, cornersOff(0));
  const start = laid(null, cornersOff(0.7));

  it(`takes it to where all of the patterns show, from most of a module off`, () => {
    const { grid, score } = settle(flat, start, PAIRS, CONTRAST);
    expect(apart(right, grid)).toBeLessThan(0.2);
    expect(score).toBeGreaterThan(0.95);
  });

  it(`is not led astray by a glint on part of a pattern, because all of them pull on the same few numbers`, () => {
    const glared = {
      ...flat,
      data: flat.data.map((value, i) =>
        Math.hypot((i % 210) - 40, Math.trunc(i / 210) - 110) < 25 ? 255 : value
      )
    };
    const { grid } = settle(glared, start, PAIRS, CONTRAST);
    expect(apart(right, grid)).toBeLessThan(0.2);
  });

  it(`never makes it worse, because on what is no symbol there is nothing to settle on`, () => {
    const random = randoms(8);
    const speckled = { ...flat, data: flat.data.map(() => 255 * random()) };
    const before = settle(speckled, start, PAIRS, CONTRAST);
    const again = settle(speckled, before.grid, PAIRS, CONTRAST);
    expect(again.score).toBeGreaterThanOrEqual(before.score);
  });

  it(`stops between one step outwards and the next when time is up, because each takes as long as reading the symbol`, () => {
    let looks = 0;
    // It looks before each step and before the edges in it.
    const clock = (): boolean => ++looks > 4;
    const steps = [within(9), within(14), within(20), PAIRS];
    const halfway = settleOutwards(flat, start, steps, CONTRAST, clock);
    const same = settleOutwards(
      flat,
      start,
      steps.slice(0, 2),
      CONTRAST,
      never
    );
    expect(looks).toBe(5);
    expect(halfway).toStrictEqual(same);
  });

  it(`goes to the edges of the patterns in the end, because every module shows in full through a grid that is a fifth of one off, and a corner with nothing printed near it is then far off`, () => {
    // Only the first nine rows and columns are to go by, as in a symbol with one finder.
    const pairs = within(9);
    const off = laid(null, cornersOff(0.5));
    const settled = settle(flat, off, pairs, CONTRAST).grid;
    const edged = settleOnEdges(flat, settled, pairs, CONTRAST);
    expect(apart(right, edged)).toBeLessThan(0.1);
    expect(apart(right, edged)).toBeLessThan(apart(right, settled) / 2);
  });

  it(`finds the edges in a blurred image where they are in a clear one, because blur takes as much from the one side as it gives to the other`, () => {
    const blurred = {
      ...flat,
      data: flat.data.map((_, i) => {
        let sum = 0;
        for (let k = 0; k < 25; k++) {
          const by = ((k % 5) - 2) * 210 + Math.trunc(k / 5) - 2;
          sum += flat.data[i + by] ?? 230;
        }
        return sum / 25;
      })
    };
    const edged = settleOnEdges(
      blurred,
      laid(null, cornersOff(0.2)),
      PAIRS,
      CONTRAST
    );
    expect(apart(right, edged)).toBeLessThan(0.05);
  });

  it(`takes what lies past any side of the image for more of what is there, and not for the other side of it`, () => {
    // Dark on the right and light on the left, and the reverse, with a symbol that hangs over each side.
    for (const darkFrom of [0, 50]) {
      const image = {
        data: Uint8ClampedArray.from({ length: 100 * 100 }, (_, i) =>
          i % 100 >= darkFrom && i % 100 < darkFrom + 50 ? 0 : 255
        ),
        width: 100,
        height: 100
      };
      const colours = [...sampleGrid(image, OVERHANGING)].map((gray, i) =>
        i % SIDE < 12 === (darkFrom === 0) ? gray < 64 : gray > 192
      );
      // The column in the middle is half and half.
      expect(colours.filter((_, i) => i % SIDE !== 12)).not.toContain(false);
    }
  });

  it(`goes by an edge for as much as what it stands for, so that a few that are printed out of place do not pull the rest with them`, () => {
    const beside = photograph(MATRIX, {
      width: 210,
      height: 210,
      corners: [
        { x: 32, y: 30 },
        { x: 182, y: 30 },
        { x: 182, y: 180 },
        { x: 32, y: 180 }
      ]
    });
    // The lower half is a third of a module off, and is said to count for next to nothing.
    const half = 30 + 13 * 6;
    const halves = flat.data.map((value, i) =>
      i < half * 210 ? value : beside.data[i]
    );
    const pairs = PAIRS.map((value, i) => {
      const row = PAIRS[i - (i % 5) + 1];
      return i % 5 === 4 && row > 13 ? value / 1000 : value;
    });
    const edged = settleOnEdges(
      { ...flat, data: halves },
      right,
      pairs,
      CONTRAST
    );
    expect(apart(right, edged)).toBeLessThan(0.1);
  });

  it(`leaves a grid where it is when there are no edges to be seen, because every one of them would be made up`, () => {
    const blank = { ...flat, data: flat.data.map(() => 128) };
    const same = settleOnEdges(blank, start, PAIRS, CONTRAST);
    expect(apart(start, same)).toBeLessThan(1e-6);
  });

  it(`goes by what is near the start first when only that is sure, because farther out a grid can be a whole module off and look right`, () => {
    // Off by two modules at the far end, where the patterns repeat every two.
    const far = laid(null, cornersOff(2));
    const steps = [within(9), within(14), within(20), PAIRS];
    const outwards = settleOutwards(flat, far, steps, CONTRAST, never);
    const atOnce = settle(flat, far, PAIRS, CONTRAST);
    expect(apart(right, outwards.grid)).toBeLessThan(0.2);
    expect(apart(right, atOnce.grid)).toBeGreaterThan(0.5);
  });
});

describe(`pairs of modules to settle on`, () => {
  it(`are no more than asked for and still from all over, because their number is what the time goes into`, () => {
    const few = pairsOf(EXTENT, printedAt, 60);
    expect(few.length / 5).toBeLessThanOrEqual(90);
    expect(few.length).toBeLessThan(PAIRS.length);
    const columns = Array.from(
      { length: few.length / 5 },
      (_, i) => few[5 * i]
    );
    expect(Math.min(...columns)).toBeLessThan(2);
    expect(Math.max(...columns)).toBeGreaterThan(SIDE - 3);
  });

  it(`count for those left out beside them, so that thinning a pattern does not make it matter less`, () => {
    const all = pairsOf(EXTENT, printedAt, 1e5);
    const third = pairsOf(
      EXTENT,
      printedAt,
      1e5,
      () => 1,
      () => 3
    );
    expect(third.length).toBeLessThan(all.length / 2.9);
    expect(weightOf(third) / weightOf(all)).toBeCloseTo(1, 1);
  });
});

describe.runIf(SHAPES.isOn)(`guessing the shape of a symbol`, () => {
  it(`reads one that curves in a way that is not on the list, because the nearest that is comes close enough`, () => {
    const flat = layer(null);
    if (flat === null) throw new Error(`No camera sees it like that`);
    const [best] = layShapes(EXTENT, [layer], [flat.grid], never);
    expect(misread(WRAPPED, flat.grid)).toBeGreaterThan(0.05);
    expect(misread(WRAPPED, best.grid)).toBeLessThan(0.02);
    expect(offBy(best.grid)).toBeLessThan(0.65);
  });

  it(`returns the likeliest first and none twice, because each that is read takes time and is another chance to read what is not there`, () => {
    const found = layShapes(EXTENT, [layer], [], never);
    expect(found.length).toBeGreaterThan(2);
    const scores = found.map(({ score }) => score);
    expect(scores).toStrictEqual(scores.toSorted((a, b) => b - a));
    for (const [i, { grid }] of found.entries()) {
      for (const other of found.slice(0, i)) {
        expect(apart(other.grid, grid)).toBeGreaterThanOrEqual(0.25);
      }
    }
    const [best] = found;
    const others = layShapes(EXTENT, [layer], [best.grid], never);
    expect(others.some(({ grid }) => apart(best.grid, grid) < 0.25)).toBe(
      false
    );
  });

  it(`hands out the best of a large one after each round, before it lays the next, because there laying them all takes longer than reading it`, () => {
    let count = 0;
    const counted: Layer = (shape) => {
      count++;
      return layer(shape);
    };
    const inTurn = layInTurn(EXTENT, counted, [], never);
    const first = inTurn.next().value;
    const soFar = count;
    const rest = Array.from(inTurn);
    expect(soFar).toBeLessThanOrEqual(8);
    expect(count).toBeGreaterThan(2 * soFar);
    // The same come of it as when all are laid at once, and none twice.
    const atOnce = layShapes(EXTENT, [layer], [], never);
    expect([first, ...rest]).toHaveLength(atOnce.length);
    expect(rest.map(({ grid }) => grid)).toContainEqual(atOnce[0].grid);
  });

  it(`lays none twice, though half a turn on a surface curves the same way`, () => {
    // Nearest to this one are the last ways on the list and the first.
    const aslant: Wrapping = { module: 6, way: 3.1, turn: 0.7 };
    const image = photographWrapped(MATRIX, aslant);
    const marks = OUTLINE.map(({ column, row }) => {
      const at = wrap(column - SIDE / 2, row - SIDE / 2, SIDE / 2, aslant);
      const middle = image.width / 2;
      return { column, row, x: middle + at.x, y: middle + at.y };
    });
    const seen: string[] = [];
    const noted: Layer = (shape) => {
      if (shape === null) return null;
      const { across, down, turn } = shape;
      // The same axis, whichever end of it is named.
      const angle = (Math.atan2(down, across) + 2 * Math.PI) % Math.PI;
      seen.push(`${angle.toFixed(3)} ${turn.toFixed(3)}`);
      const grid = gridThrough(image, EXTENT, shape, marks);
      return grid && settle(image, grid, PAIRS, CONTRAST);
    };
    layShapes(EXTENT, [noted], [], never);
    expect(seen.length).toBeGreaterThan(16);
    expect(new Set(seen).size).toBe(seen.length);
  });

  it(`goes on with the landmarks that suit best when it is open which are right, and does not look between the first shapes for each`, () => {
    const calls = { right: 0, wrong: 0 };
    const wrong: Layer = (shape) => {
      calls.wrong++;
      const shifted = OUTLINE.map((at) => ({ ...at, x: at.x + 40 }));
      const grid = gridThrough(WRAPPED, EXTENT, shape, shifted);
      return grid && settle(WRAPPED, grid, PAIRS, CONTRAST);
    };
    const right: Layer = (shape) => {
      calls.right++;
      return layer(shape);
    };
    const [best] = layShapes(EXTENT, [wrong, right], [], never);
    expect(offBy(best.grid)).toBeLessThan(0.65);
    expect(calls.wrong).toBeLessThanOrEqual(24);
    expect(calls.right).toBeGreaterThan(calls.wrong + 4);
  });

  it(`says where the corners are of one that read through a flat grid, because error correction makes up for modules that the corners cannot`, () => {
    const { print, flat, right } = gently(0.5);
    const start = settle(print.image, flat, print.pairs, print.contrast).grid;
    expect(apart(right, start)).toBeGreaterThan(0.4);
    expect(apart(right, outlineGrid(print, start, never))).toBeLessThan(0.1);
  });

  it(`leaves the outline of one that shows clearly as it is, because then there is nothing to gain and the text would have to wait`, () => {
    const right = laid(shapeOf(WRAPPING));
    let count = 0;
    const counted: Layer = (shape) => {
      count++;
      return layer(shape);
    };
    expect(outlineGrid(PRINT, right, never, counted)).toBe(right);
    expect(count).toBe(0);
  });

  it(`leaves the outline as it is once time is up, because the text has been read by then`, () => {
    const flat = laid(null);
    expect(outlineGrid(PRINT, flat, () => true)).toBe(flat);
  });

  it(`lays only a few shapes over one that is flat, because most are and what was read has to wait for that`, () => {
    const { print, right } = gently(0.001);
    // Seen so faintly that the patterns alone do not say that it is flat.
    const faint = { ...print, contrast: 1.5 * CONTRAST };
    const { image, pairs, contrast } = faint;
    const read = settle(image, right, pairs, contrast);
    expect(read.score).toBeLessThan(0.9);
    let count = 0;
    const counted: Layer = (shape) => {
      count++;
      const grid = gridThrough(
        image,
        EXTENT,
        shape,
        OUTLINE.map(({ column, row }) => ({
          column,
          row,
          ...placeOn(right, column, row)
        }))
      );
      return grid && settle(image, grid, pairs, contrast);
    };
    expect(outlineGrid(faint, read.grid, never, counted)).toBe(read.grid);
    expect(count).toBeGreaterThan(0);
    expect(count).toBeLessThanOrEqual(8);
  });

  it(`keeps the outline of what was read when a shape shows only a little more, because grain alone can make one of many do that`, () => {
    const { print, flat, right } = gently(0.1);
    const [before, after] = [flat, right].map(
      (grid) => settle(print.image, grid, print.pairs, print.contrast).score
    );
    expect(before).toBeLessThan(0.9);
    expect(after).toBeGreaterThan(before + 0.005);
    expect(outlineGrid(print, flat, never)).toBe(flat);
  });

  it(`lays no shape once time is up, and makes do with those it has`, () => {
    for (const enough of [0, 1, 5, 8]) {
      let count = 0;
      const found = layShapes(
        EXTENT,
        [
          (shape) => {
            count++;
            return layer(shape);
          }
        ],
        [],
        () => count >= enough
      );
      expect(count).toBe(enough);
      expect(found.length > 0).toBe(enough > 0);
    }
  });

  it(`has an end to its tries whatever is in the image, because one can be made to need any that follow from it`, () => {
    const random = randoms(4);
    const speckled = {
      ...WRAPPED,
      data: WRAPPED.data.map(() => 255 * random())
    };
    for (const image of [WRAPPED, speckled]) {
      expect(countFor(image)).toBeLessThanOrEqual(34);
    }
  });

  it(`stops at the first shapes that show clearly, because the tighter ones take twice as long as those before`, () => {
    const gentle: Wrapping = { module: 6, way: 0, turn: 0.35 };
    let count = 0;
    const image = photographWrapped(MATRIX, gentle);
    const marks = OUTLINE.map(({ column, row }) => {
      const at = wrap(column - SIDE / 2, row - SIDE / 2, SIDE / 2, gentle);
      const x = at.x + image.width / 2;
      return { column, row, x, y: at.y + image.height / 2 };
    });
    const counted: Layer = (shape) => {
      count++;
      const grid = gridThrough(image, EXTENT, shape, marks);
      return grid && settle(image, grid, PAIRS, CONTRAST);
    };
    const [best] = layShapes(EXTENT, [counted], [], never);
    expect(best.score).toBeGreaterThan(0.95);
    expect(count).toBeLessThanOrEqual(18);
  });

  it(`goes on when two shapes show clearly and alike, because where little is printed on every symbol of a size it does through any of them`, () => {
    let count = 0;
    const alike: Layer = (shape) => {
      count++;
      const found = layer(shape);
      return found && { ...found, score: 0.95 };
    };
    layShapes(EXTENT, [alike], [], never);
    expect(count).toBeGreaterThan(18);
  });

  it(`lays nothing that is off the list, however much better the tightest on it shows than the others`, () => {
    let tightest = 0;
    const eager: Layer = (shape) => {
      const found = layer(shape);
      const turn = Math.abs(shape?.turn ?? 0);
      tightest = Math.max(tightest, turn);
      return found && { ...found, score: turn / 10 };
    };
    layShapes(EXTENT, [eager], [], never);
    expect(tightest).toBeGreaterThan(1.3);
    expect(tightest).toBeLessThanOrEqual(1.4);
  });

  it(`looks along a strip only at first, because what curves the short way of it is as good as flat`, () => {
    expect([...ways(77, 13)]).toStrictEqual([0]);
    expect([...ways(13, 77)]).toStrictEqual([10]);
    expect(ways(25, 25).size).toBeGreaterThan(4);
  });

  it(`leaves the tight ones of a large symbol for a thorough search, because each takes milliseconds and what is large is seldom wrapped tightly`, () => {
    expect(turns(false)).toBeLessThan(0.1);
    expect(turns(true)).toBeGreaterThan(0.8);
  });
});

describe(`with shapes turned off`, () => {
  const { isOn } = SHAPES;
  afterEach(() => {
    Object.assign(SHAPES, { isOn });
  });

  it(`none is laid at all, so that every symbol is read through flat grids alone`, () => {
    Object.assign(SHAPES, { isOn: false });
    let count = 0;
    const found = layShapes(
      EXTENT,
      [
        (shape) => {
          count++;
          return layer(shape);
        }
      ],
      [],
      never
    );
    expect({ found, count }).toStrictEqual({ found: [], count: 0 });
  });
});
