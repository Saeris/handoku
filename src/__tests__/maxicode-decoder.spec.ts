import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { blur, invertGray } from "../binarize.js";
import {
  createMaxiCodeDecoder,
  type MaxiCodeDecoderOptions
} from "../maxicode/index.js";
import { GUESSING } from "../patches.js";
import { SHAPES } from "../shapes.js";
import type { GrayImage, Point } from "../types.js";
import { serveDecoder } from "../worker.js";
import { randoms } from "./helpers/linear.js";
import {
  draw,
  encodeWithBwip,
  encodeWithEtiket,
  scrambleFrom
} from "./helpers/maxicode.js";
import { cover, noise } from "./render.js";

const decoder = createMaxiCodeDecoder({ timeBudgetMs: 0 });

const TEXT = `HANDOKU 7 on a parcel`;
const SYMBOL = encodeWithBwip(TEXT, { mode: 4 });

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

/** Cover a square round a point that is so many modules from the middle. */
const patch = (
  image: GrayImage,
  { x, y }: Point,
  size: number,
  module: number,
  shade: number
): GrayImage => {
  const at = (value: number, by: number): number =>
    Math.round(image.width / 2 + (value + by) * module);
  const half = size / 2;
  return cover(
    image,
    [at(x, -half), at(y, -half), at(x, half), at(y, half)],
    shade
  );
};

