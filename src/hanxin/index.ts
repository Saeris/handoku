/**
 * Han Xin Code: a square symbol with a pattern at each corner, made in China for text in Chinese, of 23 to 189 modules along a side.
 *
 * A separate entry point from `@saeris/handoku` for the reason `./linear` is one: most callers read one kind of symbol and should not ship the others.
 */

import { assertGrayImage, assertHanXinOptions } from "../guard.js";
import type { GrayImage } from "../types.js";
import {
  createHanXinDecoder as createPipeline,
  type HanXinDecoder,
  type HanXinDecoderOptions,
  type HanXinSymbol
} from "./decoder.js";

/** Create a Han Xin decoder. Pure and synchronous, like the QR one: it keeps nothing between frames, so one can be shared and reused freely. */
export const createHanXinDecoder = (
  options: HanXinDecoderOptions = {}
): HanXinDecoder => {
  assertHanXinOptions(options);
  const pipeline = createPipeline(options);

  return {
    decode: (image: GrayImage): HanXinSymbol | null => {
      assertGrayImage(image);
      return pipeline.decode(image);
    }
  };
};
export type {
  HanXinDecoder,
  HanXinDecoderOptions,
  HanXinSymbol
} from "./decoder.js";
export { decodeHanXin } from "./decode-matrix.js";
export type { HanXinDecodeResult } from "./decode-matrix.js";
export type { HanXinLevel } from "./layout.js";
export type { UndeclaredCharset } from "./bitstream.js";
export type { HanXinMode, HanXinPayload, HanXinSegment } from "../types.js";
