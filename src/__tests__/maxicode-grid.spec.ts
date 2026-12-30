import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { binarize } from "../binarize.js";
import { decodeModules, hasPrimary } from "../maxicode/decode-matrix.js";
import {
  agreement,
  guessFar,
  guessNear,
  layFlat,
  turn
} from "../maxicode/grid.js";
import { createMaxiCodeDecoder } from "../maxicode/index.js";
import { OUTER_RADIUS, OUTLINE } from "../maxicode/layout.js";
import { LOOSE, fromCorner } from "../maxicode/print.js";
import { followRings, type Rings } from "../maxicode/rings.js";
import { Guesses, readSymbol, type Reading } from "../maxicode/symbol.js";
import { Leftovers } from "../readings.js";
import { SHAPES, placeOn, type Grid } from "../shapes.js";
import type { Transform } from "../qr/sample.js";
import type { BitMatrix, GrayImage, Point } from "../types.js";
import { randoms } from "./helpers/linear.js";
import {
  draw,
  encodeWithBwip,
  scrambleFrom,
  withWords,
  wordsOf
} from "./helpers/maxicode.js";

/** The grids that modules were looked at through, what each reading had to leave over beyond the least, and how well the rings and the marks show through the grids that were settled on them. */
const seen = vi.hoisted(() => ({
  grids: [] as unknown[],
  costs: [] as number[],
  scores: new Map<unknown, number>()
}));
vi.mock(import("../shapes.js"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    settle: (...all) => {
      const settled = actual.settle(...all);
      seen.scores.set(settled.grid, settled.score);
      return settled;
    }
  };
});
vi.mock(import("../maxicode/grid.js"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    sample: (image, grid) => {
      seen.grids.push(grid);
      return actual.sample(image, grid);
    }
  };
});
vi.mock(import("../maxicode/decode-matrix.js"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    decodeModules: (bits, aid, expired) => {
      // What is taken to be covered was read before, and has an allowance of its own.
      if (aid.attempts === undefined) seen.costs.push(aid.cost ?? 0);
      return actual.decodeModules(bits, aid, expired);
    }
  };
});

const never = (): boolean => false;
const TEXT = `HANDOKU 7 on a parcel`;
const SYMBOL = encodeWithBwip(TEXT, { mode: 4 });
const MODULE = 6;
const CONTRAST = 255;

const ringsOf = (image: GrayImage): Rings => {
  const middle = { x: image.width / 2, y: image.height / 2 };
  const rings = followRings(binarize(image), middle, MODULE);
  if (rings === null) throw new Error(`There are no rings`);
  return rings;
};

/** The grid of the rings, turned to where the marks agree with it the best. */
const uprightIn = (image: GrayImage, { grid }: Rings): Transform => {
  const turns = Array.from({ length: 240 }, (_, i) =>
    turn(grid, (2 * Math.PI * i) / 240, false)
  );
  const scores = turns.map((turned) => agreement(image, turned, 0, 255));
  return turns[scores.indexOf(Math.max(...scores))];
};

/** Where a grid has the corners of the symbol and points all over it. */
const pointsOf = (grid: Grid): Point[] =>
  [1, 0.7, 0.4].flatMap((share) =>
    OUTLINE.map(({ x, y }) => {
      const at = fromCorner({ x: share * x, y: share * y });
      return placeOn(grid, at.x, at.y);
    })
  );
/** How far apart some grids are from others at the most, one by one, in pixels. */
const apart = (some: readonly Grid[], others: readonly Grid[]): number =>
  Math.max(
    ...some.flatMap((grid, i) => {
      const to = pointsOf(others[i]);
      return pointsOf(grid).map(({ x, y }, k) =>
        Math.hypot(x - to[k].x, y - to[k].y)
      );
    })
  );

/** The middle of one picture on another of the same place, out to so many pixels. */
const inlay = (
  inner: GrayImage,
  outer: GrayImage,
  radius: number
): GrayImage => {
  const { width, height } = inner;
  const beside = (outer.width - width) / 2;
  const data = inner.data.map((value, i) => {
    const x = i % width;
    const y = Math.trunc(i / width);
    return Math.hypot(x - width / 2, y - height / 2) < radius
      ? value
      : outer.data[(y + beside) * outer.width + x + beside];
  });
  return { width, height, data };
};

