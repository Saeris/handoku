import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { blur, invertGray } from "../binarize.js";
import {
  DATA_MATRIX_SIZES,
  createDataMatrixDecoder,
  type DataMatrixSize
} from "../datamatrix/index.js";
import { GUESSING } from "../patches.js";
import { SHAPES as CURVES } from "../shapes.js";
import type { BitMatrix, GrayImage, Point } from "../types.js";
import { serveDecoder } from "../worker.js";
import { encodeWithBwip } from "./helpers/data-matrix.js";
import { cover, noise, photograph, photographWrapped } from "./render.js";

const decoder = createDataMatrixDecoder({ timeBudgetMs: 0 });

const TEXT = `HANDOKU 7`;
/** Every kind of shape: one region and many, square, flat, and flat with several regions. */
const SHAPES: readonly DataMatrixSize[] = [
  `16x16`,
  `24x24`,
  `44x44`,
  `64x64`,
  `12x26`,
  `16x48`,
  `8x64`
];

const encode = (size: DataMatrixSize, text = TEXT): BitMatrix =>
  encodeWithBwip(text, { version: size, dmre: true });

const rowsOf = ({ bits, width, height }: BitMatrix): boolean[][] =>
  Array.from({ length: height }, (_, y) =>
    Array.from({ length: width }, (__, x) => bits[y * width + x] === 1)
  );

type Quad = readonly [Point, Point, Point, Point];

/** Draw a symbol in the middle of an image, turned by some degrees, with its far corners pulled in or out by a share of its size. */
const place = (
  matrix: BitMatrix,
  module: number,
  degrees = 0,
  pull: readonly [number, number, number, number] = [0, 0, 0, 0]
): { image: GrayImage; corners: Quad } => {
  const { width, height } = matrix;
  const side = Math.ceil((Math.hypot(width, height) * 1.2 + 12) * module);
  const angle = (degrees * Math.PI) / 180;
  const at = (x: number, y: number, amount: number): Point => {
    const dx = (x - width / 2) * module * (1 + amount);
    const dy = (y - height / 2) * module * (1 + amount);
    return {
      x: side / 2 + dx * Math.cos(angle) - dy * Math.sin(angle),
      y: side / 2 + dx * Math.sin(angle) + dy * Math.cos(angle)
    };
  };
  const corners: Quad = [
    at(0, 0, pull[0]),
    at(width, 0, pull[1]),
    at(width, height, pull[2]),
    at(0, height, pull[3])
  ];
  return {
    image: photograph(rowsOf(matrix), { width: side, height: side, corners }),
    corners
  };
};

/** Squeeze an upright symbol towards its right side, as one round a bottle is where the glass turns away, by an angle in radians. The corners stay where they are. */
const wrap = (
  { image, corners }: { image: GrayImage; corners: Quad },
  angle: number
): GrayImage => {
  const { data, width, height } = image;
  const left = corners[0].x;
  const span = corners[1].x - left;
  const wrapped = data.map((value, i) => {
    const x = i % width;
    const share = (x + 0.5 - left) / span;
    if (share <= 0 || share >= 1) return value;
    const flat = Math.asin(share * Math.sin(angle)) / angle;
    return data[i - x + Math.floor(left + flat * span)];
  });
  return { data: wrapped, width, height };
};

/** The furthest any corner is from where it should be, in pixels. */
const cornerError = (
  found: readonly Point[] | undefined,
  expected: readonly Point[]
): number =>
  found === undefined
    ? Infinity
    : Math.max(
        ...expected.map(({ x, y }, i) =>
          Math.hypot(found[i].x - x, found[i].y - y)
        )
      );

