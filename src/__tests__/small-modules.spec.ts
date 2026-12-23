import { encodeQR } from "etiket/qr";
import { describe, expect, it } from "vite-plus/test";
import { enlarge } from "../binarize.js";
import { createQrDecoder } from "../qr/decoder.js";
import { render } from "./render.js";

/**
 * A symbol can be too small in frame to survive binarization, independently of being in focus, well lit, or squarely presented.
 *
 * Local binarization compares a pixel with the average of a fixed-size block. Once one block spans several modules it averages them into a single verdict, so what matters is a module's size relative to that block and not its size in pixels.
 */
describe(`symbols smaller than the binarizer's block`, () => {
  it(`reads a symbol whose modules are smaller than the threshold block`, () => {
    // WHY: this is simply a code held a little too far from the camera.
    const url = `https://example.com/link?user_code=TFKS`;

    expect(
      createQrDecoder({ timeBudgetMs: 0 }).decode(render(encodeQR(url), 2))
        ?.value
    ).toBe(url);
  });

  it(`enlarges without moving anything, so that corners found in the copy map back by scale alone`, () => {
    // WHY: interpolating from pixel corners instead of centres shifts the copy by half a pixel, which at this size is a quarter of a module.
    const enlarged = enlarge(
      { data: new Uint8ClampedArray([0, 200]), width: 2, height: 1 },
      2
    );

    expect(enlarged.width).toBe(4);
    expect(enlarged.height).toBe(2);
    expect([...enlarged.data]).toEqual([0, 50, 150, 200, 0, 50, 150, 200]);
  });
});
