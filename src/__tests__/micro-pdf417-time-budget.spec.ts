import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import {
  createMicroPdf417Decoder,
  type MicroPdf417DecoderOptions
} from "../micropdf417/decoder.js";
import {
  findSides,
  type Direction,
  type Search
} from "../micropdf417/finder.js";
import { ADDRESS_PATTERNS, SIZES, type Size } from "../micropdf417/sizes.js";
import { SHAPES } from "../shapes.js";
import type { GrayImage } from "../types.js";
import { randoms } from "./helpers/linear.js";
import { drawSymbol, symbolOf, withChecks } from "./helpers/micro-pdf417.js";

const sizeNamed = (name: string): Size => {
  const found = SIZES.find(
    ({ rows, columns }) => name === `${rows}x${columns}`
  );
  if (found === undefined) throw new Error(`There is no ${name}`);
  return found;
};

const picture = (
  width: number,
  height: number,
  greyAt: (x: number, y: number) => number
): GrayImage => ({
  data: new Uint8ClampedArray(width * height).map((_, i) =>
    greyAt(i % width, Math.trunc(i / width))
  ),
  width,
  height
});

const random = randoms(4);
const NOISE = picture(90, 60, () => 255 * random());
/** Sound address patterns with codewords between them that say nothing, which is what the most work goes into. */
const spoilt = (name: string, turn = 0): GrayImage => {
  const size = sizeNamed(name);
  const words = Array.from({ length: size.rows * size.columns }, () =>
    Math.floor(929 * random())
  );
  return drawSymbol(symbolOf(words, size), { module: 2, turn }).image;
};
const FLAT = spoilt(`8x2`);
const BENT = spoilt(`11x2`, 0.7);
/** A symbol that says something. */
const sound = (name: string, turn = 0): GrayImage => {
  const size = sizeNamed(name);
  const count = size.rows * size.columns - size.checks - 1;
  const words = [900, ...Array.from({ length: count }, (_, i) => 31 * i)];
  const matrix = symbolOf(withChecks(words, size.checks), size);
  return drawSymbol(matrix, { turn }).image;
};
/** One that is read through a flat grid, and whose corners are then looked for through bent ones. */
const CURVED = sound(`14x2`, 0.4);

/** Columns of address patterns that count as those of a symbol do, two pixels to a module and four to a row, with something as wide as a codeword between them. */
const patternsIn = (width: number, height: number): GrayImage =>
  picture(width, height, (x, y) => {
    const module = Math.trunc(x / 2);
    const [column, at] = [Math.trunc(module / 27), module % 27];
    const row = Math.trunc(y / 4) + 3 * column;
    const isDark =
      at < 10
        ? ADDRESS_PATTERNS.side[row % 52][at] === 1
        : at === 10 || (at < 26 && at % 4 < 2);
    return isDark ? 20 : 235;
  });

interface Work {
  /** Looks at the clock. */
  readonly looks: number;
  /** How often the image was read in all, the most of it between two looks, and after time was up. */
  readonly total: number;
  readonly longest: number;
  readonly late: number;
}

/** Decode an image by a clock that says that time is up from one look on, and count what is read of it. */
const workOn = ({ data, width, height }: GrayImage, stopAt: number): Work => {
  const work = { looks: 0, total: 0, longest: 0, late: 0 };
  let since = 0;
  const clock = vi.spyOn(performance, `now`).mockImplementation(() => {
    since = 0;
    // The first is for when to stop.
    return work.looks++ > stopAt ? 1e9 : 0;
  });
  const watched = new Proxy(data, {
    get: (target, key) => {
      since++;
      work.total++;
      if (work.looks > stopAt + 1) work.late++;
      work.longest = Math.max(work.longest, since);
      return Reflect.get(target, key) as unknown;
    }
  });
  createMicroPdf417Decoder({ polarity: `dark-on-light` }).decode({
    data: watched,
    width,
    height
  });
  clock.mockRestore();
  return work;
};

