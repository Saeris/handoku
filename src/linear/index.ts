/**
 * Linear barcodes — the EAN/UPC family.
 *
 * A separate entry point from `@saeris/handoku` because most callers want one
 * or the other: a sign-in screen reads QR and never a product label, while a
 * shopping app reads labels and never a QR. Splitting them means neither pays
 * for the other's tables.
 */

import { assertBudget, assertGrayImage } from "../guard.js";
import type { DecodedSymbol, GrayImage, SymbolDecoder } from "../types.js";
import {
  createLinearDecoder as createPipeline,
  type LinearDecoderOptions
} from "./decoder.js";

/** Create a decoder for the EAN/UPC family. Stateless: one instance can decode any number of frames. */
export const createLinearDecoder = (
  options: LinearDecoderOptions = {}
): SymbolDecoder => {
  assertBudget(options.timeBudgetMs);
  const pipeline = createPipeline(options);

  return {
    decode: (image: GrayImage): DecodedSymbol | null => {
      assertGrayImage(image);
      return pipeline.decode(image);
    }
  };
};
export type { LinearDecoderOptions } from "./decoder.js";
export { decodeRow, runsInRow } from "./scanline.js";
export type { LinearMatch } from "./scanline.js";
export { checkDigit, isValid } from "./patterns.js";
export { describeGtin } from "./gtin.js";
export type { GtinPrefix } from "./gtin.js";
