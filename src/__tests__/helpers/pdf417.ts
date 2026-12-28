import bwipjs from "bwip-js/node";
import { encodePDF417 } from "etiket/pdf417";
import { CODEWORDS } from "../../pdf417/field.js";
import { MODULES, patterns } from "../../pdf417/patterns.js";
import type { BitMatrix } from "../../types.js";
import { toBitMatrix } from "./data-matrix.js";

/** Runs bwip-js's encoder alone. Taken from the default export for the reason given in `data-matrix.ts`. */
// oxlint-disable-next-line import/no-named-as-default-member -- the named export is the wrong one, as above
const { raw } = bwipjs;

/** Encode with bwip-js, stopping before it draws anything, with one row of modules to a row of codewords. Bytes above 127 are written as they are if `binarytext` is set and as UTF-8 otherwise. */
export const encodeWithBwip = (
  text: string,
  options: Readonly<Record<string, boolean | number | string>> = {}
): BitMatrix => {
  const all: Record<string, boolean | number | string> = {
    rowmult: 1,
    ...options
  };
  const [symbol] = raw(`pdf417`, text, all);
  if (!(`pixs` in symbol)) throw new Error(`Not a matrix symbol`);
  return {
    bits: Uint8Array.from(symbol.pixs),
    width: symbol.pixx,
    height: symbol.pixy
  };
};

/** Encode with etiket, likewise. */
export const encodeWithEtiket = (
  ...args: Parameters<typeof encodePDF417>
): BitMatrix => toBitMatrix(encodePDF417(...args).matrix);

/** The same with rows so many modules high. The encoders are asked for one, and three are what a symbol should have at the least. */
export const withRowsOf = (
  modules: number,
  { bits, width, height }: BitMatrix
): BitMatrix => ({
  bits: new Uint8Array(bits.length * modules).map(
    (_, i) => bits[Math.trunc(i / width / modules) * width + (i % width)]
  ),
  width,
  height: height * modules
});

/** What an encoder wrote, taken from its modules with no pixels involved. */
export interface Written {
  /** Every codeword but the row indicators, row by row. */
  readonly codewords: number[];
  readonly rows: number;
  readonly columns: number;
  readonly level: number;
}

/** Read the codewords off the modules of a symbol, which need no measuring here. */
export const writtenIn = (
  { bits, width, height }: BitMatrix,
  isCompact = false
): Written => {
  const { lookup } = patterns();
  const columns = (width - (isCompact ? 18 : 52)) / MODULES - 1;
  const codewords: number[] = [];
  let level = -1;
  for (let row = 0; row < height; row++) {
    for (let column = 0; column <= columns; column++) {
      const from = row * width + MODULES * (column + 1);
      const pattern = Number.parseInt(
        bits.subarray(from + 1, from + MODULES - 1).join(``),
        2
      );
      const index = lookup[pattern];
      if (index < 0 || Math.trunc(index / CODEWORDS) !== row % 3) {
        throw new Error(`Row ${row} has something else in column ${column}`);
      }
      const value = index % CODEWORDS;
      if (column > 0) codewords.push(value);
      else if (row % 3 === 1) level = Math.trunc((value % 30) / 3);
    }
  }
  return { codewords, rows: height, columns, level };
};
