/**
 * Codewords to text, for PDF417.
 *
 * The counterpart of `qr/decode-matrix.ts`, and pure in the same way: given the codewords of a symbol it produces what was encoded, with no pixels involved, which is what lets it be tested against encoders. It takes codewords and not modules, because what a bar and its neighbours stand for is settled one codeword at a time and long before there is a whole symbol.
 */

import { certainty, repairBlock } from "../qr/reed-solomon.js";
import type { Pdf417Payload } from "../types.js";
import { CODEWORDS, PDF417_FIELD } from "./field.js";
import { readMessage } from "./message.js";

/** How many check codewords a level has: from 2 to 512. */
export const checksOf = (level: number): number => 2 ** (level + 1);

/**
 * Certainty, in bits, that no symbol is accepted without: random codewords would pass once in 260,000 tries.
 *
 * A codeword that is known to be missing uses up one check codeword, so where some are, this keeps the last two. An error uses up less than the two it takes to repair, because it could not have been just anywhere, so a short symbol can spend all of them on errors from level 2 up. Level 0 has only two, so such a symbol is read only if every codeword of it was, and none had to be corrected.
 */
const MIN_CERTAINTY = 18;

/** What codewords decode to. */
export interface Pdf417DecodeResult extends Pdf417Payload {
  /** From 0 to 8. Each level has twice the check codewords of the one before, from 2 to 512. */
  readonly errorCorrectionLevel: number;
  /** The ISO/IEC 15424 symbology identifier, which is `]L2`. The one for symbols with an ECI is not used, because it announces that the text has the ECI escaped into it, and this has it decoded. The segments say what was declared. */
  readonly symbologyIdentifier: string;
}

const never = (): boolean => false;

/** The same as {@link decodePdf417}, for a symbol that may have been read in many ways: what a repair has to leave over is then more by `cost`, in bits. */
export const decodeCodewords = (
  codewords: ArrayLike<number>,
  errorCorrectionLevel: number,
  expired: () => boolean,
  cost: number
): Pdf417DecodeResult | null => {
  const { length } = codewords;
  if (!Number.isInteger(errorCorrectionLevel) || errorCorrectionLevel < 0) {
    return null;
  }
  const checks = checksOf(errorCorrectionLevel);
  const dataLength = length - checks;
  // This rules out a level over the highest as well, which would have more check codewords than a symbol has room for.
  if (dataLength < 1 || length >= CODEWORDS) return null;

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
  if (bits < MIN_CERTAINTY + cost || block[0] !== dataLength) return null;

  const payload = readMessage(block, 1, dataLength);
  return (
    payload && {
      ...payload,
      errorCorrectionLevel,
      symbologyIdentifier: `]L2`
    }
  );
};

/**
 * Decode the codewords of a symbol into what it says.
 *
 * `codewords` are all of them, row by row and without the row indicators: the length, the data, and the check codewords. Put -1 for one that could not be read. Whatever else is not a whole number from 0 to 928 counts as that too. Knowing where the gaps are lets a symbol repair up to twice as many of them, short of the two check codewords that are kept to vouch for the result.
 *
 * The first codeword says how many are not check codewords, and so does the level, and the two have to agree. A level that was misread shows itself there. If it is lower than the true one, nothing else would: what satisfies all the check codewords satisfies the first few of them as well, and the rest would come out as text.
 *
 * Returns `null` for anything unreadable, for symbols that hold settings for a scanner instead of text, and for the ones that are printed along with a linear GS1 barcode. It does so too when `expired` turns true on the way.
 */
export const decodePdf417 = (
  codewords: ArrayLike<number>,
  errorCorrectionLevel: number,
  expired: () => boolean = never
): Pdf417DecodeResult | null =>
  decodeCodewords(codewords, errorCorrectionLevel, expired, 0);
