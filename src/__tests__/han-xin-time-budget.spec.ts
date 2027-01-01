import { afterEach, describe, expect, it, vi } from "vite-plus/test";
// The one behind the entry point, whose check of the image a watched one does not pass.
import {
  createHanXinDecoder,
  type HanXinDecoderOptions
} from "../hanxin/decoder.js";
import type { GrayImage } from "../types.js";
import {
  encodeWithBwip,
  rowsOf,
  scrambleData,
  type Kind
} from "./helpers/han-xin.js";
import { randoms } from "./helpers/linear.js";
import { photograph } from "./render.js";

/** Modules with paper round them, upright. */
const drawn = (
  modules: readonly (readonly boolean[])[],
  scale: number
): GrayImage => {
  const near = 4 * scale;
  const far = near + modules.length * scale;
  return photograph(modules, {
    width: far + near,
    height: far + near,
    corners: [
      { x: near, y: near },
      { x: far, y: near },
      { x: far, y: far },
      { x: near, y: far }
    ]
  });
};

/** A symbol with every module sound but the data: a grid that fits all over, and nothing to read. */
const spoilt = (version: number): boolean[][] => {
  const kind: Kind = { version, level: 1, mask: 0 };
  return rowsOf(scrambleData(encodeWithBwip(`4207`, kind), kind, randoms(9)));
};
const SPOILT = drawn(spoilt(12), 4);

const picture = (
  side: number,
  isDark: (x: number, y: number) => boolean
): GrayImage => ({
  data: new Uint8ClampedArray(side * side).map((_, i) =>
    isDark(i % side, Math.trunc(i / side)) ? 30 : 220
  ),
  width: side,
  height: side
});

/** Decode with a clock that stands still, and jumps past any deadline at one look. Returns how often it was looked at. */
const looksAt = (image: GrayImage, stopAt = Infinity): number => {
  let looks = 0;
  vi.spyOn(performance, `now`).mockImplementation(() =>
    ++looks >= stopAt ? 1e9 : 0
  );
  const decoder = createHanXinDecoder({ polarity: `dark-on-light` });
  expect(decoder.decode(image)).toBeNull();
  vi.restoreAllMocks();
  return looks;
};

/** The most that is read from an image between two looks at the clock, up to the look when the time is over. */
const longestStep = ({ data, ...rest }: GrayImage, stopAt: number): number => {
  let looks = 0;
  let since = 0;
  let longest = 0;
  vi.spyOn(performance, `now`).mockImplementation(() => {
    since = 0;
    return ++looks >= stopAt ? 1e9 : 0;
  });
  const watched = new Proxy(data, {
    get: (target, key) => {
      longest = Math.max(longest, ++since);
      const value: unknown = Reflect.get(target, key);
      return typeof value === `function` ? value.bind(target) : value;
    }
  });
  const decoder = createHanXinDecoder({ polarity: `dark-on-light` });
  expect(decoder.decode({ ...rest, data: watched })).toBeNull();
  vi.restoreAllMocks();
  return longest;
};

/** How long it takes to give up by a clock that a look at it moves on by a millisecond. */
const elapsed = (options: HanXinDecoderOptions): number => {
  let now = 0;
  vi.spyOn(performance, `now`).mockImplementation(() => ++now);
  expect(createHanXinDecoder(options).decode(SPOILT)).toBeNull();
  vi.restoreAllMocks();
  return now;
};

/** How often a decoder looks at the clock that has no end to its time. */
const looksWhile = (run: () => void): number => {
  let looks = 0;
  vi.spyOn(performance, `now`).mockImplementation(() => {
    looks++;
    return 0;
  });
  run();
  vi.restoreAllMocks();
  return looks;
};

/**
 * A viewfinder calls the decoder between frames, so running over its budget is a frozen preview.
 *
 * What bounds the overrun is the work done between looks at the clock, which can be counted, where the time it takes depends on the machine and on what else it is doing.
 */
describe(`the time budget of the Han Xin decoder`, () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it(`is noticed wherever it runs out, because four corners lead to grids that take thousands of looks at the image each`, () => {
    const looks = looksAt(SPOILT);
    expect(looks).toBeGreaterThan(250);
    for (let stopAt = 2; stopAt < looks; stopAt += Math.ceil(looks / 40)) {
      // A few more looks are callers noticing. Any beyond that is work done after time was up.
      expect(looksAt(SPOILT, stopAt) - stopAt).toBeLessThanOrEqual(8);
    }
  });

  it(`is overrun by no more than a few milliseconds of work on the symbol`, () => {
    // Four pixels go into each look at a place in the image.
    // The first shapes that it is laid over are among these looks.
    expect(longestStep(SPOILT, 200)).toBeLessThan(4 * 250_000);
  });

  it(`stops for a caller who set none, who may be waiting between frames of a camera`, () => {
    expect(elapsed({})).toBeLessThan(200);
    expect(elapsed({ timeBudgetMs: 0 })).toBeGreaterThan(300);
  });

  it(`is spent once on each symbol, because the same corners are found again at every scale`, () => {
    // It takes 4000 if it is gone into each time.
    expect(looksAt(SPOILT)).toBeLessThan(1500);
  });

  it(`goes to a small copy of a large photograph first, because a symbol that fills it is found there in a fraction of the time`, () => {
    const kind: Kind = { version: 3, level: 1, mask: 3 };
    const large = drawn(rowsOf(encodeWithBwip(`4207`, kind)), 75);
    expect(large.width * large.height).toBeGreaterThan(6e6);
    const looks = looksWhile(() => {
      expect(createHanXinDecoder().decode(large)?.value).toBe(`4207`);
    });
    // It looks once every few rows, and more often if it starts with the largest copy.
    expect(looks).toBeLessThan(160);
  });

  it(`is looked at all through the search for corners, which would run on over the whole of a large photograph`, () => {
    const blank = picture(2000, () => false);
    const looks = looksAt(blank);
    expect(looks).toBeGreaterThan(200);
  });
});

describe(`patterns made to waste time`, () => {
  it.each<[string, (x: number, y: number) => boolean]>([
    [`a comb`, (x) => x % 2 === 0],
    [
      `a checkerboard`,
      (x, y) => (Math.trunc(x / 3) + Math.trunc(y / 3)) % 2 === 0
    ],
    [
      `square rings`,
      (x, y) =>
        Math.trunc(Math.max(Math.abs(x - 40), Math.abs(y - 40)) / 4) % 2 === 0
    ],
    [
      `round rings`,
      (x, y) => Math.trunc(Math.hypot(x - 40, y - 40) / 4) % 2 === 0
    ]
  ])(
    `come to an end by themselves with no budget, and give nothing: %s`,
    (_, isDark) => {
      const patient = createHanXinDecoder({ timeBudgetMs: 0 });
      expect(patient.decode(picture(80, isDark))).toBeNull();
    }
  );

  it(`do so when the image is full of corner patterns, any four of which could be a symbol`, () => {
    const corner = spoilt(3)
      .slice(0, 8)
      .map((row) => row.slice(0, 8));
    const image = picture(480, (x, y) => {
      const [column, row] = [Math.trunc(x / 4), Math.trunc(y / 4)];
      const isTurned = Math.trunc(column / 8) % 2 !== Math.trunc(row / 8) % 2;
      const at = isTurned ? 7 - (column % 8) : column % 8;
      return corner[row % 8][at];
    });
    const looks = looksWhile(() => {
      expect(createHanXinDecoder({ timeBudgetMs: 0 }).decode(image)).toBeNull();
    });
    expect(looks).toBeLessThan(30_000);
  });
});