const drawn = (matrix: BitMatrix, module = MODULE): GrayImage =>
  draw(matrix, { module, degrees: 20 }).image;

describe(`the grid of a MaxiCode symbol`, () => {
  const { bits } = SYMBOL;
  const image = drawn(SYMBOL);
  /** The rings and marks are no further than this from the middle, and beyond it is all data. */
  const withRound = (matrix: BitMatrix, module = MODULE): GrayImage =>
    inlay(image, drawn(matrix, module), 7.7 * MODULE);

  it.each<[string, GrayImage]>([
    [`are others`, drawn(scrambleFrom(SYMBOL, 0, randoms(1)))],
    [`are all dark`, withRound({ ...SYMBOL, bits: bits.map(() => 1) })],
    [`are all light`, withRound({ ...SYMBOL, bits: bits.map(() => 0) })],
    [`are printed a twelfth wider than the middle`, withRound(SYMBOL, 6.5)]
  ])(
    `is the same where the data modules %s, and so is every guess after it, because only what is printed on all symbols has a say in how one lies`,
    (_, other) => {
      const rings = ringsOf(image);
      const upright = uprightIn(image, rings);
      const gridsIn = (picture: GrayImage): Grid[] => {
        const flat = layFlat(picture, { ...rings, grid: upright }, CONTRAST);
        if (flat === null) throw new Error(`There is no grid`);
        const far = guessFar(picture, flat, CONTRAST, never);
        return [flat.settled, ...guessNear(picture, flat), ...far];
      };
      const [grids, others] = [image, other].map(gridsIn);
      expect(grids.length).toBeGreaterThan(40);
      expect(others).toHaveLength(grids.length);
      expect(apart(grids, others)).toBeLessThan(MODULE / 100);
    }
  );

  it(`is looked through in the same order whatever a symbol says that does not read, because nothing that is read may choose the next one`, () => {
    const rings = ringsOf(image);
    const start = { grid: uprightIn(image, rings), radii: rings.radii };
    const upright = layFlat(image, start, CONTRAST);
    if (upright === null) throw new Error(`There is no grid`);
    const [corner] = pointsOf(upright.settled);
    const [grids, others] = [1, 2].map((seed) => {
      const spoilt = drawn(scrambleFrom(SYMBOL, 20, randoms(seed)));
      seen.grids.length = 0;
      const leftovers = new Leftovers<Reading>();
      const reading = leftovers.ofOne<Reading>(
        (some) => readSymbol(spoilt, rings, new Guesses(), some, never),
        (read) => read
      );
      expect(reading ?? leftovers.readBent(never)).toBeNull();
      // Without those that are turned another way, where data may pass for the marks by chance.
      return (seen.grids as Grid[]).filter((grid) => {
        const [{ x, y }] = pointsOf(grid);
        return Math.hypot(x - corner.x, y - corner.y) < 10 * MODULE;
      });
    });
    expect(grids.length).toBeGreaterThan(40);
    expect(others).toHaveLength(grids.length);
    expect(apart(grids, others)).toBeLessThan(MODULE / 100);
  });
});

describe(`the rings of a MaxiCode symbol`, () => {
  it(`are taken to be as wide and as high as they are printed, because on some parcels they are a twentieth off and the grid would be too`, () => {
    const [wide, high] = [1.05, 0.96];
    const { image } = draw(SYMBOL, { module: MODULE, rings: [wide, high] });
    const rings = ringsOf(image);
    const grid = uprightIn(image, rings);
    const flat = layFlat(image, { ...rings, grid }, CONTRAST);
    if (flat === null) throw new Error(`There is no grid`);
    const middle = image.width / 2;
    const width = (OUTER_RADIUS - 0.58) / 5;
    const off = Array.from({ length: LOOSE.count }, (_, i) => {
      const { x, y } = placeOn(
        flat.settled,
        flat.edges[5 * i],
        flat.edges[5 * i + 1]
      );
      const radius = Math.hypot((x - middle) / wide, (y - middle) / high);
      const edge = (radius / MODULE - 0.58) / width;
      return Math.abs(edge - Math.round(edge)) * width;
    });
    expect(Math.max(...off)).toBeLessThan(0.06);
    // Ten modules to the right of the middle and ten down, which are as long as ever.
    for (const [across, down] of [
      [10, 0],
      [0, 10]
    ]) {
      const { column, row } = LOOSE;
      const { x, y } = placeOn(flat.settled, column + across, row + down);
      const modules = Math.hypot(x - middle, y - middle) / MODULE;
      expect(Math.abs(modules - 10)).toBeLessThan(0.15);
    }
  });
});

