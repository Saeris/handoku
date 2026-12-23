import { encodeQR } from "etiket/qr";
import { describe, expect, it } from "vite-plus/test";
import { createQrDecoder } from "../qr/decoder.js";
import type { GrayImage, Point } from "../types.js";
import { cover, photograph } from "./render.js";

const TEXT = `https://example.com/link?user_code=TFKS`;
const MATRIX = encodeQR(TEXT, { ecLevel: `H` });

type Quad = readonly [Point, Point, Point, Point];

const square = (left: number, top: number, side: number): Quad => [
  { x: left, y: top },
  { x: left + side, y: top },
  { x: left + side, y: top + side },
  { x: left, y: top + side }
];

const cornersOf = (image: GrayImage): readonly Point[] => {
  const result = createQrDecoder({ timeBudgetMs: 0 }).decode(image);
  expect(result?.value).toBe(TEXT);
  return result?.cornerPoints ?? [];
};

const expectCorners = (
  image: GrayImage,
  expected: Quad,
  tolerance: number
): void => {
  const found = cornersOf(image);
  expect(found).toHaveLength(4);
  const errors = found.map(({ x, y }, i) =>
    Math.hypot(x - expected[i].x, y - expected[i].y)
  );
  expect(Math.max(...errors)).toBeLessThan(tolerance);
};

/**
 * A viewfinder draws a box from these points, over the image it handed in.
 *
 * The decoder works on smaller, larger and inverted copies of that image, so each way of reading a symbol is a chance to report the corners in the wrong coordinates. A box in the wrong place still decodes the right text, which is why every path is pinned here. Tolerances are about half a module.
 */
describe(`corner points`, () => {
  it(`marks the outer edge of the symbol, so that a box drawn from them encloses it`, () => {
    // WHY: finder centres are what a decoder has to hand, and a box drawn through those cuts 3.5 modules off every side.
    const corners = square(90, 60, 180);
    const image = photograph(MATRIX, { width: 400, height: 300, corners });
    expectCorners(image, corners, 2);
  });

  it(`starts at the symbol's own top-left and runs clockwise, however the symbol is turned`, () => {
    // WHY: a caller that wants to know which way up the symbol is has only the order to go by.
    const [a, b, c, d] = square(90, 60, 180);
    for (const corners of [
      [b, c, d, a],
      [c, d, a, b],
      [d, a, b, c]
    ] as const) {
      const image = photograph(MATRIX, { width: 400, height: 300, corners });
      expectCorners(image, corners, 2);
    }
  });

  it(`follows perspective`, () => {
    const corners: Quad = [
      { x: 110, y: 50 },
      { x: 330, y: 80 },
      { x: 300, y: 270 },
      { x: 70, y: 230 }
    ];
    const image = photograph(MATRIX, { width: 420, height: 320, corners });
    expectCorners(image, corners, 3);
  });

  it(`stays in the original image's pixels when a large symbol is read from a smaller copy`, () => {
    const corners = square(200, 160, 33 * 24);
    const image = photograph(MATRIX, { width: 1200, height: 1100, corners });
    expectCorners(image, corners, 12);
  });

  it(`stays in the original image's pixels when a tiny symbol is read from an enlarged copy`, () => {
    const corners = square(70.4, 41.7, MATRIX.length * 1.7);
    const image = photograph(MATRIX, { width: 200, height: 150, corners });
    expectCorners(image, corners, 0.9);
  });

  it(`does not move them for a light-on-dark symbol`, () => {
    const corners = square(90, 60, 180);
    const image = photograph(MATRIX, {
      width: 400,
      height: 300,
      corners,
      dark: 230,
      light: 20
    });
    expectCorners(image, corners, 2);
  });

  it(`places all four when one finder was hidden and had to be inferred`, () => {
    const corners = square(90, 60, 198);
    const image = photograph(MATRIX, { width: 400, height: 320, corners });
    // A highlight on the middle of the top-right finder, which no longer has a core to be found by.
    expectCorners(cover(image, [258, 72, 276, 90], 255), corners, 4);
  });

  it(`places them on a symbol too faint for the ordinary threshold`, () => {
    const corners = square(90, 60, 180);
    const image = photograph(MATRIX, {
      width: 400,
      height: 300,
      corners,
      dark: 180,
      light: 198
    });
    expectCorners(image, corners, 2);
  });

  it(`runs clockwise in the image for a mirrored symbol too`, () => {
    // WHY: a symbol seen through glass or in a mirror reads, and a box whose corners ran the other way would fill inside out.
    const [a, b, c, d] = square(90, 60, 180);
    const image = photograph(MATRIX, {
      width: 400,
      height: 300,
      corners: [b, a, d, c]
    });
    expectCorners(image, [b, c, d, a], 2);
  });
});
