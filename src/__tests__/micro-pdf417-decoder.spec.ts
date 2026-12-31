import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import {
  createMicroPdf417Decoder,
  decodeMicroPdf417,
  type MicroPdf417DecoderOptions
} from "../micropdf417/index.js";
import { SIZES, partsOf, type Size } from "../micropdf417/sizes.js";
import { createPdf417Decoder } from "../pdf417/index.js";
import { SHAPES } from "../shapes.js";
import type { BitMatrix, GrayImage, Point } from "../types.js";
import { serveDecoder } from "../worker.js";
import { randoms } from "./helpers/linear.js";
import {
  drawSymbol,
  encodeWithBwip,
  encodeWithEtiket,
  stack,
  symbolOf,
  withChecks,
  wordsIn,
  type DrawOptions
} from "./helpers/micro-pdf417.js";
import {
  encodeWithBwip as encodePdf417,
  withRowsOf
} from "./helpers/pdf417.js";
import { cover } from "./render.js";

/** Time does not matter to what can be read. The tests that are about time set their own. */
const decoder = createMicroPdf417Decoder({ timeBudgetMs: 0 });

/** For pictures of which most cannot be read, which take the longest. What it would read wrongly it reads at once, by the first grids. */
const hasty = createMicroPdf417Decoder({
  polarity: `dark-on-light`,
  timeBudgetMs: 30
});

const nameOf = ({ rows, columns }: Size): string => `${rows}x${columns}`;
const sizeNamed = (name: string): Size => {
  const found = SIZES.find((size) => nameOf(size) === name);
  if (found === undefined) throw new Error(`There is no ${name}`);
  return found;
};

interface Sample {
  readonly matrix: BitMatrix;
  readonly text: string;
}

