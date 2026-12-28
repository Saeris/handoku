/**
 * Reading the data bits of a Micro QR symbol.
 *
 * The segments are packed as QR packs them. What differs is what stands in front: the larger the symbol, the more modes it has and the longer it takes to say how many characters follow. There is no ECI, FNC1 or Structured Append.
 */

import {
  BitReader,
  readSegment,
  readSegments,
  type RawSegment
} from "../qr/bitstream.js";
import type { MicroQrPayload } from "../types.js";

/** In the order of their mode indicators. */
const MODES = [`numeric`, `alphanumeric`, `byte`, `kanji`] as const;

/** What the length of a count falls short of that of digits by, in the same order. */
const SHORTER = [0, 1, 1, 2] as const;

/**
 * Decode the data bits of a symbol. `number` is the digit in the name of its version.
 *
 * Returns `null` for anything malformed, as QR's `readBitstream` does.
 */
export const readMicroBitstream = (
  bits: Uint8Array,
  number: number
): MicroQrPayload | null => {
  const reader = new BitReader(bits);
  const segments: RawSegment[] = [];
  const modeBits = number - 1;
  const digitCountBits = number + 2;

  while (reader.remaining > 0) {
    // What is left after a message that nearly fills the symbol is as much of the terminator as fits, which is all zeros.
    if (reader.remaining < modeBits + digitCountBits) {
      if (reader.read(reader.remaining) === 0) break;
      return null;
    }
    const mode = reader.read(modeBits) ?? 0;
    if (mode >= MODES.length) return null;
    const count = reader.read(digitCountBits - SHORTER[mode]) ?? 0;
    if (count === 0) {
      // No digits is how the terminator reads. No characters of another kind is nothing an encoder writes.
      if (mode === 0) break;
      return null;
    }
    const bytes = readSegment(reader, MODES[mode], count, false);
    if (bytes === null) return null;
    segments.push({ mode: MODES[mode], bytes, eci: undefined });
  }

  return readSegments({ segments });
};
