import { encodeQR } from "etiket/qr";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { invertGray } from "../binarize.js";
// The one behind the entry point, which has no check of its own to count.
import { createRmqrDecoder, type RmqrDecoderOptions } from "../rmqr/decoder.js";
import { SHAPES } from "../shapes.js";
import type { GrayImage } from "../types.js";
import { randoms } from "./helpers/linear.js";
import {
  encodeWithBwip,
  formatNamed,
  rowsOf,
  scrambleData
} from "./helpers/rmqr.js";
import { noise, photograph, photographWrapped, render } from "./render.js";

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
    overrun: 0,
    readings: [] as number[],
    steps: new Map<string, number>()
  };
  const take = (name: string, mayBeLate: boolean): void => {
    if (state.now >= state.deadline) {
      state.overrun++;
      if (!mayBeLate) state.late.push(name);
    }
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
vi.mock(import(`../shapes.js`), async (original) =>
  timed(await original(), [`settleOutwards`, `sampleGrid`], true)
);

vi.mock(import(`../qr/soft-modules.js`), async (original) =>
  timed(await original(), [`softModules`], true)
);
vi.mock(import(`../datamatrix/sharpen.js`), async (original) =>
  timed(await original(), [`sharpen`], true)
);

vi.mock(import(`../rmqr/decode-matrix.js`), async (original) => {
  const module = await original();
  return {
    ...module,
    decodeData: (soft, format, readings) => {
      clock.state.readings.push(readings ?? 0);
      return module.decodeData(soft, format, readings);
    }
  };
});

/** Modules at so many pixels each, with paper round them. The margin is so wide that the finder is not in the corner of the image. */
const drawn = (
  modules: readonly (readonly boolean[])[],
  scale: number
): GrayImage => {
  const margin = 6 * scale;
  const right = margin + modules[0].length * scale;
  const bottom = margin + modules.length * scale;
  return photograph(modules, {
    width: right + margin,
    height: bottom + margin,
    corners: [
      { x: margin, y: margin },
      { x: right, y: margin },
      { x: right, y: bottom },
      { x: margin, y: bottom }
    ]
  });
};

/** A finder to follow, a grid to fit, and nothing to read. */
const FORMAT = formatNamed(`R7x43`, `M`);
const MODULES = rowsOf(
  scrambleData(encodeWithBwip(`42`, FORMAT), FORMAT, randoms(9))
);
const SPOILT = drawn(MODULES, 4);
/** The same without the format field beside the finder, which leads to the far end for the other. */
const withoutField = (modules: readonly (readonly boolean[])[]): boolean[][] =>
  modules.map((row, y) =>
    row.map((isDark, x) => {
      const isField = x >= 8 && x < 12 && y >= 1 && y < 6;
      return isDark && !isField;
    })
  );
const FIELDLESS = drawn(withoutField(MODULES), 4);

/** Decode an image that holds nothing to read, and say what was done. */
const workOn = (
  { data, ...size }: GrayImage,
  options: RmqrDecoderOptions = {}
): {
  late: readonly string[];
  overrun: number;
  readings: readonly number[];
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
    overrun: 0,
    readings: [],
    steps: new Map()
  });
  const decoder = createRmqrDecoder({ ...options, timeBudgetMs });
  expect(decoder.decode({ ...size, data: copy })).toBeNull();
  vi.restoreAllMocks();
  const { late, overrun, readings, steps, now: total } = state;
  return {
    late,
    overrun,
    readings,
    steps: (name) => steps.get(name) ?? 0,
    total,
    looks
  };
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

const papersRound = (width: number): number =>
  workOn(
    picture(width, 500, () => 255),
    { polarity: `dark-on-light` }
  ).steps(`surround`);

