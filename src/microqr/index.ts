/**
 * Micro QR: the small relative of QR with one finder pattern instead of three, on circuit boards, components and other parts with no room for more.
 *
 * A separate entry point from `@saeris/handoku` for the reason `./linear` is one: most callers read one kind of symbol and should not ship the others.
 */

import { assertGrayImage, assertMicroQrOptions } from "../guard.js";
import type { GrayImage } from "../types.js";
import {
  createMicroQrDecoder as createPipeline,
  type MicroQrDecoder,
  type MicroQrDecoderOptions,
  type MicroQrSymbol
} from "./decoder.js";

/** Create a Micro QR decoder. Pure and synchronous, like the QR one: it keeps nothing between frames, so one can be shared and reused freely. */
export const createMicroQrDecoder = (
  options: MicroQrDecoderOptions = {}
): MicroQrDecoder => {
  assertMicroQrOptions(options);
  const pipeline = createPipeline(options);

  return {
    decode: (image: GrayImage): MicroQrSymbol | null => {
      assertGrayImage(image);
      return pipeline.decode(image);
    }
  };
};
export type {
  MicroQrDecoder,
  MicroQrDecoderOptions,
  MicroQrSymbol
} from "./decoder.js";
export { decodeMicroQr } from "./decode-matrix.js";
export type { MicroQrDecodeResult } from "./decode-matrix.js";
export type { MicroQrLevel } from "./layout.js";
export type { MicroQrPayload, MicroQrVersion } from "../types.js";
