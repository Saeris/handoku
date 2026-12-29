/**
 * rMQR, or Rectangular Micro QR: a strip of 7 to 17 rows with one finder pattern, on tubes, cables, the edges of boards and other places that are long and narrow.
 *
 * A separate entry point from `@saeris/handoku` for the reason `./linear` is one: most callers read one kind of symbol and should not ship the others.
 */

import { assertGrayImage, assertRmqrOptions } from "../guard.js";
import type { GrayImage } from "../types.js";
import {
  createRmqrDecoder as createPipeline,
  type RmqrDecoder,
  type RmqrDecoderOptions,
  type RmqrSymbol
} from "./decoder.js";

/** Create an rMQR decoder. Pure and synchronous, like the QR one: it keeps nothing between frames, so one can be shared and reused freely. */
export const createRmqrDecoder = (
  options: RmqrDecoderOptions = {}
): RmqrDecoder => {
  assertRmqrOptions(options);
  const pipeline = createPipeline(options);

  return {
    decode: (image: GrayImage): RmqrSymbol | null => {
      assertGrayImage(image);
      return pipeline.decode(image);
    }
  };
};
export type { RmqrDecoder, RmqrDecoderOptions, RmqrSymbol } from "./decoder.js";
export { decodeRmqr } from "./decode-matrix.js";
export type { RmqrDecodeResult } from "./decode-matrix.js";
export type { RmqrLevel } from "./layout.js";
export type { RmqrPayload, RmqrVersion } from "../types.js";
