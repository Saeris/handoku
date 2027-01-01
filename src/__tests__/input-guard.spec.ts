import { setImmediate } from "node:timers/promises";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { encodeQR } from "etiket/qr";
import { describe, expect, it } from "vite-plus/test";
import {
  createProgressiveScanner,
  createQrDecoder,
  createWorkerScanner,
  decodeMatrix,
  toGray,
  type QrDecoderOptions
} from "../index.js";
import { createHanXinDecoder } from "../hanxin/index.js";
import { createLinearDecoder } from "../linear/index.js";
import { createMicroPdf417Decoder } from "../micropdf417/index.js";
import { createPostalDecoder, decodePostalBars } from "../postal/index.js";
import type { GrayImage } from "../types.js";

const image = (length: number, width: number, height: number): GrayImage => ({
  data: new Uint8ClampedArray(length),
  width,
  height
});

/** Every entry point that takes a greyscale image. */
const ENTRIES: readonly [string, (input: GrayImage) => unknown][] = [
  [`QR decoder`, (input) => createQrDecoder().decode(input)],
  [`linear decoder`, (input) => createLinearDecoder().decode(input)],
  [
    `linear decoder asked for other formats`,
    (input) =>
      createLinearDecoder({
        formats: [`code_11`, `msi`, `telepen`, `code_32`, `pzn`],
        msi: { lengths: [8] }
      }).decode(input)
  ],
  [`MicroPDF417 decoder`, (input) => createMicroPdf417Decoder().decode(input)],
  [`Han Xin decoder`, (input) => createHanXinDecoder().decode(input)],
  [`postal decoder`, (input) => createPostalDecoder().decode(input)],
  [`progressive scanner`, (input) => createProgressiveScanner().scan(input)]
];

const detached = (): GrayImage => {
  const data = new Uint8ClampedArray(100);
  structuredClone(data.buffer, { transfer: [data.buffer] });
  return { data, width: 10, height: 10 };
};

/** Seeded, so a failure reproduces. */
const random = (seed: number): (() => number) => {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 2 ** 32;
  };
};

/** A rendered symbol, then damaged: structure the finder search will chase. */
const corrupted = (next: () => number): GrayImage => {
  const matrix = encodeQR(`corrupt-me-${next()}`, { ecLevel: `M` });
  const scale = 1 + Math.floor(next() * 5);
  const size = matrix.length;
  const width = (size + 8) * scale;
  const data = new Uint8ClampedArray(width * width).fill(255);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (!matrix[y][x]) continue;
      for (let py = 0; py < scale; py++) {
        for (let px = 0; px < scale; px++) {
          data[((y + 4) * scale + py) * width + (x + 4) * scale + px] = 0;
        }
      }
    }
  }
  // Blank out rectangles of the symbol, then add salt and pepper.
  for (let patch = 0; patch < 6; patch++) {
    const left = Math.floor(next() * width);
    const top = Math.floor(next() * width);
    const tone = next() < 0.5 ? 0 : 255;
    for (let y = top; y < Math.min(width, top + width / 5); y++) {
      data.fill(
        tone,
        y * width + left,
        y * width + Math.min(width, left + width / 5)
      );
    }
  }
  for (let i = 0; i < data.length; i += 1 + Math.floor(next() * 40)) {
    data[i] = 255 - data[i];
  }
  return { data, width, height: width };
};

