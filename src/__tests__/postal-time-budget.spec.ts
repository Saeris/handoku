import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import {
  createPostalDecoder,
  type PostalDecoderOptions
} from "../postal/decoder.js";
import { ANGLES, findStretches } from "../postal/finder.js";
import { findInk } from "../postal/ink.js";
import { layOut } from "../postal/layout.js";
import type { GrayImage } from "../types.js";
import { randoms } from "./helpers/linear.js";
import { drawBars, encodeWithEtiket } from "./helpers/postal.js";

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

const random = randoms(6);
const NOISE = picture(300, 200, () => 255 * random());
/** A sheet of rows of bars that look like symbols and say nothing, which is what the most work goes into. */
const SHEET = ((): GrayImage => {
  const { image } = drawBars(`FADTTFDA`.repeat(5), { pitch: 4 });
  return picture(
    2 * image.width,
    3 * image.height,
    (x, y) => image.data[(y % image.height) * image.width + (x % image.width)]
  );
})();
const LABEL = drawBars(encodeWithEtiket(`usps_imb`, `01234567094987654321`), {
  strip: 1.1,
  band: 1.05
}).image;

/** Decode an image by a clock that says that time is up from one look on, and count the looks and how often the image was read after that. */
const workOn = (
  { data, width, height }: GrayImage,
  stopAt: number
): { looks: number; late: number } => {
  const work = { looks: 0, late: 0 };
  const clock = vi.spyOn(performance, `now`).mockImplementation(() =>
    // The first is for when to stop.
    work.looks++ > stopAt ? 1e9 : 0
  );
  const watched = new Proxy(data, {
    get: (target, key) => {
      if (work.looks > stopAt + 1) work.late++;
      return Reflect.get(target, key) as unknown;
    }
  });
  createPostalDecoder().decode({ data: watched, width, height });
  clock.mockRestore();
  return work;
};

/** The most that a step reads of the pixels between two looks at the clock. */
const longestOf = (
  { data, width, height }: GrayImage,
  step: (
    image: { bits: Uint8Array; width: number; height: number },
    expired: () => boolean
  ) => void
): number => {
  let since = 0;
  let longest = 0;
  const bits = new Proxy(
    Uint8Array.from(data, (grey) => (grey < 128 ? 1 : 0)),
    {
      get: (target, key) => {
        longest = Math.max(longest, ++since);
        return Reflect.get(target, key) as unknown;
      }
    }
  );
  step({ bits, width, height }, () => {
    since = 0;
    return false;
  });
  return longest;
};

/** More reads than any one step takes, which nothing interrupts. That many take about a millisecond. */
const ONE_STEP = 200_000;

/**
 * A viewfinder calls the decoder between frames, so running over its budget is a frozen preview.
 *
 * What bounds the overrun is the work done between looks at the clock. That can be counted, where the time it takes depends on the machine and on what else it is doing.
 */
describe(`the time that the postal decoder takes`, () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    [`noise`, NOISE],
    [`a sheet of rows that do not read`, SHEET]
  ])(
    `is not gone on with once it is up, wherever that happens, for %s`,
    (_, image) => {
      const { looks } = workOn(image, Infinity);
      expect(looks).toBeGreaterThan(300);
      for (let stopAt = 1; stopAt < looks; stopAt += Math.ceil(looks / 40)) {
        const { looks: made, late } = workOn(image, stopAt);
        expect(late).toBe(0);
        // A few more looks are callers noticing.
        expect(made - stopAt).toBeLessThanOrEqual(8);
      }
    }
  );

  it(`is looked at along a line as well, which can be all there is of an image`, () => {
    const comb = picture(1_000_000, 4, (x) => (x % 4 < 2 ? 20 : 235));
    let looks = 0;
    const longest = longestOf(comb, (image, expired) => {
      findStretches(image, 0, 4, () => {
        looks++;
        return expired();
      });
    });
    expect(longest).toBeLessThan(ONE_STEP);
    // And for every 64 stretches, of which one starts at every fifth of a quarter of a million bars.
    expect(looks).toBeGreaterThan(250_000 / 5 / 64 - 1);
  });

  it(`is looked at for every line, because there are thousands in a large photograph`, () => {
    let looks = 0;
    findStretches(
      { bits: new Uint8Array(80_000), width: 200, height: 400 },
      0,
      4,
      () => {
        looks++;
        return false;
      }
    );
    expect(looks).toBe(100);
  });

  it(`is saved on a large photograph, which is looked at small first`, () => {
    const { image } = drawBars(
      encodeWithEtiket(`usps_imb`, `01234567094987654321`),
      {
        pitch: 28,
        strip: 1.1,
        band: 1.05,
        margin: 12
      }
    );
    expect(image.width * image.height).toBeGreaterThan(1_500_000);
    let looks = 0;
    vi.spyOn(performance, `now`).mockImplementation(() => {
      looks++;
      return 0;
    });
    expect(createPostalDecoder().decode(image)).not.toBeNull();
    // At full size it would be looked at once for every fourth row.
    expect(looks).toBeLessThan(image.height / 5);
  });

  it(`is looked at every time that a symbol was followed further, because each place found can be a long one`, () => {
    const { image } = drawBars(`FADTTFDA`.repeat(18), { pitch: 5 });
    const [stretch] = findStretches(
      { ...image, bits: Uint8Array.from(image.data, (grey) => +(grey < 128)) },
      ANGLES[0],
      4,
      () => false
    );
    let looks = 0;
    const longest = longestOf(image, (bitmap, expired) => {
      expect(
        layOut(bitmap, stretch, () => {
          looks++;
          return expired();
        })
      ).not.toBeNull();
    });
    expect(looks).toBeGreaterThan(4);
    expect(longest).toBeLessThan(ONE_STEP);
  });

  it(`is looked at while ink is told from paper, which is one long step in a large photograph`, () => {
    let looks = 0;
    const ink = findInk(
      picture(10, 1000, () => 200),
      { around: 5, darker: 8 },
      false,
      () => ++looks > 3
    );
    expect(ink).toBeNull();
    expect(looks).toBe(4);
  });

  it.each<[string, PostalDecoderOptions, number]>([
    [`120 ms if nobody says`, {}, 120],
    [`what the caller says`, { timeBudgetMs: 45 }, 45]
  ])(`is up after %s, and not before`, (_, options, limit) => {
    const readAfter = (time: number): boolean => {
      let isStarted = false;
      const clock = vi.spyOn(performance, `now`).mockImplementation(() => {
        if (isStarted) return 1000 + time;
        isStarted = true;
        return 1000;
      });
      const symbol = createPostalDecoder(options).decode(LABEL);
      clock.mockRestore();
      return symbol !== null;
    };
    expect(readAfter(limit - 0.1)).toBe(true);
    expect(readAfter(limit)).toBe(false);
  });

  it(`has no end with a budget of 0, for still images`, () => {
    let now = 0;
    vi.spyOn(performance, `now`).mockImplementation(() => {
      now += 1e6;
      return now;
    });
    expect(
      createPostalDecoder({ timeBudgetMs: 0 }).decode(LABEL)
    ).not.toBeNull();
  });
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
      const patient = createPostalDecoder({ timeBudgetMs: 0 });
      expect(patient.decode(picture(320, 240, greyAt))).toBeNull();
    }
  );
});
