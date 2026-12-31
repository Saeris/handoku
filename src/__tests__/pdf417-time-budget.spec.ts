import { describe, expect, it, vi } from "vite-plus/test";
import { blur } from "../binarize.js";
import { followSide } from "../pdf417/ends.js";
import { PDF417_FIELD } from "../pdf417/field.js";
import { findGuards, type Guard } from "../pdf417/finder.js";
import { createPdf417Decoder } from "../pdf417/index.js";
import type { Sides } from "../pdf417/sides.js";
import { openSymbol } from "../pdf417/symbol.js";
import { Votes, decodeVotes } from "../pdf417/votes.js";
import { repairBlock } from "../qr/reed-solomon.js";
import { SHAPES } from "../shapes.js";
import type { BitMatrix, GrayImage } from "../types.js";
import { randoms } from "./helpers/linear.js";
import { encodeWithBwip, withRowsOf } from "./helpers/pdf417.js";
import { noise } from "./render.js";

const never = (): boolean => false;

/** Counts what is read from the image and the steps of error correction, and the most of it between two looks at the clock. */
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
  const watch = (image: GrayImage): GrayImage => ({
    ...image,
    data: new Proxy(image.data, {
      get: (target, key) => {
        tick();
        return Reflect.get(target, key) as unknown;
      }
    })
  });
  /** Runs something while counting what is multiplied to correct codewords, which is nearly all there is to that. */
  const watchRepairs = (run: () => void): void => {
    for (const step of [`shift`, `multiply`] as const) {
      const original = PDF417_FIELD[step].bind(PDF417_FIELD);
      PDF417_FIELD[step] = (a, b) => {
        tick();
        return original(a, b);
      };
    }
    run();
    Reflect.deleteProperty(PDF417_FIELD, `shift`);
    Reflect.deleteProperty(PDF417_FIELD, `multiply`);
  };
  return {
    expired: (): boolean => {
      since = 0;
      return ++looks >= stopAt;
    },
    watch,
    watchRepairs,
    read: () => ({ total, longest, looks, late })
  };
};
type Meter = ReturnType<typeof makeMeter>;

const MODULE = 2;
const QUIET = 8;

/** Draw a symbol upright, with a margin. */
const draw = (
  { bits, width, height }: BitMatrix,
  module = MODULE
): GrayImage => {
  const across = (width + 2 * QUIET) * module;
  const down = (height + 2 * QUIET) * module;
  const data = new Uint8ClampedArray(across * down).map((_, i) => {
    const x = Math.trunc((i % across) / module) - QUIET;
    const y = Math.trunc(Math.trunc(i / across) / module) - QUIET;
    const isIn = x >= 0 && x < width && y >= 0 && y < height;
    return isIn && bits[y * width + x] === 1 ? 20 : 230;
  });
  return { data, width: across, height: down };
};

const SYMBOL = withRowsOf(
  3,
  encodeWithBwip(`HANDOKU 7`, { eclevel: 3, columns: 4 })
);

/** A symbol whose sides are sound and whose data cannot be repaired however long one tries. */
const spoil = (matrix: BitMatrix, seed: number): BitMatrix => {
  const random = randoms(seed);
  return {
    ...matrix,
    bits: matrix.bits.map((bit, i) => {
      const x = i % matrix.width;
      return x < 34 || x >= matrix.width - 35 ? bit : Number(random() < 0.5);
    })
  };
};
const SPOILT = draw(spoil(SYMBOL, 6));

const sidesOf = (image: GrayImage): Sides => {
  const guards = findGuards(image, { swing: 24, thickness: 1 }, never) ?? [];
  const longest = (isWanted: boolean): Guard | null =>
    guards
      .filter(({ isStart }) => isStart === isWanted)
      .toSorted((a, b) => b.sights - a.sights)
      .at(0) ?? null;
  return { start: longest(true), stop: longest(false) };
};
const SIDES = sidesOf(SPOILT);

const random = noise(7);
const NOISE: GrayImage = {
  data: new Uint8ClampedArray(300 * 300).map(() => 128 + 127 * random()),
  width: 300,
  height: 300
};

/** Try to repair 600 random codewords, 512 of them checks, knowing where so many of the errors are. */
const repairNoise =
  (erasures: number) =>
  ({ watchRepairs, expired }: Meter): void => {
    const next = randoms(5);
    const block = Uint16Array.from({ length: 600 }, () => next() * 929);
    watchRepairs(() => {
      const errors = repairBlock(
        block,
        512,
        Array.from({ length: erasures }, (_, i) => i),
        0,
        PDF417_FIELD,
        expired
      );
      expect(errors).toBe(-1);
    });
  };

