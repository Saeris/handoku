import { encodeQR } from "etiket/qr";
import { describe, expect, it } from "vite-plus/test";
import { createQrDecoder } from "../qr/decoder.js";
import type { GrayImage } from "../types.js";
import { noise, photograph, scramble } from "./render.js";

const flat = (width: number, height: number): GrayImage => ({
  data: new Uint8ClampedArray(width * height).fill(200),
  width,
  height
});

/**
 * A camera sees far more frames without a symbol than with one, so what a decoder costs is mostly what it costs to find nothing.
 *
 * The bounds are several times what a desktop measures. They run on whatever hardware CI has, and are there to catch a collapse and not a slowdown.
 */
describe(`decoder cost`, () => {
  it(`abandons a frame with no finder candidates quickly`, () => {
    // WHY: guards the early exit. Without it every empty frame pays for the enlarged and faint-contrast views, to learn again that there is nothing in it.
    const start = performance.now();
    const result = createQrDecoder({ timeBudgetMs: 0 }).decode(flat(1280, 720));
    const elapsed = performance.now() - start;

    expect(result).toBeNull();
    expect(elapsed).toBeLessThan(1000);
  });

  it(`scales with pixel count rather than exploding`, () => {
    // WHY: a quadratic blow-up would pass the test above at 720p and still be unusable at 1080p.
    const decoder = createQrDecoder();

    const time = (image: GrayImage): number => {
      const start = performance.now();
      decoder.decode(image);
      return performance.now() - start;
    };

    // Warm up, so the first measurement does not carry JIT compilation.
    time(flat(320, 240));

    const small = time(flat(320, 240));
    const large = time(flat(640, 480));

    // Four times the pixels, allowed up to eight times the cost, with a floor for timer noise.
    expect(large).toBeLessThan(Math.max(50, small * 8));
  });

  it(
    `does not collapse on a frame of sensor grain`,
    { timeout: 20_000 },
    () => {
      // WHY: a camera in low light delivers this, and it is the worst a finder scan can get, since random pixels match a finder's proportions all over the frame. Comparing every match with every other is what makes it collapse.
      const width = 1280;
      const height = 720;
      const random = noise(1);
      const data = Uint8ClampedArray.from(
        { length: width * height },
        () => 128 + 127 * random()
      );

      const start = performance.now();
      createQrDecoder({ timeBudgetMs: 0 }).decode({ data, width, height });

      expect(performance.now() - start).toBeLessThan(10_000);
    }
  );

  it(
    `stops soon after its time budget, on the frames it could spend longest on`,
    { timeout: 60_000 },
    () => {
      // WHY: a viewfinder calls this between frames, so running over is a frozen preview. Checking the clock only between whole attempts is not enough: the time goes to a symbol that is nearly readable, and to grain, inside one attempt.
      const symbol = scramble(encodeQR(`HANDOKU`, { version: 3 }), noise(4));
      const width = 1920;
      const height = 1080;
      const random = noise(6);
      const unreadable = photograph(symbol, {
        width,
        height,
        corners: [
          { x: 864, y: 424 },
          { x: 1076, y: 439 },
          { x: 1046, y: 656 },
          { x: 844, y: 636 }
        ]
      });
      const grain = {
        ...unreadable,
        data: unreadable.data.map(() => 128 + 127 * random())
      };

      const budget = 120;
      const decoder = createQrDecoder({ timeBudgetMs: budget });
      for (const image of [unreadable, grain]) {
        // The first call compiles as it goes.
        decoder.decode(image);
        const start = performance.now();
        expect(decoder.decode(image)).toBeNull();
        const over = performance.now() - start - budget;
        // The documented overrun is one step, tens of milliseconds at this size on a desktop.
        expect(over).toBeLessThan(250);
      }
    }
  );
});
