import { encodeQR } from "etiket/qr";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { blur, invertGray } from "../binarize.js";
import {
  createMicroQrDecoder,
  type MicroQrDecoderOptions
} from "../microqr/index.js";
import { SHAPES } from "../shapes.js";
import type { BitMatrix, GrayImage, Point } from "../types.js";
import { serveDecoder } from "../worker.js";
import { randoms } from "./helpers/linear.js";
import {
  NAMES,
  encodeWithBwip,
  scrambleData,
  shapeOf,
  type Name
} from "./helpers/micro-qr.js";
import { cover, noise, photograph, render } from "./render.js";

const decoder = createMicroQrDecoder({
  versions: [`M1`, `M2`, `M3`, `M4`],
  timeBudgetMs: 0
});

const TEXT = `4207`;
const encode = (name: Name, text = TEXT): BitMatrix =>
  encodeWithBwip(text, name, 1);

const rowsOf = ({ bits, width, height }: BitMatrix): boolean[][] =>
  Array.from({ length: height }, (_, y) =>
    Array.from({ length: width }, (__, x) => bits[y * width + x] === 1)
  );

type Quad = readonly [Point, Point, Point, Point];

/** Draw a symbol in the middle of an image, turned by some degrees, with its corners pushed out by a share of its size. */
const place = (
  matrix: BitMatrix,
  module: number,
  degrees = 0,
  push: readonly [number, number, number, number] = [0, 0, 0, 0]
): { image: GrayImage; corners: Quad } => {
  const { width: size } = matrix;
  const side = Math.ceil((size * 1.7 + 12) * module);
  const angle = (degrees * Math.PI) / 180;
  const at = (x: number, y: number, amount: number): Point => {
    const dx = (x - size / 2) * module * (1 + amount);
    const dy = (y - size / 2) * module * (1 + amount);
    return {
      x: side / 2 + dx * Math.cos(angle) - dy * Math.sin(angle),
      y: side / 2 + dx * Math.sin(angle) + dy * Math.cos(angle)
    };
  };
  const corners: Quad = [
    at(0, 0, push[0]),
    at(size, 0, push[1]),
    at(size, size, push[2]),
    at(0, size, push[3])
  ];
  return {
    image: photograph(rowsOf(matrix), { width: side, height: side, corners }),
    corners
  };
};