/** Decode 600 random codewords. */
const settleNoise = ({ watchRepairs, expired }: Meter): void => {
  const next = randoms(6);
  const votes = new Votes(600);
  for (let i = 0; i < 600; i++) {
    votes.add(i, Math.floor(next() * 929), next());
  }
  watchRepairs(() => {
    expect(decodeVotes(votes, 600, 8, expired)).toBeNull();
  });
};

/** How often the clock is looked at while an image is decoded with a budget that never runs out, which is a measure of the work. */
const looksAt = (image: GrayImage, timeBudgetMs?: number): number => {
  let looks = 0;
  const clock = vi.spyOn(performance, `now`).mockImplementation(() => {
    looks++;
    return 0;
  });
  createPdf417Decoder({ timeBudgetMs }).decode(image);
  clock.mockRestore();
  return looks;
};

/** How often it is looked at if time is up at one of those looks. */
const looksUntil = (stopAt: number, image = SPOILT): number => {
  let looks = 0;
  const clock = vi
    .spyOn(performance, `now`)
    .mockImplementation(() => (++looks >= stopAt ? 1e9 : 0));
  expect(createPdf417Decoder().decode(image)).toBeNull();
  clock.mockRestore();
  return looks;
};

/** A picture of what is at each place. */
const picture = (
  width: number,
  height: number,
  isDark: (x: number, y: number) => boolean
): GrayImage => ({
  data: new Uint8ClampedArray(width * height).map((_, i) =>
    isDark(i % width, Math.trunc(i / width)) ? 30 : 220
  ),
  width,
  height
});

/** The pattern that rows start with. */
const START = `11111111010101000`;

const isBar = (x: number): boolean => START[x % 17] === `1`;

/** How often the clock is looked at while sides are looked for, besides once for every row and column. */
const looksWithinLines = (
  width: number,
  height: number,
  isDark: (x: number) => boolean
): number => {
  const { expired, read } = makeMeter();
  const by = { swing: 24, thickness: 1 };
  findGuards(picture(width, height, isDark), by, expired);
  return read().looks - width - height;
};

/** The pattern that rows start with and the bar after it, all the way down an image. */
const firstBars = (height: number): GrayImage =>
  picture(80, height, (x) => x >= 20 && x < 58 && isBar((x - 20) >> 1));

/** How often the clock is looked at while a symbol that does not read is read by its edges. */
const looksByEdges = (image: GrayImage): number => {
  const { expired, read } = makeMeter();
  const reader = openSymbol(image, sidesOf(image), expired);
  expect(reader?.byEdges()).toBeNull();
  return read().looks;
};

/**
 * A viewfinder calls the decoder between frames, so running over its budget is a frozen preview.
 *
 * What bounds the overrun is the work done between looks at the clock. That can be counted, where the time it takes depends on the machine and on what else it is doing. The share is of all that a step reads when it is left to finish: without the looks, it would be the whole.
 */