describe(`the time that the rMQR decoder takes`, () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe(`is over when the budget is`, () => {
    it(`with nothing more begun, because a single step may take a tenth of a second on a large image`, () => {
      // Light on dark, whose copies the other way round are steps of their own, and so large that a grid is settled on a smaller copy.
      const image = invertGray(drawn(MODULES, 8));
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

    it.each([
      [`every module but the data is sound`, SPOILT],
      [`the format is to be looked for at the far end`, FIELDLESS]
    ])(
      `with one grid looked at once more and no other, where %s, because there may be hundreds to go through`,
      (_, image) => {
        const options = { polarity: `dark-on-light` } as const;
        const { total } = workOn(image, options);
        const last = Math.min(total, 100);
        for (let timeBudgetMs = 1; timeBudgetMs < last; timeBudgetMs++) {
          const { overrun } = workOn(image, { ...options, timeBudgetMs });
          // Settling it, which notices at once, sampling it, judging the modules, and taking the blur out of them.
          expect({ timeBudgetMs, isShort: overrun <= 4 }).toStrictEqual({
            timeBudgetMs,
            isShort: true
          });
        }
      }
    );
  });

  describe(`is not wasted`, () => {
    const polarity = `dark-on-light`;

    it(`on a finder it has just looked at, or on going over the image again with paper round it when no finder is in a corner`, () => {
      const { steps } = workOn(SPOILT, { polarity });
      // Once in each of the views that it is found in, and those are more than the views with paper round them that find it again.
      expect(steps(`squareOf`)).toBeLessThanOrEqual(8);
    });

    it(`on a finder whose symbol was followed to its far end, because no other way of lying can be right as well`, () => {
      // Going round once more for the other format field takes 39.
      const { steps } = workOn(SPOILT, { polarity });
      expect(steps(`settleOutwards`)).toBeLessThan(28);
    });

    it(`on laying a grid over the same strip twice, because the modules round a finder say the same once blur is taken out`, () => {
      const long = formatNamed(`R7x139`, `M`);
      const matrix = scrambleData(encodeWithBwip(`42`, long), long, randoms(9));
      // Cut off, so that nothing says that the far end was found.
      const image = drawn(
        rowsOf(matrix).map((row) => row.slice(0, 60)),
        4
      );
      // Twice takes 102.
      const { steps } = workOn(image, { polarity });
      expect(steps(`settleOutwards`)).toBeLessThan(80);
    });

    it(`on following edges that are only right about the paper beside them, because there is paper beside anything narrow`, () => {
      // Its first columns are a strip's and the rest is not, with room for the longest.
      const random = randoms(4);
      const start = withoutField(MODULES).map((row) =>
        Array.from({ length: 139 }, (_, x) =>
          x < 15 ? row[x] : random() < 0.5
        )
      );
      const { steps } = workOn(drawn(start, 4), { polarity });
      // With the paper counted it is 22.
      expect(steps(`settleOutwards`)).toBeLessThan(18);
    });

    it(`on looking for a far end that would be outside of the image`, () => {
      const long = formatNamed(`R7x139`, `M`);
      const matrix = scrambleData(encodeWithBwip(`42`, long), long, randoms(9));
      const start = rowsOf(matrix).map((row) => row.slice(0, 30));
      const image = drawn(withoutField(start), 4);
      // Going on to the longest size takes 22.
      const { steps } = workOn(image, { polarity });
      expect(steps(`settleOutwards`)).toBeLessThan(18);
    });

    it(`on laying paper round a large image, though it is oblong, because no encoder writes a symbol that large and it is another pass at every scale`, () => {
      expect(papersRound(1900)).toBe(1);
      expect(papersRound(2100)).toBe(0);
    });

    it(`on laying paper round an image that is not oblong enough to be a symbol, because that is a second pass at every scale`, () => {
      expect(passesOverBlank(170)).toBe(3 * passesOverBlank(169));
    });

    it(`on letting a grid out over an ordinary QR code, because those are what most cameras are pointed at and their finders look the same`, () => {
      const { steps } = workOn(render(encodeQR(`QR 5`, { version: 5 }), 4), {
        polarity
      });
      // Without a look at the first columns by themselves it takes 72.
      expect(steps(`settleOutwards`)).toBeLessThan(55);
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
      expect(looks).toBeLessThan(4500);
      expect(steps(`sample`)).toBeLessThan(5);
    });
  });
});

describe(`the certainty that the rMQR decoder asks for`, () => {
  it(`goes up each time the modules round one finder are read again, because each is another chance for random ones to pass`, () => {
    const { readings } = workOn(SPOILT, { polarity: `dark-on-light` });
    // As they are and with blur taken out, on a flat grid. What is read through a bent one counts for more.
    expect(readings.filter((count) => count < 63)).toStrictEqual([0, 1]);
  });

  it.runIf(SHAPES.isOn)(
    `is that of 64 readings from the first bent grid on, because its shape is a guess and there are more to come`,
    () => {
      const image = photographWrapped(MODULES, {
        module: 4,
        way: 0,
        turn: 0.6
      });
      const { readings } = workOn(image, { polarity: `dark-on-light` });
      const bent = readings.filter((count) => count > 9);
      expect(bent.length).toBeGreaterThan(1);
      expect(Math.min(...bent)).toBe(63);
      expect(readings.length).toBeLessThan(63);
    }
  );
});
