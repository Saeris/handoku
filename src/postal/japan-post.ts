/**
 * The customer barcode of Japan Post: a postcode of seven digits and the numbers of an address after it.
 *
 * Three bars make a character. There are ten digits, a hyphen and eight control codes, of which three turn the digit after them into a letter and one fills the symbol up. Between two bars that start it and two that stop it are always twenty characters and one that brings the sum of all to a multiple of 19. Written from the manual that Japan Post publishes.
 */

import { groupsOf } from "./bars.js";

const CHARACTER_BARS = 3;
const CHARACTERS = 20;
const POSTCODE = 7;
const MODULUS = 19;

/** The characters in the order of what they count for in the check: ten digits, the hyphen, and the control codes from CC1 to CC8. */
const VALUE_OF = new Map(
  `FTT FFT FDA DFA FAD FTF DAF AFD ADF TFF TFT DAT DTA ADT TDA ATD TAD TTF FFF`
    .split(` `)
    .map((bars, value) => [bars, value] as const)
);
const HYPHEN = 10;
/** CC1 to CC3, each with the letters that it makes of the digits from 0 on. */
const LETTERS = new Map([
  [11, `ABCDEFGHIJ`],
  [12, `KLMNOPQRST`],
  [13, `UVWXYZ`]
]);
/** CC4. */
const FILLER = 14;

/** What the characters after the postcode say, or `null` if they cannot be there. */
const readAddress = (values: readonly number[]): string | null => {
  let text = ``;
  for (let i = 0; i < values.length; i++) {
    const value = values[i];
    const letters = LETTERS.get(value);
    if (value < HYPHEN) {
      text += value;
    } else if (value === HYPHEN) {
      text += `-`;
    } else if (value === FILLER) {
      return values.slice(i).every((rest) => rest === FILLER) ? text : null;
    } else if (letters === undefined) {
      return null;
    } else if (i < values.length - 1) {
      const letter = letters.at(values[++i]);
      if (letter === undefined) return null;
      text += letter;
    }
    // An address that is too long is cut off after thirteen characters, and if that is in the middle of a letter its control code stays. Which letter it was is not in the symbol.
  }
  return text;
};

/**
 * Read a symbol the right way up into the seven digits of the postcode and the address right after them. Returns `null` if it is not one.
 *
 * The address holds up to thirteen characters, where a letter counts as two, and one that is longer is cut off when it is printed. Nothing says whether that happened.
 */
export const readJapanPost = (bars: string): string | null => {
  const length = (CHARACTERS + 1) * CHARACTER_BARS;
  if (bars.length !== length + 4) return null;
  if (!bars.startsWith(`FD`) || !bars.endsWith(`DF`)) return null;
  const values: number[] = [];
  let sum = 0;
  for (const group of groupsOf(bars.slice(2, -2), CHARACTER_BARS)) {
    const value = VALUE_OF.get(group);
    if (value === undefined) return null;
    values.push(value);
    sum += value;
  }
  const postcode = values.slice(0, POSTCODE);
  if (sum % MODULUS !== 0 || postcode.some((value) => value >= HYPHEN)) {
    return null;
  }
  const address = readAddress(values.slice(POSTCODE, CHARACTERS));
  return address === null ? null : postcode.join(``) + address;
};
