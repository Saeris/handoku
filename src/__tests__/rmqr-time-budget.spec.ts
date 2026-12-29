import { afterEach, describe, expect, it, vi } from "vite-plus/test";
// The one behind the entry point, whose check of the image a watched one does not pass.
import { createRmqrDecoder, type RmqrDecoderOptions } from "../rmqr/decoder.js";
import type { GrayImage, RmqrVersion } from "../types.js";
import { randoms } from "./helpers/linear.js";
import {
  encodeWithBwip,
  formatNamed,
  rowsOf,
  scrambleData
} from "./helpers/rmqr.js";
import { photograph } from "./render.js";

/** Modules with paper round them, upright. */
const drawn = (
  modules: readonly (readonly boolean[])[],
  scale: number
): GrayImage => {
  const width = (modules[0].length + 12) * scale;
  const height = (modules.length + 12) * scale;
  const [near, right, bottom] = [
    6 * scale,
    width - 6 * scale,
    height - 6 * scale
  ];
  return photograph(modules, {
    width,
    height,
    corners: [
      { x: near, y: near },
      { x: right, y: near },
      { x: right, y: bottom },
      { x: near, y: bottom }
    ]
  });
};

/** A symbol with every module sound but the data: a grid that fits all the way along, and nothing to read. */
const spoilt = (version: RmqrVersion): boolean[][] => {
  const format = formatNamed(version, `M`);
  return rowsOf(
    scrambleData(encodeWithBwip(`4207`, format), format, randoms(9))
  );
};
const SPOILT = drawn(spoilt(`R7x43`), 3);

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
  const decoder = createRmqrDecoder({ polarity: `dark-on-light` });
  expect(decoder.decode(image)).toBeNull();
  vi.restoreAllMocks();
  return looks;
};

/** The most that is read from an image between two looks at the clock. */
const longestStep = ({ data, ...rest }: GrayImage): number => {
  let since = 0;
  let longest = 0;
  vi.spyOn(performance, `now`).mockImplementation(() => {
    since = 0;
    return 0;
  });
  const watched = new Proxy(data, {
    get: (target, key) => {
      longest = Math.max(longest, ++since);
      const value: unknown = Reflect.get(target, key);
      return typeof value === `function` ? value.bind(target) : value;
    }
  });
  const decoder = createRmqrDecoder({ polarity: `dark-on-light` });
  expect(decoder.decode({ ...rest, data: watched })).toBeNull();
  vi.restoreAllMocks();
  return longest;
};

/** How long it takes to give up by a clock that a look at it moves on by a millisecond. */
const elapsed = (options: RmqrDecoderOptions): number => {
  let now = 0;
  vi.spyOn(performance, `now`).mockImplementation(() => ++now);
  expect(createRmqrDecoder(options).decode(SPOILT)).toBeNull();
  vi.restoreAllMocks();
  return now;
};

/**
 * A viewfinder calls the decoder between frames, so running over its budget is a frozen preview.
 *
 * What bounds the overrun is the work done between looks at the clock, which can be counted, where the time it takes depends on the machine and on what else it is doing.
 */
/** Looks at the clock for so many columns of the largest symbol, from the finder on. */
const claim = (columns: number): number =>
  looksAt(
    drawn(
      spoilt(`R17x139`).map((row) => row.slice(0, columns)),
      3
    )
  );

describe(`the time budget of the rMQR decoder`, () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it(`is noticed wherever it runs out, because every finder leads to grids that take a thousand looks at the image each`, () => {
    const looks = looksAt(SPOILT);
    expect(looks).toBeGreaterThan(400);
    for (let stopAt = 2; stopAt < looks; stopAt += Math.ceil(looks / 20)) {
      // A few more looks are callers noticing. Any beyond that is work done after time was up.
      expect(looksAt(SPOILT, stopAt) - stopAt).toBeLessThanOrEqual(10);
    }
  });

  it(`is overrun by no more than a couple of milliseconds of work on the symbol, which is as much for a small image as for a large one`, () => {
    // Four pixels go into each look at a place in the image.
    expect(longestStep(SPOILT)).toBeLessThan(4 * 75_000);
  });

  it(`stops for a caller who set none, who may be waiting between frames of a camera`, () => {
    expect(elapsed({})).toBeLessThan(200);
    expect(elapsed({ timeBudgetMs: 0 })).toBeGreaterThan(500);
  });

  it(`is spent once on each finder, because the same one is found again at every scale and with every threshold`, () => {
    expect(looksAt(SPOILT)).toBeLessThan(3000);
  });

  it(`is not spent on a strip that the image has no room for, however sound the end of it looks`, () => {
    // WHY: a tiny image can claim the largest symbol by the 18 modules of one format field.
    // It takes a third of what the whole symbol does, and more than half if the strip is gone into.
    expect(claim(20)).toBeLessThan(claim(139) / 2);
  });

  it(`goes to a small copy of a large photograph first, because a symbol that fills it is found there in a fraction of the time`, () => {
    const large = drawn(
      rowsOf(encodeWithBwip(`4207`, formatNamed(`R11x27`, `M`))),
      90
    );
    expect(large.width * large.height).toBeGreaterThan(6e6);
    let looks = 0;
    vi.spyOn(performance, `now`).mockImplementation(() => {
      looks++;
      return 0;
    });
    expect(createRmqrDecoder().decode(large)?.value).toBe(`4207`);
    // It looks once every few rows, and more often if it starts with the largest copy.
    expect(looks).toBeLessThan(160);
  });

  it(`leaves out what takes longest on a large photograph, because each pass over the whole is one step that nothing interrupts`, () => {
    const side = 2000;
    const blank = picture(side, () => false);
    let looks = 0;
    vi.spyOn(performance, `now`).mockImplementation(() => {
      looks++;
      return 0;
    });
    const decoder = createRmqrDecoder({ polarity: `dark-on-light` });
    expect(decoder.decode(blank)).toBeNull();
    // It looks once every few rows, and more often if it goes over the whole for faint print too.
    expect(looks).toBeLessThan(400);
    // The search for finders is one of those that look, or it would run on over the whole image.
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
      const patient = createRmqrDecoder({ timeBudgetMs: 0 });
      expect(patient.decode(picture(80, isDark))).toBeNull();
    }
  );
});
