import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { createMicroPdf417Decoder } from "../micropdf417/index.js";
import { ADDRESS_PATTERNS, SIZES, type Size } from "../micropdf417/sizes.js";
import { costOf } from "../micropdf417/symbol.js";
import { SHAPES } from "../shapes.js";
import { randoms } from "./helpers/linear.js";
import {
  drawSymbol,
  stack,
  symbolOf,
  withChecks
} from "./helpers/micro-pdf417.js";

/** What each repair was asked to leave over beyond what it always has to, in bits, and for which size. */
const asked: { cost: number; size: Size }[] = [];
vi.mock(import(`../micropdf417/decode-codewords.js`), async (original) => {
  const actual = await original();
  return {
    ...actual,
    decodeSized: (codewords, size, expired, cost) => {
      asked.push({ cost, size });
      return actual.decodeSized(codewords, size, expired, cost);
    }
  };
});

/** How often a symbol was read through a grid by edges, how often by looks, how often one was found that is flat, and how often it was laid over the shapes. */
const work = { edges: 0, looks: 0, flat: 0, bent: 0 };
vi.mock(import(`../micropdf417/symbol.js`), async (original) => {
  const actual = await original();
  return {
    ...actual,
    readThrough: (image, layout, isByLooks, ...rest) => {
      work[isByLooks ? `looks` : `edges`]++;
      return actual.readThrough(image, layout, isByLooks, ...rest);
    }
  };
});
vi.mock(import(`../micropdf417/layout.js`), async (original) => {
  const actual = await original();
  return {
    ...actual,
    layFlat: (...args) => {
      const layout = actual.layFlat(...args);
      if (layout !== null) work.flat++;
      return layout;
    },
    layBent: (...args) => {
      work.bent++;
      return actual.layBent(...args);
    }
  };
});

const sizeNamed = (name: string): Size => {
  const found = SIZES.find(
    ({ rows, columns }) => name === `${rows}x${columns}`
  );
  if (found === undefined) throw new Error(`There is no ${name}`);
  return found;
};

/** Codewords that are sound and say something. */
const soundIn = ({ rows, columns, checks }: Size): number[] =>
  withChecks(
    [900, ...Array.from({ length: rows * columns - checks - 1 }, (_, i) => i)],
    checks
  );

/** Codewords that together say nothing. */
const noiseIn = ({ rows, columns }: Size, seed: number): number[] => {
  const random = randoms(seed);
  return Array.from({ length: rows * columns }, () =>
    Math.floor(929 * random())
  );
};

const decoder = createMicroPdf417Decoder({ timeBudgetMs: 0 });

const forget = (): void => {
  asked.length = 0;
  Object.assign(work, { edges: 0, looks: 0, flat: 0, bent: 0 });
};

describe(`what a MicroPDF417 symbol has to leave over of its check codewords`, () => {
  beforeEach(forget);

  it(`is no more than it always is for the first grid, if its sides fit only one size`, () => {
    const size = sizeNamed(`14x2`);
    const { image } = drawSymbol(symbolOf(soundIn(size), size));
    expect(decoder.decode(image)).not.toBeNull();
    expect(asked).toStrictEqual([{ cost: 0, size }]);
  });

  it(`is six bits more for every grid after that, because each is one more chance for a wrong text to come out`, () => {
    const size = sizeNamed(`8x2`);
    const spoilt = Array.from(
      { length: 12 },
      (_, seed) =>
        drawSymbol(symbolOf(noiseIn(size, seed), size), { module: 2 }).image
    );
    expect(decoder.decode(stack(spoilt))).toBeNull();
    const costs = asked.map(({ cost }) => cost);
    expect(costs.length).toBeGreaterThan(5);
    expect(costs[0]).toBe(0);
    expect(costs.slice(1).every((cost) => cost >= 6)).toBe(true);
    // They are counted over the whole image, and what is asked goes up with them.
    expect(costs.toSorted((a, b) => a - b)).toStrictEqual(costs);
  });

  it(`goes up by a bit each time there are twice as many grids, from 64 on, so that all together are no likelier to go wrong than one`, () => {
    expect([1, 2, 64, 65, 128, 129, 1000].map(costOf)).toStrictEqual([
      6, 6, 6, 7, 7, 8, 10
    ]);
  });

  it(`is six bits more for the first grid as well if its sides fit several sizes, because then the size is a guess`, () => {
    const size = sizeNamed(`11x2`);
    const { image } = drawSymbol(symbolOf(soundIn(size), size));
    expect(decoder.decode(image)).not.toBeNull();
    expect(asked).toStrictEqual([{ cost: 6, size }]);
  });

  it(`is asked of no more than so many grids, though nobody set a limit, because a sheet of labels that do not read would go on for minutes`, () => {
    const size = sizeNamed(`8x2`);
    const spoilt = Array.from(
      { length: 40 },
      (_, seed) =>
        drawSymbol(symbolOf(noiseIn(size, seed), size), { module: 2 }).image
    );
    expect(decoder.decode(stack(spoilt))).toBeNull();
    expect(asked.length).toBeLessThan(150);
  });

  it(`goes by all grids there have been in an image, those that were read by looks as well, because a sheet of labels takes more of them than the 64 that six bits make up for`, () => {
    // Three columns of address patterns to each, which make three pairs.
    const size = sizeNamed(`6x3`);
    const labels = Array.from(
      { length: 14 },
      (_, seed) =>
        drawSymbol(symbolOf(noiseIn(size, seed), size), { module: 2, quiet: 6 })
          .image
    );
    expect(decoder.decode(stack(labels))).toBeNull();
    expect(work.looks).toBeGreaterThan(0);
    expect(asked.length).toBeGreaterThan(65);
    const costs = asked.map(({ cost }) => cost);
    expect(costs.slice(1)).toStrictEqual(
      costs.slice(1).map((_, i) => costOf(i + 2))
    );
  });

  it(`is not let off again for the first grid of a larger copy, because the same symbol has had its chance in the smaller one`, () => {
    const size = sizeNamed(`8x2`);
    const { image } = drawSymbol(symbolOf(noiseIn(size, 1), size), {
      module: 6
    });
    const [width, height] = [1600, 1000];
    const data = new Uint8ClampedArray(width * height).fill(235);
    for (let y = 0; y < image.height; y++) {
      const row = image.data.subarray(y * image.width, (y + 1) * image.width);
      data.set(row, y * width);
    }
    expect(decoder.decode({ data, width, height })).toBeNull();
    const inSmall = asked.length;
    expect(asked.map(({ cost }) => cost)).toStrictEqual([
      0,
      ...Array.from({ length: inSmall - 1 }, () => 6)
    ]);
    // Both copies had a part in that.
    asked.length = 0;
    expect(decoder.decode(image)).toBeNull();
    expect(inSmall).toBeGreaterThan(asked.length);
  });

  it.runIf(SHAPES.isOn)(
    `is six bits more for a bent grid though it is the first, because it is the best of many shapes that were tried`,
    () => {
      const size = sizeNamed(`14x2`);
      const { image } = drawSymbol(symbolOf(noiseIn(size, 1), size), {
        turn: 0.7
      });
      expect(decoder.decode(image)).toBeNull();
      expect(work.flat).toBe(0);
      expect(asked[0]).toStrictEqual({ cost: 6, size });
    }
  );
});