/** Wrap an image round an upright cylinder, whose middle is the middle of the image. `turn` is the angle on it at the sides of the symbol. */
const wrap = (
  { image, corners }: { image: GrayImage; corners: Quad },
  turn: number
): GrayImage => {
  const { data, width, height } = image;
  const middle = width / 2;
  const radius = (corners[1].x - middle) / turn;
  return {
    data: data.map((_, i) => {
      const x = i % width;
      const share = (x + 0.5 - middle) / radius;
      if (Math.abs(share) >= 1) return 255;
      const from = Math.floor(middle + radius * Math.asin(share));
      return data[i - x + from] ?? 255;
    }),
    width,
    height
  };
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

describe(`reading a Micro QR symbol from an image`, () => {
  it.each(NAMES)(
    `reads a %s one whichever way it is turned, and says where it is`,
    (name) => {
      const matrix = encode(name);
      for (const degrees of [0, 17, 90, 133, 180, 226, 270]) {
        const { image, corners } = place(matrix, 5, degrees);
        const symbol = decoder.decode(image);
        expect({ degrees, value: symbol?.value }).toStrictEqual({
          degrees,
          value: TEXT
        });
        expect(cornerError(symbol?.cornerPoints, corners)).toBeLessThan(1.5);
      }
    }
  );

  it.each([1.5, 2.5, 3, 8, 14, 40])(
    `reads at %s pixels a module, from a distance or up close`,
    (module) => {
      const { image } = place(encode(`M4-M`), module, 11);
      expect(decoder.decode(image)?.value).toBe(TEXT);
    }
  );

  it(`reads one of a pixel a module, by enlarging it`, () => {
    for (const name of NAMES) {
      const image = render(rowsOf(encode(name)), 1);
      expect(decoder.decode(image)?.value).toBe(TEXT);
    }
  });

  it(`says the same as the matrix decoder, so that a caller loses nothing by starting from pixels`, () => {
    const { image } = place(encodeWithBwip(`AB:7`, `M3-M`, 2), 5, 30);
    expect(decoder.decode(image)).toMatchObject({
      format: `micro_qr_code`,
      value: `AB:7`,
      version: `M3`,
      size: 15,
      errorCorrectionLevel: `M`,
      mask: 2,
      symbologyIdentifier: `]Q1`,
      textComplete: true,
      segments: [{ mode: `alphanumeric` }]
    });
  });

  it.each([
    [`near side to the left`, [0.12, -0.12, -0.12, 0.12]],
    [`near side below`, [-0.12, -0.12, 0.12, 0.12]],
    [`near corner`, [0, 0.12, 0.2, 0.1]]
  ] as const)(
    `reads one photographed at a slant, %s, and says where it is`,
    (_, push) => {
      for (const name of [`M2-L`, `M4-L`] as const) {
        const { image, corners } = place(encode(name), 6, 25, push);
        const symbol = decoder.decode(image);
        expect(symbol?.value).toBe(TEXT);
        expect(cornerError(symbol?.cornerPoints, corners)).toBeLessThan(2);
      }
    }
  );

  it(`reads through blur that takes modules of the format field to the colour of their neighbours, and still says where it is`, () => {
    for (const name of [`M2-M`, `M3-L`, `M4-L`, `M4-Q`] as const) {
      for (const degrees of [5, 20, 200]) {
        const { image, corners } = place(encode(name), 8, degrees);
        const blurred = grainy(blur(blur(blur(image, 3), 3), 3), 4);
        const symbol = decoder.decode(blurred);
        expect({ name, degrees, value: symbol?.value }).toStrictEqual({
          name,
          degrees,
          value: TEXT
        });
        expect(cornerError(symbol?.cornerPoints, corners)).toBeLessThan(4);
      }
    }
  });

  it(`reads through blur that leaves next to nothing of single modules, by guessing where the far corner is, which nothing in a small symbol says`, () => {
    for (const degrees of [5, 20, 65]) {
      const { image } = place(encode(`M4-L`), 8, degrees);
      const blurred = [1, 2, 3, 4].reduce((drawn) => blur(drawn, 4), image);
      expect({
        degrees,
        value: decoder.decode(blurred)?.value
      }).toStrictEqual({ degrees, value: TEXT });
    }
  });

  it(`reads faint print under a shadow, where no one threshold does`, () => {
    const { image } = place(encode(`M4-M`), 5, 12);
    const faint = grainy(image, 0).data.map((value, i) => {
      const shade = 1 - (0.5 * (i % image.width)) / image.width;
      return (110 + (value * 25) / 255) * shade;
    });
    expect(decoder.decode({ ...image, data: faint })?.value).toBe(TEXT);
  });

  it.skipIf(!SHAPES.isOn).each([`M2-L`, `M3-M`, `M4-M`] as const)(
    `reads a %s one round a pin or a cable, where evenly spaced modules would miss`,
    (name) => {
      const image = wrap(place(encode(name), 8), 0.8);
      expect(decoder.decode(image)?.value).toBe(TEXT);
    }
  );

  it(`reads one with specks on the paper that make its finder look like that of four others, by beginning with the format that has the fewest modules wrong`, () => {
    // WHY: only so many are gone into for each finder, and the right one is the last to be come upon here.
    const rows = [
      `.................`,
      `.................`,
      `..#.##....#####..`,
      `....#...#..##.#..`,
      `..##.##.#.#.#....`,
      `...####....####..`,
      `.##.###.#.##.#...`,
      `..........#......`,
      `#.#######..#.....`,
      `#.#.....#.##.#...`,
      `#.#.###.#........`,
      `..#.###.#.#.#.#..`,
      `..#.###.#..#..#..`,
      `..#.....#.#.#....`,
      `#.#######.#.#.#..`,
      `#................`,
      `#.......#........`
    ].map((row) => Array.from(row, (module) => module === `#`));
    expect(decoder.decode(render(rows, 4))).toMatchObject({
      value: TEXT,
      version: `M2`,
      errorCorrectionLevel: `L`
    });
  });

  it(`reads one with a corner covered, as far as there are codewords to make up for it`, () => {
    const { image, corners } = place(encode(`M4-Q`), 6);
    const [, , { x, y }] = corners;
    const [right, bottom] = [Math.round(x), Math.round(y)];
    const covered = cover(image, [right - 30, bottom - 30, right, bottom], 90);
    expect(decoder.decode(covered)?.value).toBe(TEXT);
  });

  it.skipIf(!SHAPES.isOn)(
    `reads one wrapped nearly out of sight at one side, of which the timing patterns show how it curves`,
    () => {
      const image = wrap(place(encode(`M4-L`), 8, 90), 0.9);
      expect(decoder.decode(image)?.value).toBe(TEXT);
    }
  );

  it(`says where a blurred one is to a third of a module, because the grid that reads is the one that its patterns show through best`, () => {
    const { image, corners } = place(encode(`M4-L`), 6, 20);
    const blurred = grainy(blur(blur(blur(image, 3), 3), 3), 4);
    const symbol = decoder.decode(blurred);
    expect(symbol?.value).toBe(TEXT);
    expect(cornerError(symbol?.cornerPoints, corners)).toBeLessThan(2);
  });

  it(`reads one among more finder patterns than are looked at first, as on a sheet of ordinary QR codes`, () => {
    const module = 4;
    const side = 4 * 14 * module;
    const { image } = place(encode(`M4-M`), 4, 20);
    const data = new Uint8ClampedArray(side * (side + image.height)).map(
      (_, i) => {
        const x = Math.trunc((i % side) / module) % 14;
        const y = Math.trunc(Math.trunc(i / side) / module) % 14;
        const ring = Math.max(Math.abs(x - 6), Math.abs(y - 6));
        const isDark = i < side * side && ring <= 3 && ring !== 2;
        return isDark ? 0 : 255;
      }
    );
    for (let y = 0; y < image.height; y++) {
      const row = image.data.subarray(y * image.width, (y + 1) * image.width);
      data.set(row, (side + y) * side);
    }
    const height = side + image.height;
    expect(decoder.decode({ data, width: side, height })?.value).toBe(TEXT);
  });

  it(`reads one printed so thick or thin that every edge is off by a fifth of a module`, () => {
    const { image } = place(encode(`M4-M`), 5);
    const spread = (pick: (...values: number[]) => number): GrayImage => ({
      ...image,
      data: image.data.map((_, i) => {
        const near = [];
        for (let y = -1; y <= 1; y++) {
          for (let x = -1; x <= 1; x++) {
            near.push(image.data[i + y * image.width + x] ?? 255);
          }
        }
        return pick(...near);
      })
    });
    expect(decoder.decode(spread(Math.min))?.value).toBe(TEXT);
    expect(decoder.decode(spread(Math.max))?.value).toBe(TEXT);
  });

  it(`reads the one that can be read of several, however many spoilt ones come first`, () => {
    const good = encode(`M3-M`);
    const spoilt = scrambleData(good, randoms(4));
    const images = [spoilt, spoilt, spoilt, good].map(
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
    `reads light modules on a dark ground with polarity %s, as laser marks are on a circuit board`,
    (polarity) => {
      const { image } = place(encode(`M3-L`), 5, 200);
      expect(
        createMicroQrDecoder({ polarity, timeBudgetMs: 0 }).decode(
          invertGray(image)
        )?.value
      ).toBe(TEXT);
    }
  );

  it(`leaves a polarity alone that was not asked for`, () => {
    const { image } = place(encode(`M3-L`), 5);
    const light = createMicroQrDecoder({
      polarity: `light-on-dark`,
      timeBudgetMs: 0
    });
    expect(light.decode(image)).toBeNull();
  });

  it.each([`M2-M`, `M4-L`] as const)(
    `reads a %s one in a mirror, or through the glass it is printed on, with its corners in the usual order`,
    (name) => {
      const { image, corners } = place(encode(name), 5, 20);
      const { data, width, height } = image;
      const flipped = data.map(
        (_, i) => data[i - (i % width) + width - 1 - (i % width)]
      );
      const symbol = decoder.decode({ data: flipped, width, height });
      expect(symbol?.value).toBe(TEXT);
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
      ).toBeLessThan(1.5);
    }
  );
});

describe(`an image that is a symbol from edge to edge`, () => {
  it.each([1, 3, 8])(
    `is read at %i pixels a module, because encoders write such files and people cut symbols out like that`,
    (module) => {
      for (const name of NAMES) {
        const image = render(rowsOf(encode(name)), module, { quiet: 0 });
        const side = shapeOf(name).size * module;
        for (const drawn of [image, invertGray(image)]) {
          const symbol = decoder.decode(drawn);
          expect(symbol?.value).toBe(TEXT);
          expect(
            cornerError(symbol?.cornerPoints, [
              { x: 0, y: 0 },
              { x: side, y: 0 },
              { x: side, y: side },
              { x: 0, y: side }
            ])
          ).toBeLessThan(0.1 * module + 1);
        }
      }
    }
  );
});

describe(`what is not to be read`, () => {
  it(`is an M1 that was not asked for, because there is so little to one`, () => {
    const { image } = place(encode(`M1`), 6);
    const usual = createMicroQrDecoder({ timeBudgetMs: 0 });
    expect(usual.decode(image)).toBeNull();
    expect(usual.decode(place(encode(`M2-L`), 6).image)?.value).toBe(TEXT);
  });

  it(`is a symbol with print right up against it, which is how the corner of something larger looks`, () => {
    // WHY: a finder pattern in the corner is all that most of an ordinary QR code has in common with this.
    const matrix = encode(`M4-M`);
    const { image, corners } = place(matrix, 6);
    const [{ x, y }, , far] = corners;
    const [left, top, right, bottom] = [x, y, far.x, far.y].map(Math.round);
    expect(decoder.decode(image)?.value).toBe(TEXT);
    const beside = {
      right: [right, top, right + 12, bottom],
      below: [left, bottom, right, bottom + 12],
      above: [left - 12, top - 12, right, top],
      left: [left - 12, top, left, bottom]
    } as const;
    // Next to the finder one side alone may be a coincidence, and is let through.
    for (const sides of [[`right`], [`below`], [`above`, `left`]] as const) {
      const crowded = sides.reduce(
        (drawn, side) => cover(drawn, beside[side], 0),
        image
      );
      expect(decoder.decode(crowded)).toBeNull();
    }
  });

  it(`is a symbol with more than a third of one far side dark beyond it, because what is printed next to one leaves gaps too`, () => {
    // WHY: beside most of a larger code about half of the modules are dark, and a symbol on its own has none.
    const matrix = encode(`M4-M`);
    const { image, corners } = place(matrix, 6);
    const [{ x, y }, , far] = corners;
    const [left, top, right, bottom] = [x, y, far.x, far.y].map(Math.round);
    const beside = (count: number, side: `right` | `below`): GrayImage =>
      Array.from({ length: count }, (_, i) => 12 * i).reduce(
        (drawn, at) =>
          cover(
            drawn,
            side === `right`
              ? [right, top + at, right + 6, top + at + 6]
              : [left + at, bottom, left + at + 6, bottom + 6],
            0
          ),
        image
      );
    for (const side of [`right`, `below`] as const) {
      expect(decoder.decode(beside(5, side))?.value).toBe(TEXT);
      expect(decoder.decode(beside(7, side))).toBeNull();
    }
  });

  it(`is an ordinary QR code, though it has three of the same finder patterns`, () => {
    for (const version of [1, 3]) {
      for (let i = 0; i < 5; i++) {
        const image = render(encodeQR(`QR ${i}`, { version }), 4);
        expect(decoder.decode(image)).toBeNull();
      }
    }
  });

  it(`is noise`, () => {
    const image = { data: new Uint8ClampedArray(4e4), width: 200, height: 200 };
    expect(decoder.decode(grainy(image, 127))).toBeNull();
  });

  it(`is a symbol whose data was lost, though its finder, timing and format are sound`, () => {
    for (const name of NAMES) {
      const matrix = scrambleData(encode(name), randoms(shapeOf(name).data));
      expect(decoder.decode(place(matrix, 5, 15).image)).toBeNull();
    }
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
    [`a version there is none of`, { versions: [`M5` as `M4`] }],
    [`no versions at all`, { versions: [] }],
    [`a budget that would mean no limit`, { timeBudgetMs: Number.NaN }],
    [`a polarity there is none of`, { polarity: `dark` as `both` }]
  ] satisfies readonly [string, MicroQrDecoderOptions][])(
    `throws on %s, instead of never finding anything`,
    (_, options) => {
      expect(() => createMicroQrDecoder(options)).toThrow(RangeError);
    }
  );

  it.each([
    [`null`, null],
    [`a Set`, new Set([`M1`])],
    [`one version on its own`, `M1`]
  ])(
    `says that versions must be an array when given %s, where the runtime's own complaint would name nothing of the caller's`,
    (_, versions) => {
      const options = { versions } as unknown as MicroQrDecoderOptions;
      expect(() => createMicroQrDecoder(options)).toThrow(
        /^handoku: versions must be an array/u
      );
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
    deliver({ id: 1, ...place(encode(`M2-L`), 5).image });
    expect(replies).toMatchObject([
      { id: 1, result: { format: `micro_qr_code`, value: TEXT } }
    ]);
  });
});
