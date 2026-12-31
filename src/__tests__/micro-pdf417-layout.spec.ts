import { describe, expect, it } from "vite-plus/test";
import { findSides } from "../micropdf417/finder.js";
import {
  candidatesIn,
  isAlike,
  layFlat,
  type Candidate,
  type Layout
} from "../micropdf417/layout.js";
import { SIZES, partsOf, type Size } from "../micropdf417/sizes.js";
import { readThrough } from "../micropdf417/symbol.js";
import { createEdges } from "../pdf417/edges.js";
import type { Buffers } from "../pdf417/rows.js";
import { createStrip } from "../pdf417/soft.js";
import type { GrayImage } from "../types.js";
import {
  drawSymbol,
  stack,
  symbolOf,
  withChecks,
  type DrawOptions
} from "./helpers/micro-pdf417.js";

const never = (): boolean => false;

const sizeNamed = (name: string): Size => {
  const found = SIZES.find(
    ({ rows, columns }) => name === `${rows}x${columns}`
  );
  if (found === undefined) throw new Error(`There is no ${name}`);
  return found;
};

const matrixOf = (size: Size): ReturnType<typeof symbolOf> => {
  const { rows, columns, checks } = size;
  const words = Array.from(
    { length: rows * columns - checks - 1 },
    (_, i) => (i * 37) % 900
  );
  return symbolOf(withChecks([900, ...words], checks), size);
};

const candidatesOf = (image: GrayImage): Candidate[] => {
  const search = {
    directions: [{ isDown: false, slope: 0 }],
    swing: 24,
    thickness: 1,
    strayed: 0.35
  };
  return candidatesIn(findSides(image, search, () => true, never) ?? []);
};

const layoutOf = (image: GrayImage): Layout => {
  const [best] = candidatesOf(image);
  const layout = layFlat(image, best);
  if (layout === null) throw new Error(`It was not found`);
  return layout;
};

const buffersFor = ({ width, height }: GrayImage): Buffers => {
  const size = 2 * Math.max(width, height);
  return {
    profile: { length: 0, first: 0, values: new Float32Array(size) },
    edges: createEdges(size),
    strip: createStrip(2 * size),
    match: { pattern: 0, weight: 0 }
  };
};

/** Read an image through the grid that lies right on it, by edges or by looks. */
const isRead = (
  image: GrayImage,
  layout: Layout,
  isByLooks: boolean
): boolean => {
  const buffers = buffersFor(image);
  return readThrough(image, layout, isByLooks, 0, buffers, never) !== null;
};

describe(`the two ways to read a MicroPDF417 symbol through a grid`, () => {
  it.each([
    [`blur`, { blur: 2.4 }],
    [
      `grain that is only taken out by averaging along the bars, as far as rows are high`,
      { grain: 200, rowHeight: 5 }
    ]
  ] satisfies readonly [string, DrawOptions][])(
    `are both there because looks go through %s and edges do not`,
    (_, options) => {
      for (const name of [`20x2`, `20x3`, `26x3`]) {
        const matrix = matrixOf(sizeNamed(name));
        const clean = { ...options, blur: 0, grain: 0 };
        const layout = layoutOf(drawSymbol(matrix, clean).image);
        const { image } = drawSymbol(matrix, options);
        expect(isRead(image, layout, false)).toBe(false);
        expect(isRead(image, layout, true)).toBe(true);
      }
    }
  );

  it(`take a codeword for unknown that is from another row than the grid says, because a gap costs half of what a mistake does`, () => {
    const size = sizeNamed(`14x2`);
    const matrix = matrixOf(size);
    const bits = matrix.bits.slice();
    const { starts, codewords } = partsOf(size.columns);
    // Three rows show what is in the row below them: six codewords, of which four could be repaired as mistakes.
    for (const row of [2, 6, 10]) {
      for (const part of codewords) {
        const from = row * matrix.width + starts[part];
        const below = from + matrix.width;
        bits.set(matrix.bits.subarray(below, below + 17), from);
      }
    }
    const { image } = drawSymbol({ ...matrix, bits });
    expect(isRead(image, layoutOf(image), false)).toBe(true);
  });
});

describe(`which symbol a pair of address patterns belongs to`, () => {
  it(`is another for every size that it fits, because where the corners are follows from the size`, () => {
    const { image } = drawSymbol(matrixOf(sizeNamed(`11x2`)));
    const candidates = candidatesOf(image);
    const [best] = candidates;
    const other = candidates.find(({ plan }) => plan !== best.plan);
    if (other === undefined) throw new Error(`It fits no other size`);
    const there = { ...other, middle: best.middle, least: best.least };
    expect(isAlike(best, { ...best })).toBe(true);
    expect(isAlike(best, there)).toBe(false);
  });

  it(`is told by where its middle is, because two of one size side by side have the same patterns and different corners`, () => {
    const { image } = drawSymbol(matrixOf(sizeNamed(`14x2`)));
    const other = drawSymbol(matrixOf(sizeNamed(`17x2`))).image;
    const candidates = candidatesOf(stack([image, image, other]));
    const best = candidates.filter(
      ({ sights }) => sights > candidates[0].sights / 2
    );
    const groups: Candidate[][] = [];
    for (const one of best) {
      const group = groups.find(([first]) => isAlike(first, one));
      if (group === undefined) groups.push([one]);
      else group.push(one);
    }
    const heights = groups.map(([{ middle }]) => Math.round(middle.y));
    const { height } = image;
    for (const middle of [0.5, 1.5, 2 + other.height / height / 2]) {
      expect(
        heights.some((y) => Math.abs(y - middle * height) < height / 10)
      ).toBe(true);
    }
  });
});
