import { encodeQR } from "etiket/qr";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import {
  decodeData as decodeAztecData,
  formatOf,
  readMode
} from "../aztec/decode-matrix.js";
import { createAztecDecoder } from "../aztec/index.js";
import { POSES } from "../aztec/layout.js";
import { decodeModules } from "../datamatrix/decode-matrix.js";
import { createDataMatrixDecoder } from "../datamatrix/index.js";
import { symbolSize } from "../datamatrix/sizes.js";
import {
  decodeData as decodeMicroData,
  fieldOf,
  readFormats
} from "../microqr/decode-matrix.js";
import { createMicroQrDecoder } from "../microqr/index.js";
import { Attempts, GUESSING } from "../patches.js";
import { createPdf417Decoder } from "../pdf417/index.js";
import { createQrDecoder } from "../qr-decoder.js";
import { decodeSoft } from "../qr/soft-decode.js";
import type { BitMatrix, GrayImage } from "../types.js";
import {
  encodeWithBwip as encodeAztec,
  scrambleData
} from "./helpers/aztec.js";
import { encodeWithBwip as encodeDataMatrix } from "./helpers/data-matrix.js";
import { randoms } from "./helpers/linear.js";
import { encodeWithBwip as encodeMicroQr } from "./helpers/micro-qr.js";
import {
  encodeWithBwip as encodePdf417,
  withRowsOf
} from "./helpers/pdf417.js";
import { cover, noise, scramble } from "./render.js";

/** Whether the readers have to do without `patches.ts`. */
const { without } = vi.hoisted(() => ({ without: { patches: false } }));

vi.mock(import(`../patches.js`), async (original) => {
  const module = await original();
  return {
    ...module,
    repairBeside: (blocks, repairs, ...means) =>
      without.patches
        ? blocks.every((_, block) => repairs[block] !== undefined)
        : module.repairBeside(blocks, repairs, ...means),
    repairCovered: (...args) =>
      !without.patches && module.repairCovered(...args),
    unreadOf: (values) => (without.patches ? [] : module.unreadOf(values))
  };
});

const MODULE = 4;
const QUIET = 4;

const draw = ({ bits, width, height }: BitMatrix): GrayImage => {
  const across = (width + 2 * QUIET) * MODULE;
  const down = (height + 2 * QUIET) * MODULE;
  const data = new Uint8ClampedArray(across * down).map((_, i) => {
    const x = Math.trunc((i % across) / MODULE) - QUIET;
    const y = Math.trunc(i / across / MODULE) - QUIET;
    const isInside = x >= 0 && y >= 0 && x < width && y < height;
    return isInside && bits[y * width + x] === 1 ? 40 : 220;
  });
  return { data, width: across, height: down };
};

/** Lay a square, so many modules wide, over a symbol. Its middle is given in shares of the symbol. */
const patch = (
  image: GrayImage,
  side: number,
  [across, down]: readonly [number, number],
  shade: number
): GrayImage => {
  const start = (length: number, share: number): number =>
    Math.round(
      (length - 2 * QUIET * MODULE) * share +
        QUIET * MODULE -
        (side * MODULE) / 2
    );
  const left = start(image.width, across);
  const top = start(image.height, down);
  return cover(
    image,
    [left, top, left + side * MODULE, top + side * MODULE],
    shade
  );
};

const LONG = `READ WHAT IS COVERED `.repeat(8).trim();
const qr = encodeQR(`HANDOKU`, { ecLevel: `M`, version: 2 });

interface Sample {
  readonly text: string;
  readonly image: GrayImage;
  readonly decode: (image: GrayImage, timeBudgetMs?: number) => string | null;
  /** What to lay over it: more than can be repaired without knowing where it is. */
  readonly side: number;
  readonly at: readonly [number, number];
}

