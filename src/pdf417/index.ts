/**
 * PDF417: the wide stacked codes on driving licences, boarding passes and parcels.
 *
 * A separate entry point from `@saeris/handoku` for the reason `./linear` is one: most callers read one kind of symbol and should not ship the others.
 */

import { assertGrayImage, assertPdf417Options } from "../guard.js";
import type { GrayImage } from "../types.js";
import {
  createPdf417Decoder as createPipeline,
  type Pdf417Decoder,
  type Pdf417DecoderOptions,
  type Pdf417Symbol
} from "./decoder.js";

/** Create a PDF417 decoder. Pure and synchronous, like the QR one: it keeps nothing between frames, so one can be shared and reused freely. */
export const createPdf417Decoder = (
  options: Pdf417DecoderOptions = {}
): Pdf417Decoder => {
  assertPdf417Options(options);
  const pipeline = createPipeline(options);

  return {
    decode: (image: GrayImage): Pdf417Symbol | null => {
      assertGrayImage(image);
      return pipeline.decode(image);
    }
  };
};
export type {
  Pdf417Decoder,
  Pdf417DecoderOptions,
  Pdf417Symbol
} from "./decoder.js";
export { decodePdf417 } from "./decode-codewords.js";
export type { Pdf417DecodeResult } from "./decode-codewords.js";
export type {
  Pdf417Mode,
  Pdf417Payload,
  Pdf417Segment,
  Pdf417StructuredAppend
} from "../types.js";
