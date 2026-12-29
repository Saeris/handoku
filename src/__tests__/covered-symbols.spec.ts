import { encodeQR } from "etiket/qr";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { createAztecDecoder } from "../aztec/index.js";
import { createDataMatrixDecoder } from "../datamatrix/index.js";
import { createMicroQrDecoder } from "../microqr/index.js";
import { createPdf417Decoder } from "../pdf417/index.js";
import { createQrDecoder } from "../qr-decoder.js";
import type { BitMatrix, GrayImage } from "../types.js";
import { encodeWithBwip as encodeAztec } from "./helpers/aztec.js";
import { encodeWithBwip as encodeDataMatrix } from "./helpers/data-matrix.js";
import { randoms } from "./helpers/linear.js";
import { encodeWithBwip as encodeMicroQr } from "./helpers/micro-qr.js";
import {
  encodeWithBwip as encodePdf417,
  withRowsOf
} from "./helpers/pdf417.js";
import { cover } from "./render.js";

/** Whether the readers have to do without `patches.ts`. */
const { without } = vi.hoisted(() => ({ without: { patches: false } }));

vi.mock(import(`../patches.js`), async (original) => {
  const module = await original();
  return {
    ...module,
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

/** Take away light from one side of a slanting line through the middle. */
const shade = (
  { data, width, height }: GrayImage,
  left: number,
  slant: number
): GrayImage => ({
  data: data.map((gray, i) =>
    (i % width) + slant * Math.trunc(i / width) < ((1 + slant) * width) / 2
      ? gray * left
      : gray
  ),
  width,
  height
});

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

describe(`symbols that are partly covered or shaded`, () => {
  afterEach(() => {
    without.patches = false;
    vi.restoreAllMocks();
  });

  describe.each(SAMPLES)(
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
        for (const share of [0.1, 0.5, 0.9]) {
          const stopAt = Math.ceil(looks * share);
          // The rest are callers that notice.
          expect(looksUntil(sample, stopAt) - stopAt).toBeLessThan(20);
        }
      }
    );
  });

  describe(`a symbol with the hard edge of a shadow across it`, () => {
    it.each([
      [`QR code`, 0.2, 0.25],
      [`Micro QR`, 0.25, 1]
    ])(
      `reads if it is a %s, though paper in the shade is nearer to ink in the light than to paper there`,
      (name, left, slant) => {
        // WHY: a threshold midway between the brightest and the darkest takes the paper beside the edge for ink.
        const sample = new Map(SAMPLES).get(name)!;
        expect(sample.decode(shade(sample.image, left, slant))).toBe(
          sample.text
        );
      }
    );
  });
});