/** How often the clock is looked at while an image is decoded without end. */
const looksAt = (image: GrayImage): number => {
  let looks = 0;
  const clock = vi.spyOn(performance, `now`).mockImplementation(() => {
    looks++;
    return 0;
  });
  createMicroPdf417Decoder({ polarity: `dark-on-light` }).decode(image);
  clock.mockRestore();
  return looks;
};

const LEVEL: Direction = { isDown: false, slope: 0 };

/** The same while its rows of pixels are gone through once, or lines that lean from them. */
const looksWithin = (image: GrayImage, direction = LEVEL): number => {
  let looks = 0;
  const search: Search = {
    directions: [direction],
    swing: 24,
    thickness: 1,
    strayed: 0.45
  };
  findSides(
    image,
    search,
    () => true,
    () => {
      looks++;
      return false;
    }
  );
  return looks;
};

/** Looks to go on for. By then the first search is over, and what it found has been laid flat and bent. */
const LAST = 6000;
/** More reads than laying one grid takes, which nothing interrupts. That many take a few milliseconds. */
const ONE_GRID = 1_000_000;

/**
 * A viewfinder calls the decoder between frames, so running over its budget is a frozen preview.
 *
 * What bounds the overrun is the work done between looks at the clock. That can be counted, where the time it takes depends on the machine and on what else it is doing.
 */
