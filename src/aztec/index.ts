/**
 * Aztec: the square codes with a bullseye in the middle, on train, plane and event tickets.
 *
 * A separate entry point from `@saeris/handoku` for the reason `./linear` is one: most callers read one kind of symbol and should not ship the others.
 */

import { assertAztecOptions, assertGrayImage } from "../guard.js";
import type { GrayImage } from "../types.js";
import {
  createAztecDecoder as createPipeline,
  type AztecDecoder,
  type AztecDecoderOptions,
  type AztecSymbol
} from "./decoder.js";

/** Create an Aztec decoder. Pure and synchronous, like the QR one: it keeps nothing between frames, so one can be shared and reused freely. */
export const createAztecDecoder = (
  options: AztecDecoderOptions = {}
): AztecDecoder => {
  assertAztecOptions(options);
  const pipeline = createPipeline(options);

  return {
    decode: (image: GrayImage): AztecSymbol | null => {
      assertGrayImage(image);
      return pipeline.decode(image);
    }
  };
};
export type {
  AztecDecoder,
  AztecDecoderOptions,
  AztecSymbol
} from "./decoder.js";
export { decodeAztec } from "./decode-matrix.js";
export type { AztecDecodeResult } from "./decode-matrix.js";
export type {
  AztecKind,
  AztecMode,
  AztecPayload,
  AztecSegment,
  AztecStructuredAppend
} from "../types.js";
