import { describe, expect, it, vi } from "vite-plus/test";
import { binarize } from "../binarize.js";
import { decodeModules } from "../maxicode/decode-matrix.js";
import { countOf, findBullseyes } from "../maxicode/finder.js";
import { createMaxiCodeDecoder } from "../maxicode/index.js";
import { OUTER_RADIUS } from "../maxicode/layout.js";
import { followRings, type Rings } from "../maxicode/rings.js";
import { Guesses, readSymbol, type Reading } from "../maxicode/symbol.js";
import { BinaryField } from "../qr/galois.js";
import { Leftovers } from "../readings.js";
import { SHAPES } from "../shapes.js";
import type { GrayImage } from "../types.js";
import { randoms } from "./helpers/linear.js";
import { draw, encodeWithBwip, scrambleFrom } from "./helpers/maxicode.js";

const never = (): boolean => false;

/** Counts what is read from the arrays it watches and what is multiplied to correct codewords, and the most of it between two looks at the clock. */
const makeMeter = (stopAt = Infinity) => {
  let total = 0;
  let since = 0;
  let longest = 0;
  let looks = 0;
  let late = 0;
  const tick = (): void => {
    total++;
    since++;
    if (looks >= stopAt) late++;
    longest = Math.max(longest, since);
  };
  return {
    expired: (): boolean => {
      since = 0;
      return ++looks >= stopAt;
    },
    watch: <T extends Uint8Array | Uint8ClampedArray>(array: T): T =>
      new Proxy(array, {
        get: (target, key) => {
          tick();
          return Reflect.get(target, key) as unknown;
        }
      }),
    watchRepairs: (run: () => void): void => {
      const field = new BinaryField(0x43, 1);
      const products = Array.from({ length: 64 }, (_, a) =>
        Array.from({ length: 64 }, (__, b) => field.multiply(a, b))
      );
      const spy = vi
        .spyOn(BinaryField.prototype, `multiply`)
        .mockImplementation((a, b) => {
          tick();
          return products[a][b];
        });
      run();
      spy.mockRestore();
    },
    read: () => ({ total, longest, looks, late })
  };
};
type Meter = ReturnType<typeof makeMeter>;

const MODULE = 4;
const SYMBOL = encodeWithBwip(`HANDOKU 7`, { mode: 4 });
/** Sound rings, marks and primary message, and nothing else to read, which is what the most work goes into. */
const SPOILT = scrambleFrom(SYMBOL, 20, randoms(8));
const { image: IMAGE } = draw(SPOILT, { module: MODULE });

const ringsOf = (image: GrayImage): Rings => {
  const middle = { x: image.width / 2, y: image.height / 2 };
  const rings = followRings(binarize(image), middle, MODULE);
  if (rings === null) throw new Error(`There are no rings`);
  return rings;
};

/** Read the symbol round some rings, and go on to the grids that are kept for last. */
const readAll = (
  image: GrayImage,
  rings: Rings,
  expired: () => boolean
): Reading | null => {
  const leftovers = new Leftovers<Reading>();
  return (
    leftovers.ofOne<Reading>(
      (some) => readSymbol(image, rings, new Guesses(), some, expired),
      (reading) => reading
    ) ?? leftovers.readBent(expired)
  );
};

const random = randoms(7);
const FINE_NOISE: GrayImage = {
  data: new Uint8ClampedArray(240 * 240).map(() => 255 * random()),
  width: 240,
  height: 240
};

/** How often the clock is looked at while an image is decoded, which is a measure of the work. */
const looksAt = (image: GrayImage): number => {
  let looks = 0;
  const clock = vi.spyOn(performance, `now`).mockImplementation(() => {
    looks++;
    return 0;
  });
  createMaxiCodeDecoder({ polarity: `dark-on-light` }).decode(image);
  clock.mockRestore();
  return looks;
};

/** How often the image is read while the symbol round the middle of it is. */
const costOf = (image: GrayImage, rings = ringsOf(image)): number => {
  const { watch, read } = makeMeter();
  readAll({ ...image, data: watch(image.data) }, rings, never);
  return read().total;
};

/** A square picture of what is at each offset from its middle. */
const picture = (
  side: number,
  isDark: (x: number, y: number) => boolean
): GrayImage => ({
  data: new Uint8ClampedArray(side * side).map((_, i) =>
    isDark((i % side) - side / 2, Math.trunc(i / side) - side / 2) ? 30 : 220
  ),
  width: side,
  height: side
});

/**
 * A viewfinder calls the decoder between frames, so running over its budget is a frozen preview.
 *
 * What bounds the overrun is the work done between looks at the clock. That can be counted, where the time it takes depends on the machine and on what else it is doing. The share is of all that a step reads when it is left to finish: without the looks, it would be the whole.
 */
