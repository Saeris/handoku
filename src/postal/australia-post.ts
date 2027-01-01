/**
 * The customer barcodes of Australia Post: two digits that say what kind it is, eight that say where it goes, and in the longer ones room for the customer.
 *
 * Bars have values, `F` 0, `A` 1, `D` 2 and `T` 3. Two of them make a digit, and three make a codeword of Reed-Solomon error correction in GF(64), of which there are four to check the others. Written from the technical specifications that Australia Post publishes.
 *
 * **What the customer put in is not one text.** There is a table of digits for it and a table of characters, customers may use a way of their own, and nothing in the symbol says which it was. Any bars at all are text by the table of characters. So it is handed on apart from the rest, as the bars and as what either table makes of them.
 */

import { BinaryField } from "../qr/galois.js";
import { certainty, repairBlock } from "../qr/reed-solomon.js";
import { groupsOf } from "./bars.js";

/** Certainty, in bits, that no symbol is accepted without, as in the other readers. It leaves room for one codeword that could not be read, and for none that is wrong: one of those would leave under 15. */
const MIN_CERTAINTY = 18;
const FIELD = new BinaryField(0x43, 1);
const CHECKS = 4;
const CODEWORD_BARS = 3;

const VALUES = `FADT`;
const FILLER = 3;
/** The two bars that are at either end. Turned upside down they are others. */
const FRAME = `AT`;

/** Where the fields end, in bars after the first two. */
const FORMAT_END = 4;
const SORTING_END = 20;

/** The kinds that are in use, by the number of bars where it is known. 11, 59 and 62 are for customers and have the lengths they are specified with, and 45, 87 and 92 the one that encoders give them. The others are the post office's own and are specified without one. */
const FORMATS = new Map<string, number | undefined>([
  [`11`, 37],
  [`59`, 52],
  [`62`, 67],
  [`45`, 37],
  [`87`, 37],
  [`92`, 37],
  [`18`, undefined],
  [`33`, undefined],
  [`44`, undefined],
  [`52`, undefined],
  [`67`, undefined],
  [`70`, undefined],
  [`72`, undefined],
  [`77`, undefined]
]);
const LENGTHS = [37, 52, 67];

/** What a customer put into a longer barcode of Australia Post, which can be read in more than one way. */
export interface AustraliaPostCustomerInformation {
  /** All of its bars, 16 or 31, by the values that Australia Post gives them: 0 for a full bar, 1 for one that goes up, 2 for one that goes down and 3 for one that does neither. */
  readonly bars: string;
  /** What it says if it was written with the table of digits, which Australia Post calls N. Missing if it cannot have been. */
  readonly digits?: string;
  /**
   * What it says if it was written with the table of characters, called C: digits, letters, spaces and `#`. Missing if it cannot have been, which is rare, because nearly any bars are some text.
   *
   * Bars that fill up the field look like the letter z, so any at the end are left out.
   */
  readonly text?: string;
}

export interface AustraliaPostReading {
  /** The format control code and the sorting code, ten digits. */
  readonly value: string;
  readonly customerInformation?: AustraliaPostCustomerInformation;
}

const isFiller = (values: readonly number[]): boolean =>
  values.every((value) => value === FILLER);

/** Read digits of two bars each, up to where nothing but filler is left. */
const readDigits = (values: readonly number[]): string | null => {
  let digits = ``;
  for (let i = 0; i < values.length; i += 2) {
    if (isFiller(values.slice(i))) break;
    const [first, second = FILLER] = values.slice(i, i + 2);
    const digit = first * 3 + second;
    if (second === FILLER || digit > 9) return null;
    digits += digit;
  }
  return digits;
};

/** The table of characters, by the number that three bars make. Those without a filler bar are the capitals and zero, those with one in front are the other digits, and the rest follow in order. */
const CHARACTERS = ((): string[] => {
  const capitals = Array.from(`ABCDEFGHIJKLMNOPQRSTUVWXYZ0`);
  const digits = Array.from(`123456789`);
  const rest = Array.from(` #abcdefghijklmnopqrstuvwxyz`);
  return Array.from({ length: 64 }, (_, number) => {
    const values = [number >> 4, (number >> 2) & 3, number & 3];
    const [first, ...others] = values;
    const from = others.includes(FILLER)
      ? rest
      : first === FILLER
        ? digits
        : capitals;
    return from.shift() ?? ``;
  });
})();

/** Read characters of three bars each, without the filler at the end. */
const readCharacters = (values: readonly number[]): string | null => {
  const end = values.length - (values.length % CODEWORD_BARS);
  if (!isFiller(values.slice(end))) return null;
  let text = ``;
  for (let i = 0; i < end && !isFiller(values.slice(i)); i += CODEWORD_BARS) {
    text += CHARACTERS[values[i] * 16 + values[i + 1] * 4 + values[i + 2]];
  }
  return text;
};

/** Repair what is between the frames, and give the values of the bars that are not checks. */
const repaired = (bars: string): number[] | null => {
  const erasures: number[] = [];
  const block = Uint8Array.from(
    groupsOf(bars, CODEWORD_BARS).map((group, i) => {
      const [a, b, c] = Array.from(group, (bar) => VALUES.indexOf(bar));
      if (a >= 0 && b >= 0 && c >= 0) return a * 16 + b * 4 + c;
      erasures.push(i);
      return 0;
    })
  );
  const errors = repairBlock(block, CHECKS, erasures, 0, FIELD);
  const isCertain =
    errors >= 0 &&
    certainty(block.length, CHECKS, erasures.length, errors, FIELD) >=
      MIN_CERTAINTY;
  return isCertain
    ? Array.from(block.subarray(0, -CHECKS)).flatMap((codeword) => [
        codeword >> 4,
        (codeword >> 2) & 3,
        codeword & 3
      ])
    : null;
};

/**
 * Read a symbol the right way up. Returns `null` if it is not one.
 *
 * A bar that is none of the four letters was not read. All of those have to be in one group of three, as error correction counts them.
 */
export const readAustraliaPost = (
  bars: string
): AustraliaPostReading | null => {
  if (!LENGTHS.includes(bars.length)) return null;
  if (!bars.startsWith(FRAME) || !bars.endsWith(FRAME)) return null;
  const values = repaired(bars.slice(FRAME.length, -FRAME.length));
  if (values === null) return null;

  const format = readDigits(values.slice(0, FORMAT_END));
  const sorting = readDigits(values.slice(FORMAT_END, SORTING_END));
  // Format 00 is not here. It is one for customers to print that is not meant to be read, and a row of full bars is a sound one.
  if (format === null || sorting?.length !== 8 || !FORMATS.has(format)) {
    return null;
  }
  const length = FORMATS.get(format);
  if (length !== undefined && length !== bars.length) return null;

  const value = format + sorting;
  const field = values.slice(SORTING_END);
  // One bar is over in the shortest, and fills it up to a whole codeword.
  if (field.length === 1) return isFiller(field) ? { value } : null;
  const digits = readDigits(field);
  const text = readCharacters(field);
  return {
    value,
    customerInformation: {
      bars: field.join(``),
      ...(digits === null ? {} : { digits }),
      ...(text === null ? {} : { text })
    }
  };
};