/** The text that is read with so many wrong codewords in a block, if so many bits more have to be left over. */
const read = (
  mode: number,
  first: number,
  step: number,
  wrong: number,
  cost: number
): string | undefined => {
  const matrix = encodeWithBwip(TEXT, { mode });
  const words = wordsOf(matrix).map((word, i) => {
    const at = (i - first) / step;
    return Number.isInteger(at) && at >= 0 && at < wrong ? word ^ 21 : word;
  });
  return decodeModules(withWords(matrix, words).bits, { cost }, never)?.value;
};

describe(`a MaxiCode symbol that is read through one guessed grid after another`, () => {
  it.runIf(SHAPES.isOn)(
    `is read first through the surfaces its rings and marks show best through, and not those that go through where they are the closest, because a wrong surface can do that as well`,
    () => {
      const { image } = draw(SYMBOL, { module: MODULE, wrap: 0.9 });
      const rings = ringsOf(image);
      const grid = uprightIn(image, rings);
      const flat = layFlat(image, { ...rings, grid }, CONTRAST);
      if (flat === null) throw new Error(`There is no grid`);
      seen.scores.clear();
      const guesses = guessFar(image, flat, CONTRAST, never);
      const first = [1, 2, 3].map(() => guesses.next().value as Grid);
      const best = [...seen.scores.values()].toSorted((a, b) => b - a);
      expect(best.length).toBeGreaterThan(10);
      expect(first.map((one) => seen.scores.get(one))).toStrictEqual(
        best.slice(0, 3)
      );
    }
  );

  it(`has to leave more over the more were tried in the image, or every guess would add as much to the chance of a text that is not there`, () => {
    const spoilt = draw(scrambleFrom(SYMBOL, 20, randoms(8)), {
      module: MODULE
    }).image;
    const twice: GrayImage = {
      width: spoilt.width,
      height: 2 * spoilt.height,
      data: Uint8ClampedArray.from([...spoilt.data, ...spoilt.data])
    };
    seen.costs.length = 0;
    expect(createMaxiCodeDecoder({ timeBudgetMs: 0 }).decode(twice)).toBeNull();
    // The one grid that the patterns give is read as it is and sharpened.
    expect(seen.costs.slice(0, 2)).toStrictEqual([0, 0]);
    const costs = seen.costs.filter((cost) => cost > 0);
    expect(costs.length).toBeGreaterThan(80);
    expect(seen.costs.length - costs.length).toBeLessThanOrEqual(4);
    const tooLow = costs.filter((cost, i) => cost < Math.log2(1 + i + 1));
    expect(tooLow).toStrictEqual([]);
  });

  it(`has to leave more over when it is turned the way that its marks fit second best, and is given up soon if it says nothing that way round, because that is a guess and mostly a wrong one`, () => {
    const spoilt = scrambleFrom(SYMBOL, 20, randoms(8));
    // Three of the marks in the other colour, and the rest fit as well upside down.
    const bits = spoilt.bits.slice();
    for (const mark of [287, 318, 706]) bits[mark] ^= 1;
    const image = drawn({ ...spoilt, bits });
    seen.grids.length = 0;
    seen.costs.length = 0;
    expect(createMaxiCodeDecoder({ timeBudgetMs: 0 }).decode(image)).toBeNull();
    const upsideDown = (seen.grids as Grid[]).filter((grid) => {
      const [top, , , bottom] = pointsOf(grid);
      return top.y > bottom.y;
    });
    // The one that the patterns give, looked at for the light and then read, and one guess.
    expect(upsideDown).toHaveLength(3);
    expect(seen.grids.length).toBeGreaterThan(20);
    expect(seen.costs.filter((cost) => cost === 0)).toHaveLength(2);
  });

  it.each([
    [`the primary message`, 4, 0, 1, 4, 1],
    [`the primary message`, 4, 0, 1, 3, 9],
    [`every other codeword of the secondary message`, 4, 20, 2, 10, 6],
    [`the codewords between those`, 4, 21, 2, 10, 6],
    [`every other codeword of the secondary message`, 4, 20, 2, 9, 15]
  ])(
    `is not believed in %s of mode %i once too few bits are left over (from codeword %i, every %i, with %i wrong and %i bits more to leave)`,
    (_, mode, first, step, wrong, cost) => {
      expect(read(mode, first, step, wrong, 0)).toBe(TEXT);
      expect(read(mode, first, step, wrong - 1, cost)).toBe(TEXT);
      expect(read(mode, first, step, wrong, cost)).toBeUndefined();
    }
  );
});

