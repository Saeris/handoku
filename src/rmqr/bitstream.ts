/**
 * Reading the data bits of an rMQR symbol.
 *
 * The segments are packed as QR packs them, ECI and FNC1 included. What differs is what stands in front: a mode takes three bits, and there is no Structured Append and no Hanzi. How long a count is depends on the size of the symbol.
 */

import {
  MODE,
  readBitstream,
  type BitstreamResult,
  type HeaderSizes
} from "../qr/bitstream.js";
import { blocksOf, formatOf, type Format } from "./layout.js";

/** What each mode indicator stands for, in order. */
const MODES = [
  MODE.terminator,
  MODE.numeric,
  MODE.alphanumeric,
  MODE.byte,
  MODE.kanji,
  MODE.fnc1First,
  MODE.fnc1Second,
  MODE.eci
] as const;
const MODE_BITS = 3;

/** Characters that so many bits hold, by mode. */
const FITTING: Readonly<Record<number, (bits: number) => number>> = {
  // Two digits over take 7 bits, and one takes 4.
  [MODE.numeric]: (bits) =>
    3 * Math.trunc(bits / 10) + [0, 0, 0, 0, 1, 1, 1, 2, 2, 2][bits % 10],
  [MODE.alphanumeric]: (bits) =>
    2 * Math.trunc(bits / 11) + (bits % 11 >= 6 ? 1 : 0),
  [MODE.byte]: (bits) => Math.trunc(bits / 8),
  [MODE.kanji]: (bits) => Math.trunc(bits / 13)
};

/**
 * Bits of a character count: as many as it takes to count what fits in a symbol of this size at the lower level of error correction.
 *
 * That gives every one of the 128 entries of the table that encoders have for it.
 */
export const countBitsOf = ({ index }: Format, mode: number): number => {
  // The first half of the formats are the lower level.
  const { data } = blocksOf(formatOf(index % 32));
  const bits = 8 * data.reduce((sum, words) => sum + words) - MODE_BITS;
  let width = 1;
  while (2 ** width <= FITTING[mode](bits - width)) width++;
  return width;
};

/**
 * Decode the data bits of a symbol of this format.
 *
 * Returns `null` for anything malformed, as QR's `readBitstream` does.
 */
export const readRmqrBitstream = (
  bits: Uint8Array,
  format: Format
): BitstreamResult | null => {
  const headers: HeaderSizes = {
    modeBits: MODE_BITS,
    modes: MODES,
    countBits: (mode) => countBitsOf(format, mode)
  };
  return readBitstream(bits, 0, headers);
};
