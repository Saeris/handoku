/**
 * The text in the bits of a DataBar Expanded.
 *
 * The first few bits say how the rest is packed. A GTIN with a weight, a price or a date has a layout of its own, of a fixed length or followed by whatever else there is, and anything that fits none of those is packed character by character.
 *
 * The bars vouch for these bits with one check in 211, so a wrong set of them does arrive here now and then, and most of what it would spell looks like text. So nothing is let by: every field has to hold a value it can have, every element has to start with the digits of an identifier, and the bits have to end as an encoder ends them. Bits that do not are no symbol.
 *
 * The rules are from public descriptions of ISO/IEC 24724 and from what encoders write. The standard itself was not consulted.
 */

import { checkDigit } from "../patterns.js";

/** What FNC1 is reported as: the group separator, which is what GS1 parsers expect. */
const SEPARATOR = `\u001D`;

/** What fills the space left over, over and over: the latch between the two sets of characters, which says nothing wherever it stands. */
const PADDING = `00100`;

const LETTERS = `ABCDEFGHIJKLMNOPQRSTUVWXYZ`;
/** From 32, in six bits, the first of them set. */
const ALPHANUMERIC = `${LETTERS}*,-./`;
/** From 64, in seven bits. */
const ISO_LETTERS = `${LETTERS}abcdefghijklmnopqrstuvwxyz`;
/** From 232, in eight bits. */
const ISO_SYMBOLS = `!"%&'()*+,-./:;<=>?_ `;

/** The identifiers of the date in each pair of layouts that has one. */
const DATES = [`11`, `13`, `15`, `17`];

/** The number in so many bits. There have to be that many, which whoever asks makes sure of first: with none left it would be `NaN`, and with fewer another number. */
const numberIn = (bits: string, from: number, length: number): number =>
  Number.parseInt(bits.slice(from, from + length), 2);

const padded = (value: number, length: number): string =>
  String(value).padStart(length, `0`);

/**
 * Text packed character by character, from `from` to the end of the bits, or `null` where they do not spell any.
 *
 * It starts with digits in pairs, seven bits to a pair. The other two sets hold letters, and the second of them the lower case and the rest of the punctuation.
 */
const readCharacters = (bits: string, from: number): string | null => {
  let set: `digits` | `letters` | `all` = `digits`;
  let text = ``;
  let at = from;

  while (at < bits.length) {
    const left = bits.length - at;

    if (set === `digits`) {
      if (left < 7) {
        // Too little for a pair: one last digit, or the latch and what there is room for of the padding, and nothing else.
        const last = left < 4 ? 0 : numberIn(bits, at, 4);
        const rest = bits.slice(at + 4);
        if (last === 0) {
          if (!`0000${PADDING}`.startsWith(bits.slice(at))) return null;
          break;
        }
        if (last > 10 || rest.includes(`1`)) return null;
        text += String(last - 1);
        break;
      }
      if (bits.startsWith(`0000`, at)) {
        at += 4;
        set = `letters`;
        continue;
      }
      const pair = numberIn(bits, at, 7) - 8;
      for (const digit of [Math.floor(pair / 11), pair % 11]) {
        text += digit === 10 ? SEPARATOR : String(digit);
      }
      at += 7;
      continue;
    }

    const rest = bits.slice(at);
    // Nobody latches there and back for nothing, so this is where the padding starts, and it goes on to the end.
    if (left < PADDING.length || rest.startsWith(PADDING + PADDING)) {
      if (!PADDING.repeat(left).startsWith(rest)) return null;
      break;
    }
    if (rest.startsWith(`000`)) {
      at += 3;
      set = `digits`;
      continue;
    }

    const five = numberIn(bits, at, 5);
    if (five === 4) {
      at += 5;
      set = set === `letters` ? `all` : `letters`;
    } else if (five < 15) {
      text += String(five - 5);
      at += 5;
    } else if (five === 15) {
      text += SEPARATOR;
      at += 5;
      set = `digits`;
      // Some encoders add the latch to digits, which FNC1 has done already. An identifier follows, so it cannot be the start of a latch to letters.
      if (bits.startsWith(`0000`, at)) at += 3;
    } else {
      const [table, first, length] =
        set === `letters`
          ? ([ALPHANUMERIC, 32, 6] as const)
          : five < 29
            ? ([ISO_LETTERS, 64, 7] as const)
            : ([ISO_SYMBOLS, 232, 8] as const);
      if (length > left) return null;
      const character = table.charAt(numberIn(bits, at, length) - first);
      if (character === ``) return null;
      text += character;
      at += length;
    }
  }

  // A digit alone at the end is packed with an FNC1 to make the pair up.
  return text.endsWith(SEPARATOR) ? text.slice(0, -1) : text;
};

