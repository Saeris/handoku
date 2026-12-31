import { describe, expect, it, vi } from "vite-plus/test";
import { decodeData } from "../aztec/decode-matrix.js";
import { countOf, findBullseyes, squareOf } from "../aztec/finder.js";
import { fitThrough, resize, settle, type Fit } from "../aztec/grid.js";
import { createAztecDecoder } from "../aztec/index.js";
import {
  fieldOf,
  knownModules,
  shapeOf,
  type Offset
} from "../aztec/layout.js";
import { readSymbol, type Reading } from "../aztec/symbol.js";
import { binarize, invertGray } from "../binarize.js";
import type { Corners } from "../datamatrix/grid.js";
import { Attempts } from "../patches.js";
import { repairBlock } from "../qr/reed-solomon.js";
import { Leftovers } from "../readings.js";
import { SHAPES } from "../shapes.js";
import type { BitMatrix, GrayImage } from "../types.js";
import { encodeWithBwip, scrambleData } from "./helpers/aztec.js";
import { randoms } from "./helpers/linear.js";
import { noise, render } from "./render.js";

const never = (): boolean => false;

/** Counts what is read from the arrays it watches and the steps of error correction, and the most of it between two looks at the clock. */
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
  const watch = <T extends Uint8Array | Uint8ClampedArray>(array: T): T =>
    new Proxy(array, {
      get: (target, key) => {
        tick();
        return Reflect.get(target, key) as unknown;
      }
    });
  /** Runs something while counting what is multiplied to correct codewords, which is nearly all there is to that. */
  const watchRepairs = (run: () => void): void => {
    const fields = [6, 8, 10, 12].map(fieldOf);
    for (const field of fields) {
      for (const step of [`shift`, `multiply`] as const) {
        const original = field[step].bind(field);
        field[step] = (a, b) => {
          tick();
          return original(a, b);
        };
      }
    }
    run();
    for (const field of fields) {
      Reflect.deleteProperty(field, `shift`);
      Reflect.deleteProperty(field, `multiply`);
    }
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

const MODULE = 4;
const symbol = encodeWithBwip(`HANDOKU 7`, { format: `full`, layers: 5 });
const { width: SIZE } = symbol;
const rowsOf = ({ bits, width, height }: BitMatrix): boolean[][] =>
  Array.from({ length: height }, (_, y) =>
    Array.from({ length: width }, (__, x) => bits[y * width + x] === 1)
  );
const IMAGE = render(rowsOf(symbol), MODULE);

/** Where a square of so many modules in the middle of the symbol is. */
const cornersAt = (size: number): Corners => {
  const low = IMAGE.width / 2 - (size * MODULE) / 2;
  const high = low + size * MODULE;
  return [
    { x: low, y: low },
    { x: high, y: low },
    { x: high, y: high },
    { x: low, y: high }
  ];
};
const fitAt = (size: number): Fit => {
  const fit = fitThrough(size, cornersAt(size));
  if (fit === null) throw new Error(`The corners are not a quadrilateral`);
  return fit;
};

/** A symbol with a sound middle whose data cannot be repaired however long one tries. */
const SPOILT_SHAPE = shapeOf(`full`, 6)!;
const SPOILT_MODULES = scrambleData(
  encodeWithBwip(`HANDOKU 7`, { format: `full`, layers: 6 }),
  SPOILT_SHAPE,
  randoms(8)
);
const SPOILT = render(rowsOf(SPOILT_MODULES), MODULE);

/** The square of 6 modules in the middle of an image. */
const middleOf = ({ width }: GrayImage): Corners => {
  const [low, high] = [width / 2 - 3 * MODULE, width / 2 + 3 * MODULE];
  return [
    { x: low, y: low },
    { x: high, y: low },
    { x: high, y: high },
    { x: low, y: high }
  ];
};

/** Try to repair 600 random codewords, 500 of them checks, knowing where so many of the errors are. */
const repairNoise =
  (erasures: number) =>
  ({ watchRepairs, expired }: Meter): void => {
    const random = randoms(5);
    const block = Uint16Array.from({ length: 600 }, () => random() * 1024);
    watchRepairs(() => {
      const errors = repairBlock(
        block,
        500,
        Array.from({ length: erasures }, (_, i) => i),
        0,
        fieldOf(10),
        expired
      );
      expect(errors).toBe(-1);
    });
  };

/** Read the symbol that has this bullseye, flat and then as one that is not. */
const readFully = (
  image: GrayImage,
  bullseye: Parameters<typeof readSymbol>[1],
  expired: () => boolean
): void => {
  const leftovers = new Leftovers<Reading>();
  const found = readSymbol(image, bullseye, [`full`], leftovers, expired);
  if (found === null) leftovers.readBent(expired);
};

/** How often the image is read while the symbol round the middle of it is. */
const costOf = (image: GrayImage): number => {
  const { watch, read } = makeMeter();
  readFully({ ...image, data: watch(image.data) }, cornersAt(6), never);
  return read().total;
};

/** How often the clock is looked at while an image is decoded, which is a measure of the work. */
const looksAt = (image: GrayImage): number => {
  let looks = 0;
  const clock = vi.spyOn(performance, `now`).mockImplementation(() => {
    looks++;
    return 0;
  });
  createAztecDecoder({ polarity: `dark-on-light` }).decode(image);
  clock.mockRestore();
  return looks;
};

/** Reads the spoilt symbol until the clock has been looked at so often, and counts what is worked out about blur from then on. */
const lateFor = (stopAt: number): { late: number; repairs: number } => {
  const { watchRepairs, expired, read } = makeMeter(stopAt);
  const { tanh } = Math;
  let late = 0;
  let repairs = 0;
  const clock = (): boolean => {
    if (repairs === 0 && read().total > 0) repairs = read().looks;
    return expired();
  };
  const spy = vi.spyOn(Math, `tanh`).mockImplementation((value) => {
    if (read().looks >= stopAt) late++;
    return tanh(value);
  });
  watchRepairs(() => {
    readFully(SPOILT, middleOf(SPOILT), clock);
  });
  spy.mockRestore();
  return { late, repairs };
};

const random = noise(7);
const FINE_NOISE: GrayImage = {
  data: new Uint8ClampedArray(240 * 240).map(() => 128 + 127 * random()),
  width: 240,
  height: 240
};
const SPECKLED = binarize({
  data: new Uint8ClampedArray(120 * 1200).map(() => 128 + 127 * random()),
  width: 120,
  height: 1200
});

/** A square picture of what is at each offset from its middle. */
const picture = (side: number, isDark: (at: Offset) => boolean): GrayImage => ({
  data: new Uint8ClampedArray(side * side).map((_, i) =>
    isDark([(i % side) - side / 2, Math.trunc(i / side) - side / 2]) ? 30 : 220
  ),
  width: side,
  height: side
});

/**
 * A viewfinder calls the decoder between frames, so running over its budget is a frozen preview.
 *
 * What bounds the overrun is the work done between looks at the clock. That can be counted, where the time it takes depends on the machine and on what else it is doing. The share is of all that a step reads when it is left to finish: without the looks, it would be the whole.
 */
describe(`steps of the Aztec decoder that take long enough to overrun`, () => {
  it.each<[string, number, (meter: Meter) => void]>([
    [
      `looking for bullseyes, at every row`,
      1 / 300,
      ({ watch, expired }) =>
        findBullseyes(
          { ...SPECKLED, bits: watch(SPECKLED.bits) },
          true,
          expired
        )
    ],
    [
      `settling a grid, for each group of corners`,
      1 / 8,
      ({ watch, expired }) =>
        settle(
          { ...IMAGE, data: watch(IMAGE.data) },
          fitAt(SIZE),
          knownModules({ kind: `full`, size: SIZE }),
          200,
          [0.1, 0.05],
          -1,
          expired
        )
    ],
    [
      `reading the symbol round a bullseye, in all its steps`,
      1 / 5,
      ({ watch, expired }) =>
        readFully({ ...IMAGE, data: watch(IMAGE.data) }, cornersAt(6), expired)
    ],
    // The largest share is to find out whether there is any damage, which is quick for what it counts.
    [`looking for errors in codewords`, 1 / 4, repairNoise(0)],
    [
      `repairing codewords when it is known where most of the damage is`,
      1 / 4,
      repairNoise(450)
    ],
    [
      `trying to repair the data of a symbol, again for each shape that it could have`,
      SHAPES.isOn ? 1 / 100 : 1 / 10,
      ({ watchRepairs, expired }) => {
        watchRepairs(() => {
          readFully(SPOILT, middleOf(SPOILT), expired);
        });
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

  it(`does nothing more to codewords once time is up, whether that is in the first try at them or in one of the many after it`, () => {
    const doubt = randoms(3);
    const mask = SPOILT_MODULES.bits.map(() => (doubt() < 0.05 ? 1 : 0));
    const repairUntil = (stopAt: number): ReturnType<Meter["read"]> => {
      const { watchRepairs, expired, read } = makeMeter(stopAt);
      watchRepairs(() => {
        const format = {
          shape: SPOILT_SHAPE,
          dataWords: 10,
          isRepaired: false
        };
        const aid = { unreliable: mask, attempts: new Attempts() };
        const { bits } = SPOILT_MODULES;
        expect(decodeData(bits, format, aid, expired)).toBeNull();
      });
      return read();
    };
    const { looks, total } = repairUntil(Infinity);
    expect(total).toBeGreaterThan(1e5);
    for (let stopAt = 1; stopAt <= looks; stopAt++) {
      expect(repairUntil(stopAt).late).toBe(0);
    }
  });

  it(`does not take blur out of the modules once time ran out in a repair, which for a large symbol is another step as long`, () => {
    // The clock is looked at several times in the first repair, starting here.
    const { repairs } = lateFor(Infinity);
    expect(repairs).toBeGreaterThan(0);
    for (const later of [1, 2, 3]) {
      // Less than the 15 modules round the middle take, which are tried once more. The whole takes six times that.
      expect(lateFor(repairs + later).late).toBeLessThan(1000);
    }
  });

  it(`turns down a ring that claims a symbol much larger than the image, because error correction for the largest takes the whole of the time there is`, () => {
    // The middle of a symbol of 151 modules, in an image of 21.
    const largest = encodeWithBwip(`HI`, { format: `full`, layers: 32 });
    const from = (largest.width - 21) / 2;
    const cut = rowsOf(largest)
      .slice(from, from + 21)
      .map((row) => row.slice(from, from + 21));
    const image = render(cut, MODULE, { quiet: 0 });
    const { watchRepairs, read } = makeMeter();
    watchRepairs(() => {
      expect(createAztecDecoder({ timeBudgetMs: 0 }).decode(image)).toBeNull();
    });
    expect(read().total).toBe(0);
  });

  it(`turns down what is no bullseye for next to nothing, because a page of print has thousands that look a little like one`, () => {
    // The rest is the rows: three hundred at each of four scales, for two ways to threshold.
    expect(looksAt(FINE_NOISE)).toBeLessThan(2000);
  });

  it(`gives up on a bullseye with no orientation marks sooner than on one that has them`, () => {
    const middle = IMAGE.width / 2;
    const bare = {
      ...IMAGE,
      data: IMAGE.data.map((value, i) => {
        const x = Math.abs((i % IMAGE.width) - middle);
        const y = Math.abs(Math.trunc(i / IMAGE.width) - middle);
        return Math.max(x, y) > 6.5 * MODULE ? 255 : value;
      })
    };
    // Most of it is to settle the middle on the marks, for each way that they could lie.
    expect(costOf(bare)).toBeLessThan(costOf(IMAGE) * 0.6);
    expect(costOf(invertGray(IMAGE))).toBeLessThan(costOf(IMAGE) / 100);
  });

  it(`tries the largest first, because what a camera is held up to is seldom the smallest thing in the picture`, () => {
    const shape = shapeOf(`compact`, 1)!;
    const spoilt = rowsOf(
      scrambleData(
        encodeWithBwip(`HI`, { format: `compact`, layers: 1 }),
        shape,
        randoms(2)
      )
    );
    const small = render(spoilt, 3, { quiet: 1 });
    const large = render(rowsOf(symbol), 8);
    const { width } = large;
    const height = large.height + small.height;
    const data = new Uint8ClampedArray(width * height).fill(255);
    data.set(large.data, small.height * width);
    for (let left = 0; left + small.width <= width; left += small.width) {
      for (let y = 0; y < small.height; y++) {
        const start = y * small.width;
        data.set(
          small.data.subarray(start, start + small.width),
          y * width + left
        );
      }
    }
    const image = { data, width, height };
    expect(looksAt(image)).toBeLessThan(2000);
  });

  it(`finds far less in noise when the diagonals have to cross the rings as well, and loses none that are there`, () => {
    const strict = countOf(findBullseyes(SPECKLED, true, never));
    const lenient = countOf(findBullseyes(SPECKLED, false, never));
    expect(lenient).toBeGreaterThan(20);
    expect(strict).toBeLessThan(lenient / 5);
    expect(countOf(findBullseyes(binarize(IMAGE), true, never))).toBe(1);
  });

  it(`tries a small copy of a large photograph first, because a symbol that fills it is found there in a fraction of the time`, () => {
    const large = render(rowsOf(symbol), 36);
    expect(large.width * large.height).toBeGreaterThan(2e6);
    // With no budget, so that it is the count below that says how soon it is read, and not how fast this machine is.
    expect(createAztecDecoder({ timeBudgetMs: 0 }).decode(large)?.value).toBe(
      `HANDOKU 7`
    );
    // It looks once a row, and has read the symbol before it could have gone over the whole.
    expect(looksAt(large)).toBeLessThan(large.height);
  });

  it(`leaves out what takes longest on a large photograph, because each pass over the whole is one step that nothing interrupts`, () => {
    const side = 2000;
    const data = new Uint8ClampedArray(side * side).fill(200);
    const rows = side + side / 2 + side / 4 + side / 8;
    // Once at each scale, and again for blur at all of them but the finest.
    expect(looksAt({ data, width: side, height: side })).toBeLessThan(
      2 * rows - side + 100
    );
  });

  it(`does not look at the same bullseye again at every scale, which on a sheet of them took most of the time there was`, () => {
    // A sheet of bullseyes without anything round them, of modules large enough to be found at three scales.
    const sheet = picture(512, ([x, y]) => {
      const at = Math.max(
        Math.abs((Math.trunc((x + 256) / 10) % 17) - 8),
        Math.abs((Math.trunc((y + 256) / 10) % 17) - 8)
      );
      return at <= 4 && at % 2 === 0;
    });
    expect(looksAt(sheet)).toBeLessThan(4000);
  });
});

describe(`numbers that are not numbers`, () => {
  it(`do not come of a grid that reaches over the horizon, where no module can be`, () => {
    // In perspective, these sides meet not far off to the right.
    const steep: Corners = [
      { x: 100, y: 60 },
      { x: 160, y: 85 },
      { x: 160, y: 115 },
      { x: 100, y: 140 }
    ];
    const fit = fitThrough(9, steep);
    expect(fit).not.toBeNull();
    expect(resize(fit!, 11)).not.toBeNull();
    expect(resize(fit!, 151)).toBeNull();
  });

  it.each<[string, Offset]>([
    [`in a blank image`, [256, 256]],
    [`at the edge`, [0, 0]]
  ])(`do not come of looking for an outline %s`, (_, [x, y]) => {
    const blank = {
      bits: new Uint8Array(512 * 512).fill(1),
      width: 512,
      height: 512
    };
    expect(squareOf(blank, { x, y }, 4)).toBeNull();
  });
});

describe(`patterns made to waste time`, () => {
  it.each<[string, (at: Offset) => boolean]>([
    [`a comb`, ([x]) => x % 2 === 0],
    [
      `a checkerboard`,
      ([x, y]) => (Math.floor(x / 3) + Math.floor(y / 3)) % 2 === 0
    ],
    [
      `square rings`,
      ([x, y]) => Math.trunc(Math.max(Math.abs(x), Math.abs(y)) / 4) % 2 === 0
    ],
    [`round rings`, ([x, y]) => Math.trunc(Math.hypot(x, y) / 4) % 2 === 0]
  ])(
    `come to an end by themselves with no budget, and give nothing: %s`,
    (_, isDark) => {
      const patient = createAztecDecoder({ timeBudgetMs: 0 });
      expect(patient.decode(picture(80, isDark))).toBeNull();
    }
  );
});
