/**
 * Postal barcodes: the rows of tall and short bars on letters, which say where they go.
 *
 * A separate entry point from `@saeris/handoku` for the reason `./linear` is one: most callers read one kind of symbol and should not ship the others.
 */

import { assertGrayImage, assertPostalOptions } from "../guard.js";
import type { GrayImage } from "../types.js";
import {
  createPostalDecoder as createPipeline,
  type PostalDecoder,
  type PostalDecoderOptions,
  type PostalSymbol
} from "./decoder.js";
import { PLANET_LENGTHS, POSTNET_LENGTHS } from "./postnet.js";

/** Create a decoder for postal barcodes. Pure and synchronous, like the QR one: it keeps nothing between frames, so one can be shared and reused freely. */
export const createPostalDecoder = (
  options: PostalDecoderOptions = {}
): PostalDecoder => {
  assertPostalOptions(options, {
    postnet: POSTNET_LENGTHS,
    planet: PLANET_LENGTHS
  });
  const pipeline = createPipeline(options);

  return {
    decode: (image: GrayImage): PostalSymbol | null => {
      assertGrayImage(image);
      return pipeline.decode(image);
    }
  };
};

export type {
  PostalDecoder,
  PostalDecoderOptions,
  PostalSymbol
} from "./decoder.js";
export { decodePostalBars } from "./decode-bars.js";
export type {
  PostalDecodeResult,
  PostalFormat,
  PostalReadingOptions
} from "./decode-bars.js";
export type { AustraliaPostCustomerInformation } from "./australia-post.js";