/** Whether every element in the text starts with two digits, as every application identifier does. */
const isElements = (text: string): boolean =>
  text.split(SEPARATOR).every((element) => /^\d\d/u.test(element));

/** The GTIN of twelve digits in forty bits, after the digit that comes first, as an element. `null` where a group of three digits is not one. */
const readGtin = (first: number, bits: string, from: number): string | null => {
  let digits = String(first);
  for (let group = 0; group < 4; group++) {
    digits += padded(numberIn(bits, from + group * 10, 10), 3);
  }
  return digits.length === 13
    ? `01${digits}${checkDigit(Array.from(digits, Number))}`
    : null;
};

/** What follows a GTIN when the layout ends there: a weight, and maybe a date. */
const readWeight = (bits: string): string | null => {
  if (bits.length === 60) {
    const weight = numberIn(bits, 45, 15);
    if (bits[4] === `0`) return `3103${padded(weight, 6)}`;
    return weight < 10_000
      ? `3202${padded(weight, 6)}`
      : `3203${padded(weight - 10_000, 6)}`;
  }

  const layout = numberIn(bits, 5, 3);
  const weight = numberIn(bits, 48, 20);
  const date = numberIn(bits, 68, 16);
  // The first of six digits is where the decimal point goes, which is the end of the identifier.
  if (weight > 999_999 || date > 38_400) return null;
  const element = `${layout % 2 === 0 ? `310` : `320`}${Math.floor(weight / 100_000)}${padded(weight % 100_000, 6)}`;
  // One more than the last day of the last year stands for no date.
  if (date === 38_400) return element;
  const [year, month, day] = [
    Math.floor(date / 384),
    (Math.floor(date / 32) % 12) + 1,
    date % 32
  ];
  return `${element}${DATES[layout >> 1]}${padded(year, 2)}${padded(month, 2)}${padded(day, 2)}`;
};

/** Bits up to where the characters start, in the layouts that have those after a GTIN. */
const BEFORE_CHARACTERS: Readonly<Record<string, number>> = {
  1: 48,
  "01100": 50,
  "01101": 60
};

/**
 * What the bits of a symbol say, as GS1 element strings run together, or `null` where they are not a message.
 *
 * `characters` is how many the symbol has, its check character included. A symbol of no fixed length says so in two bits of its own.
 */
export const readExpandedText = (
  bits: string,
  characters: number
): string | null => {
  // The first bit says a 2D component is printed above, which changes nothing here.
  const layout = /^.(?<layout>1|00|010[01]|0110[01]|0111)/u.exec(bits)?.groups
    ?.layout;

  if (layout === `0100` || layout === `0101` || layout === `0111`) {
    const start = layout === `0111` ? 8 : 5;
    if (bits.length !== (layout === `0111` ? 84 : 60)) return null;
    const gtin = readGtin(9, bits, start);
    const weight = readWeight(bits);
    return gtin === null || weight === null ? null : gtin + weight;
  }
  if (layout === undefined) return null;

  let at = 1 + layout.length;
  if (
    numberIn(bits, at, 1) !== characters % 2 ||
    numberIn(bits, at + 1, 1) !== (characters > 14 ? 1 : 0)
  ) {
    return null;
  }
  at += 2;

  if (layout === `00`) {
    const text = readCharacters(bits, at);
    return text !== null && isElements(text) ? text : null;
  }

  // The smallest symbol has thirty-six bits, which is fewer than these layouts always fill.
  if (bits.length < BEFORE_CHARACTERS[layout]) return null;

  if (layout === `1`) {
    const gtin = readGtin(numberIn(bits, at, 4), bits, at + 4);
    const text = readCharacters(bits, at + 44);
    if (gtin === null || text === null) return null;
    return text === `` || isElements(text) ? gtin + text : null;
  }

  // A price: how many of its digits are decimals, for one kind the currency, and then as many digits as it takes.
  const gtin = readGtin(9, bits, at);
  at += 40;
  let price = `39${layout === `01100` ? 2 : 3}${numberIn(bits, at, 2)}`;
  at += 2;
  if (layout === `01101`) {
    const currency = numberIn(bits, at, 10);
    if (currency > 999) return null;
    price += padded(currency, 3);
    at += 10;
  }
  const text = readCharacters(bits, at);
  if (gtin === null || text === null) return null;
  const [amount] = text.split(SEPARATOR);
  return /^\d+$/u.test(amount) && isElements(`00${text}`)
    ? gtin + price + text
    : null;
};