describe(`reading a Data Matrix from an image`, () => {
  it.each(SHAPES)(
    `reads a %s whichever way it is turned, because nobody lines a camera up with a part`,
    (size) => {
      const matrix = encode(size);
      for (const degrees of [0, 17, 90, 133, 180, 226, 270, 341]) {
        const { image, corners } = place(matrix, 5, degrees);
        const symbol = decoder.decode(image);
        expect({ degrees, value: symbol?.value }).toStrictEqual({
          degrees,
          value: TEXT
        });
        expect(cornerError(symbol?.cornerPoints, corners)).toBeLessThan(3);
      }
    }
  );

  it.each([2.5, 3, 4, 8, 14, 30])(
    `reads at %s pixels a module, from a distance or up close`,
    (module) => {
      const { image } = place(encode(`20x20`), module, 11);
      expect(decoder.decode(image)?.value).toBe(TEXT);
    }
  );

  it(`says the same as the matrix decoder, so that a caller loses nothing by starting from pixels`, () => {
    const matrix = encodeWithBwip(`(01)09501101530003(10)AB-1`, {
      parse: true,
      gs1: true,
      parsefnc: true
    });
    const symbol = decoder.decode(place(matrix, 5, 30).image);
    expect(symbol).toMatchObject({
      format: `data_matrix`,
      rows: matrix.height,
      columns: matrix.width,
      textComplete: true
    });
    expect(symbol?.segments.length).toBeGreaterThan(0);
  });

  it.each([
    [`near side to the left`, [0.12, -0.12, -0.12, 0.12]],
    [`near side below`, [-0.12, -0.12, 0.12, 0.12]],
    [`near corner`, [0, 0.12, 0.2, 0.1]]
  ] as const)(
    `reads one photographed at a slant, %s, and says where it is`,
    (_, pull) => {
      for (const size of [`16x16`, `32x32`, `12x36`] as const) {
        const { image, corners } = place(encode(size), 6, 25, pull);
        const symbol = decoder.decode(image);
        expect(symbol?.value).toBe(TEXT);
        expect(cornerError(symbol?.cornerPoints, corners)).toBeLessThan(3);
      }
    }
  );

  it(`reads one of modules under two pixels, by enlarging it`, () => {
    const { image } = place(encode(`20x20`), 1.5);
    expect(decoder.decode(image)?.value).toBe(TEXT);
  });

  it(`reads a large one through heavy grain, which a smaller copy averages away`, () => {
    const random = noise(3);
    const { image } = place(encode(`16x16`), 20, 11);
    const data = image.data.map((value) => 64 + value * 0.5 + 75 * random());
    expect(decoder.decode({ ...image, data })?.value).toBe(TEXT);
  });

  it(`reads through blur and grain together`, () => {
    const random = noise(3);
    const { image } = place(encode(`22x22`), 4, 40);
    const soft = blur(image, 1);
    const data = soft.data.map((value) => 60 + value * 0.45 + 14 * random());
    expect(decoder.decode({ ...soft, data })?.value).toBe(TEXT);
  });

  it(`reads through more blur than a module is wide, where a module looks like its neighbours until their share is taken out`, () => {
    for (const degrees of [20, 25, 30]) {
      const { image } = place(encode(`26x26`), 4.8, degrees);
      expect({
        degrees,
        value: decoder.decode(blur(image, 3))?.value
      }).toStrictEqual({ degrees, value: TEXT });
    }
  });

  it.skipIf(!CURVES.isOn).each([`20x20`, `32x32`, `16x48`] as const)(
    `reads a %s round the side of a bottle, where evenly spaced modules would miss`,
    (size) => {
      expect(decoder.decode(wrap(place(encode(size), 7), 1))?.value).toBe(TEXT);
    }
  );

  it.skipIf(!CURVES.isOn)(
    `reads a small one round a bottle, whose finder and timing are all there is to say how far the middle is out`,
    () => {
      const wrapped = wrap(place(encode(`18x18`), 6), 0.8);
      expect(decoder.decode(wrapped)?.value).toBe(TEXT);
    }
  );

  it(`reads one with a printed line against it, which joins it to the rest of the label`, () => {
    const { image, corners } = place(encode(`18x18`), 6);
    const right = Math.round(corners[1].x);
    const ruled = cover(image, [right, 0, right + 6, image.height], 0);
    expect(decoder.decode(ruled)?.value).toBe(TEXT);
  });

  it(`reads one with a line against it and its solid corner worn off, which leaves an edge between the two legs`, () => {
    const { image, corners } = place(encode(`18x18`), 6);
    const [, { x: right }, , corner] = corners;
    const worn = image.data.map((value, i) => {
      const across = (i % image.width) - corner.x;
      const up = corner.y - Math.floor(i / image.width);
      return across >= 0 && up >= 0 && across + up < 9 ? 255 : value;
    });
    const ruled = cover(
      { ...image, data: worn },
      [Math.round(right), 0, Math.round(right) + 6, image.height],
      0
    );
    expect(decoder.decode(ruled)?.value).toBe(TEXT);
  });

  it.skipIf(!GUESSING.isOn)(
    `reads one with more of it covered than could be put right as errors, by treating what is unclear as unknown`,
    () => {
      const { image, corners } = place(encode(`26x26`), 6);
      const [{ x, y }] = corners;
      const left = Math.round(x) + 60;
      const top = Math.round(y) + 54;
      const covered = cover(image, [left, top, left + 59, top + 59], 128);
      expect(decoder.decode(covered)?.value).toBe(TEXT);
    }
  );

  it.skipIf(!GUESSING.isOn)(
    `reads a mirrored one with part of it covered, though it has the finder of one that is not mirrored`,
    () => {
      const matrix = encode(`26x26`);
      const mirrored = matrix.bits.map((_, i) => {
        const [x, y] = [i % 26, Math.trunc(i / 26)];
        return matrix.bits[(25 - x) * 26 + 25 - y];
      });
      const { image, corners } = place({ ...matrix, bits: mirrored }, 6);
      const [{ x, y }] = corners;
      const left = Math.round(x) + 60;
      const top = Math.round(y) + 54;
      const covered = cover(image, [left, top, left + 59, top + 59], 128);
      expect(decoder.decode(covered)?.value).toBe(TEXT);
    }
  );

  it.each([`both`, `light-on-dark`] as const)(
    `reads light modules on a dark ground with polarity %s, which is how metal is often marked`,
    (polarity) => {
      const { image } = place(encode(`18x18`), 5, 200);
      expect(
        createDataMatrixDecoder({ polarity, timeBudgetMs: 0 }).decode(
          invertGray(image)
        )?.value
      ).toBe(TEXT);
    }
  );

  it(`leaves a polarity alone that was not asked for`, () => {
    const { image } = place(encode(`18x18`), 5);
    const light = createDataMatrixDecoder({
      polarity: `light-on-dark`,
      timeBudgetMs: 0
    });
    expect(light.decode(image)).toBeNull();
  });

  it.each([`14x14`, `32x32`, `12x36`] as const)(
    `reads a %s in a mirror, or through the glass it is printed on, with its corners in the usual order`,
    (size) => {
      const matrix = encode(size, `MIRROR`);
      const { image, corners } = place(matrix, 5, 20);
      const { data, width, height } = image;
      const flipped = data.map(
        (_, i) => data[i - (i % width) + width - 1 - (i % width)]
      );
      const symbol = decoder.decode({ data: flipped, width, height });
      expect(symbol?.value).toBe(`MIRROR`);
      // Clockwise in the image, which in a mirror is the other way about the symbol.
      const [topLeft, topRight, bottomRight, bottomLeft] = corners.map(
        ({ x, y }) => ({ x: width - x, y })
      );
      expect(
        cornerError(symbol?.cornerPoints, [
          topLeft,
          bottomLeft,
          bottomRight,
          topRight
        ])
      ).toBeLessThan(3);
    }
  );
});

