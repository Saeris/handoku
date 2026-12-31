import { afterEach, describe, expect, it, vi } from "vite-plus/test";
// The one behind the entry point, whose check of the image a watched one does not pass.
import {
  createMicroQrDecoder,
  type MicroQrDecoderOptions
} from "../microqr/decoder.js";
import type { BitMatrix, GrayImage } from "../types.js";
import { randoms } from "./helpers/linear.js";
import { encodeWithBwip, scrambleData } from "./helpers/micro-qr.js";
import { render } from "./render.js";

const rowsOf = ({ bits, width, height }: BitMatrix): boolean[][] =>
  Array.from({ length: height }, (_, y) =>
    Array.from({ length: width }, (__, x) => bits[y * width + x] === 1)
  );

/** A finder to follow, a grid to fit, and nothing to read. */
const SPOILT = render(
  rowsOf(scrambleData(encodeWithBwip(`4207`, `M4-L`), randoms(9))),
  4
);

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
  const decoder = createMicroQrDecoder({ polarity: `dark-on-light` });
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
  const decoder = createMicroQrDecoder({ polarity: `dark-on-light` });
  expect(decoder.decode({ ...rest, data: watched })).toBeNull();
  vi.restoreAllMocks();
  return longest;
};

/** How long it takes to give up by a clock that a look at it moves on by a millisecond. */
const elapsed = (options: MicroQrDecoderOptions): number => {
  let now = 0;
  vi.spyOn(performance, `now`).mockImplementation(() => ++now);
  expect(createMicroQrDecoder(options).decode(SPOILT)).toBeNull();
  vi.restoreAllMocks();
  return now;
};

/**
 * A viewfinder calls the decoder between frames, so running over its budget is a frozen preview.
 *
 * What bounds the overrun is the work done between looks at the clock, which can be counted, where the time it takes depends on the machine and on what else it is doing.
 */
describe(`the time budget of the Micro QR decoder`, () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it(`is noticed wherever it runs out, because every finder leads to grids that take a thousand looks at the image each`, () => {
    const looks = looksAt(SPOILT);
    expect(looks).toBeGreaterThan(400);
    for (let stopAt = 2; stopAt < looks; stopAt += Math.ceil(looks / 40)) {
      // A few more looks are callers noticing, two of them for the readings that were left for later. Any beyond that is work done after time was up.
      expect(looksAt(SPOILT, stopAt) - stopAt).toBeLessThanOrEqual(8);
    }
  });

  it(`is overrun by no more than a pass or so over the image`, () => {
    // Making a threshold reads each pixel a few times over, and settling a grid takes about as long on an image as small as this.
    expect(longestStep(SPOILT)).toBeLessThan(15 * SPOILT.width * SPOILT.height);
  });

  it(`stops for a caller who set none, who may be waiting between frames of a camera`, () => {
    expect(elapsed({})).toBeLessThan(200);
    expect(elapsed({ timeBudgetMs: 0 })).toBeGreaterThan(500);
  });

  it(`is spent once on each finder, because the same one is found again at every scale and with every threshold`, () => {
    // WHY: an ordinary QR code, which is what most cameras are pointed at, took most of a second.
    expect(looksAt(SPOILT)).toBeLessThan(2500);
  });

  it(`goes to a small copy of a large photograph first, because a symbol that fills it is found there in a fraction of the time`, () => {
    const large = render(rowsOf(encodeWithBwip(`4207`, `M4-L`)), 100);
    expect(large.width * large.height).toBeGreaterThan(6e6);
    let looks = 0;
    vi.spyOn(performance, `now`).mockImplementation(() => {
      looks++;
      return 0;
    });
    expect(createMicroQrDecoder().decode(large)?.value).toBe(`4207`);
    // It looks once every few rows: 221 times this way, and 346 if it starts with the largest copy.
    expect(looks).toBeLessThan(280);
  });

  it(`leaves out what takes longest on a large photograph, because each pass over the whole is one step that nothing interrupts`, () => {
    const side = 2000;
    const blank = picture(side, () => false);
    let looks = 0;
    vi.spyOn(performance, `now`).mockImplementation(() => {
      looks++;
      return 0;
    });
    const decoder = createMicroQrDecoder({ polarity: `dark-on-light` });
    expect(decoder.decode(blank)).toBeNull();
    // It looks once every few rows: 344 times, and 471 if it goes over the whole for faint print too.
    expect(looks).toBeLessThan(400);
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
      const patient = createMicroQrDecoder({ timeBudgetMs: 0 });
      expect(patient.decode(picture(80, isDark))).toBeNull();
    }
  );
});
