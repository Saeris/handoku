/**
 * What a linear symbology is, to the decoder that sweeps the image.
 *
 * Everything expensive is the same for every linear barcode: thresholding, walking rows, turning a row into widths, reading it backwards, and asking several rows to agree. All of that lives in `compose.ts` and happens once per row however many symbologies are wanted. What differs is how a run of widths becomes characters, and that is all a {@link Symbology} supplies.
 *
 * Each one is its own module and none is imported by the engine, so a caller that composes exactly the symbologies it needs ships only those tables.
 */

import type { BarcodeFormat } from "../types.js";
import type { RowSource } from "./rows.js";

/** Where the pixels of a line across the image are: pixel `x` is `data[offset + x * stride]`. */
export interface PixelLine {
  readonly data: Uint8ClampedArray;
  readonly offset: number;
  readonly stride: number;
}

/**
 * One line across the image, as alternating light and dark widths.
 *
 * Always starts and ends on a LIGHT run, with a zero-width one put there when the image edge is dark. So dark runs are at odd indices and light at even ones, `count` is odd, and reading the row backwards keeps both facts true.
 */
export interface ScanRow {
  /** How many runs there are. The arrays are longer, because they are reused. */
  readonly count: number;
  /** Width of each run, in pixels. */
  readonly widths: Int32Array;
  /** Where each run starts, in pixels. One entry past the last run holds the end of the row. */
  readonly edges: Int32Array;
  /** The pixels the widths were counted in. Absent in a row that never had any, which is then judged by its widths alone. */
  readonly line?: PixelLine;
}

/** A symbol read from one row. */
export interface SymbologyMatch {
  /** The payload, spelled as a caller would look it up. */
  readonly value: string;
  readonly format: BarcodeFormat;
  /** The ISO/IEC 15424 identifier, `]C1` for a GS1-128. Absent where the format name already says everything. */
  readonly symbologyIdentifier?: string;
  /** Where the symbol starts and ends along the row, in pixels. */
  readonly start: number;
  readonly end: number;
  /** How far the widths were from the ideal, for choosing between rows. Smaller is better. */
  readonly error: number;
  /**
   * How much corroboration this reading needs, as a multiple of the decoder's `agreement`.
   *
   * One for a full product code, which has been measured to need no more. Two for the others with strong checks, and four for one that says little about itself.
   */
  readonly caution: number;
  /**
   * Whether the caller asked for this format.
   *
   * A symbol that was recognised but not asked for is still worth knowing about: it is the answer to what those bars are, so it stops a weaker reading of the same bars from being believed.
   */
  readonly wanted: boolean;
  /**
   * Whether the symbology does not believe this reading itself.
   *
   * It is never returned and does not count towards agreement. It is handed over because a different reading that overlaps it along the line is then not accepted either, until it was read on more than twice as many rows as were refused. That is mostly another reading of the same bars, and sometimes a symbol above or below it. A symbol put together from several printed rows is returned all the same.
   */
  readonly refused?: boolean;
}

/** A symbol put together from several printed rows, with the first and the last line of the image that crossed it. */
export interface StackedMatch {
  readonly match: SymbologyMatch;
  readonly first: { readonly match: SymbologyMatch; readonly index: number };
  readonly last: { readonly match: SymbologyMatch; readonly index: number };
}

/** What reads the symbols of a symbology that are printed on several rows. `stackOf` in `stack.ts` makes one. */
export interface StackReader {
  /** The fewest runs one of the rows can have. */
  readonly minimumRuns: number;
  /**
   * Start on one pass over the image.
   *
   * What it returns is given the lines that no whole symbol was read in, forwards and backwards, and answers with a symbol once it has seen all of one. It reads more lines by itself, so it is told when time is up.
   */
  readonly begin: (
    source: RowSource,
    agreement: number,
    spent: () => boolean
  ) => (index: number, row: ScanRow, reversed: ScanRow) => StackedMatch | null;
}

/** One symbology, ready to be handed to `composeLinearDecoder`. */
export interface Symbology {
  /** The fewest runs a symbol can have, quiet zones left out. A row with fewer is not offered. */
  readonly minimumRuns: number;
  /** The best reading in this row, left to right. The decoder offers the row reversed as well. */
  readonly read: (row: ScanRow) => SymbologyMatch | null;
  /** For a symbology whose symbols can be printed on several rows. */
  readonly stack?: StackReader;
}
