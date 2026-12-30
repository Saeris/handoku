import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { blur, invertGray } from "../binarize.js";
import {
  createPdf417Decoder,
  type Pdf417DecoderOptions
} from "../pdf417/index.js";
import type { BitMatrix, GrayImage, Point } from "../types.js";
import { SHAPES } from "../shapes.js";
import { serveDecoder } from "../worker.js";
import { randoms } from "./helpers/linear.js";
import { encodeWithBwip, withRowsOf, writtenIn } from "./helpers/pdf417.js";
import { cover, noise, photograph } from "./render.js";

const decoder = createPdf417Decoder({ timeBudgetMs: 0 });

const TEXT = `HANDOKU 7, stacked in rows`;

/** How many modules high rows are, which is the least that is recommended. */
const ROW = 3;

const encode = (
  options: Readonly<Record<string, boolean | number>> = {},
  text = TEXT
): BitMatrix =>
  withRowsOf(ROW, encodeWithBwip(text, { eclevel: 3, columns: 4, ...options }));

const rowsOf = ({ bits, width, height }: BitMatrix): boolean[][] =>
  Array.from({ length: height }, (_, y) =>
    Array.from({ length: width }, (__, x) => bits[y * width + x] === 1)
  );

type Quad = readonly [Point, Point, Point, Point];

interface Placed {
  readonly image: GrayImage;
  readonly corners: Quad;
}