describe(`what is not to be read`, () => {
  it(`refuses intact data whose alternating edges are not there, because they are half the evidence for a small symbol`, () => {
    const matrix = encode(`10x10`, `123456`);
    const random = noise(11);
    const bits = matrix.bits.map((bit, i) => {
      const x = i % matrix.width;
      const y = Math.floor(i / matrix.width);
      const isTiming = (y === 0 && x > 0) || (x === matrix.width - 1 && y < 9);
      return isTiming ? Number(random() > 0) : bit;
    });
    expect(decoder.decode(place(matrix, 6).image)?.value).toBe(`123456`);
    expect(decoder.decode(place({ ...matrix, bits }, 6).image)).toBeNull();
  });

  it.each([`10x10`, `12x12`, `18x18`] as const)(
    `refuses an intact %s with a solid line where one alternating edge belongs, though the other gives its size away and the data would decode`,
    (size) => {
      const matrix = encode(size, `123456`);
      const bits = matrix.bits.map((bit, i) =>
        i % matrix.width === matrix.width - 1 ? 1 : bit
      );
      expect(decoder.decode(place(matrix, 6).image)?.value).toBe(`123456`);
      expect(decoder.decode(place({ ...matrix, bits }, 6).image)).toBeNull();
    }
  );

  it(`finds nothing in noise`, () => {
    const random = noise(5);
    const data = new Uint8ClampedArray(200 * 200).map(
      () => 128 + 127 * random()
    );
    expect(decoder.decode({ data, width: 200, height: 200 })).toBeNull();
  });

  it(`reads only the sizes asked for, so that a caller can do without the ones with least to vouch for them`, () => {
    const small = place(encode(`10x10`, `123456`), 6).image;
    const larger = place(encode(`12x12`, `123456`), 6).image;
    const without = createDataMatrixDecoder({
      sizes: DATA_MATRIX_SIZES.filter((size) => size !== `10x10`),
      timeBudgetMs: 0
    });
    expect(without.decode(small)).toBeNull();
    expect(without.decode(larger)?.value).toBe(`123456`);
  });
});