describe(`steps of the PDF417 decoder that take long enough to overrun`, () => {
  it.each<[string, number, (meter: Meter) => void]>([
    [
      `looking for sides, at every row and column`,
      1 / 300,
      ({ watch, expired }) =>
        findGuards(watch(NOISE), { swing: 24, thickness: 5 }, expired)
    ],
    [
      `looking for sides whose bars have run together, at every row and column`,
      1 / 300,
      ({ watch, expired }) =>
        findGuards(
          watch(NOISE),
          { swing: 16, thickness: 5, isBlurred: true },
          expired
        )
    ],
    // The largest share is to settle a layout on the patterns at the sides, which is a fraction of a millisecond.
    [
      `reading a symbol by its edges, for each line of it and each way to lay it flat`,
      1 / 4,
      ({ watch, expired }) =>
        openSymbol(watch(SPOILT), SIDES, expired)?.byEdges()
    ],
    [
      `reading it over bent shapes, for each of them that is laid`,
      SHAPES.isOn ? 1 / 20 : 1 / 4,
      ({ watch, expired }) => {
        const reader = openSymbol(watch(SPOILT), SIDES, expired);
        reader?.byEdges();
        reader?.byShapes();
      }
    ],
    [
      `reading a symbol by what it looks like, for each row of it`,
      1 / 50,
      ({ watch, expired }) =>
        openSymbol(watch(SPOILT), SIDES, expired)?.byLooks()
    ],
    // The same, for the pattern of the one side. There is less to read after it, so it is more of the whole.
    [
      `looking for how the rows lean when there is one side to go by`,
      1 / 4,
      ({ watch, expired }) =>
        openSymbol(watch(SPOILT), { ...SIDES, stop: null }, expired)?.byEdges()
    ],
    // The largest share is to find out whether there is any damage, which is quick for what it counts.
    [`looking for errors in codewords`, 1 / 4, repairNoise(0)],
    [
      `repairing codewords when it is known where most of the damage is`,
      1 / 4,
      repairNoise(450)
    ],
    [`settling on codewords and repairing them`, 1 / 4, settleNoise]
  ])(`%s`, (_, share, run) => {
    const patient = makeMeter();
    run(patient);
    const { total, longest, looks } = patient.read();
    expect(total).toBeGreaterThan(1000);
    expect(longest).toBeLessThanOrEqual(share * total);

    for (const stopAt of [1, 2, Math.floor(looks / 2)]) {
      const hurried = makeMeter(stopAt);
      run(hurried);
      expect(hurried.read().late).toBeLessThanOrEqual(share * total);
    }
  });

  it(`looking for sides along one line, which can be all there is of an image`, () => {
    // WHY: with one look to a line, an image of a million pixels by one full of first patterns took 12 seconds, because each was compared with all before it.
    expect(looksWithinLines(300_000, 1, (x) => x % 2 === 0)).toBeGreaterThan(4);
    expect(looksWithinLines(100_000, 3, isBar)).toBeGreaterThan(1000);
    // One as wide as a photograph takes several milliseconds of that, so the clock is looked at within each of its lines as well.
    expect(looksWithinLines(4000, 20, (x) => isBar(x >> 1))).toBeGreaterThan(
      20
    );
    // On the first line there is nothing yet to compare with.
    expect(looksWithinLines(100_000, 1, isBar)).toBeLessThan(20);
  });

  it(`following a side to its end, which can be the length of an image`, () => {
    const [side] =
      findGuards(firstBars(400), { swing: 24, thickness: 1 }, never) ?? [];
    const image = firstBars(60_000);
    const { expired, read } = makeMeter();
    const edge = followSide(image, side, expired);
    expect(edge?.ends[1].at.y).toBeGreaterThan(59_990);
    expect(read().looks).toBeGreaterThan(100);
    // And it goes no further than it had come when time was up.
    const hurried = followSide(image, side, makeMeter(1).expired);
    expect(hurried?.ends[1].at.y).toBeLessThan(1000);
  });

  it.each([`both sides`, `one side`])(
    `reading a symbol by what it looks like, which stops wherever it is when time is up, with %s`,
    (which) => {
      // WHY: there are up to twelve such symbols in a picture, and five ways for rows to lean in each of those with one side.
      const sides = which === `one side` ? { ...SIDES, stop: null } : SIDES;
      const looksFor = (stopAt: number): number => {
        const { expired, read } = makeMeter(stopAt);
        expect(openSymbol(SPOILT, sides, expired)?.byLooks()).toBeNull();
        return read().looks;
      };
      const all = looksFor(Infinity);
      expect(all).toBeGreaterThan(200);
      // While the sides are looked for again, which is before the slowest step of all: working out what every codeword looks like.
      expect(looksFor(45) - 45).toBeLessThanOrEqual(2);
      // And from first to last. A few more looks are callers noticing, and ways to lean that are not gone into.
      for (let stopAt = 1; stopAt < all; stopAt += Math.ceil(all / 12)) {
        expect(looksFor(stopAt) - stopAt).toBeLessThanOrEqual(6);
      }
    }
  );

  it(`stop one after another as soon as time is up, whichever of them it is up in`, () => {
    const all = looksUntil(Infinity);
    expect(all).toBeGreaterThan(1000);
    for (let stopAt = 2; stopAt < all; stopAt += Math.ceil(all / 6)) {
      // A few more looks are callers noticing. Any beyond that is work done after time was up.
      expect(looksUntil(stopAt) - stopAt).toBeLessThanOrEqual(5);
    }
  });
});

