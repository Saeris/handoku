/**
 * MicroPDF417: the small stacked codes on labels that a linear barcode has no room for.
 *
 * A separate entry point from `@saeris/handoku` for the reason `./linear` is one: most callers read one kind of symbol and should not ship the others.
 */

import { assertGrayImage, assertMicroPdf417Options } from "../guard.js";
import type { GrayImage } from "../types.js";
import {
  createMicroPdf417Decoder as createPipeline,
  type MicroPdf417Decoder,
  type MicroPdf417DecoderOptions,
  type MicroPdf417Symbol
} from "./decoder.js";

/** Create a MicroPDF417 decoder. Pure and synchronous, like the QR one: it keeps nothing between frames, so one can be shared and reused freely. */
export const createMicroPdf417Decoder = (
  options: MicroPdf417DecoderOptions = {}
): MicroPdf417Decoder => {
  assertMicroPdf417Options(options);
  const pipeline = createPipeline(options);

  return {
    decode: (image: GrayImage): MicroPdf417Symbol | null => {
      assertGrayImage(image);
      return pipeline.decode(image);
    }
  };
};

export type {
  MicroPdf417Decoder,
  MicroPdf417DecoderOptions,
  MicroPdf417Symbol
} from "./decoder.js";
export { decodeMicroPdf417 } from "./decode-codewords.js";
export type { MicroPdf417DecodeResult } from "./decode-codewords.js";
export type {
  MicroPdf417Payload,
  Pdf417Mode,
  Pdf417Segment,
  Pdf417StructuredAppend
} from "../types.js";
