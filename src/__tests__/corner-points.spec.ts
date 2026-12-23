import { encodeQR } from "etiket/qr";
import { describe, expect, it } from "vite-plus/test";
import { createQrDecoder } from "../qr/decoder.js";
import { growMesh, sampleMesh } from "../qr/mesh.js";
import { outlineOf } from "../qr/outline.js";
import type { Pose } from "../qr/pose.js";
import { softModules } from "../qr/soft-modules.js";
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

/** A symbol of any size and level in mild perspective, all of it decided by the seed. */
const tilted = (seed: number) => {
  let state = seed;
  const random = (): number => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 2 ** 32;
  };
  const below = (limit: number): number => Math.floor(random() * limit);

  const letters = Array.from(
    { length: below(140) },
    () => `abcdefghij0123456789`[below(20)]
  );
  const text = `https://example.com/${letters.join(``)}`;
  const matrix = encodeQR(text, {
    ecLevel: ([`L`, `M`, `Q`, `H`] as const)[below(4)]
  });
  const side = matrix.length * (2.5 + random() * 3);
  const jitter = (): number => (random() - 0.5) * side * 0.18;
  const [a, b, c, d] = square(side / 4, side / 4, side).map(({ x, y }) => ({
    x: x + jitter(),
    y: y + jitter()
  }));
  const turns = [
    [a, b, c, d],
    [b, c, d, a],
    [c, d, a, b],
    [d, a, b, c]
  ] as const;
  const corners = turns[below(4)];
  const width = Math.round(side * 1.5);
  return {
    text,
    matrix,
    corners,
    module: side / matrix.length,
    image: photograph(matrix, {
      width,
      height: width,
      corners,
      dark: 30,
      light: 210
    })
  };
};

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

  it(`marks every corner to within a module on symbols of every size, turned and tilted every way`, () => {
    // WHY: a piece of data can pass for a finder. The symbol still reads, since so little data lies under a finder, and the box used to be drawn round the wrong place, by up to a quarter of the symbol. The first seeds are ones that did that.
    const known = [
      1_364_702_124, 3_631_716_411, 743_505_607, 3_400_054_615, 3_948_329_232,
      971_227_573, 3_865_107_239, 3_622_896_785, 514_099_764, 614_896_645
    ];
    const misplaced: string[] = [];
    for (const seed of [...known, ...Array.from({ length: 60 }, (_, i) => i)]) {
      const { text, matrix, corners, module, image } = tilted(seed);
      const result = createQrDecoder({ timeBudgetMs: 0 }).decode(image);
      expect(result?.value).toBe(text);
      const errors = (result?.cornerPoints ?? []).map(
        ({ x, y }, i) => Math.hypot(x - corners[i].x, y - corners[i].y) / module
      );
      if (!(Math.max(...errors) < 1)) {
        misplaced.push(
          `seed ${seed}, ${matrix.length} modules: ${errors.map((e) => e.toFixed(1)).join(` `)}`
        );
      }
    }
    expect(misplaced).toStrictEqual([]);
  }, 60_000);

  it.each([
    [`is in sight`, false],
    [`is covered`, true]
  ])(
    `takes a corner the mesh lost back to where it belongs when its finder %s`,
    (_, isCovered) => {
      const size = MATRIX.length;
      const module = 8;
      const corners = square(90, 60, size * module);
      const [, right] = corners;
      const drawn = photograph(MATRIX, { width: 440, height: 400, corners });
      const image = isCovered
        ? cover(drawn, [right.x - 64, right.y, right.x, right.y + 64], 128)
        : drawn;
      const finder = (column: number, row: number): Pose => ({
        x: 90 + column * module - 0.5,
        y: 60 + row * module - 0.5,
        ux: module,
        uy: 0,
        vx: 0,
        vy: module,
        score: 1
      });
      const mesh = growMesh(
        image,
        {
          topLeft: finder(3.5, 3.5),
          topRight: finder(size - 3.5, 3.5),
          bottomLeft: finder(3.5, size - 3.5)
        },
        size,
        {},
        () => false
      );
      if (mesh === null) throw new Error(`The mesh did not grow`);
      // Drag the top right of it towards the middle, as growing towards a false finder does.
      const width = mesh.cells + 1;
      for (let j = 0; j < 4; j++) {
        for (let i = 0; i < 4; i++) {
          const node = j * width + mesh.cells - i;
          mesh.x[node] -= (4 - Math.max(i, j)) * 1.5 * module;
          mesh.y[node] += (4 - Math.max(i, j)) * 1.5 * module;
        }
      }
      const soft = softModules(sampleMesh(image, mesh), size);
      const printed = Float32Array.from(MATRIX.flat(), (isDark) =>
        isDark ? 1 : -1
      );

      const found = outlineOf(image, mesh, soft, printed);

      const errors = found.map(({ x, y }, i) =>
        Math.hypot(x + 0.5 - corners[i].x, y + 0.5 - corners[i].y)
      );
      expect(Math.max(...errors)).toBeLessThan(module / 2);
    }
  );
});
