/**
 * Linear barcodes: what is printed on products, parcels, cartons and asset tags.
 *
 * A separate entry point from `@saeris/handoku` because most callers want one or the other: a sign-in screen reads QR and never a product label, while a shopping app reads labels and never a QR. Splitting them means neither pays for the other's tables.
 *
 * The same reasoning goes one level down. `createLinearDecoder` takes format names and brings every symbology with it; `composeLinearDecoder` takes the symbologies themselves, so a bundler can leave out the ones that are never imported.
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
export { composeLinearDecoder } from "./compose.js";
export type { ComposeOptions, SweepOptions } from "./compose.js";
export { codabar } from "./symbologies/codabar.js";
export type { CodabarOptions } from "./symbologies/codabar.js";
export { code11 } from "./symbologies/code-11.js";
export type { Code11Options } from "./symbologies/code-11.js";
export { code128 } from "./symbologies/code-128.js";
export { code39 } from "./symbologies/code-39.js";
export type { Code39Format, Code39Options } from "./symbologies/code-39.js";
export { code93 } from "./symbologies/code-93.js";
export { databar } from "./symbologies/databar.js";
export { databarExpanded } from "./symbologies/databar-expanded.js";
export { databarLimited } from "./symbologies/databar-limited.js";
export { dxFilmEdge } from "./symbologies/dx-film-edge.js";
export type { DxFilmEdgeOptions } from "./symbologies/dx-film-edge.js";
export { eanUpc } from "./symbologies/ean-upc.js";
export type { EanUpcFormat, EanUpcOptions } from "./symbologies/ean-upc.js";
export { itf } from "./symbologies/itf.js";
export type { ItfOptions } from "./symbologies/itf.js";
export { msi } from "./symbologies/msi.js";
export type { MsiCheck, MsiOptions } from "./symbologies/msi.js";
export { telepen } from "./symbologies/telepen.js";
export type { TelepenOptions } from "./symbologies/telepen.js";
export type {
  PixelLine,
  ScanRow,
  Symbology,
  SymbologyMatch
} from "./symbology.js";
export { decodeRow, runsInRow } from "./scanline.js";
export type { LinearMatch } from "./scanline.js";
export { checkDigit, isValid } from "./patterns.js";
export { describeGtin } from "./gtin.js";
export type { GtinPrefix } from "./gtin.js";