/** A symbol of a size that is full of letters. */
const sampleOf = (size: Size, seed = 1): Sample => {
  const random = randoms(seed);
  const { rows, columns, checks } = size;
  const letters = Array.from({ length: rows * columns - checks - 1 }, () => [
    Math.floor(26 * random()),
    Math.floor(26 * random())
  ]);
  const words = [900, ...letters.map(([a, b]) => 30 * a + b)];
  return {
    matrix: symbolOf(withChecks(words, checks), size),
    text: letters
      .flat()
      .map((letter) => String.fromCharCode(65 + letter))
      .join(``)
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

/** Read a drawing of a symbol of some size, and say how far off its corners are, in modules. That is infinite if it was not read, or read as something else. */
const errorOn = (name: string, options: DrawOptions = {}): number => {
  const size = sizeNamed(name);
  const { matrix, text } = sampleOf(size);
  const { image, corners } = drawSymbol(matrix, options);
  const symbol = decoder.decode(image);
  const isRight =
    symbol?.value === text &&
    symbol.rows === size.rows &&
    symbol.columns === size.columns;
  return isRight
    ? cornerError(symbol.cornerPoints, corners) / (options.module ?? 3)
    : Infinity;
};

/** Those that are read, whatever their corners. */
const readOf = (names: readonly string[], options: DrawOptions): string[] =>
  names.filter((name) => errorOn(name, options) < Infinity);

/** One of each number of columns, low ones and tall ones. */
const SOME = [`11x1`, `28x1`, `8x2`, `26x2`, `6x3`, `44x3`, `4x4`, `20x4`];

describe(`reading a MicroPDF417 symbol from an image`, () => {
  it.each(SIZES.map(nameOf))(
    `reads %s and says where it is to a quarter of a module`,
    (name) => {
      expect(errorOn(name, {})).toBeLessThan(0.25);
    }
  );

  it(`reads what an encoder drew in the rows of two modules that encoders draw`, () => {
    const text = `HANDOKU reads 0123456789012`;
    for (const matrix of [encodeWithBwip(text), encodeWithEtiket(text)]) {
      expect(decoder.decode(drawSymbol(matrix).image)?.value).toBe(text);
    }
  });

  it.each([17, 45, 80, 90, 137, 180, 213, 270, 300])(
    `reads one that is turned by %i degrees, because small labels are on things that lie any way round`,
    (degrees) => {
      for (const name of SOME) {
        // Four rows say little of how a symbol twelve times as wide as they are high leans.
        const most = name === `4x4` ? 4 : 0.5;
        expect(errorOn(name, { degrees })).toBeLessThan(most);
      }
    }
  );

  it(`says the same as the codeword decoder, so that a caller loses nothing by starting from pixels`, () => {
    const { matrix } = sampleOf(sizeNamed(`14x2`));
    const symbol = decoder.decode(drawSymbol(matrix).image);
    expect(symbol).toMatchObject({
      ...decodeMicroPdf417(wordsIn(matrix), 2),
      format: `micro_pdf417`,
      rows: 14,
      columns: 2
    });
  });

  it.each([
    [`from the side`, { slant: [40, 0] }],
    [`from below`, { slant: [0, 40], rowHeight: 3 }],
    [`from a corner and turned`, { slant: [30, 30], degrees: 20 }],
    [`from close up at a slant`, { slant: [35, 0], distance: 2.5 }]
  ] satisfies readonly [string, DrawOptions][])(
    `reads one that is seen %s, where modules get smaller all along a codeword`,
    (_, options) => {
      for (const name of [`20x1`, `14x2`, `12x3`, `20x4`]) {
        expect(errorOn(name, options)).toBeLessThan(0.5);
      }
    }
  );

  it(`says where one is by the grid that its patterns show best through, because one that is a little off can read as well`, () => {
    for (const name of [`10x3`, `15x3`, `38x3`]) {
      expect(errorOn(name, { slant: [50, 0] })).toBeLessThan(0.5);
    }
  });

  it(`reads rows of any height, because that is up to who prints it`, () => {
    for (const rowHeight of [2, 3, 5, 9]) {
      for (const name of [`17x1`, `10x3`]) {
        expect(errorOn(name, { rowHeight })).toBeLessThan(0.25);
      }
    }
  });

  it.runIf(SHAPES.isOn)(
    `reads one round a tube, with the tube along its rows, across them or aslant`,
    () => {
      for (const way of [0, Math.PI / 2, 0.6]) {
        const names = [`20x2`, `20x3`, `15x4`, `32x4`];
        expect(readOf(names, { turn: 0.65, way })).toStrictEqual(names);
      }
    }
  );

  it.runIf(SHAPES.isOn)(
    `says where one round a tube is by a bent grid, though it may read through a flat one with what is missed repaired`,
    () => {
      for (const name of [`12x3`, `15x3`, `20x3`]) {
        expect(errorOn(name, { turn: 0.7, degrees: 15 })).toBeLessThan(1);
      }
      // On a gentle curve several bent grids look nearly right, and the first of them is not the best.
      for (const name of [`15x3`, `20x3`, `26x3`]) {
        expect(errorOn(name, { turn: 0.4 })).toBeLessThan(1);
      }
      // Rows twice as high as encoders draw them.
      expect(errorOn(`12x3`, { turn: 0.7, rowHeight: 4 })).toBeLessThan(1);
    }
  );

  it(`reads light on dark, in a mirror, and both at once, with its corners clockwise all the same`, () => {
    for (const isMirrored of [false, true]) {
      for (const [dark, light] of [
        [20, 235],
        [235, 20]
      ]) {
        for (const name of [`14x1`, `10x3`]) {
          expect(errorOn(name, { isMirrored, dark, light })).toBeLessThan(0.25);
        }
      }
    }
  });

  it(`leaves a polarity alone that was not asked for`, () => {
    const { matrix, text } = sampleOf(sizeNamed(`14x2`));
    const dark = drawSymbol(matrix).image;
    const light = drawSymbol(matrix, { dark: 235, light: 20 }).image;
    const readAs = (
      polarity: NonNullable<MicroPdf417DecoderOptions["polarity"]>
    ): (string | undefined)[] =>
      [dark, light].map(
        (image) =>
          createMicroPdf417Decoder({ polarity, timeBudgetMs: 0 }).decode(image)
            ?.value
      );
    expect(readAs(`both`)).toStrictEqual([text, text]);
    expect(readAs(`dark-on-light`)).toStrictEqual([text, undefined]);
    expect(readAs(`light-on-dark`)).toStrictEqual([undefined, text]);
  });

  it(`reads one with a margin of a module, which is all that is asked for`, () => {
    expect(readOf(SOME, { quiet: 1 })).toStrictEqual(SOME);
  });

  it(`reads one that is cut out with nothing round it, because that is what a tool that crops to a symbol hands over`, () => {
    for (const degrees of [0, 90, 180, 270]) {
      expect(readOf(SOME, { quiet: 0, degrees })).toStrictEqual(SOME);
    }
  });
});

describe(`pictures of a MicroPDF417 symbol that are not what was printed`, () => {
  it.each([
    [`print that is too thick`, { ink: 0.3 }],
    [`print that is too thin`, { ink: -0.3 }],
    [`print hardly darker than its paper`, { dark: 110, light: 140 }],
    [`blur of half a module`, { blur: 1.5 }],
    [`grain`, { grain: 20 }],
    [`heavy grain, which averaging along the bars takes out`, { grain: 60 }],
    [`grain on blur`, { blur: 1.8, grain: 15 }],
    [`a module and a half to a pixel`, { module: 1.5 }]
  ] satisfies readonly [string, DrawOptions][])(
    `reads through %s`,
    (_, options) => {
      for (const name of [`17x1`, `14x2`, `12x3`, `20x4`]) {
        expect(errorOn(name, options)).toBeLessThan(1);
      }
    }
  );

  it(`reads through blur that leaves no single module its own grey, by comparing codewords as a whole`, () => {
    const names = [`20x3`, `20x4`, `44x4`];
    expect(readOf(names, { blur: 2.1 })).toStrictEqual(names);
  });

  it.runIf(SHAPES.isOn)(
    `reads through grain on a label round a tube, by looks as well`,
    () => {
      const names = [`17x2`, `20x3`, `26x3`, `32x4`];
      expect(readOf(names, { turn: 0.6, grain: 60 })).toStrictEqual(names);
    }
  );

  it(`reads one with a sticker over part of it, by the check codewords that are for that`, () => {
    const { matrix, text } = sampleOf(sizeNamed(`20x4`));
    const { image, corners } = drawSymbol(matrix, { module: 4 });
    const [{ x, y }] = corners;
    const from = (column: number, row: number): readonly [number, number] => [
      Math.round(x + 4 * column),
      Math.round(y + 8 * row)
    ];
    // Six rows of two codewords.
    const covered = cover(image, [...from(27, 3), ...from(54, 9)], 235);
    // Down to the last rows of one side.
    const torn = cover(image, [...from(-3, 12), ...from(24, 20)], 235);
    for (const damaged of [covered, torn]) {
      expect(decoder.decode(damaged)?.value).toBe(text);
    }
  });

  it(`reads the one that can be read of several, however much larger the spoilt one is`, () => {
    const random = randoms(8);
    const words = Array.from({ length: 38 * 3 }, () =>
      Math.floor(929 * random())
    );
    const scrambled = symbolOf(words, sizeNamed(`38x3`));
    const { matrix, text } = sampleOf(sizeNamed(`11x2`));
    const both = stack(
      [drawSymbol(scrambled).image, drawSymbol(matrix).image],
      40
    );
    expect(decoder.decode(both)?.value).toBe(text);
  });
});

/** The bits of a symbol with the address patterns of its sides taken from another of as many columns, going on past its end if it is lower. */
const withSidesOf = (matrix: BitMatrix, size: Size, other: Size): BitMatrix => {
  const bits = matrix.bits.slice();
  const { addresses } = partsOf(size.columns);
  const words = Array.from({ length: other.rows * other.columns }, () => 0);
  const from = symbolOf(words, other);
  for (let row = 0; row < size.rows; row++) {
    for (const [, start] of addresses) {
      for (let x = start; x < start + 10; x++) {
        bits[row * matrix.width + x] =
          from.bits[(row % other.rows) * matrix.width + x];
      }
    }
  }
  return { ...matrix, bits };
};

describe(`text that is not there`, () => {
  it(`does not come from a symbol whose address patterns are those of the size below it or above it`, () => {
    for (const [i, size] of SIZES.entries()) {
      const { matrix, text } = sampleOf(size);
      for (const other of [SIZES.at(i - 1), SIZES.at(i + 1)]) {
        if (other?.columns !== size.columns) continue;
        const swapped = withSidesOf(matrix, size, other);
        const value = hasty.decode(
          drawSymbol(swapped, { module: 2 }).image
        )?.value;
        expect([text, undefined]).toContain(value);
      }
    }
  });

  it(`does not come from one in which each address pattern is changed into a neighbour, and most of those read all the same`, () => {
    const random = randoms(6);
    let read = 0;
    const tries = SIZES.flatMap((size) => [size, size]);
    for (const [i, size] of tries.entries()) {
      const { matrix, text } = sampleOf(size, i);
      const bits = matrix.bits.slice();
      for (const [, start] of partsOf(size.columns).addresses) {
        // One pattern in five says that it is the next row, or the one before.
        for (let row = 1; row < size.rows - 1; row++) {
          if (random() > 0.2) continue;
          const from = (row + (random() < 0.5 ? 1 : -1)) * matrix.width + start;
          bits.set(
            matrix.bits.subarray(from, from + 10),
            row * matrix.width + start
          );
        }
      }
      const { image } = drawSymbol({ ...matrix, bits }, { module: 2 });
      const value = hasty.decode(image)?.value;
      expect([text, undefined]).toContain(value);
      if (value === text) read++;
    }
    expect(read).toBeGreaterThan(0.9 * tries.length);
  });

  it(`does not come from noise, nor from sound address patterns with noise between them`, () => {
    const random = randoms(3);
    const data = new Uint8ClampedArray(200 * 150).map(() => 255 * random());
    expect(decoder.decode({ data, width: 200, height: 150 })).toBeNull();
    for (const size of SIZES) {
      const words = Array.from({ length: size.rows * size.columns }, () =>
        Math.floor(929 * random())
      );
      const { image } = drawSymbol(symbolOf(words, size), { module: 2 });
      expect(hasty.decode(image)).toBeNull();
    }
  });

  it(`does not come from a PDF417 symbol, which has the same codewords, nor does the PDF417 decoder read one of these`, () => {
    const other = createPdf417Decoder({ timeBudgetMs: 0 });
    for (const columns of [1, 2, 3, 4]) {
      for (const compact of [false, true]) {
        const matrix = withRowsOf(
          3,
          encodePdf417(`HANDOKU READS`, { columns, compact, eclevel: 2 })
        );
        const { image } = drawSymbol(matrix, { rowHeight: 1 });
        expect(other.decode(image)?.value).toBe(`HANDOKU READS`);
        expect(decoder.decode(image)).toBeNull();
      }
    }
    for (const name of SOME) {
      const { image } = drawSymbol(sampleOf(sizeNamed(name)).matrix);
      expect(other.decode(image)).toBeNull();
    }
  });

  it(`does not come from two labels of which one lies over part of the other, though each has its half of the rows`, () => {
    for (const name of [`20x1`, `14x2`, `20x3`, `12x4`]) {
      const size = sizeNamed(name);
      const [one, other] = [sampleOf(size, 1), sampleOf(size, 2)];
      const { width, height } = one.matrix;
      for (let from = 1; from < height; from++) {
        const at = from * width;
        const bits = one.matrix.bits.slice();
        bits.set(other.matrix.bits.subarray(at), at);
        const { image } = drawSymbol({ bits, width, height }, { module: 2 });
        const value = hasty.decode(image)?.value;
        expect([one.text, other.text, undefined]).toContain(value);
      }
    }
  });
});

/** Draw a symbol whose codewords start up to so many modules off, to the right and to the left in turn, and whose address patterns are where they should be. */
const strayed = (by: number): GrayImage => {
  const size = sizeNamed(`20x4`);
  const { matrix } = sampleOf(size);
  const { starts, codewords } = partsOf(4);
  const [module, high, quiet] = [6, 2, 4];
  const width = (matrix.width + 2 * quiet) * module;
  const height = (matrix.height * high + 2 * quiet) * module;
  const from = (x: number, row: number): number => {
    const part = starts.findLastIndex((start) => x >= start);
    const column = codewords.indexOf(part);
    if (column < 0) return x;
    // Two stand side by side, and what lies between them is what moves.
    const isFirst = column % 2 === 0;
    const start = starts[isFirst ? part : part - 1];
    const middle = start + 17 + (row % 2 === 0 ? by : -by);
    return x < middle
      ? start + (17 * (x - start)) / (middle - start)
      : start + 17 + (17 * (x - middle)) / (start + 34 - middle);
  };
  const data = new Uint8ClampedArray(width * height).map((_, i) => {
    const x = ((i % width) + 0.5) / module - quiet;
    const y = Math.floor((Math.trunc(i / width) / module - quiet) / high);
    if (x < 0 || x >= matrix.width || y < 0 || y >= matrix.height) return 230;
    const at = y * matrix.width + Math.floor(from(x, y));
    return matrix.bits[at] === 1 ? 25 : 230;
  });
  return { data, width, height };
};

describe(`the one grid that a MicroPDF417 symbol is read through`, () => {
  const { isOn } = SHAPES;
  afterEach(() => {
    Object.assign(SHAPES, { isOn });
  });

  it(`is laid by the address patterns, and codewords that stray from it are not followed`, () => {
    // WHY: what is found for one codeword says nothing of where the next one is, so that a scratch takes one codeword and not the rest of its row.
    const { text } = sampleOf(sizeNamed(`20x4`));
    Object.assign(SHAPES, { isOn: false });
    const read = [0, 0.8, 2.5].map((by) => decoder.decode(strayed(by))?.value);
    expect(read).toStrictEqual([text, text, undefined]);
  });

  it(`is flat and nothing else with the shapes turned off, so that one switch leaves a reader that works`, () => {
    const { matrix, text } = sampleOf(sizeNamed(`20x3`));
    const flat = drawSymbol(matrix, { slant: [20, 20], degrees: 10 }).image;
    const bent = drawSymbol(matrix, { turn: 0.8 }).image;
    const readAll = (): (string | undefined)[] =>
      [flat, bent].map((image) => decoder.decode(image)?.value);
    Object.assign(SHAPES, { isOn: false });
    expect(readAll()).toStrictEqual([text, undefined]);
    Object.assign(SHAPES, { isOn: true });
    expect(readAll()).toStrictEqual([text, text]);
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

  it.each([1, 2, 7, 15, 40])(
    `returns null for an image of %i pixels a side, which holds nothing`,
    (side) => {
      const data = new Uint8ClampedArray(side * side).map((_, i) => i * 91);
      expect(decoder.decode({ data, width: side, height: side })).toBeNull();
    }
  );

  it.each([
    [`a budget that would mean no limit`, { timeBudgetMs: Number.NaN }],
    [`a polarity there is none of`, { polarity: `dark` as `both` }]
  ] satisfies readonly [string, MicroPdf417DecoderOptions][])(
    `throws on %s, instead of never finding anything`,
    (_, options) => {
      expect(() => createMicroPdf417Decoder(options)).toThrow(RangeError);
    }
  );

  it(`runs in a worker, beside another decoder or instead of one`, () => {
    const { matrix, text } = sampleOf(sizeNamed(`14x2`));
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
    deliver({ id: 1, ...drawSymbol(matrix).image });
    expect(replies).toMatchObject([
      { id: 1, result: { format: `micro_pdf417`, value: text } }
    ]);
  });
});
