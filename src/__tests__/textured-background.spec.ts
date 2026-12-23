import { encodeQR } from "etiket/qr";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { binarize, downscale } from "../binarize.js";
import { createQrDecoder } from "../qr/decoder.js";
import { searchFinders } from "../qr/finders.js";
import type { GrayImage } from "../types.js";
import { noise, render } from "./render.js";

const TEXT = `RID-0000|HANDOKU`;
const WIDTH = 1600;
const HEIGHT = 2000;
const CARD = { x: 400, y: 700 };
const MODULE = 3;

/** Dark cloth: threads of several widths, uneven enough that rows and columns through them often look like a finder's. */
const cloth = (): GrayImage => {
  const random = noise(11);
  const data = new Uint8ClampedArray(WIDTH * HEIGHT).fill(70);
  for (const thread of [2, 4, 8]) {
    const across = Math.ceil(WIDTH / thread);
    const shades = Float64Array.from(
      { length: across * Math.ceil(HEIGHT / thread) },
      () => 30 * random()
    );
    for (let y = 0; y < HEIGHT; y++) {
      const row = Math.trunc(y / thread) * across;
      for (let x = 0; x < WIDTH; x++) {
        data[y * WIDTH + x] += shades[row + Math.trunc(x / thread)];
      }
    }
  }
  return { data, width: WIDTH, height: HEIGHT };
};

/** Lay a printed card on an image. */
const lay = (on: GrayImage, card: GrayImage, x: number, y: number) => {
  const data = on.data.slice();
  for (let row = 0; row < card.height; row++) {
    const from = row * card.width;
    data.set(
      card.data.subarray(from, from + card.width),
      (y + row) * on.width + x
    );
  }
  return { ...on, data };
};

/**
 * A card on cloth, wood or gravel is the ordinary way to photograph a symbol, and the texture round it looks like a finder thousands of times over.
 *
 * Neither the reading nor its cost may depend on how much of that there is, because the symbol itself is as sharp as on a blank wall.
 */
describe(`a sharp symbol on a textured background`, () => {
  const card = render(encodeQR(TEXT, { version: 7 }), MODULE, {
    dark: 40,
    light: 210
  });
  const photo = lay(cloth(), card, CARD.x, CARD.y);
  const half = binarize(downscale(photo, 2));

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it(`is read, however many places in the texture resemble a finder`, () => {
    // WHY: a frame with thousands of matches was once taken for sensor grain and thrown away whole, symbol and all.
    const symbol = createQrDecoder({ timeBudgetMs: 0 }).decode(photo);
    expect(symbol?.value).toBe(TEXT);
  });

  it(`has its three finders ranked above everything in the texture`, () => {
    const inCard = searchFinders(half)
      .clearest.slice(0, 3)
      .filter(
        ({ x, y }) =>
          2 * x > CARD.x &&
          2 * x < CARD.x + card.width &&
          2 * y > CARD.y &&
          2 * y < CARD.y + card.height
      );
    expect(inCard).toHaveLength(3);
  });

  it(`is read before the fainter matches are examined, which would use up a camera frame's budget`, () => {
    // WHY: the clock is looked at once for each place examined, and this texture has some 12,000. It stands still here, so the decoder looks as often as it does with time to spare, on any machine.
    let looks = 0;
    vi.spyOn(performance, `now`).mockImplementation(() => {
      looks++;
      return 0;
    });
    const symbol = createQrDecoder({ timeBudgetMs: 120 }).decode(photo);

    expect(symbol?.value).toBe(TEXT);
    expect(looks).toBeLessThan(6000);
  });
});
