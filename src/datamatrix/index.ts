/**
 * Data Matrix: the small square codes on electronics, medicines, machined parts and postage.
 *
 * A separate entry point from `@saeris/handoku` for the reason `./linear` is one: most callers read one kind of symbol and should not ship the others.
 */

import { assertDataMatrixOptions, assertGrayImage } from "../guard.js";
import type { GrayImage } from "../types.js";
import {
  createDataMatrixDecoder as createPipeline,
  type DataMatrixDecoder,
  type DataMatrixDecoderOptions,
  type DataMatrixSymbol
} from "./decoder.js";
import { DATA_MATRIX_SIZES } from "./sizes.js";

/** Create a Data Matrix decoder. Pure and synchronous, like the QR one: it keeps nothing between frames, so one can be shared and reused freely. */
export const createDataMatrixDecoder = (
  options: DataMatrixDecoderOptions = {}
): DataMatrixDecoder => {
  assertDataMatrixOptions(options, DATA_MATRIX_SIZES);
  const pipeline = createPipeline(options);

  return {
    decode: (image: GrayImage): DataMatrixSymbol | null => {
      assertGrayImage(image);
      return pipeline.decode(image);
    }
  };
};
export type {
  DataMatrixDecoder,
  DataMatrixDecoderOptions,
  DataMatrixSymbol
} from "./decoder.js";
export { decodeDataMatrix } from "./decode-matrix.js";
export type { DataMatrixDecodeResult } from "./decode-matrix.js";
export { DATA_MATRIX_SIZES } from "./sizes.js";
export type { DataMatrixSize } from "./sizes.js";
export type {
  DataMatrixMode,
  DataMatrixPayload,
  DataMatrixSegment,
  DataMatrixStructuredAppend
} from "../types.js";
