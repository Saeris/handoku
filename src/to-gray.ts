import { toGray as convert } from "./binarize.js";
import { assertPixels } from "./guard.js";
import type { GrayImage } from "./types.js";

/** Convert RGBA pixels, as `getImageData` returns them, to greyscale using perceptual luminance weights. */
export const toGray = (
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): GrayImage => {
  assertPixels(rgba, width, height, 4);
  return convert(rgba, width, height);
};
