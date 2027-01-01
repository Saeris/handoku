/** Linear symbols from bwip-js, for what etiket does not draw. */

import bwipjs from "bwip-js/node";

// oxlint-disable-next-line import/no-named-as-default-member -- the named export of that name does something else
const { raw: encode } = bwipjs;

/** How many digits the MSIs of a bench have, and those its reader is told of. Three, because with one a piece of a symbol cannot be another. */
export const MSI_LENGTHS = [6, 8, 12];

/** The widths of a symbol, from its first bar to its last. Some end with the space that follows every character. */
export const raw = (symbology, text, options = {}) => {
  const [{ sbs }] = encode(symbology, text, options);
  return Array.from(sbs.slice(0, sbs.length - 1 + (sbs.length % 2)));
};