describe(`the work that goes into an image with no limit on the time`, () => {
  beforeEach(forget);

  it(`is bounded by counts, though it is full of address patterns that fit each other in hundreds of ways`, () => {
    const { side } = ADDRESS_PATTERNS;
    const random = randoms(2);
    const [width, height] = [540, 240];
    const words = Array.from({ length: 2400 }, () => random() < 0.5);
    // Columns of address patterns that all count, two pixels to a module and four to a row, with bars between them that say nothing.
    const data = new Uint8ClampedArray(width * height).map((_, i) => {
      const x = Math.trunc((i % width) / 2);
      const row = Math.trunc(i / width / 4);
      const [column, at] = [Math.trunc(x / 27), x % 27];
      const isDark =
        at < 10
          ? side[(row + 3 * column) % 52][at] === 1
          : at === 10 || words[(row * 10 + column) * 4 + ((at - 10) >> 2)];
      return isDark ? 20 : 235;
    });
    expect(decoder.decode({ data, width, height })).toBeNull();
    // Three passes of two searches with 24 grids each, and two symbols by three pairs of sides after each pass.
    expect(work.bent).toBeLessThanOrEqual(3 * 2 * 3);
    expect(work.edges).toBeLessThanOrEqual(3 * 2 * 24 + 3 * 2 * 3);
    expect(work.looks).toBeLessThanOrEqual(3 * 2 + 3 * 2);
    expect(work.edges).toBeGreaterThan(0);
  });

  it(`goes into no more than 24 pairs of sides after a search, though a sheet of labels has more`, () => {
    // Three columns of address patterns to each, which make three pairs.
    const size = sizeNamed(`6x3`);
    const labels = Array.from(
      { length: 14 },
      (_, seed) =>
        drawSymbol(symbolOf(noiseIn(size, seed), size), { module: 2, quiet: 6 })
          .image
    );
    expect(decoder.decode(stack(labels))).toBeNull();
    // They are all found along the rows of pixels, in each of the three passes. Bent ones come on top.
    expect(work.edges - work.bent).toBeLessThanOrEqual(3 * 24);
    expect(work.edges).toBeGreaterThan(24);
  });

  it(`goes into the two symbols that show best by looks, because one of them may be damaged past repair`, () => {
    const size = sizeNamed(`20x3`);
    for (const seed of [1, 4]) {
      const [damaged, whole] = [noiseIn(size, seed), soundIn(size)].map(
        (words, i) =>
          drawSymbol(symbolOf(words, size), { blur: 2 + 0.05 * i }).image
      );
      expect(decoder.decode(stack([damaged, whole]))).not.toBeNull();
    }
  });

  it(`does not go into bent shapes for a flat symbol that is blurred and grainy, because reading by looks comes first`, () => {
    for (const name of [`14x2`, `20x3`, `20x4`]) {
      const size = sizeNamed(name);
      const matrix = symbolOf(soundIn(size), size);
      const { image } = drawSymbol(matrix, { blur: 1.5, grain: 30 });
      expect(decoder.decode(image)).not.toBeNull();
    }
    expect(work.looks).toBe(3);
    expect(work.bent).toBe(0);
  });
});
