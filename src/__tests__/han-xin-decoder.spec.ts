import { encodeQR } from "etiket/qr";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { blur, invertGray } from "../binarize.js";
import {
  createHanXinDecoder,
  type HanXinDecoderOptions
} from "../hanxin/index.js";
import { SHAPES } from "../shapes.js";
import type { BitMatrix, GrayImage, Point } from "../types.js";
import { serveDecoder } from "../worker.js";
import {
  encodeWithBwip,
  encodeWithEtiket,
  mirrored,
  nameOf,
  rowsOf,
  scrambleData,
  type Kind
} from "./helpers/han-xin.js";
import { randoms } from "./helpers/linear.js";
import {
  cover,
  noise,
  photograph,
  photographWrapped,
  render,
  wrap as wrapPoint,
  type Wrapping
} from "./render.js";

const decoder = createHanXinDecoder({ timeBudgetMs: 0 });

const TEXT = `40721`;
const kind = (version: number, level = 1, mask = 0): Kind => ({
  version,
  level,
  mask
});
const encode = (version: number, level = 1): BitMatrix =>
  encodeWithBwip(TEXT, kind(version, level, version % 4));

/** The smallest, one without lines, the first with them, some whose lines are of every spacing, and the largest. */
const SOME = [1, 3, 4, 10, 25, 40, 84] as const;

type Quad = readonly [Point, Point, Point, Point];

interface Placed {
  readonly image: GrayImage;
  readonly corners: Quad;
}

/** Draw a symbol in the middle of an image, turned by some degrees, with its corners pushed out by a share of its size and so much paper round it in modules. */
const place = (
  matrix: BitMatrix,
  module: number,
  degrees = 0,
  push: readonly [number, number, number, number] = [0, 0, 0, 0],
  paper = 4
): Placed => {
  const { width: size } = matrix;
  const angle = (degrees * Math.PI) / 180;
  const at = (x: number, y: number, amount: number): Point => {
    const dx = (x - size / 2) * module * (1 + amount);
    const dy = (y - size / 2) * module * (1 + amount);
    return {
      x: dx * Math.cos(angle) - dy * Math.sin(angle),
      y: dx * Math.sin(angle) + dy * Math.cos(angle)
    };
  };
  const drawn = [
    at(0, 0, push[0]),
    at(size, 0, push[1]),
    at(size, size, push[2]),
    at(0, size, push[3])
  ];
  const margin = paper * module;
  const left = Math.min(...drawn.map(({ x }) => x)) - margin;
  const top = Math.min(...drawn.map(({ y }) => y)) - margin;
  const [a, b, c, d] = drawn.map(({ x, y }) => ({ x: x - left, y: y - top }));
  const corners: Quad = [a, b, c, d];
  return {
    image: photograph(rowsOf(matrix), {
      width: Math.ceil(Math.max(...corners.map(({ x }) => x)) + margin),
      height: Math.ceil(Math.max(...corners.map(({ y }) => y)) + margin),
      corners
    }),
    corners
  };
};

/** The same for one on a table that is seen from its edge: `high` of its length away from the camera is left, and what is far off is smaller. */
const placeFlat = (
  matrix: BitMatrix,
  module: number,
  degrees: number,
  high: number,
  lean: number
): Placed => {
  const { corners, image } = place(matrix, module, degrees);
  const long = matrix.width * module;
  const seen = corners.map((corner) => {
    const y = (corner.y - image.height / 2) * high;
    const away = 1 + (lean * y) / long;
    return { x: (corner.x - image.width / 2) / away, y: y / away };
  });
  const margin = 4 * module;
  const left = Math.min(...seen.map(({ x }) => x)) - margin;
  const top = Math.min(...seen.map(({ y }) => y)) - margin;
  const [a, b, c, d] = seen.map(({ x, y }) => ({ x: x - left, y: y - top }));
  const moved: Quad = [a, b, c, d];
  return {
    image: photograph(rowsOf(matrix), {
      width: Math.ceil(Math.max(...moved.map(({ x }) => x)) + margin),
      height: Math.ceil(Math.max(...moved.map(({ y }) => y)) + margin),
      corners: moved
    }),
    corners: moved
  };
};