describe(`steps of the MaxiCode decoder that take long enough to overrun`, () => {
  it.each<[string, number, (meter: Meter) => void]>([
    [
      `looking for bullseyes, at every row`,
      1 / 50,
      ({ watch, expired }) => {
        const matrix = binarize(FINE_NOISE);
        findBullseyes({ ...matrix, bits: watch(matrix.bits) }, false, expired);
      }
    ],
    [
      `reading the symbol round a bullseye, at every grid that is laid over it`,
      1 / 8,
      ({ watch, expired }) => {
        readAll({ ...IMAGE, data: watch(IMAGE.data) }, ringsOf(IMAGE), expired);
      }
    ]
  ])(`%s`, (_, share, run) => {
    const patient = makeMeter();
    run(patient);
    const { total, longest, looks } = patient.read();
    expect(longest).toBeLessThanOrEqual(share * total);

    for (const stopAt of [1, 2, Math.floor(looks / 2)]) {
      const hurried = makeMeter(stopAt);
      run(hurried);
      expect(hurried.read().late).toBeLessThanOrEqual(share * total);
    }
  });

  it(`does nothing more to codewords once time is up, in any of the blocks or tries at them`, () => {
    const doubt = randoms(3);
    const mask = SPOILT.bits.map(() => (doubt() < 0.05 ? 1 : 0));
    const { bits } = scrambleFrom(SYMBOL, 20, randoms(5));
    const repairUntil = (stopAt: number): ReturnType<Meter["read"]> => {
      const { watchRepairs, expired, read } = makeMeter(stopAt);
      watchRepairs(() => {
        expect(decodeModules(bits, { unreliable: mask }, expired)).toBeNull();
      });
      return read();
    };
    const { looks, total, longest } = repairUntil(Infinity);
    expect(total).toBeGreaterThan(1000);
    expect(longest).toBeLessThan(total);
    for (let stopAt = 1; stopAt <= looks; stopAt++) {
      expect(repairUntil(stopAt).late).toBe(0);
    }
  });

  it(`turns down what is no bullseye for next to nothing, because a page of print has thousands that look a little like one`, () => {
    // The rest is the rows, at each scale and for three ways to look.
    expect(looksAt(FINE_NOISE)).toBeLessThan(8000);
  });

  it(`finds next to nothing in noise when it settles for a part of the rings, by asking for larger and more even ones, because each find costs more than the search`, () => {
    const matrix = binarize(FINE_NOISE);
    expect(countOf(findBullseyes(matrix, false, never))).toBeLessThan(1000);
    expect(countOf(findBullseyes(matrix, true, never))).toBeLessThan(20);
    expect(
      countOf(findBullseyes(binarize(IMAGE), false, never))
    ).toBeGreaterThan(0);
  });

  it(`does not lay a grid over rings without the marks round them, which takes most of the time there is to waste`, () => {
    const chance = randoms(11);
    const { image } = draw(
      { ...SYMBOL, bits: SYMBOL.bits.map(() => (chance() < 0.5 ? 1 : 0)) },
      { module: MODULE }
    );
    // It looks at the clock at each step of that.
    const { expired, read } = makeMeter();
    expect(readAll(image, ringsOf(image), expired)).toBeNull();
    expect(read().looks).toBe(0);
    readAll(IMAGE, ringsOf(IMAGE), expired);
    expect(read().looks).toBeGreaterThan(20);
  });

  it(`does not look for the marks round what is no bullseye in the grey image, because that takes longer than to see that it is none`, () => {
    const { grid, radii } = ringsOf(IMAGE);
    const beside = { ...grid, a31: grid.a31 + 2.5 * MODULE };
    expect(costOf(IMAGE, { grid: beside, radii })).toBeLessThan(
      costOf(IMAGE, { grid, radii }) / 50
    );
  });

  it(`tries a small copy of a large photograph first, because a symbol that fills it is found there in a fraction of the time`, () => {
    const { image } = draw(SYMBOL, { module: 30 });
    expect(image.width * image.height).toBeGreaterThan(2e6);
    // With no budget, so that it is the count below that says how soon it is read, and not how fast this machine is.
    expect(
      createMaxiCodeDecoder({ timeBudgetMs: 0 }).decode(image)?.value
    ).toBe(`HANDOKU 7`);
    // It looks once a row, and has read the symbol before it could have gone over the whole.
    expect(looksAt(image)).toBeLessThan(image.height);
  });

  it(`leaves out what takes longest on a large photograph, because each pass over the whole is one step that nothing interrupts`, () => {
    const side = 2000;
    const data = new Uint8ClampedArray(side * side).fill(200);
    const rows = side + side / 2 + side / 4 + side / 8;
    // Twice at each scale, and again for blur at all of them but the finest.
    expect(looksAt({ data, width: side, height: side })).toBeLessThan(
      3 * rows - side + 100
    );
  });

  it(`gives up on a bullseye as soon as there is no primary message round it, because on a sheet of bare rings each passes for the marks of the next`, () => {
    // Close together, and light on dark: between four of them is what looks like a fifth.
    const pitch = 10;
    const sheet = picture(90, (x, y) => {
      const radius = Math.hypot(
        ...[x, y].map((at) => (((at + 45) / 3) % pitch) - pitch / 2)
      );
      const ring = (5 * (radius - 0.58)) / (OUTER_RADIUS - 0.58);
      return !(ring >= 0 && ring < 5 && Math.floor(ring) % 2 === 0);
    });
    // It looks at each grid. Going through the whole list for every one of them takes 460,000.
    expect(looksAt(sheet)).toBeLessThan(20_000);
  });

  it(`makes no more than so many guesses in one image, though nobody set a limit, because a sheet of rings that pass for symbols took over a minute`, () => {
    const pitch = 10;
    // The rings are light and stand on dark, and what is between them passes for others.
    const sheet = picture(90, (x, y) => {
      const radius = Math.hypot(
        ...[x, y].map((at) => at / 3 - Math.round(at / 3 / pitch) * pitch)
      );
      const ring = (5 * (radius - 0.58)) / (OUTER_RADIUS - 0.58);
      return !(ring >= 0 && ring < 5 && Math.floor(ring) % 2 === 0);
    });
    const made = vi.spyOn(Guesses.prototype, `next`);
    // Fewer than one symbol takes, with or without surfaces. Asked anew each time, so it is not a value to return.
    const most = 30;
    const isSpent = (): boolean => made.mock.calls.length >= most;
    const spent = vi
      .spyOn(Guesses.prototype, `areSpent`, `get`)
      .mockImplementation(isSpent);
    const patient = createMaxiCodeDecoder({ timeBudgetMs: 0 });
    expect(patient.decode(sheet)).toBeNull();
    expect(made).toHaveBeenCalledTimes(most);
    // A symbol that goes on to the surfaces stops there too, and one that takes no guess is read all the same.
    made.mockClear();
    expect(patient.decode(IMAGE)).toBeNull();
    expect(made).toHaveBeenCalledTimes(most);
    expect(patient.decode(draw(SYMBOL).image)?.value).toBe(`HANDOKU 7`);
    spent.mockRestore();
    made.mockRestore();

    const guesses = new Guesses();
    for (let i = 0; i < 4999; i++) guesses.next();
    expect(guesses.areSpent).toBe(false);
    guesses.next();
    expect(guesses.areSpent).toBe(true);
  });

  it.runIf(SHAPES.isOn)(
    `reads one round a tube after few guesses, by starting with the surfaces through which its rings and marks show best`,
    () => {
      const text = `HANDOKU 7 ON A PARCEL THAT IS FULL TO THE BRIM OF TEXT`;
      const symbol = encodeWithBwip(text, { mode: 5 });
      const looks = [0, 20, 45, 70, 90, 130].map((degrees) =>
        looksAt(draw(symbol, { module: 6, degrees, wrap: 0.9 }).image)
      );
      // In the order of the list it takes 5700 for all of them, and if the surfaces are not moved to the rings and marks first, 5100.
      expect(looks.reduce((a, b) => a + b)).toBeLessThan(4800);
    }
  );

  it(`looks at the clock along a row as well where one is far wider than any photograph`, () => {
    const matrix = {
      bits: new Uint8Array(1_000_000),
      width: 1_000_000,
      height: 1
    };
    const patient = makeMeter();
    findBullseyes(matrix, false, patient.expired);
    expect(patient.read().looks).toBeGreaterThan(10);
    // Time is up after the first tenth of it.
    const { expired, watch, read } = makeMeter(3);
    findBullseyes({ ...matrix, bits: watch(matrix.bits) }, false, expired);
    expect(read().total).toBeLessThan(300_000);
  });

  it(`does not try the same bullseye again at every scale, which would take several times as long`, () => {
    // Large enough to be found at three scales.
    const { image } = draw(SPOILT, { module: 14 });
    const blank = { ...image, data: image.data.map(() => 255) };
    // It takes 10,000 to go through every guess at how one lies.
    expect(looksAt(image) - looksAt(blank)).toBeLessThan(15_000);
  });
});

describe(`patterns made to waste time`, () => {
  it.each<[string, (x: number, y: number) => boolean]>([
    [`a comb`, (x) => x % 2 === 0],
    [
      `a checkerboard`,
      (x, y) => (Math.floor(x / 3) + Math.floor(y / 3)) % 2 === 0
    ],
    [`round rings`, (x, y) => Math.trunc(Math.hypot(x, y) / 4) % 2 === 0]
  ])(
    `come to an end by themselves with no budget, and give nothing: %s`,
    (_, isDark) => {
      const patient = createMaxiCodeDecoder({ timeBudgetMs: 0 });
      expect(patient.decode(picture(80, isDark))).toBeNull();
    }
  );
});
