import bwipjs from "bwip-js/node";

/** Runs bwip-js's encoder alone. Taken from the default export for the reason given in `data-matrix.ts`. */
// oxlint-disable-next-line import/no-named-as-default-member -- the named export is the wrong one, as above
const { raw } = bwipjs;

/** Encode a linear symbol with bwip-js, stopping before it draws anything: widths, from the first bar to the last. */
export const encodeLinear = (
  symbology: string,
  text: string,
  options: Readonly<Record<string, boolean | number | string>> = {}
): number[] => {
  const [symbol] = raw(symbology, text, options);
  if (!(`sbs` in symbol)) throw new Error(`Not a linear symbol`);
  // Some symbols end with the space that follows every character.
  return Array.from(
    symbol.sbs.slice(0, symbol.sbs.length - 1 + (symbol.sbs.length % 2))
  );
};
