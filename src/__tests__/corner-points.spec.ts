import { encodeQR } from "etiket/qr";
import { describe, expect, it } from "vite-plus/test";
import { createQrDecoder } from "../qr/decoder.js";
import { SHAPES } from "../shapes.js";
import type { GrayImage, Point } from "../types.js";
import { cover, noise, photograph, photographWrapped, wrap } from "./render.js";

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
    [3, 200, 6, 0, 0],
    [3, 200, 8, -1, 1],
    [5, 90, 5, -1, -1]
  ])(
    `stays where it is when something lies over the alignment pattern, because a dot beside it can pass for the pattern and pull a corner with it: version %i, shade %i, %i modules wide`,
    (version, shade, wide, right, down) => {
      const module = 6;
      const matrix = encodeQR(`HANDOKU 7`, { version });
      const side = matrix.length * module;
      const [a, b, c, d] = square(30, 30, side);
      const lean = 0.06 * side;
      const corners: Quad = [
        a,
        { x: b.x, y: b.y + lean },
        { x: c.x, y: c.y - lean },
        d
      ];
      const image = photograph(matrix, {
        width: side + 60,
        height: side + 60,
        corners
      });
      const at = (by: number, to: number): number =>
        Math.round(30 + (matrix.length - 6.5 + by + to * (wide / 2)) * module);
      const covered = cover(
        image,
        [at(right, -1), at(down, -1), at(right, 1), at(down, 1)],
        shade
      );
      const found = createQrDecoder({ timeBudgetMs: 0 }).decode(covered);
      const off = corners.map(({ x, y }, i) => {
        const point = found?.cornerPoints[i] ?? { x: NaN, y: NaN };
        return Math.hypot(point.x - x, point.y - y) / module;
      });
      expect(Math.max(...off)).toBeLessThan(0.5);
    }
  );

  it.each([145, 501, 100_649, 200_674, 100_713, 100_827])(
    `stays where it is in a grainy picture as well, where a curved grid can show better by what it makes of the patch alone: seed %i`,
    (seed) => {
      const random = noise(seed);
      for (let i = 0; i < 5; i++) random();
      const module = 5;
      const version = 2 + Math.floor((random() + 1) * 2.5);
      const matrix = encodeQR(`HANDOKU 7`, { version });
      const side = matrix.length * module;
      const turn = random() * Math.PI;
      const middle = Math.round(side * 0.85);
      const reach = [0, 0, 0, 0].map(() => (1 + random() * 0.08) * (side / 2));
      const cornerAt = (x: number, y: number, i: number): Point => ({
        x: middle + reach[i] * (x * Math.cos(turn) - y * Math.sin(turn)),
        y: middle + reach[i] * (x * Math.sin(turn) + y * Math.cos(turn))
      });
      const corners: Quad = [
        cornerAt(-1, -1, 0),
        cornerAt(1, -1, 1),
        cornerAt(1, 1, 2),
        cornerAt(-1, 1, 3)
      ];
      const image = photograph(matrix, {
        width: 2 * middle,
        height: 2 * middle,
        corners
      });

      // About where the alignment pattern is.
      const share = 1 - 6.5 / matrix.length;
      const shares = [
        (1 - share) ** 2,
        share * (1 - share),
        share ** 2,
        share * (1 - share)
      ];
      const between = (axis: `x` | `y`): number =>
        corners.reduce((sum, corner, i) => sum + shares[i] * corner[axis], 0);
      const x = between(`x`) + random() * module;
      const y = between(`y`) + random() * module;
      const half = ((6 + 1.5 * random()) * module) / 2;
      const [left, top, right, bottom] = [
        x - half,
        y - half,
        x + half,
        y + half
      ].map(Math.round);
      const shade = Math.round(130 + 110 * random());
      const covered = cover(image, [left, top, right, bottom], shade);
      const data = covered.data.map((value) => value + 15 * random());

      const decoder = createQrDecoder({ timeBudgetMs: 0 });
      const found = decoder.decode({ ...covered, data });
      const off = corners.map((corner, i) => {
        const point = found?.cornerPoints[i] ?? { x: NaN, y: NaN };
        return Math.hypot(point.x - corner.x, point.y - corner.y) / module;
      });
      expect(Math.max(...off)).toBeLessThan(0.5);
    }
  );

  it.runIf(SHAPES.isOn).each([
    [`one way`, 2.4, 0.65],
    [`along its rows`, 0, 0.8],
    [
      `so that the shape has to be laid by a grid that is nearer than the one that read`,
      2.8,
      0.65
    ]
  ])(
    `goes round a bottle with the symbol, because error correction reads a flat grid there whose corners are up to three modules off: %s`,
    (_, way, turn) => {
      const matrix = encodeQR(`HANDOKU 7`, { version: 2, ecLevel: `H` });
      const wrapping = { module: 5, way, turn };
      const image = photographWrapped(matrix, wrapping);
      const found = createQrDecoder({ timeBudgetMs: 0 }).decode(image);
      const half = matrix.length / 2;
      const off = square(-half, -half, matrix.length).map(({ x, y }, i) => {
        const at = wrap(x, y, half, wrapping);
        const point = found?.cornerPoints[i] ?? { x: NaN, y: NaN };
        return Math.hypot(
          point.x - at.x - image.width / 2,
          point.y - at.y - image.height / 2
        );
      });
      expect(Math.max(...off) / wrapping.module).toBeLessThan(1);
    }
  );

  it.runIf(SHAPES.isOn)(
    `stays on a symbol that goes so far round a bottle that the nearest edge to a corner is the next module's`,
    () => {
      // WHY: the modules at the sides are seen so narrow there that moving the grid to the edges it is nearest to took it a module off and a corner two, and the box round a symbol that read was drawn beside it.
      // The mask is set because encoders do not all choose the same one, and which edges are near depends on it.
      const matrix = encodeQR(`HANDOKU 7`, {
        version: 2,
        ecLevel: `Q`,
        mask: 3
      });
      const wrapping = { module: 6, way: 1.57, turn: 1.3, distance: 8 };
      const image = photographWrapped(matrix, wrapping);
      const found = createQrDecoder({ timeBudgetMs: 0 }).decode(image);
      const half = matrix.length / 2;
      const off = square(-half, -half, matrix.length).map(({ x, y }, i) => {
        const at = wrap(x, y, half, wrapping);
        const point = found?.cornerPoints[i] ?? { x: NaN, y: NaN };
        return Math.hypot(
          point.x - at.x - image.width / 2,
          point.y - at.y - image.height / 2
        );
      });
      expect(Math.max(...off) / wrapping.module).toBeLessThan(1);
    }
  );
});
