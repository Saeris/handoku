import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import {
  createAztecDecoder,
  type AztecDecoderOptions
} from "../aztec/index.js";
import { shapeOf } from "../aztec/layout.js";
import { blur, invertGray } from "../binarize.js";
import { GUESSING } from "../patches.js";
import { SHAPES as CURVES } from "../shapes.js";
import type { AztecKind, BitMatrix, GrayImage, Point } from "../types.js";
import { serveDecoder } from "../worker.js";
import { encodeWithBwip, scrambleData } from "./helpers/aztec.js";
import { randoms } from "./helpers/linear.js";
import { cover, noise, photograph, render } from "./render.js";

const decoder = createAztecDecoder({ timeBudgetMs: 0 });

const TEXT = `HANDOKU 7`;

type Name = `${`compact` | `full`} ${number}`;
/** The smallest and the largest compact one, and full-range ones with one line of the reference grid to a side of the middle, two, and four. */
const SHAPES: readonly Name[] = [
  `compact 1`,
  `compact 4`,
  `full 1`,
  `full 6`,
  `full 13`,
  `full 32`
];

const encode = (name: Name, text = TEXT): BitMatrix => {
  const [format, layers] = name.split(` `);
  return encodeWithBwip(text, { format, layers: Number(layers) });
};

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

