/**
 * The sizes a Data Matrix comes in.
 *
 * A symbol does not say what size it is: there is no version field, so the module count is the only evidence, and it decides everything else. That makes this table the whole of the format information.
 */

/** One size of symbol. */
export interface SymbolSize {
  /** Modules down and across, finder pattern included. */
  readonly rows: number;
  readonly columns: number;
  /** How many data regions the symbol is cut into. Each has a finder pattern of its own around it, one module wide on every side. */
  readonly regionsDown: number;
  readonly regionsAcross: number;
  /** Codewords of data and of error correction, over all blocks. */
  readonly dataCodewords: number;
  readonly checkCodewords: number;
  readonly blocks: number;
  /** One of the rectangles that ISO/IEC 21471 adds (DMRE), which are a different symbology as far as identifiers go. */
  readonly isExtended: boolean;
}

/** `[rows, columns, regionsDown, regionsAcross, checkCodewords, blocks]`. The data codewords are what is left of the area. */
type SizeRow = readonly [number, number, number, number, number, number];

/** ISO/IEC 16022, Table 7. */
const STANDARD: readonly SizeRow[] = [
  [10, 10, 1, 1, 5, 1],
  [12, 12, 1, 1, 7, 1],
  [14, 14, 1, 1, 10, 1],
  [16, 16, 1, 1, 12, 1],
  [18, 18, 1, 1, 14, 1],
  [20, 20, 1, 1, 18, 1],
  [22, 22, 1, 1, 20, 1],
  [24, 24, 1, 1, 24, 1],
  [26, 26, 1, 1, 28, 1],
  [32, 32, 2, 2, 36, 1],
  [36, 36, 2, 2, 42, 1],
  [40, 40, 2, 2, 48, 1],
  [44, 44, 2, 2, 56, 1],
  [48, 48, 2, 2, 68, 1],
  [52, 52, 2, 2, 84, 2],
  [64, 64, 4, 4, 112, 2],
  [72, 72, 4, 4, 144, 4],
  [80, 80, 4, 4, 192, 4],
  [88, 88, 4, 4, 224, 4],
  [96, 96, 4, 4, 272, 4],
  [104, 104, 4, 4, 336, 6],
  [120, 120, 6, 6, 408, 6],
  [132, 132, 6, 6, 496, 8],
  [144, 144, 6, 6, 620, 10],
  [8, 18, 1, 1, 7, 1],
  [8, 32, 1, 2, 11, 1],
  [12, 26, 1, 1, 14, 1],
  [12, 36, 1, 2, 18, 1],
  [16, 36, 1, 2, 24, 1],
  [16, 48, 1, 2, 28, 1]
];

/** ISO/IEC 21471, the rectangular extension. */
const EXTENDED: readonly SizeRow[] = [
  [8, 48, 1, 2, 15, 1],
  [8, 64, 1, 4, 18, 1],
  [8, 80, 1, 4, 22, 1],
  [8, 96, 1, 4, 28, 1],
  [8, 120, 1, 6, 32, 1],
  [8, 144, 1, 6, 36, 1],
  [12, 64, 1, 4, 27, 1],
  [12, 88, 1, 4, 36, 1],
  [16, 64, 1, 4, 36, 1],
  [20, 36, 1, 2, 28, 1],
  [20, 44, 1, 2, 34, 1],
  [20, 64, 1, 4, 42, 1],
  [22, 48, 1, 2, 38, 1],
  [24, 48, 1, 2, 41, 1],
  [24, 64, 1, 4, 46, 1],
  [26, 40, 1, 2, 38, 1],
  [26, 48, 1, 2, 42, 1],
  [26, 64, 1, 4, 50, 1]
];

const describe = (
  [rows, columns, regionsDown, regionsAcross, checkCodewords, blocks]: SizeRow,
  isExtended: boolean
): SymbolSize => {
  const area = (rows - 2 * regionsDown) * (columns - 2 * regionsAcross);
  return {
    rows,
    columns,
    regionsDown,
    regionsAcross,
    // Some sizes have four modules over, which hold a fixed pattern.
    dataCodewords: Math.floor(area / 8) - checkCodewords,
    checkCodewords,
    blocks,
    isExtended
  };
};

/** Every size, the standard ones first. */
export const SYMBOL_SIZES: readonly SymbolSize[] = [
  ...STANDARD.map((row) => describe(row, false)),
  ...EXTENDED.map((row) => describe(row, true))
];

/** The size with these many modules, or `null` if there is none. A symbol lying on its side is not looked for: rows are down the solid left edge. */
export const symbolSize = (rows: number, columns: number): SymbolSize | null =>
  SYMBOL_SIZES.find((size) => size.rows === rows && size.columns === columns) ??
  null;

/** A size by its rows and columns, as in `8x32`. */
export type DataMatrixSize = `${number}x${number}`;

/** Every size there is, the squares first, then the rectangles, then the extended rectangles. */
export const DATA_MATRIX_SIZES: readonly DataMatrixSize[] = SYMBOL_SIZES.map(
  ({ rows, columns }): DataMatrixSize => `${rows}x${columns}`
);
