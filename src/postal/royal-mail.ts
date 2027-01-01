/**
 * The Royal Mail 4-State Customer Code: a postcode and what tells one door from another.
 *
 * Four bars make a character, two of which go up and two of which go down, whichever they are. There are six ways to choose two bars of four, so the ways up and the ways down make a table of six by six for the digits and letters. The last character has the sums of the rows and of the columns of all others. One bar that goes up starts the symbol and a full one stops it.
 */

import { ascendersOf, descendersOf, groupsOf, withBitsSet } from "./bars.js";

const CHARACTER_BARS = 4;
const CHARACTERS = `0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ`;
const HALVES = withBitsSet(CHARACTER_BARS, 2);
const SIDE = HALVES.length;

/** Characters that a symbol needs at least, without the one that checks them. Chance draws the frame, the check and two characters once in 210,000 tries, and with a third once in 1.5 million. */
const MIN_CHARACTERS = 3;

/** What the post office puts in: a postcode of five to seven characters, and a digit and a letter for the door. Neither the end of a postcode nor the door has any of the letters C, I, K, M, O and V. */
const ADDRESS = /^[A-Z]{1,2}\d[A-Z\d]?\d[ABD-HJLNP-UW-Z]{2}\d[ABD-HJLNP-UW-Z]$/;

/**
 * Read a symbol the right way up into its characters, without the one that checks them. Returns `null` if it is not one.
 *
 * The check is weak: it lets one in 36 of all others through, and a symbol that was cut short is as sound as a whole one if what is left adds up. So unless `anyText` is set, what it says has to look like an address.
 */
export const readRoyalMail = (bars: string, anyText = false): string | null => {
  const count = (bars.length - 2) / CHARACTER_BARS - 1;
  if (!Number.isInteger(count) || count < MIN_CHARACTERS) return null;
  if (!/^A[FADT]*F$/.test(bars)) return null;
  // Rows and columns are counted from 1, and the sixth is the same as none.
  let rows = 0;
  let columns = 0;
  let value = ``;
  for (const [i, group] of groupsOf(
    bars.slice(1, -1),
    CHARACTER_BARS
  ).entries()) {
    const row = HALVES.indexOf(ascendersOf(group));
    const column = HALVES.indexOf(descendersOf(group));
    if (row < 0 || column < 0) return null;
    const sign = i < count ? 1 : -1;
    rows += sign * (row + 1);
    columns += sign * (column + 1);
    value += CHARACTERS[row * SIDE + column];
  }
  if (rows % SIDE !== 0 || columns % SIDE !== 0) return null;
  const text = value.slice(0, -1);
  return anyText || ADDRESS.test(text) ? text : null;
};
