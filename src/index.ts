/**
 * QR scanning — pixels to text, with no dependencies.
 *
 * A companion to `etiket`, which encodes the symbols this reads. The two are
 * inverses, which is what let the whole matrix layer be proven by round trip
 * before a single pixel was involved.
 *
 * Scope is deliberately narrow: QR only here, versions 1-40, every ISO/IEC 18004 data mode. There are no character-set tables, which are what make general-purpose decoders large: the platform's `TextDecoder` supplies them. Micro QR, rMQR, Data Matrix, Aztec, MaxiCode, PDF417, MicroPDF417, Han Xin, postal and linear barcodes have entry points of their own, `@saeris/handoku/microqr`, `@saeris/handoku/rmqr`, `@saeris/handoku/datamatrix`, `@saeris/handoku/aztec`, `@saeris/handoku/maxicode`, `@saeris/handoku/pdf417`, `@saeris/handoku/micropdf417`, `@saeris/handoku/hanxin`, `@saeris/handoku/postal` and `@saeris/handoku/linear`, to stay out of the way of those who only want QR.
 */

export { createQrDecoder } from "./qr-decoder.js";
export { toGray } from "./to-gray.js";
export {
  createProgressiveScanner,
  createWorkerScanner
} from "./qr/progressive.js";
export type {
  ProgressiveOptions,
  ProgressiveScanner,
  WorkerScanner,
  WorkerScannerOptions
} from "./qr/progressive.js";
export { serveDecoder } from "./worker.js";
export type { DecodeRequest, DecodeResponse } from "./worker.js";
export type { QrDecoderOptions } from "./qr/decoder.js";

export {
  binarize,
  binarizeGlobal,
  blur,
  close,
  downscale
} from "./binarize.js";

export { decodeMatrix } from "./qr/decode-matrix.js";
export type { MatrixDecodeResult } from "./qr/decode-matrix.js";

export { canTransitionScan, isScanSettled, scanTransition } from "./machine.js";
export type { ScanEvent, ScanFailure, ScanState } from "./machine.js";

export type {
  AztecMode,
  AztecSegment,
  AztecStructuredAppend,
  BarcodeFormat,
  BitMatrix,
  DataMatrixMode,
  DataMatrixSegment,
  DataMatrixStructuredAppend,
  DecodedSymbol,
  GrayImage,
  MaxiCodeCarrier,
  MaxiCodeSegment,
  MaxiCodeSegmentMode,
  MaxiCodeStructuredAppend,
  Pdf417Mode,
  Pdf417Segment,
  Pdf417StructuredAppend,
  Point,
  QrDecoder,
  QrFnc1,
  QrMode,
  QrPayload,
  QrSegment,
  QrStructuredAppend,
  QrSymbol,
  SymbolDecoder
} from "./types.js";