describe(`images that are a programmer mistake`, () => {
  const mistakes: readonly [string, () => GrayImage][] = [
    [`zero sized`, () => image(0, 0, 0)],
    [`a negative width`, () => image(100, -10, 10)],
    [`a fractional width`, () => image(105, 10.5, 10)],
    [`a NaN width`, () => image(100, Number.NaN, 10)],
    [`an infinite width`, () => image(10, Infinity, 10)],
    // This one used to run for minutes before anyone learned it was wrong.
    [`a size far larger than the data`, () => image(10, 100_000, 100_000)],
    [`less data than the size claims`, () => image(10, 640, 480)],
    [`RGBA where grey is expected`, () => image(40 * 40 * 4, 40, 40)],
    [`a detached buffer`, detached]
  ];

  describe.each(ENTRIES)(`%s`, (_entry, decode) => {
    it.each(mistakes)(
      `rejects %s up front instead of failing deep inside or returning a silent null`,
      (_mistake, make) => {
        expect(() => decode(make())).toThrow(/^handoku:/u);
      }
    );
  });

  it(`names RGBA in the message, because passing canvas pixels straight in is the likely mistake`, () => {
    expect(() => createQrDecoder().decode(image(400, 10, 10))).toThrow(
      /toGray/u
    );
  });

  it(`toGray rejects a buffer that is not RGBA of the stated size, which would otherwise read as black pixels`, () => {
    expect(() => toGray(new Uint8ClampedArray(100), 10, 10)).toThrow(
      /^handoku:/u
    );
    expect(() => toGray(new Uint8ClampedArray(400), -10, 10)).toThrow(
      /^handoku:/u
    );
  });

  it(`accepts a Node Buffer, which is what server-side image libraries hand over`, () => {
    const data = Buffer.alloc(100, 255) as unknown as Uint8ClampedArray;
    expect(
      createQrDecoder().decode({ data, width: 10, height: 10 })
    ).toBeNull();
  });

  it.each([Int8Array, Uint16Array, Float32Array])(
    `rejects a %o, whose elements are not the 0 to 255 every step assumes`,
    (Type) => {
      // WHY: an Int8Array is the right length and reads every pixel brighter than 127 as darker than black.
      const data = new Type(100) as unknown as Uint8ClampedArray;
      expect(() =>
        createQrDecoder().decode({ data, width: 10, height: 10 })
      ).toThrow(/^handoku: image data must be a Uint8ClampedArray/u);
    }
  );

  it(`accepts bytes from another realm, as a test runner or an iframe supplies`, () => {
    const data = runInNewContext(
      `new Uint8ClampedArray(100)`
    ) as Uint8ClampedArray;
    expect(
      createQrDecoder().decode({ data, width: 10, height: 10 })
    ).toBeNull();
  });

  it.each([createQrDecoder, createProgressiveScanner])(
    `%o rejects an unknown polarity when it is made, not at the first frame`,
    (create) => {
      const options = { polarity: `inverted` } as unknown as QrDecoderOptions;
      expect(() => create(options)).toThrow(/^handoku: polarity/u);
    }
  );

  it.each([
    [`createQrDecoder`, createQrDecoder],
    [`createProgressiveScanner`, createProgressiveScanner],
    [
      `createWorkerScanner`,
      (options: object) =>
        createWorkerScanner({ postMessage: () => {} }, options)
    ]
  ])(`%s says that retryBlurred was removed`, (_, create) => {
    // WHY: only the type checker would complain otherwise, and JavaScript has none. The option would be passed for years and do nothing.
    const options = { retryBlurred: true } as object;
    expect(() => create(options)).toThrow(
      /^handoku: the retryBlurred option was removed/u
    );
  });

  it(`createWorkerScanner says where the options it no longer takes belong`, () => {
    for (const name of [
      `initialBudgetMs`,
      `maxBudgetMs`,
      `growth`,
      `timeBudgetMs`,
      `polarity`
    ]) {
      expect(() =>
        createWorkerScanner({ postMessage: () => {} }, { [name]: 1 })
      ).toThrow(/^handoku: .* was removed\. .*serveDecoder/u);
    }
  });

  it(`rejects a NaN time budget, which would silently mean no limit at all`, () => {
    expect(() => createQrDecoder({ timeBudgetMs: Number.NaN })).toThrow(
      /^handoku:/u
    );
    expect(() => createLinearDecoder({ timeBudgetMs: -1 })).toThrow(
      /^handoku:/u
    );
    expect(() =>
      createMicroPdf417Decoder({ timeBudgetMs: Number.NaN })
    ).toThrow(/^handoku:/u);
    expect(() => createPostalDecoder({ timeBudgetMs: Number.NaN })).toThrow(
      /^handoku:/u
    );
  });
});