const SAMPLES: readonly (readonly [string, Sample])[] = [
  [
    `QR code`,
    {
      text: `HANDOKU`,
      image: draw({
        bits: Uint8Array.from(qr.flat(), Number),
        width: qr.length,
        height: qr.length
      }),
      decode: (image, timeBudgetMs = 0) =>
        createQrDecoder({ timeBudgetMs }).decode(image)?.value ?? null,
      side: 9,
      at: [0.7, 0.7]
    }
  ],
  [
    `Data Matrix`,
    {
      text: `HANDOKU 7`,
      image: draw(encodeDataMatrix(`HANDOKU 7`, { version: `20x20` })),
      decode: (image, timeBudgetMs = 0) =>
        createDataMatrixDecoder({ timeBudgetMs }).decode(image)?.value ?? null,
      side: 8,
      at: [0.5, 0.5]
    }
  ],
  [
    `Aztec`,
    {
      text: LONG,
      image: draw(encodeAztec(LONG, { format: `full`, layers: 6, eclevel: 5 })),
      decode: (image, timeBudgetMs = 0) =>
        createAztecDecoder({ timeBudgetMs }).decode(image)?.value ?? null,
      side: 16,
      at: [0.7, 0.8]
    }
  ],
  [
    `Micro QR`,
    {
      text: `HANDOKU`,
      image: draw(encodeMicroQr(`HANDOKU`, `M4-M`)),
      decode: (image, timeBudgetMs = 0) =>
        createMicroQrDecoder({ timeBudgetMs }).decode(image)?.value ?? null,
      side: 6,
      at: [0.7, 0.7]
    }
  ],
  [
    `PDF417`,
    {
      text: LONG,
      image: draw(
        withRowsOf(3, encodePdf417(LONG, { eclevel: 4, columns: 6 }))
      ),
      decode: (image, timeBudgetMs = 0) =>
        createPdf417Decoder({ timeBudgetMs }).decode(image)?.value ?? null,
      side: 32,
      at: [0.5, 0.5]
    }
  ]
];

/** How often the clock is looked at, when time is up from one of the looks on. */
const looksUntil = (sample: Sample, stopAt: number): number => {
  let looks = 0;
  const clock = vi
    .spyOn(performance, `now`)
    .mockImplementation(() => (++looks >= stopAt ? 1e6 : 0));
  sample.decode(patch(sample.image, sample.side * 1.5, sample.at, 255), 100);
  clock.mockRestore();
  return looks;
};

/** Reads modules, with guesses if it is given what they may cost. */
type Read = (expired: () => boolean, attempts?: Attempts) => unknown;

const softly = (bits: ArrayLike<number>): Float32Array =>
  Float32Array.from(bits, (bit) => (bit === 1 ? 1 : -1));

/** The modules of a symbol with a rectangle over them, which is light or dark. */
const coveredBy = (
  [left, top, width, height]: readonly [number, number, number, number],
  bits: ArrayLike<unknown>,
  columns: number,
  shade: 0 | 1 = 0
): Uint8Array =>
  Uint8Array.from(bits, (bit, i) => {
    const x = (i % columns) - left;
    const y = Math.trunc(i / columns) - top;
    const isUnder = x >= 0 && y >= 0 && x < width && y < height;
    return isUnder ? shade : Number(bit);
  });

