/**
 * QR scanning — pixels to text, with no dependencies.
 *
 * A companion to `etiket`, which encodes the symbols this reads. The two are
 * inverses, which is what let the whole matrix layer be proven by round trip
 * before a single pixel was involved.
 *
 * Scope is deliberately narrow: QR only, versions 1-40, every ISO/IEC 18004 data mode. No Micro QR or rMQR. There are no character-set tables, which are what make general-purpose decoders large: the platform's `TextDecoder` supplies them. Linear barcodes have their own entry point, `@saeris/handoku/linear`, to stay out of the way of those who only want QR.
 */

export { createQrDecoder } from "./qr/decoder.js";
export {
  createProgressiveScanner,
  createWorkerScanner
} from "./qr/progressive.js";
export type {
  ProgressiveOptions,
  ProgressiveScanner,
  WorkerScanner
} from "./qr/progressive.js";
export { serveDecoder } from "./worker.js";
export type { DecodeRequest, DecodeResponse } from "./worker.js";
export { withClearance } from "./qr/locate.js";
export type { QrDecoderOptions } from "./qr/decoder.js";

export {
  binarize,
  binarizeGlobal,
  blur,
  close,
  downscale,
  toGray
} from "./binarize.js";

export { decodeMatrix } from "./qr/decode-matrix.js";
export type { MatrixDecodeResult } from "./qr/decode-matrix.js";

export { createGpuScorer, hasWebGpu } from "./gpu.js";
export type { GpuScorer } from "./gpu.js";

export { canTransitionScan, isScanSettled, scanTransition } from "./machine.js";
export type { ScanEvent, ScanFailure, ScanState } from "./machine.js";

export type {
  BitMatrix,
  DecodedSymbol,
  GrayImage,
  Point,
  QrFnc1,
  QrMode,
  QrPayload,
  QrSegment,
  QrStructuredAppend,
  SymbolDecoder
} from "./types.js";
