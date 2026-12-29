import { encodeQR } from "etiket/qr";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { invertGray } from "../binarize.js";
// The one behind the entry point, which has no check of its own to count.
import { createRmqrDecoder, type RmqrDecoderOptions } from "../rmqr/decoder.js";
import type { GrayImage } from "../types.js";
import { randoms } from "./helpers/linear.js";
import {
  encodeWithBwip,
  formatNamed,
  rowsOf,
  scrambleData
} from "./helpers/rmqr.js";
import { noise, photograph, render } from "./render.js";

/**
 * What the decoder does with its time, counted in steps. A step is a pass over the image, or as much work on one finder.
 *
 * `rmqr-time-budget.spec.ts` has a clock that jumps when it is looked at, which cannot tell whether it was looked at before a step was begun. Here only work moves the clock on, by a millisecond a step.
 */
const { clock, timed } = vi.hoisted(() => {
  const state = {
    now: 0,
    deadline: Infinity,
    late: [] as string[],
    steps: new Map<string, number>()
  };
  const take = (name: string, mayBeLate: boolean): void => {
    if (!mayBeLate && state.now >= state.deadline) state.late.push(name);
    state.now++;
    state.steps.set(name, (state.steps.get(name) ?? 0) + 1);
  };
  return {
    clock: { state, take },
    /** The module, with these functions of it counted. Those that are given the clock may begin late, being the first to notice, and so may the least of them. */
    timed: <T extends object>(
      module: T,
      names: readonly string[],
      mayBeLate = false
    ): T => {
      const steps = names.map((name) => {
        const step = Reflect.get(module, name) as (
          ...args: unknown[]
        ) => unknown;
        const counted = (...args: unknown[]): unknown => {
          take(name, mayBeLate);
          return step(...args);
        };
        return [name, counted] as const;
      });
      return { ...module, ...Object.fromEntries(steps) };
    }
  };
});

vi.mock(import(`../binarize.js`), async (original) =>
  timed(await original(), [
    `binarize`,
    `binarizeLocalMean`,
    `downscale`,
    `enlarge`,
    `invertGray`,
    `invertMatrix`
  ])
);
vi.mock(import(`../qr/finders.js`), async (original) =>
  timed(await original(), [`searchFinders`], true)
);
vi.mock(import(`../aztec/finder.js`), async (original) =>
  timed(await original(), [`squareOf`])
);
vi.mock(import(`../aztec/grid.js`), async (original) =>
  timed(await original(), [`settle`, `sample`], true)
);

/** A finder to follow, a grid to fit, and nothing to read. Its margin is so wide that the finder is not in the corner of the image. */
const FORMAT = formatNamed(`R7x43`, `M`);
const SPOILT = photograph(
  rowsOf(scrambleData(encodeWithBwip(`42`, FORMAT), FORMAT, randoms(9))),
  {
    width: 220,
    height: 76,
    corners: [
      { x: 24, y: 24 },
      { x: 196, y: 24 },
      { x: 196, y: 52 },
      { x: 24, y: 52 }
    ]
  }
);

/** Decode an image that holds nothing to read, and say what was done. */
const workOn = (
  { data, ...size }: GrayImage,
  options: RmqrDecoderOptions = {}
): {
  late: readonly string[];
  steps: (name: string) => number;
  total: number;
  looks: number;
} => {
  const { state, take } = clock;
  const { timeBudgetMs = 0 } = options;
  const copy = data.slice();
  // Laying paper round the image is a pass over it as well, and copies it row by row.
  const subarray = copy.subarray.bind(copy);
  copy.subarray = (from, to) => {
    if (from === 0) take(`surround`, false);
    return subarray(from, to);
  };
  let looks = 0;
  vi.spyOn(performance, `now`).mockImplementation(() => {
    looks++;
    return state.now;
  });
  Object.assign(state, {
    now: 0,
    deadline: timeBudgetMs === 0 ? Infinity : timeBudgetMs,
    late: [],
    steps: new Map()
  });
  const decoder = createRmqrDecoder({ ...options, timeBudgetMs });
  expect(decoder.decode({ ...size, data: copy })).toBeNull();
  vi.restoreAllMocks();
  const { late, steps, now: total } = state;
  return { late, steps: (name) => steps.get(name) ?? 0, total, looks };
};

const picture = (
  width: number,
  height: number,
  colourOf: (x: number, y: number) => number
): GrayImage => ({
  data: new Uint8ClampedArray(width * height).map((_, i) =>
    colourOf(i % width, Math.trunc(i / width))
  ),
  width,
  height
});

const passesOverBlank = (width: number): number =>
  workOn(picture(width, 100, () => 255)).steps(`binarize`);

describe(`the time that the rMQR decoder takes`, () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe(`is over when the budget is`, () => {
    it(`with nothing more begun, because a single step may take a tenth of a second on a large image`, () => {
      // Light on dark, whose copies the other way round are steps of their own.
      const image = invertGray(SPOILT);
      const { total, steps } = workOn(image);
      for (const name of [`enlarge`, `surround`, `settle`]) {
        expect({ name, times: steps(name) }).not.toStrictEqual({
          name,
          times: 0
        });
      }
      for (let timeBudgetMs = 1; timeBudgetMs < total; timeBudgetMs += 7) {
        const { late } = workOn(image, { timeBudgetMs });
        expect({ timeBudgetMs, late }).toStrictEqual({
          timeBudgetMs,
          late: []
        });
      }
    });
  });

  describe(`is not wasted`, () => {
    const polarity = `dark-on-light`;

    it(`on a finder it has just looked at, or on going over the image again with paper round it when no finder is in a corner`, () => {
      const { steps } = workOn(SPOILT, { polarity });
      // Once in each of the views that it is found in, and those are more than the views with paper round them that find it again.
      expect(steps(`squareOf`)).toBeLessThanOrEqual(8);
    });

    it(`on laying paper round an image that is not oblong enough to be a symbol, because that is a second pass at every scale`, () => {
      expect(passesOverBlank(170)).toBe(3 * passesOverBlank(169));
    });

    it(`on letting a grid out over an ordinary QR code, because those are what most cameras are pointed at and their finders look the same`, () => {
      const { steps } = workOn(render(encodeQR(`QR 5`, { version: 5 }), 4), {
        polarity
      });
      expect(steps(`settle`)).toBeLessThan(80);
    });

    it(`on a finder with no paper on two sides of it, because it is in the middle of something else and could be read in eight ways`, () => {
      const random = noise(6);
      const dots = Array.from({ length: 80 * 80 }, () => random() > 0);
      const image = picture(480, 480, (x, y) => {
        const [column, row] = [Math.trunc(x / 6), Math.trunc(y / 6)];
        const ring = Math.max(
          Math.abs((column % 16) - 7),
          Math.abs((row % 16) - 7)
        );
        const isDark = ring > 4 ? dots[row * 80 + column] : ring % 2 === 1;
        return isDark || ring === 0 ? 20 : 230;
      });
      const { steps } = workOn(image, { polarity });
      expect(steps(`squareOf`)).toBeGreaterThan(20);
      expect(steps(`sample`)).toBeLessThan(2000);
    });

    it(`on settling a grid on what has nothing of a finder about it, or on reading round it, because noise is full of such places`, () => {
      const random = noise(5);
      const image = picture(200, 200, () => 127 + 127 * random());
      const { looks, steps } = workOn(image, { polarity });
      expect(steps(`squareOf`)).toBeGreaterThan(200);
      expect(looks).toBeLessThan(9000);
      expect(steps(`sample`)).toBeLessThan(5);
    });
  });
});