/** One reading of a symbol each whose data is grain, so that no guess comes to anything. */
const RUINED: readonly (readonly [string, () => Read])[] = [
  [
    `QR code`,
    () => {
      const matrix = scramble(
        encodeQR(`HANDOKU`, { ecLevel: `H`, version: 5 }),
        noise(4)
      );
      const soft = softly(matrix.flat().map(Number));
      return (expired, attempts) =>
        decodeSoft(soft, matrix.length, new Map(), expired, attempts);
    }
  ],
  [
    `Data Matrix`,
    () => {
      const size = symbolSize(24, 24);
      if (size === null) throw new Error(`No such size`);
      const random = randoms(3);
      const bits = Uint8Array.from({ length: 24 * 24 }, () => 2 * random());
      return (expired, attempts) =>
        decodeModules(bits, size, { expired, attempts });
    }
  ],
  [
    `Aztec`,
    () => {
      const { bits, width } = scrambleData(
        encodeAztec(LONG, { format: `full`, layers: 6 }),
        { kind: `full`, size: 41 },
        randoms(3)
      );
      const middle = (width - 1) / 2;
      const mode = readMode(
        `full`,
        ([x, y]) => bits[(middle + y) * width + middle + x],
        POSES[0]
      );
      const format = mode && formatOf(`full`, mode);
      if (format === null) throw new Error(`The mode message was lost`);
      return (expired, attempts) =>
        decodeAztecData(bits, format, { attempts }, expired);
    }
  ],
  [
    `Micro QR`,
    () => {
      const { bits, width } = encodeMicroQr(`HANDOKU`, `M4-Q`);
      const soft = softly(bits);
      const [format] = readFormats(fieldOf(soft, width), [`M4`]);
      const random = randoms(3);
      for (let i = 0; i < soft.length; i++) {
        if (i % width > 8 || i > 9 * width) soft[i] = random() - 0.5;
      }
      return (expired, attempts) =>
        decodeMicroData(soft, format, { attempts }, expired);
    }
  ]
];