describe(`a clear MaxiCode symbol`, () => {
  it(`is read as it looks, before any blur is made out, because that is all it takes and the rest is time`, () => {
    seen.costs.length = 0;
    const patient = createMaxiCodeDecoder({ timeBudgetMs: 0 });
    expect(patient.decode(drawn(SYMBOL))?.value).toBe(TEXT);
    expect(seen.costs).toStrictEqual([0]);
  });
});

describe(`a MaxiCode symbol that does not read though its primary message does`, () => {
  it(`is no sign that there is one round a guessed grid unless as much is left over as for its text, or what is none would be gone through to the end`, () => {
    const words = wordsOf(SYMBOL).map((word, i) => (i < 4 ? word ^ 21 : word));
    const { bits } = withWords(SYMBOL, words);
    expect(hasPrimary(bits, 0, never)).toBe(true);
    expect(hasPrimary(bits, 1, never)).toBe(false);
  });

  it(`is kept to be read as one with something over it by how many of its marks show the wrong colour, so that the grid that is most likely right comes first`, () => {
    const left = vi.spyOn(Leftovers.prototype, `leave`);
    const spoilt = scrambleFrom(SYMBOL, 20, randoms(8));
    for (const marks of [[], [287], [287, 318]]) {
      const bits = spoilt.bits.slice();
      for (const mark of marks) bits[mark] ^= 1;
      const image = drawn({ ...spoilt, bits });
      left.mockClear();
      const leftovers = new Leftovers<Reading>();
      readSymbol(image, ringsOf(image), new Guesses(), leftovers, never);
      expect(left.mock.calls[0]?.[0]).toBeCloseTo(marks.length / 20, 6);
    }
    left.mockRestore();
  });
});

describe(`a MaxiCode symbol, with shapes turned off`, () => {
  const { isOn } = SHAPES;
  const decoder = createMaxiCodeDecoder({ timeBudgetMs: 0 });
  afterEach(() => {
    Object.assign(SHAPES, { isOn });
  });

  it(`still reads where it is flat, seen straight on or at a slant, because one grid in perspective is all that takes`, () => {
    Object.assign(SHAPES, { isOn: false });
    for (const push of [
      [0, 0, 0, 0],
      [0.25, -0.2, -0.2, 0.25]
    ] as const) {
      const { image } = draw(SYMBOL, { module: MODULE, push });
      expect(decoder.decode(image)?.value).toBe(TEXT);
    }
  });

  it(`is tried through flat grids alone, and gives nothing where it is round a tube`, () => {
    const { image } = draw(SYMBOL, { module: MODULE, wrap: 0.9 });
    if (isOn) expect(decoder.decode(image)?.value).toBe(TEXT);
    Object.assign(SHAPES, { isOn: false });
    seen.grids.length = 0;
    expect(decoder.decode(image)).toBeNull();
    const grids = seen.grids as Grid[];
    // The usual one, those that lean, and none of the list.
    expect(grids.length).toBeGreaterThan(20);
    expect(grids.filter(({ shape }) => shape !== null)).toStrictEqual([]);
  });
});
