/**
 * What a linear symbology is, to the decoder that sweeps the image.
 *
 * Everything expensive is the same for every linear barcode: thresholding, walking rows, turning a row into widths, reading it backwards, and asking several rows to agree. All of that lives in `compose.ts` and happens once per row however many symbologies are wanted. What differs is how a run of widths becomes characters, and that is all a {@link Symbology} supplies.
 *
 * Each one is its own module and none is imported by the engine, so a caller that composes exactly the symbologies it needs ships only those tables.
 */

import type { BarcodeFormat } from "../types.js";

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
   * One for a symbology that refuses a row it is not sure of, as a full product code does. Two for one with strong checks but no such refusal, and four for one that says little about itself.
   */
  readonly caution: number;
  /**
   * Whether the caller asked for this format.
   *
   * A symbol that was recognised but not asked for is still worth knowing about: it is the answer to what those bars are, so it stops a weaker reading of the same bars from being believed.
   */
  readonly wanted: boolean;
}

/** One symbology, ready to be handed to `composeLinearDecoder`. */
export interface Symbology {
  /** The fewest runs a symbol can have, quiet zones left out. A row with fewer is not offered. */
  readonly minimumRuns: number;
  /** The best reading in this row, left to right. The decoder offers the row reversed as well. */
  readonly read: (row: ScanRow) => SymbologyMatch | null;
}