/** Draw a symbol in the middle of an image, turned by some degrees, with its corners pushed out by a share of its size. */
const place = (
  matrix: BitMatrix,
  module: number,
  degrees = 0,
  push: readonly [number, number, number, number] = [0, 0, 0, 0],
  bend = 0
): Placed => {
  const { width, height } = matrix;
  const angle = (degrees * Math.PI) / 180;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  const room = 1 + 2 * Math.max(0, ...push);
  const across = (Math.abs(width * cos) + Math.abs(height * sin)) * room + 16;
  const down = (Math.abs(width * sin) + Math.abs(height * cos)) * room + 16;
  const size = {
    width: Math.ceil(across * module),
    height: Math.ceil(down * module) + bend
  };
  const at = (x: number, y: number, amount: number): Point => {
    const dx = (x - 0.5) * width * module * (1 + amount);
    const dy = (y - 0.5) * height * module * (1 + amount);
    return {
      x: size.width / 2 + dx * cos - dy * sin,
      y: (size.height - bend) / 2 + dx * sin + dy * cos
    };
  };
  const corners: Quad = [
    at(0, 0, push[0]),
    at(1, 0, push[1]),
    at(1, 1, push[2]),
    at(0, 1, push[3])
  ];
  return {
    image: photograph(rowsOf(matrix), { ...size, corners, bend }),
    corners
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

/** The same picture with less contrast and grain on it. */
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

/** Wrap an image round an upright cylinder, whose middle is the middle of the image. `turn` is the angle on it at the sides of the symbol. */
const wrap = ({ image, corners }: Placed, turn: number): GrayImage => {
  const { data, width, height } = image;
  const middle = width / 2;
  const radius = (corners[1].x - middle) / turn;
  return {
    width,
    height,
    data: data.map((_, i) => {
      const x = i % width;
      const share = (x + 0.5 - middle) / radius;
      if (Math.abs(share) >= 1) return 255;
      return data[i - x + Math.floor(middle + radius * Math.asin(share))];
    })
  };
};

/** Print it so thick, or so thin, that every bar gains or loses a pixel to the left and above. */
const respread = (
  { data, width, height }: GrayImage,
  pick: (...values: number[]) => number
): GrayImage => ({
  data: data.map((value, i) =>
    pick(value, data[i + 1] ?? 255, data[i + width] ?? 255)
  ),
  width,
  height
});

/** Put a dark blot on the edge of a symbol that rows start from, a fifth of the way down and so many pixels high. */
const blot = (
  { image, corners }: Placed,
  size: number,
  module: number
): GrayImage => {
  const [{ x, y }, , , bottom] = corners;
  const top = Math.round(y + (bottom.y - y) * 0.2);
  const left = Math.round(x);
  const from = Math.max(0, left - Math.round(0.8 * module));
  return cover(image, [from, top, left + 1, top + size], 0);
};

/** Cut columns of modules off a matrix. */
const cut = (
  { bits, width, height }: BitMatrix,
  from: number,
  to: number
): BitMatrix => ({
  bits: bits.filter((_, i) => i % width >= from && i % width < to),
  width: to - from,
  height
});

/** The corners of the part of a symbol that is so many modules from its left, if it is `width` wide and not in perspective. */
const partOf = (
  [topLeft, topRight, bottomRight, bottomLeft]: Quad,
  width: number,
  from: number,
  to: number
): Quad => {
  const along = (a: Point, b: Point, modules: number): Point => ({
    x: a.x + ((b.x - a.x) * modules) / width,
    y: a.y + ((b.y - a.y) * modules) / width
  });
  return [
    along(topLeft, topRight, from),
    along(topLeft, topRight, to),
    along(bottomLeft, bottomRight, to),
    along(bottomLeft, bottomRight, from)
  ];
};

const only = (polarity: `dark-on-light` | `light-on-dark`) =>
  createPdf417Decoder({ polarity, timeBudgetMs: 0 });

describe(`reading a PDF417 symbol from an image`, () => {
  it.each([0, 9, 90, 171, 180, 262, 270])(
    `reads one turned by %i degrees and says where it is, because nobody lines a camera up with a parcel`,
    (degrees) => {
      const { image, corners } = place(encode(), 3, degrees);
      const symbol = decoder.decode(image);
      expect(symbol?.value).toBe(TEXT);
      expect(cornerError(symbol?.cornerPoints, corners)).toBeLessThan(4);
    }
  );

  it(`reads one turned by nearly half a right angle, if it is tall enough for a straight line of pixels to cross all of its first pattern`, () => {
    const { image } = place(encode({ columns: 3, eclevel: 5 }), 3, 40);
    expect(decoder.decode(image)?.value).toBe(TEXT);
  });

  it.each([1.5, 2, 3, 5, 9])(
    `reads at %s pixels a module, from a distance or up close`,
    (module) => {
      const { image } = place(encode(), module, 2);
      expect(decoder.decode(image)?.value).toBe(TEXT);
    }
  );

  it.each<[string, Readonly<Record<string, number>>, number, number]>([
    [`the fewest rows there may be`, { rows: 3, columns: 11 }, 3, 11],
    [`the most rows there may be`, { rows: 90, columns: 2 }, 90, 2],
    [`one codeword to a row`, { columns: 1, rows: 40 }, 40, 1],
    [`the most codewords to a row`, { columns: 30, rows: 6 }, 6, 30]
  ])(
    `reads one of %s, and says how large it is`,
    (_, options, rows, columns) => {
      const { image } = place(encode({ eclevel: 2, ...options }), 2.5, 1);
      expect(decoder.decode(image)).toMatchObject({
        value: TEXT,
        rows,
        columns
      });
    }
  );

  it(`says the same as the codeword decoder, so that a caller loses nothing by starting from pixels`, () => {
    expect(decoder.decode(place(encode(), 3).image)).toMatchObject({
      format: `pdf417`,
      columns: 4,
      errorCorrectionLevel: 3,
      symbologyIdentifier: `]L2`,
      textComplete: true,
      segments: [{ mode: `text` }]
    });
  });

  it.each([
    [`near side to the left`, [0.1, -0.1, -0.1, 0.1]],
    [`near side below`, [-0.1, -0.1, 0.1, 0.1]],
    [`near corner`, [0, 0.1, 0.16, 0.08]]
  ] as const)(
    `reads one photographed at a slant, %s, and says where it is`,
    (_, push) => {
      const { image, corners } = place(encode(), 4, 8, push);
      const symbol = decoder.decode(image);
      expect(symbol?.value).toBe(TEXT);
      expect(cornerError(symbol?.cornerPoints, corners)).toBeLessThan(8);
    }
  );

  it.each([`both`, `light-on-dark`] as const)(
    `reads light bars on a dark ground with polarity %s, as on a telephone in dark mode`,
    (polarity) => {
      const { image } = place(encode(), 3, 185);
      expect(
        createPdf417Decoder({ polarity, timeBudgetMs: 0 }).decode(
          invertGray(image)
        )?.value
      ).toBe(TEXT);
    }
  );

  it(`leaves a polarity alone that was not asked for`, () => {
    const { image } = place(encode(), 3);
    expect(only(`light-on-dark`).decode(image)).toBeNull();
    expect(only(`dark-on-light`).decode(invertGray(image))).toBeNull();
  });

  it(`reads one in a mirror, or through the glass it is printed on, with its corners clockwise all the same`, () => {
    const { image, corners } = place(encode(), 3, 7);
    const { data, width, height } = image;
    const flipped = data.map((_, i) => data[i + width - 1 - 2 * (i % width)]);
    const symbol = decoder.decode({ data: flipped, width, height });
    expect(symbol?.value).toBe(TEXT);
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
    ).toBeLessThan(4);
  });
});

describe(`symbols with only one side`, () => {
  it(`reads a compact one seen from below, whose rows do not cross its side at a right angle`, () => {
    // WHY: with one side there is nothing to say how rows lean, and in perspective they do.
    const { image } = place(
      encode({ compact: true, columns: 2, eclevel: 2 }),
      4,
      0,
      [-0.2, -0.2, 0.2, 0.2]
    );
    expect(decoder.decode(image)?.value).toBe(TEXT);
  });

  it(`reads a compact one through grain, trying many ways that its rows could run`, () => {
    // WHY: under grain the side is found a little askew, and by the end of a row that is another row.
    const { image } = place(encode({ compact: true, eclevel: 2 }), 5, 8);
    expect(decoder.decode(grainy(image, 30))?.value).toBe(TEXT);
  });

  it.each([0, 11, 90, 180, 266])(
    `reads a compact one turned by %i degrees, which is made without the other`,
    (degrees) => {
      const { image } = place(encode({ compact: true }), 3, degrees);
      expect(decoder.decode(image)?.value).toBe(TEXT);
    }
  );

  it.each<[string, boolean, number, number, number, number]>([
    [
      `of a compact one, which is made without the last pattern`,
      true,
      0,
      0,
      0,
      0
    ],
    [`of one without its first pattern`, false, 17, 0, 17, 0],
    [
      `of one of whose last pattern only the first bar is left`,
      false,
      0,
      11,
      0,
      18
    ],
    [`of one that is torn through its first indicators`, false, 30, 0, 34, 0],
    [`of one that is torn through its last indicators`, false, 0, 32, 0, 34]
  ])(
    `gives the corners %s where its codewords end, because a caller who cuts it out or draws round it goes by them`,
    (_, compact, left, right, first, last) => {
      const matrix = encode({ compact, eclevel: 4 });
      const kept = cut(matrix, left, matrix.width - right);
      for (const degrees of [0, 8, 90, 187]) {
        const { image, corners } = place(kept, 6, degrees);
        const symbol = decoder.decode(image);
        expect(symbol?.value).toBe(TEXT);
        const expected = partOf(
          corners,
          kept.width,
          first - left,
          matrix.width - last - left
        );
        expect(cornerError(symbol?.cornerPoints, expected)).toBeLessThan(7);
      }
    }
  );

  it(`gives the corners of a compact one where its data ends, and not where the text beside it does`, () => {
    // WHY: bars beside it can look like one more codeword of its rows. Here they are one: those of a full symbol, of another size.
    const matrix = encode({ compact: true });
    const other = encode({ columns: 5, eclevel: 4 });
    const { width, height } = matrix;
    // The codeword, and a bar for it to end at.
    const all = width + 24;
    const both = {
      bits: new Uint8Array(all * height).map((_, i) => {
        const [x, y] = [i % all, Math.trunc(i / all)];
        return x < width
          ? matrix.bits[y * width + x]
          : other.bits[y * other.width + other.width - 35 + x - width + 1];
      }),
      width: all,
      height
    };
    const { image, corners } = place(both, 3);
    const symbol = decoder.decode(image);
    expect(symbol?.value).toBe(TEXT);
    expect(
      cornerError(symbol?.cornerPoints, partOf(corners, all, 0, width))
    ).toBeLessThan(7);
  });

  it(`gives the corners of a compact one seen from below, whose last row is much longer than its first`, () => {
    const { image, corners } = place(
      encode({ compact: true, eclevel: 4 }),
      4,
      5,
      [-0.15, -0.15, 0.15, 0.15]
    );
    const symbol = decoder.decode(image);
    expect(symbol?.value).toBe(TEXT);
    expect(cornerError(symbol?.cornerPoints, corners)).toBeLessThan(12);
  });

  it(`reads a compact one photographed from a corner, though that takes more ways for its rows to run than are tried at first, and says where it ends`, () => {
    // WHY: the far codewords read no more here, so the corners there are worked out from the last that did.
    const { image, corners } = place(
      encode({ compact: true }),
      4,
      3,
      [0, 0, 0.4, 0]
    );
    const symbol = decoder.decode(image);
    expect(symbol?.value).toBe(TEXT);
    expect(cornerError(symbol?.cornerPoints, corners)).toBeLessThan(16);
  });

  it.each<[string, readonly [number, number, number, number]]>([
    [`with its side near by`, [0.2, -0.2, -0.2, 0.2]],
    [`with its side far off`, [-0.2, 0.2, 0.2, -0.2]]
  ])(
    `reads a compact one at a steep slant, whose first row and last would meet not two lengths of it away, %s`,
    (_, push) => {
      const { image } = place(
        encode({ compact: true, columns: 6 }),
        4,
        3,
        push
      );
      expect(decoder.decode(image)?.value).toBe(TEXT);
    }
  );

  it(`reads one whose first pattern is torn off, and the codewords next to it`, () => {
    const matrix = encode();
    const { image } = place(cut(matrix, 30, matrix.width), 3, 3);
    expect(decoder.decode(image)?.value).toBe(TEXT);
  });

  it(`reads one whose last pattern is torn off, and the codewords next to it`, () => {
    const matrix = encode();
    const { image } = place(cut(matrix, 0, matrix.width - 32), 3, 183);
    expect(decoder.decode(image)?.value).toBe(TEXT);
  });
});

describe(`pictures that are not what was printed`, () => {
  it(`reads through blur that leaves no single module its own grey, by comparing codewords as a whole`, () => {
    // WHY: at this much blur, a bar of one module is not told from its neighbours by any threshold.
    for (const degrees of [0, 5]) {
      const { image } = place(encode(), 4, degrees);
      const blurred = grainy(blur(blur(image, 2), 2), 4);
      expect({
        degrees,
        value: decoder.decode(blurred)?.value
      }).toStrictEqual({ degrees, value: TEXT });
    }
  });

  it.each([
    [`far away`, 1.7, 1],
    [`up close`, 2.8, 2]
  ])(
    `finds one %s whose narrow bars have run into each other, by what its sides look like as a whole`,
    (_, module, radius) => {
      // WHY: at two thirds of a module of blur the bars of the sides cannot be counted, so there is nothing else to start from.
      for (const degrees of [3, 6, 87]) {
        const { image } = place(encode({ eclevel: 5 }), module, degrees);
        const blurred = blur(blur(image, radius), radius);
        expect({
          degrees,
          value: decoder.decode(blurred)?.value
        }).toStrictEqual({ degrees, value: TEXT });
      }
    }
  );

  it(`says nothing of such a one if there is little time, and reads it from 300 milliseconds on, as the README tells whoever has a still image`, () => {
    const { image } = place(encode({ eclevel: 5 }), 1.7, 3);
    const blurred = blur(blur(image, 1), 1);
    // A clock that stands still, so that only the budget that was asked for can make a difference.
    const clock = vi.spyOn(performance, `now`).mockReturnValue(0);
    const read = (options: Pdf417DecoderOptions): string | undefined =>
      createPdf417Decoder(options).decode(blurred)?.value;
    expect(read({})).toBeUndefined();
    expect(read({ timeBudgetMs: 299 })).toBeUndefined();
    expect(read({ timeBudgetMs: 300 })).toBe(TEXT);
    expect(read({ timeBudgetMs: 0 })).toBe(TEXT);
    clock.mockRestore();
  });

  it(`reads through heavy grain, which averaging along the bars takes out`, () => {
    const { image } = place(encode(), 4, 2);
    expect(decoder.decode(grainy(image, 40))?.value).toBe(TEXT);
  });

  it(`reads a large one through more grain than that, which a smaller copy averages away`, () => {
    const { image, corners } = place(encode(), 16, 2);
    expect(image.width * image.height).toBeGreaterThan(1.5e6);
    const symbol = decoder.decode(grainy(image, 75));
    expect(symbol?.value).toBe(TEXT);
    expect(cornerError(symbol?.cornerPoints, corners)).toBeLessThan(16);
  });

  it(`reads print hardly darker than its paper under a shadow, where no one threshold does`, () => {
    const { image } = place(encode(), 3, 4);
    const data = image.data.map((value, i) => {
      const shade = 1 - (0.5 * (i % image.width)) / image.width;
      return (110 + (value * 22) / 255) * shade;
    });
    expect(decoder.decode({ ...image, data })?.value).toBe(TEXT);
  });

  it.each([
    [`thick`, Math.min],
    [`thin`, Math.max]
  ])(
    `reads one printed so %s that every edge is off by a third of a module`,
    (_, pick) => {
      // WHY: labels come off thermal printers. Distances between edges of the same kind stay what they were, and those are what it goes by.
      const { image } = place(encode(), 3);
      expect(decoder.decode(respread(image, pick))?.value).toBe(TEXT);
    }
  );

  it(`reads a small one that is printed thick and bent, by how much thicker the patterns at its sides are`, () => {
    const { image } = place(
      encode({ columns: 6, eclevel: 4 }),
      2,
      0,
      [0, 0, 0, 0],
      20
    );
    expect(decoder.decode(respread(image, Math.min))?.value).toBe(TEXT);
  });

  it(`reads a wide one from close up at a slant, where codewords get smaller all along the row`, () => {
    const { image } = place(
      encode({ columns: 9, eclevel: 4 }),
      5,
      0,
      [0, 0.15, 0.3, 0.15]
    );
    expect(decoder.decode(image)?.value).toBe(TEXT);
  });

  it(`reads one with grain on it that leans away, where rows get lower all along the side`, () => {
    const { image } = place(
      encode({ columns: 2, eclevel: 4 }),
      4,
      3,
      [-0.2, -0.2, 0.2, 0.2]
    );
    expect(decoder.decode(grainy(image, 30))?.value).toBe(TEXT);
  });

  it(`says where one is that has a blot against its edge, by leaving out the lines that go through it`, () => {
    const placed = place(encode({ columns: 9 }), 5);
    const symbol = decoder.decode(grainy(blot(placed, 45, 5), 30));
    expect(symbol?.value).toBe(TEXT);
    expect(cornerError(symbol?.cornerPoints, placed.corners)).toBeLessThan(10);
  });

  it(`finds a side again of which grain and a blot left only a piece, by what it looks like further on`, () => {
    const placed = place(encode({ eclevel: 2 }), 5);
    const symbol = decoder.decode(grainy(blot(placed, 15, 5), 40));
    expect(symbol?.value).toBe(TEXT);
    expect(cornerError(symbol?.cornerPoints, placed.corners)).toBeLessThan(10);
  });

  it(`leaves a side as it is that was seen all along, because looking for it again is less exact`, () => {
    const placed = place(encode({ columns: 6 }), 5, 0, [-0.1, -0.1, 0.1, 0.1]);
    expect(decoder.decode(blot(placed, 15, 5))?.value).toBe(TEXT);
  });

  it.runIf(SHAPES.isOn)(
    `reads a small one round a bottle, which does not read through any flat grid`,
    () => {
      const placed = place(encode({ columns: 9, eclevel: 4 }), 2);
      expect(decoder.decode(wrap(placed, 0.66))?.value).toBe(TEXT);
    }
  );

  it(`reads a small one that is bent, along more than one line to a row`, () => {
    const { image } = place(
      encode({ columns: 6, eclevel: 2 }),
      2,
      8,
      [0, 0, 0, 0],
      20
    );
    expect(decoder.decode(image)?.value).toBe(TEXT);
  });

  it.runIf(SHAPES.isOn).each([0.5, 0.7, 0.9, 1])(
    `reads one round a bottle, turned by %f at its sides, by laying it over a bent shape`,
    (turn) => {
      const placed = place(encode({ columns: 6 }), 4);
      expect(decoder.decode(wrap(placed, turn))?.value).toBe(TEXT);
    }
  );

  it.runIf(SHAPES.isOn)(
    `reads one round a bottle that is light on dark, whose sides are the other way round for whatever settles a shape on them`,
    () => {
      const placed = place(encode({ columns: 6 }), 4);
      expect(decoder.decode(invertGray(wrap(placed, 0.9)))?.value).toBe(TEXT);
    }
  );

  it.runIf(SHAPES.isOn).each([
    [6, 0],
    [12, 0],
    [3, 12]
  ])(
    `reads one round a bottle whose rows are %i modules high and turned by %i degrees, because nothing says how high they are but the symbol itself`,
    (high, degrees) => {
      const options = { eclevel: 3, columns: degrees > 0 ? 6 : 4 };
      const symbol = withRowsOf(high, encodeWithBwip(TEXT, options));
      const placed = place(symbol, 3, degrees);
      expect(decoder.decode(wrap(placed, 1))?.value).toBe(TEXT);
    }
  );

  it.runIf(SHAPES.isOn)(
    `reads one whose rows bow by several of themselves, by laying it over a bent shape`,
    () => {
      // WHY: a line straight from one side to the other then crosses rows.
      const { image } = place(encode({ columns: 6 }), 4, 0, [0, 0, 0, 0], 40);
      expect(decoder.decode(image)?.value).toBe(TEXT);
    }
  );

  it(`reads one with a sticker over part of it, by the check codewords that are for that`, () => {
    const { image, corners } = place(encode({ eclevel: 5, columns: 6 }), 3);
    const [{ x, y }] = corners.map((corner) => ({
      x: Math.round(corner.x),
      y: Math.round(corner.y)
    }));
    const { height } = image;
    const covered = cover(image, [x + 150, y + 10, x + 250, height - 40], 120);
    expect(decoder.decode(covered)?.value).toBe(TEXT);
  });

  it(`reads one with its first pattern covered halfway down, taking what is above and below for one side`, () => {
    const { image, corners } = place(encode({ eclevel: 4 }), 3);
    const [topLeft, , , bottomLeft] = corners;
    const middle = Math.round((topLeft.y + bottomLeft.y) / 2);
    const x = Math.round(topLeft.x);
    const covered = cover(image, [x, middle - 24, x + 80, middle + 24], 255);
    const symbol = decoder.decode(covered);
    expect(symbol?.value).toBe(TEXT);
    expect(cornerError(symbol?.cornerPoints, corners)).toBeLessThan(4);
  });

  it(`reads one of whose only side the ends are covered, by going on past them for as many rows as it says there are`, () => {
    // WHY: a layout goes by what shows of a side, and there are rows above and below that.
    const { image, corners } = place(
      encode({ compact: true, columns: 1, eclevel: 1, fixedeclevel: true }),
      4
    );
    const [topLeft, , , bottomLeft] = corners;
    const [x, top, bottom] = [topLeft.x, topLeft.y, bottomLeft.y].map((value) =>
      Math.round(value)
    );
    const quarter = Math.round((bottom - top) / 4);
    const right = x + 17 * 4;
    const covered = cover(
      cover(image, [x, top, right, top + quarter], 255),
      [x, bottom - quarter, right, bottom],
      255
    );
    expect(decoder.decode(covered)?.value).toBe(TEXT);
  });

  it(`reads one of four that are printed in two columns, though sides that are one below the other pass for one long one`, () => {
    // WHY: a page of several symbols that hold a message in parts looks like this. Nothing reads between the long sides, because half of what is beside them says one thing and half another.
    const texts = [`FIRST OF 4`, `SECOND OF 4`, `THIRD OF 4`, `FOURTH OF 4`];
    const [one, ...others] = texts.map(
      (text) =>
        place(
          encode(
            { columns: 3, eclevel: 1, fixedeclevel: true, rows: 40 },
            text
          ),
          2
        ).image
    );
    const [width, height] = [2 * one.width, 2 * one.height];
    const data = new Uint8ClampedArray(width * height);
    for (const [i, image] of [one, ...others].entries()) {
      const left = (i % 2) * one.width;
      const top = Math.trunc(i / 2) * one.height;
      for (let y = 0; y < one.height; y++) {
        const row = image.data.subarray(y * one.width, (y + 1) * one.width);
        data.set(row, (top + y) * width + left);
      }
    }
    expect(texts).toContain(decoder.decode({ data, width, height })?.value);
  });

  it(`reads the one that can be read of several, however much larger the spoilt one is`, () => {
    const random = randoms(4);
    const good = place(encode(), 2).image;
    const matrix = encode({ eclevel: 5 });
    const spoilt = place(
      {
        ...matrix,
        // Everything but the two patterns and the codewords next to them.
        bits: matrix.bits.map((bit, i) => {
          const x = i % matrix.width;
          return x < 34 || x >= matrix.width - 35
            ? bit
            : Number(random() < 0.5);
        })
      },
      3
    ).image;
    expect(decoder.decode(spoilt)).toBeNull();
    const width = Math.max(good.width, spoilt.width);
    const height = good.height + spoilt.height;
    const data = new Uint8ClampedArray(width * height).fill(255);
    let top = 0;
    for (const image of [spoilt, good]) {
      for (let y = 0; y < image.height; y++) {
        data.set(
          image.data.subarray(y * image.width, (y + 1) * image.width),
          (top + y) * width
        );
      }
      top += image.height;
    }
    expect(decoder.decode({ data, width, height })?.value).toBe(TEXT);
  });
});

describe(`what is not to be read`, () => {
  it(`finds nothing in noise, or in the patterns of the sides with noise between them`, () => {
    const matrix = encode();
    const random = randoms(9);
    const bits = matrix.bits.map((bit, i) => {
      const x = i % matrix.width;
      return x < 17 || x >= matrix.width - 18 ? bit : Number(random() < 0.5);
    });
    expect(decoder.decode(place({ ...matrix, bits }, 3).image)).toBeNull();
    const blank = { data: new Uint8ClampedArray(4e4), width: 200, height: 200 };
    expect(decoder.decode(grainy(blank, 127))).toBeNull();
  });

  it(`gives no text at all for a symbol damaged past repair, because other text is worse than none`, () => {
    const matrix = encode({ eclevel: 1 });
    const { codewords, columns } = writtenIn(
      encodeWithBwip(TEXT, { eclevel: 1, columns: 4 })
    );
    const wide = 17 * columns;
    for (let seed = 1; seed <= 4; seed++) {
      const random = randoms(seed);
      // A few modules of a few codewords. The others are sound.
      const bits = matrix.bits.slice();
      for (let i = 0; i < 6; i++) {
        const cell = Math.floor(random() * codewords.length);
        const x = 34 + 17 * (cell % columns) + 4 + Math.floor(random() * 9);
        const top = ROW * Math.trunc(cell / columns);
        expect(x).toBeLessThan(34 + wide);
        for (let y = top; y < top + ROW; y++) bits[y * matrix.width + x] ^= 1;
      }
      const symbol = decoder.decode(place({ ...matrix, bits }, 3).image);
      expect([undefined, TEXT]).toContain(symbol?.value);
    }
  });
});

describe(`with shapes turned off`, () => {
  const { isOn } = SHAPES;
  afterEach(() => {
    Object.assign(SHAPES, { isOn });
  });

  it(`codewords that stray from where the flat layout has them are not followed there`, () => {
    // WHY: where a codeword is comes from the patterns at the sides alone. Going on from one to the next would read this, and would slide off where there is a scratch.
    const { image, corners } = place(encode({ columns: 10, eclevel: 2 }), 5);
    const { data, width } = image;
    const [from, to] = [corners[0].x, corners[1].x];
    /** Push what is between the sides to the right and then to the left, by up to so many modules. */
    const strayed = (modules: number): GrayImage => ({
      ...image,
      data: data.map((_, i) => {
        const x = i % width;
        const share = Math.max(0, Math.min(1, (x - from) / (to - from)));
        const off = 5 * modules * Math.sin(2 * Math.PI * share);
        return data[i - x + Math.round(x - off)];
      })
    });
    Object.assign(SHAPES, { isOn: false });
    expect(decoder.decode(strayed(0.7))?.value).toBe(TEXT);
    expect(decoder.decode(strayed(3))).toBeNull();
  });

  it(`each codeword is found from its own place, because what is carried over from one to the next takes a reader off the place of the next`, () => {
    // Where they start is a module too far to the right and to the left in turn, from column to column and from row to row. Going on from how far off the last one was, how wide it was, or the one above it, makes the next twice as far off.
    const matrix = encodeWithBwip(`HANDOKU READS PDF417 SYMBOLS`, {
      eclevel: 2,
      fixedeclevel: true,
      columns: 6
    });
    const [module, high, quiet] = [6, 4, 8];
    const last = matrix.width - 18;
    /** Where the module of the symbol is that is seen so many modules from its left, when codewords start up to so many modules off. */
    const from = (x: number, row: number, by: number): number => {
      const startOf = (column: number): number => {
        const isData = column > 1 && 17 * column < last;
        return 17 * column + (isData ? by * ((column + row) % 2 ? 1 : -1) : 0);
      };
      if (x < 17 || x >= last) return x;
      let column = 1;
      while (x >= startOf(column + 1)) column++;
      const [left, right] = [startOf(column), startOf(column + 1)];
      return 17 * (column + (x - left) / (right - left));
    };
    const strayed = (by: number): GrayImage => {
      const width = (matrix.width + 2 * quiet) * module;
      const height = (matrix.height * high + 2 * quiet) * module;
      const data = new Uint8ClampedArray(width * height).map((_, i) => {
        const x = ((i % width) + 0.5) / module - quiet;
        const y = Math.floor((Math.trunc(i / width) / module - quiet) / high);
        if (x < 0 || x >= matrix.width || y < 0 || y >= matrix.height) {
          return 230;
        }
        const at = y * matrix.width + Math.floor(from(x, y, by));
        return matrix.bits[at] === 1 ? 25 : 230;
      });
      return { data, width, height };
    };
    Object.assign(SHAPES, { isOn: false });
    const read = (by: number): string | undefined =>
      decoder.decode(strayed(by))?.value;
    expect(read(1)).toBe(`HANDOKU READS PDF417 SYMBOLS`);
    expect(read(1.1)).toBe(`HANDOKU READS PDF417 SYMBOLS`);
    expect(read(1.4)).toBeUndefined();
  });

  it(`a symbol is laid flat and in no other way, so that one switch leaves the reader with the flat layout alone`, () => {
    const placed = place(encode({ columns: 6 }), 4);
    const bent = wrap(placed, 1);
    const flat = place(encode(), 3, 5, [0, 0.1, 0.1, 0]).image;
    const compact = place(encode({ compact: true }), 3, 5).image;
    const readAll = (): (string | undefined)[] =>
      [flat, compact, bent].map((image) => decoder.decode(image)?.value);
    Object.assign(SHAPES, { isOn: false });
    expect(readAll()).toStrictEqual([TEXT, TEXT, undefined]);
    Object.assign(SHAPES, { isOn: true });
    expect(readAll()).toStrictEqual([TEXT, TEXT, TEXT]);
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
  ] satisfies readonly [string, Pdf417DecoderOptions][])(
    `throws on %s, instead of never finding anything`,
    (_, options) => {
      expect(() => createPdf417Decoder(options)).toThrow(RangeError);
    }
  );

  it(`gives up in good time for a caller who set no budget, who may be waiting between frames of a camera`, () => {
    const matrix = encode();
    const random = randoms(2);
    const bits = matrix.bits.map((bit, i) => {
      const x = i % matrix.width;
      return x < 34 || x >= matrix.width - 35 ? bit : Number(random() < 0.5);
    });
    const { image } = place({ ...matrix, bits }, 3, 4);
    const elapsed = (options: Pdf417DecoderOptions): number => {
      // A clock that a look at it moves on by a millisecond.
      let now = 0;
      vi.spyOn(performance, `now`).mockImplementation(() => ++now);
      expect(createPdf417Decoder(options).decode(image)).toBeNull();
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
    deliver({ id: 1, ...place(encode(), 3).image });
    expect(replies).toMatchObject([
      { id: 1, result: { format: `pdf417`, value: TEXT } }
    ]);
  });
});