describe(`postal options that are a programmer mistake`, () => {
  it.each<[string, object]>([
    [`a format it does not read`, { formats: [`kix`] }],
    [`no formats, which would never find anything`, { formats: [] }],
    [`a string for the formats`, { formats: `usps_imb` }],
    [`a length that POSTNET does not have`, { postnet: { lengths: [5, 6] } }],
    [`a length of PLANET that only POSTNET has`, { planet: { lengths: [9] } }],
    [`no lengths`, { postnet: { lengths: [] } }],
    [`a number for the lengths`, { planet: { lengths: 11 } }],
    [`an unknown polarity`, { polarity: `dark` }]
  ])(
    `throws on %s, because it would fail to read and not say why`,
    (_, options) => {
      expect(() => createPostalDecoder(options)).toThrow(/^handoku:/u);
      expect(() => decodePostalBars(`FDA`, options)).toThrow(/^handoku:/u);
    }
  );

  it(`takes every format and length there is`, () => {
    expect(() =>
      createPostalDecoder({
        formats: [
          `usps_imb`,
          `postnet`,
          `planet`,
          `rm4scc`,
          `australia_post`,
          `japan_post`
        ],
        postnet: { lengths: [5, 9, 11] },
        planet: { lengths: [11, 13] }
      })
    ).not.toThrow();
  });
});

describe(`valid images that hold no symbol`, () => {
  // Decoding cost on inputs like these is tens of milliseconds; the bound is loose so a loaded CI runner does not fail it, and tight enough to catch a hang.
  const BOUND_MS = 4000;

  it(`returns null without throwing for random bytes at random small sizes`, () => {
    const next = random(1);
    for (let round = 0; round < 60; round++) {
      const width = 1 + Math.floor(next() * 96);
      const height = 1 + Math.floor(next() * 96);
      const data = new Uint8ClampedArray(width * height);
      const binary = round % 2 === 0;
      for (let i = 0; i < data.length; i++) {
        data[i] = binary ? (next() < 0.5 ? 0 : 255) : Math.floor(next() * 256);
      }
      for (const [, decode] of ENTRIES) {
        const started = performance.now();
        expect(decode({ data, width, height }) ?? null).toBeNull();
        expect(performance.now() - started).toBeLessThan(BOUND_MS);
      }
    }
  }, 120_000);

  it(`never throws on damaged symbols, which drive the geometry code with nonsense measurements`, () => {
    const next = random(2);
    for (let round = 0; round < 40; round++) {
      const input = corrupted(next);
      for (const [, decode] of ENTRIES) {
        const started = performance.now();
        expect(() => decode(input)).not.toThrow();
        expect(performance.now() - started).toBeLessThan(BOUND_MS);
      }
    }
  }, 120_000);

  it(`never throws on a one pixel wide or one pixel tall strip`, () => {
    for (const [width, height] of [
      [100_000, 1],
      [1, 100_000]
    ]) {
      for (const [, decode] of ENTRIES) {
        const started = performance.now();
        expect(decode(image(width * height, width, height))).toBeNull();
        expect(performance.now() - started).toBeLessThan(BOUND_MS);
      }
    }
  }, 60_000);

  it(`decodeMatrix never throws on random modules at every legal symbol size`, () => {
    const next = random(3);
    for (let version = 1; version <= 40; version++) {
      const size = 17 + version * 4;
      const bits = new Uint8Array(size * size);
      for (let i = 0; i < bits.length; i++) bits[i] = next() < 0.5 ? 0 : 1;
      expect(() =>
        decodeMatrix({ bits, width: size, height: size })
      ).not.toThrow();
    }
  });
});

describe(`a long-lived decoder`, () => {
  it(`does not keep every frame it has ever seen, which would exhaust a camera worker's memory`, async () => {
    setFlagsFromString(`--expose-gc`);
    const collect = runInNewContext(`gc`) as () => void;
    const decoder = createQrDecoder({ timeBudgetMs: 0 });

    // Three finder patterns and no data: unreadable, so every step that keeps something about the frame gets to.
    const frame = (): WeakRef<GrayImage> => {
      const width = 200;
      const data = new Uint8ClampedArray(width * width).fill(255);
      for (const [cx, cy] of [
        [40, 40],
        [160, 40],
        [40, 160]
      ]) {
        for (let y = -21; y < 21; y++) {
          for (let x = -21; x < 21; x++) {
            const ring = Math.max(Math.abs(x + 0.5), Math.abs(y + 0.5)) / 6;
            if (ring < 1.5 || (ring > 2.5 && ring < 3.5)) {
              data[(cy + y) * width + cx + x] = 0;
            }
          }
        }
      }
      const input = { data, width, height: width };
      decoder.decode(input);
      return new WeakRef(input);
    };

    const seen = frame();
    for (let i = 0; i < 20 && seen.deref() !== undefined; i++) {
      await setImmediate();
      collect();
    }

    expect(seen.deref()).toBeUndefined();
  }, 60_000);
});
