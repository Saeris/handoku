/**
 * The Intelligent Mail barcode of the United States Postal Service: 65 bars that hold a tracking number of 20 digits and a ZIP code of none, 5, 9 or 11.
 *
 * All of the digits make one number of 102 bits. It is divided into ten codewords, each codeword stands for a character of 13 bits, and the 130 bits of those are dealt out over the ends of the bars so that no two of one character are close. Characters have 2 or 5 bits set. Eleven bits that check the number go in by turning some characters inside out, which leaves 11 or 8 set, and by adding to the first codeword. Written from USPS-B-3200, which the Postal Service publishes.
 */

import { withBitsSet } from "./bars.js";

const BARS = 65;
const CHARACTER_BITS = 13;
const ALL_SET = 2 ** CHARACTER_BITS - 1;

/** Which bit of which character says whether a bar goes down, and whether it goes up, for one bar after another: `H2` is the bit worth 2^2 of the eighth character. */
export const PLACES =
  `H2/E3 B10/A0 J12/C8 F5/G11 I9/D1 A1/F12 C5/B8 E4/J11 G3/I10 D9/H6 F11/B4 I5/C12 J10/A2 H1/G7 D6/E9 A3/I6 G4/C7 B1/J9 H10/F2 E0/D8 G2/A4 I11/B0 J8/D12 C6/H7 F1/E10 B12/G9 H3/I0 F8/J7 E6/C10 D4/A5 I4/F7 H11/B9 G0/J6 A6/E8 C1/D2 F9/I12 E11/G1 J5/H4 D3/B2 A7/C0 B3/E1 G10/D5 I7/J4 C11/F6 A8/H12 E2/I1 F10/D0 J3/A9 G5/C4 H8/B7 F0/E5 C3/A10 G12/J2 D11/B6 I8/H9 F4/A11 B5/C2 J1/E12 I3/G6 H0/D7 E7/H5 A12/B11 C9/J0 G8/F3 D10/I2`
    .split(` `)
    .map((bar) =>
      bar.split(`/`).map((place) => ({
        character: place.charCodeAt(0) - 0x41,
        bit: Number(place.slice(1))
      }))
    );

const mirrored = (character: number): number => {
  let other = 0;
  for (let bit = 0; bit < CHARACTER_BITS; bit++) {
    other |= ((character >> bit) & 1) << (CHARACTER_BITS - 1 - bit);
  }
  return other;
};

/** The characters with so many bits set, in the order of their codewords: first those that differ from their mirror image, each followed by it, and then those that do not, from the highest down. */
const charactersWith = (count: number): number[] => {
  const pairs: number[] = [];
  const even: number[] = [];
  for (const character of withBitsSet(CHARACTER_BITS, count)) {
    const other = mirrored(character);
    if (other === character) even.unshift(character);
    else if (character < other) pairs.push(character, other);
  }
  return [...pairs, ...even];
};

/** How many values a codeword has. The first has fewer of its own, the last counts by twos, and the first says one bit more by which half it is in. */
const CODEWORDS = 1365;
const FIRST_CODEWORDS = 659;
const LAST_CODEWORDS = 636;

/** The character of each codeword. */
export const CHARACTERS: readonly number[] = [
  ...charactersWith(5),
  ...charactersWith(2)
];
/** The codeword of each character, or -1 where there is none. */
const CODEWORD_OF = new Int16Array(ALL_SET + 1).fill(-1);
for (const [i, character] of CHARACTERS.entries()) {
  CODEWORD_OF[character] = i;
}

const CHECK_BITS = 11;
const CHECK_MASK = 2 ** CHECK_BITS - 1;
/** x^11 + x^10 + x^9 + x^8 + x^5 + x^4 + x^2 + 1, without the first. */
const CHECK_POLYNOMIAL = 0x735;
const MESSAGE_BITS = 102;

/** What is left of a number of 102 bits divided by the polynomial, with all bits of the register set to begin with. */
const checkOf = (message: bigint): number => {
  let rest = CHECK_MASK;
  for (const bit of message.toString(2).padStart(MESSAGE_BITS, `0`)) {
    const carry = (rest >> (CHECK_BITS - 1)) ^ Number(bit);
    rest = (rest << 1) & CHECK_MASK;
    if (carry === 1) rest ^= CHECK_POLYNOMIAL;
  }
  return rest;
};

/** The lengths that a ZIP code can have. The numbers of each length follow on from those of the one before, after a single 0 for none. */
const ZIP_LENGTHS = [5, 9, 11];

/** Read a ZIP code back from where its number is among those of all lengths. */
const zipOf = (index: bigint): string | null => {
  if (index === 0n) return ``;
  let rest = index - 1n;
  for (const length of ZIP_LENGTHS) {
    const count = 10n ** BigInt(length);
    if (rest < count) return String(rest).padStart(length, `0`);
    rest -= count;
  }
  return null;
};

/** The second digit of the tracking number goes up to 4, and the other nineteen to 9. */
const SECOND_DIGITS = 5n;
const LATER_DIGITS = 18;

/** Read the bars of an Intelligent Mail barcode the right way up into its tracking number and ZIP code, 20 to 31 digits one after the other. Returns `null` if they are not one. */
export const readIntelligentMail = (bars: string): string | null => {
  if (bars.length !== BARS) return null;
  const characters = new Uint16Array(10);
  for (const [i, [down, up]] of PLACES.entries()) {
    const bar = bars[i];
    if (bar === `D` || bar === `F`) characters[down.character] |= 1 << down.bit;
    if (bar === `A` || bar === `F`) characters[up.character] |= 1 << up.bit;
  }

  let check = 0;
  const codewords: number[] = [];
  for (const [i, character] of characters.entries()) {
    const plain = CODEWORD_OF[character];
    const codeword = plain < 0 ? CODEWORD_OF[character ^ ALL_SET] : plain;
    if (codeword < 0) return null;
    if (plain < 0) check |= 1 << i;
    codewords.push(codeword);
  }
  if (codewords[0] >= FIRST_CODEWORDS) {
    codewords[0] -= FIRST_CODEWORDS;
    check |= 1 << (CHECK_BITS - 1);
  }
  // A first codeword that is too high makes a number past the last ZIP code.
  const last = codewords[9] / 2;
  if (last >= LAST_CODEWORDS || !Number.isInteger(last)) return null;

  let message = 0n;
  for (const codeword of codewords.slice(0, -1)) {
    message = message * BigInt(CODEWORDS) + BigInt(codeword);
  }
  message = message * BigInt(LAST_CODEWORDS) + BigInt(last);
  if (checkOf(message) !== check) return null;

  const later = 10n ** BigInt(LATER_DIGITS);
  const front = message / later;
  const first = front / SECOND_DIGITS;
  const zip = zipOf(first / 10n);
  return zip === null
    ? null
    : `${first % 10n}${front % SECOND_DIGITS}${String(message % later).padStart(LATER_DIGITS, `0`)}${zip}`;
};
