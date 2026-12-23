/**
 * Codabar.
 *
 * Libraries, blood banks, film envelopes and old airbills. Seven elements a character, sixteen characters and four letters that only ever open or close a symbol. It is the weakest of the alphanumeric family: no check character is defined, and with so few elements some characters are one misjudged run away from others.
 */

import type { ScanRow, Symbology, SymbologyMatch } from "../symbology.js";
import { bitTable, readDiscrete } from "./narrow-wide.js";

const ALPHABET = `0123456789-$:/.+ABCD`;

/** Wide elements of each character, from ANSI/AIM BC3. Seven bits, the first bar highest. */
const PATTERNS = [
  0x03, 0x06, 0x09, 0x60, 0x12, 0x42, 0x21, 0x24, 0x30, 0x48, 0x0c, 0x18, 0x45,
  0x51, 0x54, 0x15, 0x1a, 0x29, 0x0b, 0x0e
];

const ELEMENTS = 7;
/** Below this many characters between start and stop, ordinary artwork reads as a symbol too often. ZBar and ZXing both draw the line about here. */
const MINIMUM_LENGTH = 3;
const MINIMUM_RUNS = (MINIMUM_LENGTH + 2) * ELEMENTS + MINIMUM_LENGTH + 1;

const isLetter = (character: string): boolean => character >= `A`;

/** Options for {@link codabar}. */
export interface CodabarOptions {
  /**
   * Keep the start and stop letters on the value, as in `A12345B`.
   *
   * Off by default: they are framing, not data, and most scanners do not send them. A few systems do give them a meaning, a library telling a borrower's card from a book for one.
   */
  startStop?: boolean;
}

/** Read Codabar. */
export const codabar = ({
  startStop = false
}: CodabarOptions = {}): Symbology => {
  const table = bitTable(ALPHABET, PATTERNS);

  const readFrom = (row: ScanRow, at: number): SymbologyMatch | null => {
    // Half a character, against the ten narrow elements the specification asks for, which is about one.
    const symbol = readDiscrete(row, at, ELEMENTS, table, isLetter, 1 / 2);
    if (symbol === null) return null;

    const { text } = symbol;
    const length = text.length - 2;
    if (length < MINIMUM_LENGTH) return null;

    return {
      value: startStop ? text : text.slice(1, -1),
      format: `codabar`,
      symbologyIdentifier: `]F0`,
      start: row.edges[at],
      end: row.edges[symbol.end],
      error: 1 / length,
      caution: 4,
      wanted: true
    };
  };

  return {
    minimumRuns: MINIMUM_RUNS,
    read: (row) => {
      for (let at = 1; at + MINIMUM_RUNS <= row.count; at += 2) {
        const match = readFrom(row, at);
        if (match !== null) return match;
      }
      return null;
    }
  };
};