/** Wrap an image round an upright cylinder, whose middle is the middle of the image. `turn` is the angle on it at the sides of the symbol, and `lean` the one by which the camera looks at it from below, so that what is further away appears further down. */
const wrap = (
  { image, corners }: { image: GrayImage; corners: Quad },
  turn: number,
  lean = 0
): { image: GrayImage; corners: Quad } => {
  const { data, width, height } = image;
  const middle = width / 2;
  const level = height / 2;
  const radius = (corners[1].x - middle) / turn;
  const wrapped = data.map((_, i) => {
    const x = i % width;
    const share = (x + 0.5 - middle) / radius;
    if (Math.abs(share) >= 1) return 255;
    const drop = Math.sin(lean) * radius * (1 - Math.sqrt(1 - share * share));
    const down = Math.trunc(i / width) + 0.5 - drop - level;
    const y = Math.floor(level + down / Math.cos(lean));
    const from = Math.floor(middle + radius * Math.asin(share));
    return data[y * width + from] ?? 255;
  });
  const at = ({ x, y }: Point): Point => {
    const angle = (x - middle) / radius;
    return {
      x: middle + radius * Math.sin(angle),
      y:
        level +
        (y - level) * Math.cos(lean) +
        Math.sin(lean) * radius * (1 - Math.cos(angle))
    };
  };
  const [a, b, c, d] = corners;
  return {
    image: { data: wrapped, width, height },
    corners: [at(a), at(b), at(c), at(d)]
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

describe(`reading an Aztec symbol from an image`, () => {
  it.each(SHAPES)(
    `reads a %s-layer one whichever way it is turned, because nobody lines a camera up with a ticket`,
    (name) => {
      const matrix = encode(name);
      const turns = name === `full 32` ? [17, 270] : [0, 17, 90, 133, 180, 226];
      for (const degrees of turns) {
        const { image, corners } = place(matrix, 4, degrees);
        const symbol = decoder.decode(image);
        expect({ degrees, value: symbol?.value }).toStrictEqual({
          degrees,
          value: TEXT
        });
        expect(cornerError(symbol?.cornerPoints, corners)).toBeLessThan(3);
      }
    }
  );

  it.each([1.8, 2.5, 3, 8, 14, 30])(
    `reads at %s pixels a module, from a distance or up close`,
    (module) => {
      const { image } = place(encode(`compact 3`), module, 11);
      expect(decoder.decode(image)?.value).toBe(TEXT);
    }
  );

  it.each([`compact 3`, `full 2`] as const)(
    `reads a %s-layer one of a pixel a module, by enlarging it`,
    (name) => {
      const image = render(rowsOf(encode(name)), 1);
      expect(decoder.decode(image)?.value).toBe(TEXT);
    }
  );

  it(`reads one of little more than a pixel a module that is turned, by looking less closely at what might be its bullseye once enlarged`, () => {
    // WHY: at this size, the diagonals of a bullseye that is really there do not always cross its rings.
    const { image } = place(encode(`compact 1`), 1.2, 27);
    expect(decoder.decode(image)?.value).toBe(TEXT);
  });

  it(`says the same as the matrix decoder, so that a caller loses nothing by starting from pixels`, () => {
    const matrix = encodeWithBwip(`^FNC10109501101530003`, {
      format: `compact`,
      parsefnc: true
    });
    expect(decoder.decode(place(matrix, 5, 30).image)).toMatchObject({
      format: `aztec`,
      kind: `compact`,
      layers: 2,
      size: 19,
      symbologyIdentifier: `]z1`,
      textComplete: true,
      segments: [{ mode: `digit` }]
    });
  });

  it.each([
    [`near side to the left`, [0.12, -0.12, -0.12, 0.12]],
    [`near side below`, [-0.12, -0.12, 0.12, 0.12]],
    [`near corner`, [0, 0.12, 0.2, 0.1]]
  ] as const)(
    `reads one photographed at a slant, %s, and says where it is`,
    (_, push) => {
      for (const name of [`compact 1`, `compact 4`, `full 10`] as const) {
        const { image, corners } = place(encode(name), 5, 25, push);
        const symbol = decoder.decode(image);
        expect(symbol?.value).toBe(TEXT);
        expect(cornerError(symbol?.cornerPoints, corners)).toBeLessThan(3);
      }
    }
  );

  it(`reads a large one through heavy grain, which a smaller copy averages away`, () => {
    const { image } = place(encode(`compact 2`), 32, 11);
    const random = randoms(5);
    const data = image.data.map((value) => {
      const spread = Math.sqrt(-2 * Math.log(1 - random()));
      return 64 + value / 2 + 150 * spread * Math.cos(2 * Math.PI * random());
    });
    expect(decoder.decode({ ...image, data })?.value).toBe(TEXT);
  });

  it(`reads through more blur than leaves the mode message its colours, by settling the ring before it is read`, () => {
    for (const degrees of [5, 20]) {
      const { image } = place(encode(`full 5`), 6, degrees);
      const blurred = grainy(blur(blur(image, 3), 3), 4);
      expect({
        degrees,
        value: decoder.decode(blurred)?.value
      }).toStrictEqual({ degrees, value: TEXT });
    }
  });

  it(`does not take blur for a bend, though the rings of a blurred one show through a bent grid about as well`, () => {
    const { image } = place(encode(`compact 4`), 6, 20);
    const blurred = grainy(blur(blur(blur(image, 2), 2), 2), 4);
    expect(decoder.decode(blurred)?.value).toBe(TEXT);
  });

  it.each([`compact 1`, `compact 2`] as const)(
    `reads a %s-layer one through blur that leaves the rings of its bullseye one dark blot, and modules the colour of their neighbours`,
    (name) => {
      for (const degrees of [5, 20]) {
        const { image } = place(encode(name), 4, degrees);
        const blurred = grainy(blur(blur(image, 2), 2), 4);
        expect({
          degrees,
          value: decoder.decode(blurred)?.value
        }).toStrictEqual({ degrees, value: TEXT });
      }
    }
  );

  it(`reads faint print under a shadow, where no one threshold does`, () => {
    const { image } = place(encode(`full 4`), 4, 12);
    const faint = grainy(image, 0).data.map((value, i) => {
      const shade = 1 - (0.5 * (i % image.width)) / image.width;
      return (110 + (value * 40) / 255) * shade;
    });
    expect(decoder.decode({ ...image, data: faint })?.value).toBe(TEXT);
  });

  it.skipIf(!CURVES.isOn).each([
    [`compact 2`, 9],
    // WHY: only the middle eleven of its 27 modules are the same on every symbol, so its corners are two modules off at worst.
    [`compact 4`, 12],
    [`full 5`, 9],
    [`full 12`, 9]
  ] as const)(
    `reads a %s-layer one round a bottle and says where its corners are to %d pixels, where evenly spaced modules would miss`,
    (name, most) => {
      const { image, corners } = wrap(place(encode(name), 6), 0.9);
      const symbol = decoder.decode(image);
      expect(symbol?.value).toBe(TEXT);
      expect(cornerError(symbol?.cornerPoints, corners)).toBeLessThan(most);
    }
  );

  it.skipIf(!CURVES.isOn).each([
    [`full 10`, 0.75],
    [`full 10`, 0.9]
  ] as const)(
    `reads a %s-layer one round a bottle seen from below, turned by %f at its sides, where the rows of modules curve as well as the columns crowd`,
    (name, turn) => {
      const { image, corners } = wrap(place(encode(name), 6), turn, 0.35);
      const symbol = decoder.decode(image);
      expect(symbol?.value).toBe(TEXT);
      expect(cornerError(symbol?.cornerPoints, corners)).toBeLessThan(9);
    }
  );

  it.skipIf(!GUESSING.isOn)(
    `reads one wrapped nearly out of sight at the sides, where a guessed shape is right about most of it and the rest is treated as unknown`,
    () => {
      const { image } = wrap(place(encode(`compact 4`), 6), 1.1);
      expect(decoder.decode(image)?.value).toBe(TEXT);
    }
  );

  it.each([`compact 2`, `full 8`] as const)(
    `reads a %s-layer one with a corner covered, which has nothing in it to find the symbol by`,
    (name) => {
      const { image, corners } = place(encode(name), 6);
      const [, , { x, y }] = corners;
      const [right, bottom] = [Math.round(x), Math.round(y)];
      const covered = cover(
        image,
        [right - 40, bottom - 40, right, bottom],
        90
      );
      expect(decoder.decode(covered)?.value).toBe(TEXT);
    }
  );

  it(`reads a large one with two of its sides cut off by the frame, when it has so little to say that over half would be enough`, () => {
    // WHY: a mode message that asks for more than there is in the image is refused, and it must not be refused for this.
    const { data, width } = render(rowsOf(encode(`full 10`)), 4);
    const side = Math.round((4 + 57 * 0.8) * 4);
    const cut = new Uint8ClampedArray(side * side).map(
      (_, i) => data[Math.trunc(i / side) * width + (i % side)]
    );
    const symbol = decoder.decode({ data: cut, width: side, height: side });
    expect(symbol?.value).toBe(TEXT);
  });

  it(`reads one printed so thick or thin that every edge is off by a fifth of a module`, () => {
    // WHY: tickets come off thermal printers. The outline the grid starts from is midway between two edges, and those move in opposite directions.
    const { image } = place(encode(`compact 4`), 5);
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
    const shape = shapeOf(`compact`, 2)!;
    const good = encode(`compact 2`);
    const spoilt = scrambleData(good, shape, randoms(4));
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
    `reads light modules on a dark ground with polarity %s, as on a telephone in dark mode`,
    (polarity) => {
      const { image } = place(encode(`compact 2`), 5, 200);
      expect(
        createAztecDecoder({ polarity, timeBudgetMs: 0 }).decode(
          invertGray(image)
        )?.value
      ).toBe(TEXT);
    }
  );

  it(`leaves a polarity alone that was not asked for`, () => {
    const { image } = place(encode(`compact 2`), 5);
    const light = createAztecDecoder({
      polarity: `light-on-dark`,
      timeBudgetMs: 0
    });
    expect(light.decode(image)).toBeNull();
  });

  it.each([`compact 1`, `full 7`] as const)(
    `reads a %s-layer one in a mirror, or through the glass it is printed on, with its corners in the usual order`,
    (name) => {
      const { image, corners } = place(encode(name, `MIRROR`), 5, 20);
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

const only = (kind: AztecKind) =>
  createAztecDecoder({ kinds: [kind], timeBudgetMs: 0 });

describe(`reading runes`, () => {
  const runes = only(`rune`);
  const rune = encodeWithBwip(`217`, { format: `rune` });

  it(`reads one and says where it is, but only for those who ask`, () => {
    // WHY: 28 modules say all there is, so looking for them where there are none is asking for wrong reads.
    const { image, corners } = place(rune, 6, 20);
    const symbol = runes.decode(image);
    expect(symbol).toMatchObject({ value: `217`, kind: `rune`, size: 11 });
    expect(cornerError(symbol?.cornerPoints, corners)).toBeLessThan(3);
    expect(decoder.decode(image)).toBeNull();
  });

  it(`reads one that fills the image, because it needs no margin`, () => {
    const image = render(rowsOf(rune), 6, { quiet: 0 });
    expect(runes.decode(image)?.value).toBe(`217`);
  });

  it(`refuses the middle of a larger symbol, whose mode message could be a damaged rune's`, () => {
    // WHY: the bits of a rune are those of a compact symbol with half of them turned over. A print with something against it on every side is not one.
    const { image, corners } = place(rune, 6);
    const [{ x, y }] = corners;
    const [left, top] = [Math.round(x), Math.round(y)];
    const framed = [
      [left - 6, top - 6, left + 72, top],
      [left - 6, top + 66, left + 72, top + 72]
    ].reduce(
      (drawn, [x0, y0, x1, y1]) => cover(drawn, [x0, y0, x1, y1], 0),
      image
    );
    expect(runes.decode(image)?.value).toBe(`217`);
    expect(runes.decode(framed)).toBeNull();
  });

  it(`refuses one with any damage, because a repaired rune is as likely to be another`, () => {
    const bits = rune.bits.slice();
    bits[5] ^= 1;
    expect(runes.decode(place({ ...rune, bits }, 6).image)).toBeNull();
  });

  it(`reads only the kinds asked for`, () => {
    const compact = place(encode(`compact 2`), 5).image;
    const full = place(encode(`full 2`), 5).image;
    expect(only(`compact`).decode(compact)?.value).toBe(TEXT);
    expect(only(`compact`).decode(full)).toBeNull();
    expect(only(`full`).decode(full)?.value).toBe(TEXT);
    expect(only(`full`).decode(compact)).toBeNull();
    expect(runes.decode(compact)).toBeNull();
  });
});

describe(`what is not to be read`, () => {
  it(`finds nothing in noise`, () => {
    const image = { data: new Uint8ClampedArray(4e4), width: 200, height: 200 };
    expect(decoder.decode(grainy(image, 127))).toBeNull();
  });

  it(`finds nothing in symbols whose data was lost, though their bullseye, marks and mode message are sound`, () => {
    for (const name of [`compact 1`, `compact 3`, `full 3`] as const) {
      const [kind, layers] = name.split(` `);
      const shape = shapeOf(kind as `compact` | `full`, Number(layers))!;
      const matrix = scrambleData(encode(name), shape, randoms(shape.size));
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
    [`a kind there is none of`, { kinds: [`micro` as `rune`] }],
    [`no kinds at all`, { kinds: [] }],
    [`a budget that would mean no limit`, { timeBudgetMs: Number.NaN }],
    [`a polarity there is none of`, { polarity: `dark` as `both` }]
  ] satisfies readonly [string, AztecDecoderOptions][])(
    `throws on %s, instead of never finding anything`,
    (_, options) => {
      expect(() => createAztecDecoder(options)).toThrow(RangeError);
    }
  );

  it.each([
    [`null`, null],
    [`a Set`, new Set([`rune`])],
    [`one kind on its own`, `rune`]
  ])(
    `says that kinds must be an array when given %s, where the runtime's own complaint would name nothing of the caller's`,
    (_, kinds) => {
      const options = { kinds } as unknown as AztecDecoderOptions;
      expect(() => createAztecDecoder(options)).toThrow(
        /^handoku: kinds must be an array/u
      );
    }
  );

  it(`stops as soon as its time is up, because a viewfinder waits for it`, () => {
    // A sound middle to follow, a grid to fit, and nothing to read.
    const matrix = scrambleData(
      encode(`full 5`),
      shapeOf(`full`, 5)!,
      randoms(9)
    );
    const { image } = place(matrix, 3, 12);

    const count = (stopAt: number): number => {
      let looks = 0;
      vi.spyOn(performance, `now`).mockImplementation(() =>
        ++looks >= stopAt ? 1e9 : 0
      );
      const timed = createAztecDecoder({
        polarity: `dark-on-light`,
        timeBudgetMs: 120
      });
      expect(timed.decode(image)).toBeNull();
      vi.restoreAllMocks();
      return looks;
    };
    const all = count(Infinity);
    expect(all).toBeGreaterThan(1000);
    for (let stopAt = 2; stopAt < all; stopAt += Math.ceil(all / 12)) {
      // A few more looks are callers noticing. Any beyond that is work done after time was up.
      expect(count(stopAt) - stopAt).toBeLessThanOrEqual(6);
    }
  });

  it(`gives up in good time for a caller who set no budget, who may be waiting between frames of a camera`, () => {
    const matrix = scrambleData(
      encode(`full 5`),
      shapeOf(`full`, 5)!,
      randoms(9)
    );
    const { image } = place(matrix, 3, 12);
    const elapsed = (options: AztecDecoderOptions): number => {
      // A clock that a look at it moves on by a millisecond.
      let now = 0;
      vi.spyOn(performance, `now`).mockImplementation(() => ++now);
      expect(createAztecDecoder(options).decode(image)).toBeNull();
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
    deliver({ id: 1, ...place(encode(`compact 1`), 5).image });
    expect(replies).toMatchObject([
      { id: 1, result: { format: `aztec`, value: TEXT } }
    ]);
  });
});