/** Read what holds the bytes that these characters are in ISO-8859-1. */
const readAs = (
  text: string,
  undeclaredCharset?: HanXinDecoderOptions["undeclaredCharset"]
): string | undefined => {
  const matrix = encodeWithBwip(text, kind(4), { binarytext: true });
  const own = createHanXinDecoder({ timeBudgetMs: 0, undeclaredCharset });
  return own.decode(place(matrix, 5).image)?.value;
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

/** The same picture with grain on it. */
const grainy = (
  { data, ...rest }: GrayImage,
  amount: number,
  seed = 3
): GrayImage => {
  const random = noise(seed);
  return {
    ...rest,
    data: data.map((value) => 64 + value * 0.5 + amount * random())
  };
};

/** Cover a rectangle of an upright symbol, in modules from its top left. */
const coverModules = (
  { image, corners }: Placed,
  module: number,
  [left, top, right, bottom]: readonly [number, number, number, number],
  shade: number
): GrayImage => {
  const [{ x, y }] = corners;
  const [x0, y0] = [Math.round(x), Math.round(y)];
  return cover(
    image,
    [
      x0 + left * module,
      y0 + top * module,
      x0 + right * module,
      y0 + bottom * module
    ],
    shade
  );
};

describe(`reading a Han Xin symbol from an image`, () => {
  it.each(SOME)(
    `reads one of version %i whichever way it is turned, and says where it is`,
    (version) => {
      const matrix = encode(version);
      const turns = version === 84 ? [23, 180] : [0, 23, 90, 140, 180, 270];
      for (const degrees of turns) {
        const { image, corners } = place(matrix, 4, degrees);
        const symbol = decoder.decode(image);
        expect({ degrees, value: symbol?.value }).toStrictEqual({
          degrees,
          value: TEXT
        });
        expect(symbol?.version).toBe(version);
        expect(cornerError(symbol?.cornerPoints, corners)).toBeLessThan(1.6);
      }
    },
    20_000
  );

  it.each([1.8, 2.5, 8, 20])(
    `reads at %s pixels a module, from a distance or up close`,
    (module) => {
      const { image } = place(encode(5), module, 11);
      expect(decoder.decode(image)?.value).toBe(TEXT);
    }
  );

  it(`reads at under a pixel and a half a module, by enlarging the image before the modules are told apart`, () => {
    for (const version of [2, 6, 14]) {
      const { image } = place(encode(version), 1.35, 33);
      expect({ version, value: decoder.decode(image)?.value }).toStrictEqual({
        version,
        value: TEXT
      });
    }
  });

  it(`reads what a second encoder draws, so that nothing rests on the habits of one`, () => {
    for (const one of [kind(2, 0, 3), kind(9, 3, 1), kind(24, 2, 2)]) {
      const { image } = place(encodeWithEtiket(`HAN XIN 7`, one), 5, 40);
      const { value } = decoder.decode(image) ?? {};
      expect({ name: nameOf(one), value }).toStrictEqual({
        name: nameOf(one),
        value: `HAN XIN 7`
      });
    }
  });

  it(`says the same as the matrix decoder, so that a caller loses nothing by starting from pixels`, () => {
    const { image } = place(encodeWithBwip(`4207`, kind(7, 2, 3)), 5, 30);
    expect(decoder.decode(image)).toMatchObject({
      format: `han_xin`,
      value: `4207`,
      version: 7,
      errorCorrectionLevel: `L3`,
      symbologyIdentifier: `]h0`,
      textComplete: true,
      segments: [{ mode: `binary` }]
    });
  });

  it.each([
    [`the corner that is turned round nearest`, [-0.12, 0, -0.12, 0.2]],
    [`the opposite one nearest`, [0, 0.2, 0, -0.12]],
    [`one side nearest`, [0.12, -0.12, -0.12, 0.12]]
  ] as const)(
    `reads one photographed at a slant with %s, and says where it is`,
    (_, push) => {
      for (const version of [2, 12, 30]) {
        const { image, corners } = place(encode(version), 5, 25, push);
        const symbol = decoder.decode(image);
        expect({ version, value: symbol?.value }).toStrictEqual({
          version,
          value: TEXT
        });
        expect(cornerError(symbol?.cornerPoints, corners)).toBeLessThan(2);
      }
    }
  );

  it.each([
    [2, 45, 0.55, 0.3],
    [9, 45, 0.55, 0.3],
    [9, 35, 0.6, 0.5],
    [25, 35, 0.6, 0.5]
  ])(
    `reads one of version %i that lies on a table, turned by %i degrees, though its corner patterns are squeezed until few rows cross them and others look as good`,
    (version, degrees, high, lean) => {
      const { image, corners } = placeFlat(
        encode(version),
        5,
        degrees,
        high,
        lean
      );
      const symbol = decoder.decode(image);
      expect(symbol?.value).toBe(TEXT);
      expect(cornerError(symbol?.cornerPoints, corners)).toBeLessThan(1);
    }
  );

  it.runIf(SHAPES.isOn).each([
    [3, 0, 0.6],
    [6, 0.8, 0.5],
    [12, 0.3, 0.35],
    [20, 1.6, 0.25]
  ] as const)(
    `reads one of version %i wrapped round something at %f by %f, and says where its corners are`,
    (version, way, turn) => {
      const matrix = encode(version, 2);
      const wrapping: Wrapping = { module: 5, way, turn };
      const image = photographWrapped(rowsOf(matrix), wrapping);
      const { width: size } = matrix;
      const half = size / 2;
      const corners = [
        [-half, -half],
        [half, -half],
        [half, half],
        [-half, half]
      ].map(([x, y]) => {
        const at = wrapPoint(x, y, half, wrapping);
        return { x: at.x + image.width / 2, y: at.y + image.height / 2 };
      });
      const symbol = decoder.decode(image);
      expect(symbol?.value).toBe(TEXT);
      expect(cornerError(symbol?.cornerPoints, corners)).toBeLessThan(5);
    }
  );

  it.each([
    [`the square of a corner that is off`, 2, 2, 0, 3.6, 0.5, 0.79],
    [`the square of a corner that is off`, 4, 1, 2, 5.7, 0.6, 0.76],
    [`the size of a module changing across it`, 10, 1, 3, 4.5, 1.7, 0.67],
    [`the size of a module changing across it`, 13, 1, 0, 4.8, 1.8, 0.72],
    [`having to be read more than once`, 7, 0, 0, 4.5, 2.4, 0.77],
    [`having to be read more than once`, 10, 1, 0, 5.2, 2.3, 0.52],
    [`its lines being the only thing to go by`, 5, 0, 3, 4.6, 0.8, 0.7],
    [`its lines being the only thing to go by`, 5, 0, 1, 4.3, 2.3, 0.71],
    [`its corners weighing less than its lines`, 5, 3, 0, 5.3, 1.8, 0.68],
    [`its corners weighing less than its lines`, 10, 2, 1, 5.5, 0.3, 0.6]
  ] as const)(
    `reads one bent further, in spite of %s, in version %i of level %i and mask %i at %f, %f and %f`,
    (_, version, level, mask, module, way, turn) => {
      const matrix = encodeWithBwip(TEXT, kind(version, level, mask));
      const image = photographWrapped(rowsOf(matrix), { module, way, turn });
      expect(decoder.decode(image)?.value).toBe(TEXT);
    }
  );

  it.each([
    [`top left`, [-1, -1, 7, 7]],
    [`top right`, [-8, -1, 1, 7]],
    [`bottom right`, [-8, -8, 1, 1]],
    [`bottom left`, [-1, -8, 7, 1]]
  ] as const)(
    `reads one with its %s corner pattern gone, because three say where the fourth would be`,
    (_, box) => {
      for (const version of [3, 15]) {
        const matrix = encode(version, 3);
        const from = (value: number, isNear: boolean): number =>
          isNear ? value : matrix.width + value;
        const [left, top, right, bottom] = box;
        const covered = coverModules(
          place(matrix, 5),
          5,
          [
            from(left, left === -1),
            from(top, top === -1),
            from(right, left === -1),
            from(bottom, top === -1)
          ],
          255
        );
        expect({
          version,
          value: decoder.decode(covered)?.value
        }).toStrictEqual({ version, value: TEXT });
      }
    }
  );

  it.each([
    [3, 2, [0, 0.2, 0, -0.12]],
    [3, 3, [-0.12, 0, -0.12, 0.2]],
    [12, 3, [-0.12, 0, -0.12, 0.2]]
  ] as const)(
    `reads one of version %i at a slant with a spot on the square of corner %i, and says where it is, though what is left of the pattern seems to be elsewhere`,
    (version, corner, push) => {
      const matrix = encode(version, 3);
      const { image, corners } = place(matrix, 5, 25, push);
      const [near, far] = [corners[corner], corners[(corner + 2) % 4]];
      // On the diagonal, from the corner to the middle of the square.
      const share = (corner === 3 ? 2 : 5.5) / matrix.width;
      const x = near.x + share * (far.x - near.x);
      const y = near.y + share * (far.y - near.y);
      const data = image.data.map((value, i) => {
        const [column, row] = [i % image.width, Math.trunc(i / image.width)];
        return Math.hypot(column - x, row - y) < 7 ? 255 : value;
      });
      const symbol = decoder.decode({ ...image, data });
      expect(symbol?.value).toBe(TEXT);
      expect(cornerError(symbol?.cornerPoints, corners)).toBeLessThan(0.8);
    }
  );

  it.each([
    // What is where, in modules from the top left of the corner: a stain of so many modules, and its shade.
    [`runs into the square`, 2, 22, 0, 2, [4, 3.5, 1.5, 0]],
    [`runs into the square`, 3, 28, 3, 2, [4, 3, 1.4, 0]],
    [`runs into the square and a line`, 4, 86, 2, 0, [4.5, 3, 1.3, 0]],
    [`takes the lines on one side`, 6, 49, 2, 1, [7, 4, 2.5, 255]],
    [`takes the lines on one side`, 5, 87, 1, 0, [1.5, 6, 2.3, 0]],
    [`is on the middle of a line`, 3, 46, 2, 0, [1, 5, 1.1, 255]]
  ] as const)(
    `reads one with a stain that %s, in version %i turned by %i degrees, though without corner %i it takes corner %i to know where it is`,
    (_, version, degrees, gone, stained, [across, down, radius, shade]) => {
      const matrix = encode(version, 3);
      const { image, corners } = place(matrix, 5, degrees);
      const { width: size } = matrix;
      const [a, b, , d] = corners;
      const near = (corner: number, column: number, row: number): Point => {
        const x = (corner === 1 || corner === 2 ? size - 7 : 0) + column;
        const y = (corner > 1 ? size - 7 : 0) + row;
        return {
          x: a.x + ((b.x - a.x) * x + (d.x - a.x) * y) / size,
          y: a.y + ((b.y - a.y) * x + (d.y - a.y) * y) / size
        };
      };
      const data = image.data.slice();
      const stain = ({ x, y }: Point, wide: number, by: number): void => {
        for (const i of data.keys()) {
          const [column, row] = [i % image.width, Math.trunc(i / image.width)];
          if (Math.hypot(column - x, row - y) < 5 * wide) data[i] = by;
        }
      };
      stain(near(gone, 3.5, 3.5), 5, 255);
      stain(near(stained, across, down), radius, shade);
      expect(decoder.decode({ ...image, data })?.value).toBe(TEXT);
    }
  );

  it.each([0, 128, 255])(
    `repairs what something of shade %i lies over, up to what the level allows and no further`,
    (shade) => {
      const placed = place(encode(6, 3), 5);
      const read = (side: number): string | undefined =>
        decoder.decode(
          coverModules(placed, 5, [10, 10, 10 + side, 10 + side], shade)
        )?.value;
      expect(read(8)).toBe(TEXT);
      expect(read(22)).toBeUndefined();
    }
  );

  it(`reads through grain where a module spans many pixels, by working on a small copy that averages it out`, () => {
    const { image } = place(encode(3), 20, 10);
    expect(decoder.decode(grainy(image, 200))?.value).toBe(TEXT);
  });

  it(`reads one a little out of focus, and says where it is by the edges of what is printed`, () => {
    for (const version of [2, 9, 25]) {
      const { image, corners } = place(
        encode(version),
        6,
        10,
        [0.1, -0.1, -0.05, 0.1]
      );
      const symbol = decoder.decode(blur(blur(image, 2), 2));
      expect(symbol?.value).toBe(TEXT);
      expect(cornerError(symbol?.cornerPoints, corners)).toBeLessThan(0.5);
    }
  });

  it(`reads pale print under a shadow, where no one threshold for the whole does`, () => {
    const { image } = place(encode(9), 5, 12);
    const pale = image.data.map((value, i) => {
      const shade = 1 - (0.5 * (i % image.width)) / image.width;
      return (100 + (value * 80) / 255) * shade;
    });
    expect(decoder.decode({ ...image, data: pale })?.value).toBe(TEXT);
  });

  it(`reads the one that can be read of several, though two spoilt ones come first`, () => {
    const one = kind(4, 1, 0);
    const good = encodeWithBwip(TEXT, one);
    const spoilt = scrambleData(good, one, randoms(4));
    const images = [spoilt, spoilt, good].map(
      (matrix, i) => place(matrix, 6 - i).image
    );
    const width = Math.max(...images.map((image) => image.width));
    const height = images.reduce((sum, image) => sum + image.height, 0);
    const data = new Uint8ClampedArray(width * height).fill(255);
    let top = 0;
    for (const image of images) {
      for (let y = 0; y < image.height; y++) {
        const row = image.data.subarray(y * image.width, (y + 1) * image.width);
        data.set(row, (top + y) * width);
      }
      top += image.height;
    }
    expect(decoder.decode({ data, width, height })?.value).toBe(TEXT);
  });

  it.each([`both`, `light-on-dark`] as const)(
    `reads light modules on a dark ground with polarity %s, as laser marks are on a tool`,
    (polarity) => {
      const { image } = place(encode(6), 5, 200);
      expect(
        createHanXinDecoder({ polarity, timeBudgetMs: 0 }).decode(
          invertGray(image)
        )?.value
      ).toBe(TEXT);
    }
  );

  it(`leaves a polarity alone that was not asked for`, () => {
    const { image } = place(encode(6), 5);
    const light = createHanXinDecoder({
      polarity: `light-on-dark`,
      timeBudgetMs: 0
    });
    expect(light.decode(image)).toBeNull();
  });

  it(`reads one in a mirror, or through the glass it is printed on, with its corners in the usual order`, () => {
    for (const version of [1, 9]) {
      const matrix = mirrored(encode(version));
      const { image, corners } = place(matrix, 5, 20);
      const symbol = decoder.decode(image);
      expect(symbol?.value).toBe(TEXT);
      // Clockwise in the image from the symbol's own top left, which a mirror takes to the top right.
      const [a, b, c, d] = corners;
      expect(cornerError(symbol?.cornerPoints, [b, c, d, a])).toBeLessThan(1.5);
    }
  });

  it.each([1, 2, 4])(
    `reads an image that is a symbol from edge to edge at %i pixels a module, because encoders write such files and people cut symbols out like that`,
    (module) => {
      for (const version of [1, 6, 30]) {
        const { image, corners } = place(
          encode(version),
          module,
          0,
          [0, 0, 0, 0],
          0
        );
        for (const drawn of [image, invertGray(image)]) {
          const symbol = decoder.decode(drawn);
          expect({ version, value: symbol?.value }).toStrictEqual({
            version,
            value: TEXT
          });
          expect(cornerError(symbol?.cornerPoints, corners)).toBeLessThan(
            0.1 * module + 1
          );
        }
      }
    }
  );
});

describe(`what is not to be read`, () => {
  it(`is a QR code, whose finders are square rings too`, () => {
    for (let i = 0; i < 5; i++) {
      const image = render(encodeQR(`QR ${i}`, { version: 1 + 3 * i }), 4);
      expect(decoder.decode(image)).toBeNull();
    }
  });

  it(`is noise`, () => {
    const image = { data: new Uint8ClampedArray(4e4), width: 200, height: 200 };
    expect(decoder.decode(grainy(image, 127))).toBeNull();
  });

  it(`is a symbol whose data was lost, though everything that is on each of its size is sound`, () => {
    for (const version of [1, 3, 4, 10, 25]) {
      const one = kind(version, version % 4);
      const matrix = scrambleData(
        encodeWithBwip(`4`, one),
        one,
        randoms(version)
      );
      expect(decoder.decode(place(matrix, 4, 15).image)).toBeNull();
    }
  });

  it(`is a symbol cut off half way`, () => {
    const { image } = place(encode(8), 5);
    const width = Math.trunc(image.width * 0.55);
    const data = new Uint8ClampedArray(width * image.height).map(
      (_, i) => image.data[Math.trunc(i / width) * image.width + (i % width)]
    );
    expect(decoder.decode({ data, width, height: image.height })).toBeNull();
  });
});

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

  it.each([1, 2, 7, 15])(
    `returns null for an image of %i pixels a side, which holds nothing`,
    (side) => {
      const data = new Uint8ClampedArray(side * side).map((_, i) => i * 91);
      expect(decoder.decode({ data, width: side, height: side })).toBeNull();
    }
  );

  it.each([
    [`a budget that would mean no limit`, { timeBudgetMs: Number.NaN }],
    [`a polarity there is none of`, { polarity: `dark` as `both` }],
    [
      `a character set that is not one of the three`,
      { undeclaredCharset: `latin1` as `iso-8859-1` }
    ]
  ] satisfies readonly [string, HanXinDecoderOptions][])(
    `throws on %s, instead of never finding anything`,
    (_, options) => {
      expect(() => createHanXinDecoder(options)).toThrow(RangeError);
    }
  );

  it(`takes the caller's word for what bytes are in, because no guess gets both of these right`, () => {
    expect(readAs(`Größe`)).toBe(`Gr鲞e`);
    expect(readAs(`Größe`, `iso-8859-1`)).toBe(`Größe`);
    // The bytes of 10元 in GB 18030.
    expect(readAs(`10\u00D4\u00AA`)).toBe(`10Ԫ`);
    expect(readAs(`10\u00D4\u00AA`, `gb18030`)).toBe(`10元`);
  });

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
    deliver({ id: 1, ...place(encode(3), 5).image });
    expect(replies).toMatchObject([
      { id: 1, result: { format: `han_xin`, value: TEXT } }
    ]);
  });
});
