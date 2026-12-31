import { encodeQR } from "etiket/qr";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { blur, invertGray } from "../binarize.js";
import { createRmqrDecoder, type RmqrDecoderOptions } from "../rmqr/index.js";
import { SHAPES } from "../shapes.js";
import type { BitMatrix, GrayImage, Point, RmqrVersion } from "../types.js";
import { serveDecoder } from "../worker.js";
import { randoms } from "./helpers/linear.js";
import { encodeWithBwip as encodeMicroQr } from "./helpers/micro-qr.js";
import {
  encodeWithBwip,
  formatNamed,
  rowsOf,
  scrambleData
} from "./helpers/rmqr.js";
import {
  cover,
  noise,
  photograph,
  photographWrapped,
  render,
  wrap as wrapPoint,
  type Wrapping
} from "./render.js";

const decoder = createRmqrDecoder({ timeBudgetMs: 0 });

const TEXT = `40721`;
const encode = (version: RmqrVersion, level: `M` | `H` = `M`): BitMatrix =>
  encodeWithBwip(TEXT, formatNamed(version, level));

/** The lowest and shortest, the lowest and longest, the shortest, one in the middle, and the largest. */
const SOME = [`R7x43`, `R7x139`, `R11x27`, `R13x77`, `R17x139`] as const;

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
  paper = 6
): Placed => {
  const { width: columns, height: rows } = matrix;
  const angle = (degrees * Math.PI) / 180;
  const at = (x: number, y: number, amount: number): Point => {
    const dx = (x - columns / 2) * module * (1 + amount);
    const dy = (y - rows / 2) * module * (1 + amount);
    return {
      x: dx * Math.cos(angle) - dy * Math.sin(angle),
      y: dx * Math.sin(angle) + dy * Math.cos(angle)
    };
  };
  const drawn = [
    at(0, 0, push[0]),
    at(columns, 0, push[1]),
    at(columns, rows, push[2]),
    at(0, rows, push[3])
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

/** Wrap an image round an upright cylinder, whose middle is the middle of the image. `turn` is the angle on it at the ends of the symbol. */
const wrap = ({ image, corners }: Placed, turn: number): GrayImage => {
  const { data, width, height } = image;
  const middle = width / 2;
  const reach = corners[1].x - middle;
  return {
    data: data.map((_, i) => {
      const x = i % width;
      const share = ((x + 0.5 - middle) / reach) * Math.sin(turn);
      if (Math.abs(share) >= 1) return 255;
      const from = Math.floor(middle + (reach * Math.asin(share)) / turn);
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

/** How far off the corners are that a wrapped symbol is read with, in modules. */
const cornersOff = (
  matrix: BitMatrix,
  text: string,
  wrapping: Wrapping
): number => {
  const { width: columns, height: rows } = matrix;
  const image = photographWrapped(rowsOf(matrix), wrapping);
  const corners = [
    [0, 0],
    [columns, 0],
    [columns, rows],
    [0, rows]
  ].map(([x, y]) => {
    const half = columns / 2;
    const at = wrapPoint(x - half, y - rows / 2, half, wrapping);
    return { x: at.x + image.width / 2, y: at.y + image.height / 2 };
  });
  const symbol = decoder.decode(image);
  expect(symbol?.value).toBe(text);
  return cornerError(symbol?.cornerPoints, corners) / wrapping.module;
};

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

describe(`reading an rMQR symbol from an image`, () => {
  it.each(SOME)(
    `reads an %s one whichever way it is turned, and says where it is`,
    (version) => {
      const matrix = encode(version);
      for (const degrees of [0, 23, 90, 140, 180, 270]) {
        const { image, corners } = place(matrix, 4, degrees);
        const symbol = decoder.decode(image);
        expect({ degrees, value: symbol?.value }).toStrictEqual({
          degrees,
          value: TEXT
        });
        // Six tenths of a module, at the end of up to 139 of them.
        expect(cornerError(symbol?.cornerPoints, corners)).toBeLessThan(2.4);
      }
    }
  );

  it.each([1.5, 2.5, 8, 20])(
    `reads at %s pixels a module, from a distance or up close`,
    (module) => {
      const { image } = place(encode(`R11x43`), module, 11);
      expect(decoder.decode(image)?.value).toBe(TEXT);
    }
  );

  it(`says the same as the matrix decoder, so that a caller loses nothing by starting from pixels`, () => {
    const { image } = place(
      encodeWithBwip(`AB:7`, formatNamed(`R13x43`, `H`)),
      5,
      30
    );
    expect(decoder.decode(image)).toMatchObject({
      format: `rm_qr_code`,
      value: `AB:7`,
      version: `R13x43`,
      rows: 13,
      columns: 43,
      errorCorrectionLevel: `H`,
      symbologyIdentifier: `]Q1`,
      textComplete: true,
      segments: [{ mode: `alphanumeric` }]
    });
  });

  it.each([
    [`its finder nearest`, [0.12, -0.12, -0.12, 0.12]],
    [`its far end nearest`, [-0.12, 0.12, 0.12, -0.12]]
  ] as const)(
    `reads one photographed at a slant with %s, and says where it is`,
    (_, push) => {
      for (const version of [`R7x59`, `R15x77`] as const) {
        const { image, corners } = place(encode(version), 5, 25, push);
        const symbol = decoder.decode(image);
        expect(symbol?.value).toBe(TEXT);
        expect(cornerError(symbol?.cornerPoints, corners)).toBeLessThan(2.5);
      }
    }
  );

  it.runIf(SHAPES.isOn).each([`R7x77`, `R9x139`, `R13x59`] as const)(
    `reads an %s one lengthwise round a cable, and says where its far end is, though error correction alone would make up for a flat grid that misses it`,
    (version) => {
      const placed = place(encode(version, `H`), 6);
      const symbol = decoder.decode(wrap(placed, 0.5));
      expect(symbol?.value).toBe(TEXT);
      expect(cornerError(symbol?.cornerPoints, placed.corners)).toBeLessThan(9);
    }
  );

  it.runIf(SHAPES.isOn)(
    `reads a full one round a thin cable and out of focus, by laying one grid over the shape of the whole`,
    () => {
      for (const [version, text] of [
        [`R9x43`, `40721531`],
        [`R13x43`, `407215312345678901234567`]
      ] as const) {
        const matrix = encodeWithBwip(text, formatNamed(version, `M`));
        const bent = wrap(place(matrix, 6), version === `R9x43` ? 0.8 : 0.7);
        const blurred = grainy(blur(blur(blur(bent, 3), 3), 3), 6);
        expect(decoder.decode(blurred)?.value).toBe(text);
      }
    }
  );

  it.runIf(SHAPES.isOn)(
    `reads one aslant round a cable, though the patterns show best through a shape that is wrong and only then through the right one`,
    () => {
      const matrix = encodeWithBwip(`HANDOKU 7`, formatNamed(`R13x59`, `M`));
      const image = photographWrapped(rowsOf(matrix), {
        module: 6,
        way: 0.3,
        turn: 0.75
      });
      expect(decoder.decode(image)?.value).toBe(`HANDOKU 7`);
    }
  );

  it(`reads a long one out of focus, by letting the grid out a little at a time so that it never starts far from where it belongs`, () => {
    for (const degrees of [17, 40]) {
      const { image } = place(encode(`R7x77`, `H`), 4, degrees);
      const blurred = grainy(blur(blur(blur(image, 2), 2), 2), 4);
      expect(decoder.decode(blurred)?.value).toBe(TEXT);
    }
  });

  it.runIf(SHAPES.isOn)(
    `reads one lengthwise round a cable that has a thumb on a part of it`,
    () => {
      const placed = place(encode(`R11x139`, `H`), 6);
      const { image, corners } = placed;
      const [{ x, y }, , far] = corners;
      const [left, top, bottom] = [x, y, far.y].map(Math.round);
      const held = cover(
        image,
        [left + 300, top - 24, left + 396, bottom + 24],
        90
      );
      expect(decoder.decode(wrap({ ...placed, image: held }, 0.6))?.value).toBe(
        TEXT
      );
    }
  );

  it.each([128, 255])(
    `reads one with something of shade %i over five of its codewords and not over seven, because without being told where the damage is it can only repair six`,
    (shade) => {
      const { image, corners } = place(encode(`R11x43`), 5);
      const [{ x, y }] = corners;
      const read = (columns: number): string | undefined =>
        decoder.decode(
          cover(image, [x + 70, y + 5, x + 70 + columns * 5, y + 50], shade)
        )?.value;
      expect(read(3)).toBe(TEXT);
      expect(read(5)).toBeUndefined();
    }
  );

  it(`reads one that leans away in an image cut close round it, which is shorter than its near end makes the strip out to be`, () => {
    const { image } = place(encode(`R7x77`), 5, 0, [0.4, -0.4, -0.4, 0.4], 2);
    expect(decoder.decode(image)?.value).toBe(TEXT);
  });

  it(`reads one lying flat with things over the middle and the far end, which are no worse for one grid over all of it than damage anywhere else`, () => {
    const { image, corners } = place(encode(`R11x139`, `H`), 5);
    const [left, top, right, bottom] = [corners[0], corners[2]]
      .flatMap(({ x, y }) => [x, y])
      .map(Math.round);
    const [from, to] = [0.35, 0.62].map((share) =>
      Math.round(left + share * (right - left))
    );
    const middle = cover(image, [from, top - 5, to, bottom + 5], 90);
    const both = cover(
      middle,
      [right - 30, bottom - 30, right + 10, bottom + 10],
      90
    );
    expect(decoder.decode(both)?.value).toBe(TEXT);
  });

  it(`reads through grain where a module spans many pixels, by working on a small copy that averages it out`, () => {
    for (const version of [`R7x43`, `R11x43`] as const) {
      const { image } = place(encode(version), 20, 10);
      expect(decoder.decode(grainy(image, 200))?.value).toBe(TEXT);
    }
  });

  it(`looks at a finder again when it settles elsewhere at another scale, because with modules this small the first place may be wrong`, () => {
    for (const module of [1.5, 1.7]) {
      const { image } = place(encode(`R7x43`), module, 40);
      expect(decoder.decode(image)?.value).toBe(TEXT);
    }
  });

  it(`takes blur out before it looks for the format field, which is read before anything else and has nothing to repair it`, () => {
    for (const degrees of [0, 20]) {
      const { image } = place(encode(`R11x43`), 8, degrees);
      const blurred = grainy(blur(blur(blur(blur(image, 4), 4), 4), 4), 4);
      expect(decoder.decode(blurred)?.value).toBe(TEXT);
    }
  });

  it(`reads through blur that takes single modules to the colour of their neighbours`, () => {
    for (const version of [`R7x43`, `R13x77`] as const) {
      const { image, corners } = place(encode(version), 8, 20);
      const blurred = grainy(blur(blur(blur(image, 4), 4), 3), 4);
      const symbol = decoder.decode(blurred);
      expect(symbol?.value).toBe(TEXT);
      // The last settling is what puts the corners right.
      expect(cornerError(symbol?.cornerPoints, corners)).toBeLessThan(1.8);
    }
  });

  it(`reads faint print under a shadow, where no one threshold does`, () => {
    const { image } = place(encode(`R11x59`), 5, 12);
    const faint = grainy(image, 0).data.map((value, i) => {
      const shade = 1 - (0.5 * (i % image.width)) / image.width;
      return (110 + (value * 25) / 255) * shade;
    });
    expect(decoder.decode({ ...image, data: faint })?.value).toBe(TEXT);
  });

  it.each([`R9x59`, `R17x99`] as const)(
    `reads an %s one with the format field beside its finder covered, by going to the far end for the other`,
    (version) => {
      const { image, corners } = place(encode(version, `H`), 6);
      const [{ x, y }] = corners.map((point) => ({
        x: Math.round(point.x),
        y: Math.round(point.y)
      }));
      // The field alone, and with a piece of the edge above it.
      for (const top of [y + 6, y - 6]) {
        const covered = cover(image, [x + 48, top, x + 72, y + 36], 255);
        expect({ top, value: decoder.decode(covered)?.value }).toStrictEqual({
          top,
          value: TEXT
        });
      }
    }
  );

  it.runIf(SHAPES.isOn).each([
    [`R17x43`, 2.3, 0.6],
    [`R17x43`, 0.8, 0.4],
    [`R15x43`, 0.8, 0.6]
  ] as const)(
    `says where the corners of an %s one are that curves at %f by %f, because it reads through a shape that is modules off at the ends`,
    (version, way, turn) => {
      const matrix = encodeWithBwip(`HANDOKU 7`, formatNamed(version, `M`));
      const wrapping = { module: 5, way, turn };
      expect(cornersOff(matrix, `HANDOKU 7`, wrapping)).toBeLessThan(0.5);
    }
  );

  it.runIf(SHAPES.isOn).each([
    [`R7x99`, `H`, 0.6],
    [`R11x77`, `H`, 0.7],
    [`R15x77`, `H`, 1.05],
    [`R7x43`, `M`, 0.7]
  ] as const)(
    `says where the far end of an %s-%s one round a cable is, though so short a text reads through a flat grid that holds only near the finder`,
    (version, level, turn) => {
      const matrix = encodeWithBwip(`82134`, formatNamed(version, level));
      const wrapping = { module: 5, way: 0, turn, distance: 1000 };
      expect(cornersOff(matrix, `82134`, wrapping)).toBeLessThan(0.5);
    }
  );

  it(`does not take the first thing that looks like a format for the far end, because data can spell one where a shorter symbol would have it`, () => {
    // WHY: the data of these happens to be within three modules of a format at the place where an R9x43 or an R13x27 has its second field. With the first field gone, stopping there would lose the symbol.
    for (const [version, text] of [
      [`R9x59`, `40001`],
      [`R13x77`, `40094`]
    ] as const) {
      const matrix = encodeWithBwip(text, formatNamed(version, `H`));
      const { image, corners } = place(matrix, 6);
      const [x, y] = [corners[0].x, corners[0].y].map(Math.round);
      const covered = cover(image, [x + 48, y + 6, x + 72, y + 36], 255);
      expect(decoder.decode(covered)?.value).toBe(text);
    }
  });

  it(`reads the one that can be read of several, however many spoilt ones come first`, () => {
    const format = formatNamed(`R9x43`, `M`);
    const good = encode(`R9x43`);
    const spoilt = scrambleData(good, format, randoms(4));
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
      const { image } = place(encode(`R7x59`), 5, 200);
      expect(
        createRmqrDecoder({ polarity, timeBudgetMs: 0 }).decode(
          invertGray(image)
        )?.value
      ).toBe(TEXT);
    }
  );

  it(`leaves a polarity alone that was not asked for`, () => {
    const { image } = place(encode(`R7x59`), 5);
    const light = createRmqrDecoder({
      polarity: `light-on-dark`,
      timeBudgetMs: 0
    });
    expect(light.decode(image)).toBeNull();
  });

  it(`reads one in a mirror, or through the glass it is printed on, with its corners in the usual order`, () => {
    const { image, corners } = place(encode(`R11x43`), 5, 20);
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
  });

  it.each([1, 4])(
    `reads an image that is a symbol from edge to edge at %i pixels a module, because encoders write such files and people cut symbols out like that`,
    (module) => {
      for (const version of [`R7x43`, `R11x27`, `R17x59`] as const) {
        const { image, corners } = place(
          encode(version),
          module,
          0,
          [0, 0, 0, 0],
          0
        );
        for (const drawn of [image, invertGray(image)]) {
          const symbol = decoder.decode(drawn);
          expect(symbol?.value).toBe(TEXT);
          expect(cornerError(symbol?.cornerPoints, corners)).toBeLessThan(
            0.1 * module + 1
          );
        }
      }
    }
  );
});

describe(`what is not to be read`, () => {
  it(`is an ordinary QR code or a Micro QR, though they have the same finder pattern`, () => {
    for (let i = 0; i < 5; i++) {
      const image = render(encodeQR(`QR ${i}`, { version: 1 + i }), 4);
      expect(decoder.decode(image)).toBeNull();
    }
    const micro = render(rowsOf(encodeMicroQr(`4207`, `M4-L`)), 4);
    expect(decoder.decode(micro)).toBeNull();
  });

  it(`is noise`, () => {
    const image = { data: new Uint8ClampedArray(4e4), width: 200, height: 200 };
    expect(decoder.decode(grainy(image, 127))).toBeNull();
  });

  it(`is a symbol whose data was lost, though its finders, edges and format are sound`, () => {
    for (const version of SOME) {
      const format = formatNamed(version, `M`);
      const matrix = scrambleData(encode(version), format, randoms(3));
      expect(decoder.decode(place(matrix, 4, 15).image)).toBeNull();
    }
  });

  it(`is a symbol cut off before its far end`, () => {
    const matrix = encode(`R9x77`);
    const { image } = place(matrix, 5);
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
    [`a polarity there is none of`, { polarity: `dark` as `both` }]
  ] satisfies readonly [string, RmqrDecoderOptions][])(
    `throws on %s, instead of never finding anything`,
    (_, options) => {
      expect(() => createRmqrDecoder(options)).toThrow(RangeError);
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
    deliver({ id: 1, ...place(encode(`R7x43`), 5).image });
    expect(replies).toMatchObject([
      { id: 1, result: { format: `rm_qr_code`, value: TEXT } }
    ]);
  });
});
