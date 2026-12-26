import bwipjs from "bwip-js/node";
import type { SymbolSize } from "../../datamatrix/sizes.js";
import type { BitMatrix } from "../../types.js";

/** etiket returns `boolean[][]`; the decoder wants a flat bit array. */
export const toBitMatrix = (
  matrix: readonly (readonly boolean[])[]
): BitMatrix => ({
  bits: Uint8Array.from(matrix.flat(), Number),
  width: matrix[0].length,
  height: matrix.length
});

/** The name a size goes by in both encoders. */
export const nameOf = ({
  rows,
  columns
}: Pick<SymbolSize, "rows" | "columns">): string => `${rows}x${columns}`;

/** Runs bwip-js's encoder alone and returns what it would have handed to its renderer. Taken from the default export because the named export `raw` is, whatever the types say, something else: a barcode type. */
// oxlint-disable-next-line import/no-named-as-default-member -- the named export is the wrong one, as above
const { raw } = bwipjs;

/** Encode with bwip-js, stopping before it draws anything. For a matrix symbol that leaves one number per module. */
export const encodeWithBwip = (
  text: string,
  options: Readonly<Record<string, boolean | number | string>> = {}
): BitMatrix => {
  const [symbol] = raw(`datamatrix`, text, options);
  if (!(`pixs` in symbol)) throw new Error(`Not a matrix symbol`);
  return {
    bits: Uint8Array.from(symbol.pixs),
    width: symbol.pixx,
    height: symbol.pixy
  };
};

/**
 * A symbol holding exactly these data codewords, padded to its size.
 *
 * For what no encoder would choose to write. The padding, the error correction and the placement are still bwip-js's, so this shares nothing with the decoder it checks.
 */
export const symbolOf = (
  codewords: readonly number[],
  size?: Pick<SymbolSize, "rows" | "columns">
): BitMatrix =>
  encodeWithBwip(
    codewords
      .map((codeword) => `^${String(codeword).padStart(3, `0`)}`)
      .join(``),
    {
      raw: true,
      dmre: true,
      ...(size === undefined ? { format: `square` } : { version: nameOf(size) })
    }
  );
