/**
 * Codewords to text, for MicroPDF417.
 *
 * The counterpart of `pdf417/decode-codewords.ts`. A symbol does not say how many codewords it has or how many of them check the others. Both follow from its size, so a size that is wrong is found out by error correction alone.
 */

import { CODEWORDS, PDF417_FIELD } from "../pdf417/field.js";
import { certainty, repairBlock, syndromesOf } from "../qr/reed-solomon.js";
import type { MicroPdf417Payload } from "../types.js";
import { readMicroMessage } from "./message.js";
import { SIZES, type Size, sizeOf } from "./sizes.js";

/** Certainty, in bits, that no symbol is accepted without: random codewords would pass once in 260,000 tries. All sizes have at least 69 bits of check codewords, and as many errors as those can repair leave more than this in each of them. What it costs is the last two when it is known which codewords are missing. */
const MIN_CERTAINTY = 18;

/** What codewords decode to. */
export interface MicroPdf417DecodeResult extends MicroPdf417Payload {
  /** The ISO/IEC 15424 symbology identifier: `]L3` for a symbol that stands in for a GS1-128 barcode, `]L4` for a Code 128 with FNC1 in the second position, `]L5` for any other Code 128, and `]L2` for all else. */
  readonly symbologyIdentifier: string;
}

const never = (): boolean => false;

/** Repair the codewords of a symbol. Returns `null` if that leaves less than {@link MIN_CERTAINTY} and `cost` more, in bits. */
const repaired = (
  codewords: ArrayLike<number>,
  { columns, rows, checks }: Size,
  expired: () => boolean,
  cost: number
): Uint16Array | null => {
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
  return bits < MIN_CERTAINTY + cost ? null : block;
};

/** What the codewords of a symbol say once they are repaired. */
const resultOf = (
  block: Uint16Array,
  { checks }: Size
): MicroPdf417DecodeResult | null => {
  const message = readMicroMessage(block, block.length - checks);
  return (
    message && {
      ...message.payload,
      symbologyIdentifier: `]L${message.variant}`
    }
  );
};

/** The same as {@link decodeMicroPdf417}, for a symbol whose size is known from its address patterns and that may have been read in many ways: what a repair has to leave over is then more by `cost`, in bits. */
export const decodeSized = (
  codewords: ArrayLike<number>,
  size: Size,
  expired: () => boolean,
  cost: number
): MicroPdf417DecodeResult | null => {
  const block = repaired(codewords, size, expired, cost);
  return block && resultOf(block, size);
};

/** Whether codewords satisfy all the checks that a size has. */
export const isSoundIn = (block: Uint16Array, { checks }: Size): boolean =>
  syndromesOf(block, checks, PDF417_FIELD) === null;

/**
 * Whether codewords are those of a smaller symbol, handed over with places before or after them that nobody has read.
 *
 * A sound symbol is still sound with zeros on either side of it, so it satisfies the checks of a larger size too if that has no more of them, and once in 929 times if it has one more. A repair then fills those places with zeros, and what checks the smaller symbol comes out as text. `codewords` are as they were handed over, `block` is what they were repaired to, and `sizes` are all that there are.
 */
export const isPadded = (
  codewords: ArrayLike<number>,
  block: Uint16Array,
  sizes: readonly Size[]
): boolean => {
  const first = block.findIndex((codeword) => codeword !== 0);
  const last = block.findLastIndex((codeword) => codeword !== 0);
  const isFilled = block.some(
    (_, i) => (i < first || i > last) && codewords[i] !== 0
  );
  if (!isFilled) return false;
  const within = block.subarray(first, last + 1);
  return sizes.some((size) => {
    const count = size.columns * size.rows;
    return (
      count >= within.length && count < block.length && isSoundIn(within, size)
    );
  });
};

/** Whether codewords satisfy the checks of a size with other columns as well, which has as many codewords and more of them to check the rest. Such a symbol satisfies the fewer checks of this size too, and then some of its checks would come out as text. */
const isOfAnother = (block: Uint16Array, { checks }: Size): boolean =>
  SIZES.some(
    (other) =>
      other.columns * other.rows === block.length &&
      other.checks > checks &&
      isSoundIn(block, other)
  );

/**
 * Decode the codewords of a symbol into what it says.
 *
 * `codewords` are all of them, row by row and without the row address patterns: the data and then the check codewords. Put -1 for one that could not be read. Whatever else is not a whole number from 0 to 928 counts as that too. Knowing where the gaps are lets a symbol repair up to twice as many of them, short of the two check codewords that are kept to vouch for the result. `columns` is how many there are to a row, from 1 to 4, which with their number gives the size.
 *
 * Nothing in the codewords says how many columns there were, and some sizes with different columns have as many codewords. For nearly all of those, a wrong number of columns gives `null`. The exception is a symbol of one column and 28 rows: one in 929 of them cannot be told from one of two columns and 14 rows, which has a single check codeword more. Given its own number of columns it is `null`, and given two it is other text.
 *
 * The codewords of a smaller symbol, filled up with -1 to the number of a larger one, are `null` as well. Filled up with zeros they are not: a zero is a codeword that somebody has read, and some six in a hundred of such calls give the text with more behind it that is made up. So put -1 for what was not read, and nothing else.
 *
 * Returns `null` for anything unreadable, for a number of codewords that no size has, and for the symbols that this does not read: ones that hold settings for a scanner, ones that belong to a GS1 Composite, and ones that imply an application identifier. It does so too when `expired` turns true on the way.
 */
export const decodeMicroPdf417 = (
  codewords: ArrayLike<number>,
  columns: number,
  expired: () => boolean = never
): MicroPdf417DecodeResult | null => {
  const size = sizeOf(codewords.length, columns);
  const block = size && repaired(codewords, size, expired, 0);
  return block &&
    !isOfAnother(block, size) &&
    !isPadded(codewords, block, SIZES)
    ? resultOf(block, size)
    : null;
};