describe(`symbols that are partly covered`, () => {
  afterEach(() => {
    without.patches = false;
    vi.restoreAllMocks();
  });

  describe.skipIf(!GUESSING.isOn).each(SAMPLES)(
    `a %s with something over part of it`,
    (_, { text, image, decode, side, at }) => {
      it.each([
        [`light`, 255],
        [`dark`, 0]
      ])(
        `reads under a %s patch that error correction could not repair by itself`,
        (__, shadeOver) => {
          const covered = patch(image, side, at, shadeOver);
          expect(decode(covered)).toBe(text);
          without.patches = true;
          expect(decode(covered)).toBeNull();
        }
      );
    }
  );

  /** `patches.ts` can be taken out in one piece, and what is left has to be a reader that can be relied on. */
  describe.each(SAMPLES)(
    `reading a %s by error correction alone`,
    (_, { text, image, decode, side, at }) => {
      it(`still reads what is sound, and what has a little of it covered`, () => {
        without.patches = true;
        expect(decode(image)).toBe(text);
        expect(decode(patch(image, side / 3, at, 255))).toBe(text);
      });

      it(`reads the right text or nothing, however much is covered and wherever it is`, () => {
        without.patches = true;
        const random = randoms(side);
        const wrong: string[] = [];
        for (let i = 0; i < 30; i++) {
          const covered = patch(
            image,
            Math.round(side * (0.5 + random())),
            [random(), random()],
            255 * random()
          );
          const value = decode(covered, 40);
          if (value !== null && value !== text) wrong.push(value);
        }
        expect(wrong).toStrictEqual([]);
      });
    }
  );

  it.skipIf(!GUESSING.isOn).each(RUINED)(
    `stops guessing at one reading of a %s as soon as time is up, because all the guesses at it take longer than there is`,
    (_, make) => {
      const read = make();
      const looksOf = (stopAt: number, attempts?: Attempts): number => {
        let looks = 0;
        expect(read(() => ++looks >= stopAt, attempts)).toBeNull();
        return looks;
      };
      const before = looksOf(Infinity);
      const guessing = looksOf(Infinity, new Attempts()) - before;
      expect(guessing).toBeGreaterThan(50);
      for (const share of [0.1, 0.5, 0.9]) {
        const stopAt = before + Math.ceil(guessing * share);
        // One more is whoever called the error correction.
        expect(looksOf(stopAt, new Attempts()) - stopAt).toBeLessThan(3);
      }
    }
  );

  it(`still reads a symbol that it has repaired by the time that is up, because all that is left to do is to compare the blocks, and that takes next to none`, () => {
    // WHY: these are repaired without a guess, and nothing before that looks at the clock.
    const matrix = encodeQR(`HANDOKU`, { ecLevel: `H`, version: 5 });
    const size = matrix.length;
    const soft = softly(coveredBy([13, 11, 15, 15], matrix.flat(), size));
    const readQr = (expired: () => boolean): string | undefined =>
      decodeSoft(soft, size, new Map(), expired)?.payload.value;
    expect(readQr(() => false)).toBe(`HANDOKU`);
    expect(readQr(() => true)).toBe(`HANDOKU`);

    const large = symbolSize(72, 72);
    if (large === null) throw new Error(`No such size`);
    const { bits } = encodeDataMatrix(LONG, { version: `72x72` });
    const covered = coveredBy([20, 20, 24, 24], bits, 72);
    const readDataMatrix = (expired: () => boolean): string | undefined =>
      decodeModules(covered, large, { expired })?.value;
    expect(readDataMatrix(() => false)).toBe(LONG);
    expect(readDataMatrix(() => true)).toBe(LONG);
  });

  it.skipIf(!GUESSING.isOn)(
    `does not go by what was wrong in one block of a QR code to repair the others once time is up`,
    () => {
      const matrix = encodeQR(`HANDOKU`, { ecLevel: `H`, version: 5 });
      const size = matrix.length;
      const soft = softly(coveredBy([12, 24, 20, 9], matrix.flat(), size, 1));
      const read = (stopAt: number): string | undefined => {
        let looks = 0;
        const expired = (): boolean => ++looks >= stopAt;
        return decodeSoft(soft, size, new Map(), expired)?.payload.value;
      };
      expect(read(Infinity)).toBe(`HANDOKU`);
      // The first look is for the one block that error correction could not repair by itself.
      expect(read(2)).toBeUndefined();
    }
  );

  it.skipIf(!GUESSING.isOn)(
    `makes its guesses first for the QR code whose format is the clearest, because those for one that is ruined come to nothing and take as long`,
    () => {
      const matrix = encodeQR(`HANDOKU`, { ecLevel: `H`, version: 5 });
      const size = matrix.length;
      const ruined = (seed: number): Uint8Array => {
        const bits = Uint8Array.from(
          scramble(matrix, noise(seed)).flat(),
          Number
        );
        // One module of the format is wrong as well.
        bits[8 * size] ^= 1;
        return bits;
      };
      const drawn = [
        ruined(4),
        coveredBy([15, 15, 20, 20], matrix.flat(), size),
        ruined(5)
      ].map((bits) => draw({ bits, width: size, height: size }));
      const { width, height } = drawn[0];
      const data = new Uint8ClampedArray(3 * width * height);
      for (const [i, image] of drawn.entries()) {
        for (let y = 0; y < height; y++) {
          const row = image.data.subarray(y * width, (y + 1) * width);
          data.set(row, (3 * y + i) * width);
        }
      }
      // Each look at the clock takes a millisecond. This takes 1,900 of them, or 7,700 starting with the others.
      let looks = 0;
      vi.spyOn(performance, `now`).mockImplementation(() => looks++);
      const decoder = createQrDecoder({ timeBudgetMs: 3800 });
      expect(decoder.decode({ data, width: 3 * width, height })?.value).toBe(
        `HANDOKU`
      );
    }
  );

  describe(`the time that a covered symbol takes`, () => {
    it.each(
      SAMPLES.flatMap(([name, sample]) => [
        [name, `with`, sample] as const,
        [name, `without`, sample] as const
      ])
    )(
      `is over when the budget is for a %s, %s guesses at what covers it`,
      (_, way, sample) => {
        without.patches = way === `without`;
        const looks = looksUntil(sample, Infinity);
        expect(looks).toBeGreaterThan(20);
        for (const share of [0.1, 0.5]) {
          const stopAt = Math.ceil(looks * share);
          // The rest are callers that notice.
          expect(looksUntil(sample, stopAt) - stopAt).toBeLessThan(20);
        }
      }
    );
  });
});
