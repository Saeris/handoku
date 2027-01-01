/** Linear symbols from bwip-js, for what etiket does not draw. */

import bwipjs from "bwip-js/node";

// oxlint-disable-next-line import/no-named-as-default-member -- the named export of that name does something else
const { raw: encode } = bwipjs;

/** The widths of a symbol, from its first bar to its last. Some end with the space that follows every character. */
export const raw = (symbology, text, options = {}) => {
  const [{ sbs }] = encode(symbology, text, options);
  return Array.from(sbs.slice(0, sbs.length - 1 + (sbs.length % 2)));
};