describe(`work that is not worth starting`, () => {
  it(`is a smaller copy of a large photograph when time is up, because each one is a step that nothing interrupts`, () => {
    const side = 2600;
    const data = new Uint8ClampedArray(side * side).fill(200);
    // The first is when it starts, the second says that it is too late, and there is no third.
    expect(looksUntil(2, { data, width: side, height: side })).toBe(2);
  });

  it(`is error correction for a symbol that claims to be much larger than what there is of it, because for the largest it takes the whole of the time`, () => {
    // The first pattern of a symbol with 512 check codewords and what is next to it, and nothing after.
    const largest = withRowsOf(
      3,
      encodeWithBwip(`HI`, { eclevel: 8, columns: 10 })
    );
    const bits = largest.bits.filter((_, i) => i % largest.width < 34);
    const image = draw({ ...largest, bits, width: 34 });
    const { watchRepairs, read } = makeMeter();
    watchRepairs(() => {
      const patient = createPdf417Decoder({ timeBudgetMs: 0 });
      expect(patient.decode(image)).toBeNull();
    });
    expect(read().total).toBe(0);
  });

  it(`is reading between sides that are too close together for what they say is between them`, () => {
    const claims = withRowsOf(
      3,
      encodeWithBwip(`HI`, { eclevel: 4, columns: 30, rows: 12 })
    );
    /** The same without most of its codewords, but not without what says how many there are. */
    const short = (codewords: number): GrayImage => {
      const [from, to] = [34 + 17 * codewords, claims.width - 35];
      const isKept = (x: number): boolean => x < from || x >= to;
      return draw({
        ...claims,
        bits: claims.bits.filter((_, i) => isKept(i % claims.width)),
        width: claims.width - to + from
      });
    };
    expect(looksByEdges(short(20))).toBeGreaterThan(400);
    expect(looksByEdges(short(0))).toBeLessThan(200);
  });

  it(`is reading the rest of a symbol once more is missing than error correction can do without, which with one side is so for each of the dozens of ways that it could lie`, () => {
    const tall = withRowsOf(
      3,
      encodeWithBwip(`HI`, {
        eclevel: 2,
        fixedeclevel: true,
        columns: 4,
        rows: 30
      })
    );
    // One side of it that says what it is, and nothing after but the bar that the next codeword starts with.
    const bits = tall.bits.filter((_, i) => i % tall.width < 35);
    const image = draw({ ...tall, bits, width: 35 });
    // Reading all of it each time takes 1,813.
    expect(looksByEdges(image)).toBeLessThan(1200);
  });

  it(`is reading between sides that are only there by chance, of which there are dozens in any blurred picture of squares or bars`, () => {
    const next = randoms(8);
    const cells = Array.from({ length: 60 * 40 }, () => next() < 0.5);
    const squares = picture(
      360,
      240,
      (x, y) => cells[Math.trunc(y / 6) * 60 + Math.trunc(x / 6)]
    );
    // Without any one of the ways to rule them out it is between 3,890 and 6,800.
    expect(looksAt(blur(blur(squares, 2), 2), 1000)).toBeLessThan(3500);
  });

  it(`is looking for sides whose bars have run together when there is little time, because in a camera's pictures that takes longer than all else and hardly ever finds one`, () => {
    // Nothing is found in it, so what counts is how many times it is looked through: once for every row and every column each time.
    const side = 200;
    const blank = picture(side, side, () => false);
    const looks = (timeBudgetMs?: number): number =>
      looksAt(blank, timeBudgetMs);
    expect(looks()).toBe(looks(299));
    expect(looks(300) - looks(299)).toBe(2 * side);
    expect(looks(0)).toBe(looks(300) - 1);
  });

  it(`is every line of a large photograph, because no symbol in it is so small that one in several would miss it`, () => {
    const side = 2000;
    const data = new Uint8ClampedArray(side * side).fill(200);
    // Each way, for four searches, at two scales.
    expect(looksAt({ data, width: side, height: side }, 1000)).toBeLessThan(
      2 * 4 * 2 * 510
    );
  });
});

describe(`patterns made to waste time`, () => {
  it.each<[string, (x: number, y: number) => boolean]>([
    [`a comb`, (x) => x % 2 === 0],
    [`the first pattern of rows, over and over`, (x) => START[x % 17] === `1`],
    [
      `the same, with noise to one side of it`,
      (x, y) => (x < 17 ? START[x] === `1` : NOISE.data[300 * y + x] > 128)
    ]
  ])(
    `come to an end by themselves with no budget, and give nothing: %s`,
    (_, isDark) => {
      const patient = createPdf417Decoder({ timeBudgetMs: 0 });
      expect(patient.decode(picture(120, 80, isDark))).toBeNull();
    }
  );
});
