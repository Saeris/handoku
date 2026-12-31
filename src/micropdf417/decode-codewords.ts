/**
 * Codewords to text, for MicroPDF417.
 *
 * The counterpart of `pdf417/decode-codewords.ts`. A symbol does not say how many codewords it has or how many of them check the others. Both follow from its size, so a size that is wrong is found out by error correction alone.
 */

import { CODEWORDS, PDF417_FIELD } from "../pdf417/field.js";
import { certainty, repairBlock } from "../qr/reed-solomon.js";
import type { MicroPdf417Payload } from "../types.js";
import { readMicroMessage } from "./message.js";
import { type Size, sizeOf } from "./sizes.js";

/** Certainty, in bits, that no symbol is accepted without: random codewords would pass once in 260,000 tries. All sizes have at least 69 bits of check codewords, and as many errors as those can repair leave more than this in each of them. What it costs is the last two when it is known which codewords are missing. */
const MIN_CERTAINTY = 18;

/** What codewords decode to. */
export interface MicroPdf417DecodeResult extends MicroPdf417Payload {
  /** The ISO/IEC 15424 symbology identifier: `]L3` for a symbol that stands in for a GS1-128 barcode, `]L4` for a Code 128 with FNC1 in the second position, `]L5` for any other Code 128, and `]L2` for all else. */
  readonly symbologyIdentifier: string;
}

const never = (): boolean => false;

/** The same as {@link decodeMicroPdf417}, for a symbol whose size is known and that may have been read in many ways: what a repair has to leave over is then more by `cost`, in bits. */
export const decodeSized = (
  codewords: ArrayLike<number>,
  { columns, rows, checks }: Size,
  expired: () => boolean,
  cost: number
): MicroPdf417DecodeResult | null => {
  const length = columns * rows;
  const block = new Uint16Array(length);
  const erasures: number[] = [];
  for (let i = 0; i < length; i++) {
    const codeword = codewords[i];
    const isKnown =
      Number.isInteger(codeword) && codeword >= 0 && codeword < CODEWORDS;
    if (isKnown) block[i] = codeword;
    else erasures.push(i);
  }
  const errors = repairBlock(block, checks, erasures, 0, PDF417_FIELD, expired);
  if (errors < 0) return null;
  const bits = certainty(length, checks, erasures.length, errors, PDF417_FIELD);
  if (bits < MIN_CERTAINTY + cost) return null;

  const message = readMicroMessage(block, length - checks);
  return (
    message && {
      ...message.payload,
      symbologyIdentifier: `]L${message.variant}`
    }
  );
};

/**
 * Decode the codewords of a symbol into what it says.
 *
 * `codewords` are all of them, row by row and without the row address patterns: the data and then the check codewords. Put -1 for one that could not be read. Whatever else is not a whole number from 0 to 928 counts as that too. Knowing where the gaps are lets a symbol repair up to twice as many of them, short of the two check codewords that are kept to vouch for the result. `columns` is how many there are to a row, from 1 to 4, which with their number gives the size.
 *
 * Returns `null` for anything unreadable, for a number of codewords that no size has, and for the symbols that this does not read: ones that hold settings for a scanner, ones that belong to a GS1 Composite, and ones that imply an application identifier. It does so too when `expired` turns true on the way.
 */
export const decodeMicroPdf417 = (
  codewords: ArrayLike<number>,
  columns: number,
  expired: () => boolean = never
): MicroPdf417DecodeResult | null => {
  const size = sizeOf(codewords.length, columns);
  return size ? decodeSized(codewords, size, expired, 0) : null;
};