/** How often the decoder looks at the clock in an image that does not read, if time is up at one of those looks. */
const looksAt = (image: GrayImage, stopAt: number): number => {
  let looks = 0;
  vi.spyOn(performance, `now`).mockImplementation(() =>
    ++looks >= stopAt ? 1e9 : 0
  );
  const timed = createDataMatrixDecoder({ timeBudgetMs: 120 });
  expect(timed.decode(image)).toBeNull();
  vi.restoreAllMocks();
  return looks;
};

describe(`the edges of the interface`, () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    [`an image shorter than its dimensions`, { data: 99, width: 10 }],
    [`a width that is not a whole number`, { data: 100, width: 10.5 }]
  ])(`throws on %s, which only a bug can produce`, (_, { data, width }) => {
    expect(() =>
      decoder.decode({ data: new Uint8ClampedArray(data), width, height: 10 })
    ).toThrow(RangeError);
  });

  it.each([
    [`a size there is none of`, { sizes: [`10x11`] }],
    [`no sizes at all`, { sizes: [] }],
    [`a budget that would mean no limit`, { timeBudgetMs: Number.NaN }],
    [`a polarity there is none of`, { polarity: `dark` as `both` }]
  ] satisfies readonly [
    string,
    Parameters<typeof createDataMatrixDecoder>[0]
  ][])(`throws on %s, instead of never finding anything`, (_, options) => {
    expect(() => createDataMatrixDecoder(options)).toThrow(RangeError);
  });

  it.each([
    [`null`, null],
    [`a Set`, new Set([`10x10`])],
    [`one size on its own`, `10x10`]
  ])(
    `says that sizes must be an array when given %s, where the runtime's own complaint would name nothing of the caller's`,
    (_, sizes) => {
      const options = { sizes } as unknown as Parameters<
        typeof createDataMatrixDecoder
      >[0];
      expect(() => createDataMatrixDecoder(options)).toThrow(
        /^handoku: sizes must be an array/u
      );
    }
  );

  it(`stops as soon as its time is up, because a viewfinder waits for it`, () => {
    // Every module at random inside a sound finder: legs to follow, a grid to fit, and nothing to read.
    const random = noise(9);
    const matrix = encode(`32x32`);
    const bits = matrix.bits.map((bit, i) => {
      const x = i % 16;
      const y = Math.floor(i / 32) % 16;
      const isData = x > 0 && x < 15 && y > 0 && y < 15;
      return isData ? Number(random() > 0) : bit;
    });
    const { image } = place({ ...matrix, bits }, 6, 12);

    const all = looksAt(image, Infinity);
    expect(all).toBeGreaterThan(100);
    for (const stopAt of [2, 5, 20, Math.floor(all / 2), all - 1]) {
      // A few more looks are callers noticing. Any beyond that is work done after time was up.
      expect(looksAt(image, stopAt) - stopAt).toBeLessThanOrEqual(5);
    }
  });

  it.runIf(CURVES.isOn)(
    `does not take in the modules of the other curved grids once time is up, because there are up to four of them`,
    () => {
      const random = noise(9);
      const { bits, width, height } = encode(`10x10`, `123456`);
      const spoilt = Array.from({ length: height }, (_, y) =>
        Array.from({ length: width }, (__, x) => {
          const isData = x > 0 && x < width - 1 && y > 0 && y < height - 1;
          return isData ? random() > 0 : bits[y * width + x] === 1;
        })
      );
      const wrapping = { module: 5, way: 0, turn: 0.7 };
      const image = photographWrapped(spoilt, wrapping);
      const all = looksAt(image, Infinity);
      // Flat grids come first and take about half of the looks.
      for (let share = 0.5; share < 0.62; share += 0.01) {
        const stopAt = Math.floor(all * share);
        expect(looksAt(image, stopAt) - stopAt).toBeLessThanOrEqual(4);
      }
    }
  );

  it(`runs in a worker, beside another decoder or instead of one`, () => {
    const replies: unknown[] = [];
    const listeners: ((message: unknown) => void)[] = [];
    serveDecoder(
      {
        on: (_, listener) => {
          listeners.push(listener);
        },
        postMessage: (message) => {
          replies.push(message);
        }
      },
      decoder
    );
    const [deliver] = listeners;
    deliver({ id: 1, ...place(encode(`16x16`), 5).image });
    expect(replies).toMatchObject([
      { id: 1, result: { format: `data_matrix`, value: TEXT } }
    ]);
  });
});
