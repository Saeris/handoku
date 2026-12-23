/**
 * The public QR decoder: the pipeline behind the entry-point checks.
 */

import { assertBudget, assertGrayImage } from "./guard.js";
import { createQrDecoder as createPipeline } from "./qr/decoder.js";
import type { QrDecoderOptions } from "./qr/decoder.js";
import type { DecodedSymbol, GrayImage, SymbolDecoder } from "./types.js";

/**
 * Create a QR decoder.
 *
 * The returned decoder is pure and synchronous: it holds no camera, no canvas, and no DOM reference, which is what lets the same instance run on a worker, a server, or in a test with no browser at all.
 */
export const createQrDecoder = (
  options: QrDecoderOptions = {}
): SymbolDecoder => {
  assertBudget(options.timeBudgetMs);
  const decoder = createPipeline(options);

  return {
    decode: (image: GrayImage): DecodedSymbol | null => {
      assertGrayImage(image);
      return decoder.decode(image);
    }
  };
};