describe(`reading a MaxiCode symbol from an image`, () => {
  it(`reads one whichever way it is turned, because parcels lie on a belt any way round`, () => {
    for (let degrees = 0; degrees < 360; degrees += 23) {
      const { image, corners } = draw(SYMBOL, { module: 4, degrees });
      const symbol = decoder.decode(image);
      expect({ degrees, value: symbol?.value }).toStrictEqual({
        degrees,
        value: TEXT
      });
      expect(cornerError(symbol?.cornerPoints, corners)).toBeLessThan(2);
    }
  });

  it.each([1.8, 2.5, 3, 8, 14, 24])(
    `reads at %s pixels a module, from a distance or up close`,
    (module) => {
      const { image } = draw(SYMBOL, { module, degrees: 11 });
      expect(decoder.decode(image)?.value).toBe(TEXT);
    }
  );

  it.each([8, 14, 30])(
    `says where one is that fills a photograph at %s pixels a module, though it is read in a smaller copy`,
    (module) => {
      const { image, corners } = draw(SYMBOL, { module, degrees: 11 });
      const symbol = decoder.decode(image);
      expect(symbol?.value).toBe(TEXT);
      expect(cornerError(symbol?.cornerPoints, corners)).toBeLessThan(
        module / 2
      );
    }
  );

  it.each([0.58, 0.8, 1.09])(
    `reads one whose light middle has a radius of %s modules, because encoders do not agree on it`,
    (middle) => {
      const { image } = draw(SYMBOL, { degrees: 7, middle });
      expect(decoder.decode(image)?.value).toBe(TEXT);
    }
  );

  it.each([
    [1.055, 1.015],
    [1.025, 1.015],
    [0.98, 1.03]
  ] as const)(
    `reads one whose rings are %s times as wide and %s times as high as they should be next to its modules, and says where it is, because the printers of carriers draw them like that`,
    (wide, high) => {
      // WHY: they are most of what a grid is laid by. If they say how large the modules are as well, a twentieth too much is most of a module by the time it gets to the edge.
      for (const degrees of [0, 35, 160]) {
        const { image, corners } = draw(SYMBOL, {
          module: 6,
          degrees,
          push: [0.1, -0.08, -0.08, 0.1],
          rings: [wide, high]
        });
        const symbol = decoder.decode(image);
        expect({ degrees, value: symbol?.value }).toStrictEqual({
          degrees,
          value: TEXT
        });
        // Half a module.
        expect(cornerError(symbol?.cornerPoints, corners)).toBeLessThan(3);
      }
    }
  );

  it(`says the same as the matrix decoder, so that a caller loses nothing by starting from pixels`, () => {
    const matrix = encodeWithEtiket(`1Z00004951`, {
      mode: 2,
      postalCode: `152382802`,
      countryCode: 840,
      serviceClass: 1
    });
    expect(decoder.decode(draw(matrix, { degrees: 30 }).image)).toMatchObject({
      format: `maxi_code`,
      mode: 2,
      value: `152382802\u001D840\u001D001\u001D1Z00004951`,
      symbologyIdentifier: `]U1`,
      textComplete: true,
      carrier: { postcode: `152382802`, country: `840`, serviceClass: `001` }
    });
  });

  it.each([
    [`near side to the left`, [0.25, -0.2, -0.2, 0.25]],
    [`near side below`, [-0.2, -0.2, 0.25, 0.25]],
    [`near corner`, [-0.2, 0.05, 0.3, 0.05]]
  ] as const)(
    `reads one photographed at a slant, %s, and says where it is`,
    (_, push) => {
      for (const degrees of [0, 25, 160]) {
        const { image, corners } = draw(SYMBOL, { degrees, push });
        const symbol = decoder.decode(image);
        expect(symbol?.value).toBe(TEXT);
        expect(cornerError(symbol?.cornerPoints, corners)).toBeLessThan(3);
      }
    }
  );

  it.runIf(SHAPES.isOn).each([0.45, 0.7, 0.8])(
    `reads one round a tube that has turned by %s at its sides, where evenly spaced modules would miss`,
    (wrap) => {
      for (const degrees of [0, 30, 90]) {
        const { image, corners } = draw(SYMBOL, { module: 6, degrees, wrap });
        const symbol = decoder.decode(image);
        expect({ degrees, value: symbol?.value }).toStrictEqual({
          degrees,
          value: TEXT
        });
        // Two and a half modules. The corners are out where the least is known of the bend.
        expect(cornerError(symbol?.cornerPoints, corners)).toBeLessThan(15);
      }
    }
  );

  it.runIf(SHAPES.isOn)(
    `reads nearly every small grainy one round a tube, however the grain falls`,
    () => {
      // WHY: which surfaces are laid, how they are settled and in what order they are read is all in numbers that a single image can do without by chance. Of these 30 it reads 29.
      const text = `HANDOKU 7 ON A PARCEL THAT IS FULL TO THE BRIM OF TEXT`;
      const { image } = draw(encodeWithBwip(text, { mode: 5 }), {
        module: 3,
        degrees: 30,
        wrap: 0.75
      });
      const seeds = Array.from({ length: 30 }, (_, i) => i + 1);
      const read = seeds.filter((seed) => {
        const random = randoms(seed);
        const data = image.data.map((value) => {
          const spread = Math.sqrt(-2 * Math.log(1 - random()));
          return (
            64 + value / 2 + 25 * spread * Math.cos(2 * Math.PI * random())
          );
        });
        return decoder.decode({ ...image, data })?.value === text;
      });
      expect(read.length).toBeGreaterThanOrEqual(28);
    }
  );

  it.each([0.72, 0.85, 1.12, 1.2])(
    `reads one whose dark modules are %s times as wide as they should be, off a printer that is worn or too hot, and says where it is`,
    (ink) => {
      const { image, corners } = draw(SYMBOL, { module: 6, degrees: 12, ink });
      const symbol = decoder.decode(image);
      expect(symbol?.value).toBe(TEXT);
      // WHY: ink moves every edge that a grid is laid by. If that is not allowed for, the corners are off by most of a module. This is half of one.
      expect(cornerError(symbol?.cornerPoints, corners)).toBeLessThan(3);
    }
  );

  it(`reads through blur that leaves modules the colour of their neighbours, and rings that one threshold does not tell apart`, () => {
    for (const degrees of [5, 20]) {
      const { image } = draw(SYMBOL, { module: 6, degrees });
      const blurred = grainy(blur(blur(blur(image, 2), 2), 3), 4);
      expect({
        degrees,
        value: decoder.decode(blurred)?.value
      }).toStrictEqual({ degrees, value: TEXT });
    }
  });

  it.each([
    [`straight on`, [0, 0, 0, 0], [2, 2, 2]],
    [`at a slant`, [0.25, -0.2, -0.2, 0.25], [2, 2]]
  ] as const)(
    `reads a full one that is blurred and seen %s, however it is turned, though its marks hardly say how large its rings are`,
    (_, push, blurs) => {
      // WHY: one grid does not do for these. It takes that with rings as large as they should be, some that lean, and the blur taken out of each.
      const text = `HANDOKU 7 ON A PARCEL THAT IS FULL TO THE BRIM OF TEXT`;
      const symbol = encodeWithBwip(text, { mode: 5 });
      for (const degrees of [5, 20, 40, 60, 80, 100]) {
        const { image } = draw(symbol, { module: 6, degrees, push });
        const blurred = blurs.reduce((some, by) => blur(some, by), image);
        const value = decoder.decode(grainy(blurred, 8, degrees))?.value;
        expect({ degrees, value }).toStrictEqual({ degrees, value: text });
      }
    }
  );

  it.each([
    [27, 5, [0, 0, -1, 1], 0.9, [2, 2]],
    [137, 6, [-2, -1, -2, 2], 1.3, [2, 1]]
  ] as const)(
    `reads one that is blurred and has rings of another size, by keeping them near the size they should be for as long as little says otherwise (turned %i degrees, %i pixels to a module)`,
    (degrees, module, [a, b, c, d], ink, blurs) => {
      const text = `HANDOKU 7 ON A PARCEL THAT IS FULL TO THE BRIM OF TEXT`;
      const { image } = draw(encodeWithBwip(text, { mode: 5 }), {
        module,
        degrees,
        push: [a / 10, b / 10, c / 10, d / 10],
        ink,
        rings: [1.05, 0.97]
      });
      const blurred = blurs.reduce((some, by) => blur(some, by), image);
      expect(decoder.decode(blurred)?.value).toBe(text);
    }
  );

  it.each([
    [
      `through flat grids that lean further than those tried first`,
      135,
      6,
      [0, 2, 0, -2],
      [2, 2],
      30
    ],
    [
      `by trying a bullseye again that seems of another size at another scale`,
      179,
      5,
      [0, -1, 1, 0],
      [2, 2],
      16
    ],
    [
      `by making out the blur with the marks in the colours they are known to have`,
      118,
      2.5,
      [-1, 2, -1, 0],
      [1],
      16
    ]
  ] as const)(
    `reads one through blur and grain %s`,
    (_, degrees, module, [a, b, c, d], blurs, amount) => {
      const text = `HANDOKU 7 ON A PARCEL THAT IS FULL TO THE BRIM OF TEXT`;
      const { image } = draw(encodeWithBwip(text, { mode: 5 }), {
        module,
        degrees,
        push: [a / 10, b / 10, c / 10, d / 10]
      });
      const blurred = blurs.reduce((some, by) => blur(some, by), image);
      const patient = createMaxiCodeDecoder({ timeBudgetMs: 0 });
      expect(patient.decode(grainy(blurred, amount, degrees))?.value).toBe(
        text
      );
    }
  );

  it(`reads one whose outermost ring has run into the modules beside it, by going by the others until those places can be told`, () => {
    const text = `HANDOKU 7 ON A PARCEL THAT IS FULL TO THE BRIM OF TEXT`;
    const { image } = draw(encodeWithBwip(text, { mode: 5 }), {
      module: 5,
      degrees: 133,
      push: [-0.1, -0.1, 0.2, 0.1],
      ink: 1.3,
      rings: [1.05, 0.97]
    });
    expect(decoder.decode(blur(blur(image, 2), 1))?.value).toBe(text);
  });

  it(`reads faint print under a shadow, where no one threshold does`, () => {
    const { image } = draw(SYMBOL, { module: 4, degrees: 12 });
    const faint = grainy(image, 0).data.map((value, i) => {
      const shade = 1 - (0.5 * (i % image.width)) / image.width;
      return (110 + (value * 60) / 255) * shade;
    });
    expect(decoder.decode({ ...image, data: faint })?.value).toBe(TEXT);
  });

  it(`reads a large one through heavy grain, which a smaller copy averages away`, () => {
    const { image } = draw(SYMBOL, { module: 16, degrees: 11 });
    const random = randoms(5);
    const data = image.data.map((value) => {
      const spread = Math.sqrt(-2 * Math.log(1 - random()));
      return 64 + value / 2 + 200 * spread * Math.cos(2 * Math.PI * random());
    });
    expect(decoder.decode({ ...image, data })?.value).toBe(TEXT);
  });

  it.each([
    [`a corner`, { x: 12, y: 11 }, 7],
    [`one side of its rings`, { x: -3.5, y: 1 }, 3],
    [`another side of them`, { x: 1, y: 3.5 }, 3]
  ] as const)(
    `reads one with %s covered, in light or in dark`,
    (_, place, size) => {
      // WHY: a scratch or the tape on a parcel goes over the rings as easily as over the rest, and then no line through their middle is whole.
      const { image } = draw(SYMBOL, { module: 6 });
      expect(decoder.decode(image)?.value).toBe(TEXT);
      for (const shade of [0, 255]) {
        const covered = patch(image, place, size, 6, shade);
        expect({ shade, value: decoder.decode(covered)?.value }).toStrictEqual({
          shade,
          value: TEXT
        });
      }
    }
  );

  it.skipIf(!GUESSING.isOn).each([
    [`top right`, { x: 9, y: -9 }],
    [`bottom left`, { x: -9, y: 9 }],
    [`bottom right`, { x: 9, y: 9 }]
  ])(
    `reads one with a grey smudge over its %s, by taking it that something lies over it`,
    (_, place) => {
      // WHY: it spoils more codewords than can be repaired without knowing which they are.
      const { image } = draw(SYMBOL, { module: 6 });
      expect(decoder.decode(patch(image, place, 11, 6, 128))?.value).toBe(TEXT);
    }
  );

  it(`looks for dark modules on a light ground if not asked for anything else, because that is all there is on parcels and the rest would take as long again`, () => {
    const { image } = draw(SYMBOL, { degrees: 200 });
    const byDefault = createMaxiCodeDecoder({ timeBudgetMs: 0 });
    expect(byDefault.decode(image)?.value).toBe(TEXT);
    expect(byDefault.decode(invertGray(image))).toBeNull();
    const either = createMaxiCodeDecoder({ polarity: `both`, timeBudgetMs: 0 });
    expect(either.decode(image)?.value).toBe(TEXT);
  });

  it.each([`both`, `light-on-dark`] as const)(
    `reads light modules on a dark ground with polarity %s, as etched in metal or on a screen in dark mode`,
    (polarity) => {
      const { image } = draw(SYMBOL, { degrees: 200 });
      expect(
        createMaxiCodeDecoder({ polarity, timeBudgetMs: 0 }).decode(
          invertGray(image)
        )?.value
      ).toBe(TEXT);
    }
  );

  it(`leaves a polarity alone that was not asked for`, () => {
    const { image } = draw(SYMBOL);
    const light = createMaxiCodeDecoder({
      polarity: `light-on-dark`,
      timeBudgetMs: 0
    });
    expect(light.decode(image)).toBeNull();
  });

  it(`reads one in a mirror, or through the film it is printed on, with its corners in the usual order`, () => {
    const { image, corners } = draw(SYMBOL, { degrees: 20 });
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
    ).toBeLessThan(2);
  });

  it
    .runIf(SHAPES.isOn)
    .each<[string, number, number, number, [number, number, number, number]]>([
      [
        `aslant, between two ways that are laid first`,
        3.5,
        99,
        0.84,
        [2, 1, -2, 0]
      ],
      [`tightly`, 4, 56, 1.11, [-1, 0, 0, -1]],
      [
        `by a turn between two that are laid first`,
        3.5,
        63,
        0.71,
        [2, 2, 1, 0]
      ],
      [
        `and shows better through surfaces that are wrong`,
        3.5,
        160,
        1.07,
        [0, -1, -1, 0]
      ],
      [`and leans more than its rings show`, 3.5, 5, 0.93, [-1, -1, 0, 0]]
    ])(
    `reads one round a tube that curves %s, which only one part of the search gets to`,
    (_, module, degrees, wrap, [a, b, c, d]) => {
      const text = `HANDOKU 7 ON A PARCEL THAT IS FULL TO THE BRIM OF TEXT`;
      const { image } = draw(encodeWithBwip(text, { mode: 5 }), {
        module,
        degrees,
        wrap,
        push: [a / 10, b / 10, c / 10, d / 10]
      });
      const patient = createMaxiCodeDecoder({ timeBudgetMs: 0 });
      expect(patient.decode(image)?.value).toBe(text);
    }
  );

  it(`reads the one that can be read of several, however many spoilt ones come first`, () => {
    const spoilt = scrambleFrom(SYMBOL, 0, randoms(4));
    const images = [spoilt, spoilt, SYMBOL].map(
      (matrix, i) => draw(matrix, { module: 6 - i }).image
    );
    const { width } = images[0];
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
});

describe(`what is not to be read`, () => {
  it(`finds nothing in noise`, () => {
    const image = { data: new Uint8ClampedArray(4e4), width: 200, height: 200 };
    expect(decoder.decode(grainy(image, 127))).toBeNull();
  });

  it.each([
    [`all of it`, 0],
    [`all but its primary message`, 20]
  ])(
    `finds nothing in symbols that have lost %s, though their rings and marks are sound`,
    (_, first) => {
      for (const mode of [4, 5]) {
        const matrix = scrambleFrom(
          encodeWithBwip(TEXT, { mode }),
          first,
          randoms(mode)
        );
        expect(decoder.decode(draw(matrix, { degrees: 15 }).image)).toBeNull();
      }
    }
  );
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
  ] satisfies readonly [string, MaxiCodeDecoderOptions][])(
    `throws on %s, instead of never finding anything`,
    (_, options) => {
      expect(() => createMaxiCodeDecoder(options)).toThrow(RangeError);
    }
  );

  it(`gives up in good time for a caller who set no budget, who may be waiting between frames of a camera`, () => {
    const { image } = draw(scrambleFrom(SYMBOL, 0, randoms(9)), { module: 3 });
    const elapsed = (options: MaxiCodeDecoderOptions): number => {
      // A clock that a look at it moves on by a millisecond.
      let now = 0;
      vi.spyOn(performance, `now`).mockImplementation(() => ++now);
      expect(createMaxiCodeDecoder(options).decode(image)).toBeNull();
      vi.restoreAllMocks();
      return now;
    };
    expect(elapsed({})).toBeLessThan(200);
    expect(elapsed({ timeBudgetMs: 0 })).toBeGreaterThan(1000);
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
    deliver({ id: 1, ...draw(SYMBOL).image });
    expect(replies).toMatchObject([
      { id: 1, result: { format: `maxi_code`, value: TEXT } }
    ]);
  });
});
