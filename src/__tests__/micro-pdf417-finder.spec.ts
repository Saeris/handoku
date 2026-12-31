import { describe, expect, it } from "vite-plus/test";
import { findSides, type Direction, type Side } from "../micropdf417/finder.js";
import { candidatesIn } from "../micropdf417/layout.js";
import { SIZES } from "../micropdf417/sizes.js";
import type { GrayImage } from "../types.js";
import { randoms } from "./helpers/linear.js";
import { drawSymbol, symbolOf } from "./helpers/micro-pdf417.js";

const DIRECTIONS: readonly Direction[] = [0, 0.414, -0.414, 1].flatMap(
  (slope) => [false, true].map((isDown) => ({ isDown, slope }))
);

const sidesIn = (image: GrayImage): readonly Side[] =>
  findSides(
    image,
    { directions: DIRECTIONS, swing: 24, thickness: 1, strayed: 0.35 },
    () => true,
    () => false
  ) ?? [];

/** Squares of random grey. */
const noiseOf = (square: number): GrayImage => {
  const random = randoms(5);
  const [width, height] = [400, 300];
  const across = Math.ceil(width / square);
  const greys = Array.from(
    { length: across * Math.ceil(height / square) },
    () => 255 * random()
  );
  const data = new Uint8ClampedArray(width * height).map(
    (_, i) =>
      greys[
        Math.trunc(Math.trunc(i / width) / square) * across +
          Math.trunc((i % width) / square)
      ]
  );
  return { data, width, height };
};

describe(`the address patterns that are found in an image`, () => {
  it(`are few in noise, where nearly any three bars make one, by what has to be next to them and by how they count from line to line`, () => {
    // WHY: every guard that is left out lets a tenth more of it through or several times as much, and all of it takes time that a symbol then does not have.
    expect(sidesIn(noiseOf(1)).length).toBeLessThan(385);
  });

  it(`hardly ever make up a symbol by chance, because the two sides of one face the same way, count the same way and are as far apart as they say`, () => {
    expect(candidatesIn(sidesIn(noiseOf(3))).length).toBeLessThan(28);
  });

  it(`are the same rows at both sides of a symbol, and say where each of them is`, () => {
    for (const size of SIZES) {
      const { rows, columns } = size;
      const words = Array.from({ length: rows * columns }, (_, i) => i);
      const { image, corners } = drawSymbol(symbolOf(words, size));
      const candidates = candidatesIn(sidesIn(image));
      // The middle and the right of some sizes are those of another as well.
      const best = candidates.find(({ plan }) => plan.size === size);
      if (best === undefined) throw new Error(`It was not found`);
      expect(best.sights).toBeGreaterThan(0.9 * candidates[0].sights);
      const [{ x, y }] = corners;
      for (const mark of best.marks) {
        expect(Math.abs(mark.x - x - 3 * mark.column)).toBeLessThan(1);
        expect(Math.abs(mark.y - y - 3 * mark.row)).toBeLessThan(3);
      }
    }
  });
});