describe(`the time that the MicroPDF417 decoder takes`, () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    [`noise`, NOISE],
    [`a symbol that does not read`, FLAT],
    [`a bent one that does not read`, BENT],
    [`one that reads and is bent a little`, CURVED]
  ])(
    `is looked at between any two steps that take long, and nothing more is done once it is up, for %s`,
    (_, image) => {
      const { looks, longest, total } = workOn(image, LAST);
      expect(total).toBeGreaterThan(ONE_GRID / 10);
      expect(longest).toBeLessThan(ONE_GRID);
      for (let stopAt = 1; stopAt < looks; stopAt += Math.ceil(looks / 3)) {
        const { late, looks: made } = workOn(image, stopAt);
        expect(late).toBeLessThan(ONE_GRID);
        // A few more looks are callers noticing.
        expect(made - stopAt).toBeLessThanOrEqual(8);
      }
    }
  );

  it(`is looked at along a line as well, which can be all there is of an image`, () => {
    const comb = picture(200_000, 1, (x) => (x % 4 < 2 ? 20 : 235));
    expect(looksWithin(comb)).toBeGreaterThan(15);
  });

  it(`is looked at more often along a line with address patterns on it, because each is compared with those on the lines before`, () => {
    const line = patternsIn(3_000_000, 1);
    // There are fourteen edges to every 54 pixels and a look for every 5,000 of them, and one at the end for each of twelve times 160 patterns that are followed at once.
    const others = ((3_000_000 / 54) * 14) / 5000 + 12 * 160;
    expect(looksWithin(line)).toBeGreaterThan(1.3 * others);
  });

  it.each([
    [`at the end of an image`, 0],
    [`where a sheet of labels ends`, 60]
  ])(
    `is looked at for every side that is worked out from the patterns that were followed, of which there can be hundreds %s`,
    (_, below) => {
      const sheet = patternsIn(2160, 60);
      const { width, height } = sheet;
      const image = picture(width, height + below, (x, y) =>
        y < height ? sheet.data[y * width + x] : 235
      );
      const search: Search = {
        directions: [LEVEL],
        swing: 24,
        thickness: 1,
        strayed: 0.45
      };
      const sides = findSides(
        image,
        search,
        () => true,
        () => false
      );
      expect(sides?.length).toBeGreaterThan(100);
      // And once for every line.
      expect(looksWithin(image)).toBeGreaterThanOrEqual(
        image.height + (sides?.length ?? 0)
      );
    }
  );

  it.each<[string, MicroPdf417DecoderOptions, number]>([
    [`120 ms if nobody says`, {}, 120],
    [`what the caller says`, { timeBudgetMs: 45 }, 45]
  ])(`is up after %s, and not before`, (_, options, limit) => {
    const label = sound(`14x2`);
    const readAfter = (time: number): boolean => {
      let isStarted = false;
      const clock = vi.spyOn(performance, `now`).mockImplementation(() => {
        if (isStarted) return 1000 + time;
        isStarted = true;
        return 1000;
      });
      const symbol = createMicroPdf417Decoder(options).decode(label);
      clock.mockRestore();
      return symbol !== null;
    };
    expect(readAfter(limit - 0.1)).toBe(true);
    expect(readAfter(limit)).toBe(false);
  });

  it(`is the same for a symbol that fills a large photograph as for one of half its size, because a small copy is tried first, in which there is less grain as well`, () => {
    const size = sizeNamed(`14x2`);
    const words = [900, ...Array.from({ length: 18 }, (_, i) => 31 * i)];
    const matrix = symbolOf(withChecks(words, size.checks), size);
    const { image, corners } = drawSymbol(matrix, {
      module: 36,
      grain: 40
    });
    expect(image.width * image.height).toBeGreaterThan(2.5e6);
    const { image: half } = drawSymbol(matrix, { module: 18, grain: 40 });
    // It looks once for every line, and once more to make the copy.
    expect(looksAt(image)).toBeLessThan(looksAt(half) + 20);
    const symbol = createMicroPdf417Decoder({ timeBudgetMs: 0 }).decode(image);
    // Its corners are those in the photograph and not in the copy, to a tenth of a module.
    for (const [i, { x, y }] of (symbol?.cornerPoints ?? []).entries()) {
      expect(Math.hypot(x - corners[i].x, y - corners[i].y)).toBeLessThan(3.6);
    }
    expect(symbol?.cornerPoints).toHaveLength(4);
  });

  it(`does not go on making a smaller copy of a large photograph, because each is a step that nothing interrupts`, () => {
    const large = picture(2600, 2600, () => 200);
    expect(workOn(large, 0).total).toBeLessThan(100);
  });

  it(`is not spent on lines that go down an image a few pixels high or lean in it, of which there are as many as it is long`, () => {
    const low = picture(20_000, 4, () => 200);
    expect(looksWithin(low, { isDown: false, slope: 0.414 })).toBe(0);
    expect(looksWithin(low, { isDown: true, slope: 0 })).toBe(0);
  });

  it(`does not go into every line of a large photograph, because no symbol in it is so low that one in several would miss it`, () => {
    expect(looksWithin(picture(600, 600, () => 200))).toBe(600);
    expect(looksWithin(picture(1280, 1280, () => 200))).toBe(640);
  });

  it.runIf(SHAPES.isOn)(
    `goes into bent shapes for no more than two symbols after each search, because each takes longer than all that is flat`,
    () => {
      const one = looksAt(BENT);
      const side = 3;
      const { width, height } = BENT;
      const many = picture(
        side * width,
        side * height,
        (x, y) => BENT.data[(y % height) * width + (x % width)]
      );
      expect(looksAt(many)).toBeLessThan(6 * one);
    }
  );
});

describe(`patterns made to waste time`, () => {
  it.each<[string, (x: number, y: number) => number]>([
    [`a comb`, (x) => (x % 2 === 0 ? 20 : 235)],
    [`bars two pixels wide`, (x) => (x % 4 < 2 ? 20 : 235)],
    [
      `a checkerboard`,
      (x, y) => ((Math.floor(x / 3) + Math.floor(y / 3)) % 2 === 0 ? 20 : 235)
    ]
  ])(
    `come to an end by themselves with no budget, and give nothing: %s`,
    (_, greyAt) => {
      const patient = createMicroPdf417Decoder({ timeBudgetMs: 0 });
      expect(patient.decode(picture(120, 90, greyAt))).toBeNull();
    }
  );
});
