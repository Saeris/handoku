/**
 * MaxiCode: the square of hexagons with three rings in the middle, on parcels.
 *
 * A separate entry point from `@saeris/handoku` for the reason `./linear` is one: most callers read one kind of symbol and should not ship the others.
 */

import { assertGrayImage, assertMaxiCodeOptions } from "../guard.js";
import type { GrayImage } from "../types.js";
import {
  createMaxiCodeDecoder as createPipeline,
  type MaxiCodeDecoder,
  type MaxiCodeDecoderOptions,
  type MaxiCodeSymbol
} from "./decoder.js";

/** Create a MaxiCode decoder. Pure and synchronous, like the QR one: it keeps nothing between frames, so one can be shared and reused freely. */
export const createMaxiCodeDecoder = (
  options: MaxiCodeDecoderOptions = {}
): MaxiCodeDecoder => {
  assertMaxiCodeOptions(options);
  const pipeline = createPipeline(options);

  return {
    decode: (image: GrayImage): MaxiCodeSymbol | null => {
      assertGrayImage(image);
      return pipeline.decode(image);
    }
  };
};

export type {
  MaxiCodeDecoder,
  MaxiCodeDecoderOptions,
  MaxiCodeSymbol
} from "./decoder.js";
export { decodeMaxiCode } from "./decode-matrix.js";
export type { MaxiCodeDecodeResult, MaxiCodeMode } from "./decode-matrix.js";
export type {
  MaxiCodeCarrier,
  MaxiCodePayload,
  MaxiCodeSegment,
  MaxiCodeSegmentMode,
  MaxiCodeStructuredAppend
} from "../types.js";
