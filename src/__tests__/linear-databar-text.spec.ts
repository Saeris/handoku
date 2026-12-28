import { describe, expect, it } from "vite-plus/test";
import { readExpandedText } from "../linear/symbologies/databar-text.js";
import { randoms } from "./helpers/linear.js";

const binary = (value: number, length: number): string =>
  value.toString(2).padStart(length, `0`);

/** A pair of digits, `F` for FNC1, as they are packed. */
const pair = (digits: string): string => {
  const [a, b] = Array.from(digits, (digit) =>
    digit === `F` ? 10 : Number(digit)
  );
  return binary(a * 11 + b + 8, 7);
};
const pairs = (...digits: string[]): string => digits.map(pair).join(``);

/** Twelve digits in forty bits. */
const twelve = (digits: string): string =>
  (digits.match(/.{3}/g) ?? [])
    .map((group) => binary(Number(group), 10))
    .join(``);

const TO_LETTERS = `0000`;
const TO_DIGITS = `000`;
const OTHER_SET = `00100`;
const FNC1 = `01111`;
/** Capitals as both sets of letters have them: six bits in the first, seven in the second. */
const short = (letters: string): string =>
  Array.from(letters, (letter) => binary(letter.charCodeAt(0) - 33, 6)).join(
    ``
  );
const long = (letters: string): string =>
  Array.from(letters, (letter) =>
    binary(letter.charCodeAt(0) - (letter > `Z` ? 7 : 1), 7)
  ).join(``);

/** Read a message as the smallest symbol for it would hold it, filled up as an encoder does, and with its size in the two bits kept for that. */
const read = (
  layout: string,
  content: string,
  { mode = `digits`, fill = OTHER_SET }: { mode?: string; fill?: string } = {}
): string | null => {
  const used = 1 + layout.length + 2 + content.length;
  const characters = Math.max(3, Math.ceil(used / 12)) + 1;
  const size = `${characters % 2}${characters > 14 ? 1 : 0}`;
  const left = (characters - 1) * 12 - used;
  const filled = (
    (mode === `digits` ? TO_LETTERS : ``) + fill.repeat(40)
  ).slice(0, left);
  return readExpandedText(`0${layout}${size}${content}${filled}`, characters);
};

/** One of the layouts of fixed length, which say nothing about their size and are not filled up. */
const readFixed = (layout: string, content: string): string | null => {
  const bits = `0${layout}${content}`;
  return readExpandedText(bits, bits.length / 12 + 1);
};

const GTIN = twelve(`001234567890`);
/** What {@link GTIN} is with the nine these layouts put in front. */
const ITEM = `0190012345678908`;

describe(`the text of a DataBar Expanded`, () => {
  it(`keeps the sets of characters apart, because the same bits are other letters in each`, () => {
    expect(read(`00`, pairs(`10`, `12`, `34`))).toBe(`101234`);
    expect(
      read(`00`, pairs(`10`) + TO_LETTERS + short(`AB`), { mode: `letters` })
    ).toBe(`10AB`);
    expect(
      read(
        `00`,
        pairs(`10`) + TO_LETTERS + short(`A`) + OTHER_SET + long(`Ab`),
        { mode: `letters` }
      )
    ).toBe(`10AAb`);
    expect(
      read(
        `00`,
        pairs(`10`) + TO_LETTERS + short(`A`) + TO_DIGITS + pairs(`12`, `34`)
      )
    ).toBe(`10A1234`);
  });

  it(`reads the punctuation of the larger set, which no other test spells out`, () => {
    const symbols = `!"%&'()*+,-./:;<=>?_ `;
    const bits = Array.from(symbols, (_, i) => binary(232 + i, 8)).join(``);
    expect(
      read(`00`, pairs(`10`) + TO_LETTERS + OTHER_SET + bits, {
        mode: `letters`
      })
    ).toBe(`10${symbols}`);
  });

  it(`separates elements that have no length of their own, because nothing else says where a batch number ends`, () => {
    expect(
      read(
        `00`,
        pairs(`10`) + TO_LETTERS + short(`A`) + FNC1 + pairs(`21`, `55`)
      )
    ).toBe(`10A\u001D2155`);
    expect(read(`00`, pairs(`10`, `5F`, `21`, `55`))).toBe(`105\u001D2155`);
  });

  it(`does not report the FNC1 that makes a pair of the last digit, which is not a separator`, () => {
    expect(read(`00`, pairs(`10`, `12`, `3F`))).toBe(`10123`);
  });

  it(`reads a last digit of four bits, which is all there is room for in some symbols`, () => {
    // 1 + 2 + 2 + 6 pairs is 47 bits, so another pair and the digit in four bits, one more than it is, make 58 of 60.
    const digits = pairs(`10`, `12`, `34`, `56`, `78`, `90`, `12`);
    expect(read(`00`, digits.slice(0, 49) + binary(4, 4), { fill: `0` })).toBe(
      `101234567890123`
    );
    // The two bits after it are nothing, so they are not set.
    expect(
      read(`00`, `${digits.slice(0, 49) + binary(4, 4)}1`, { fill: `0` })
    ).toBeNull();
    // Ten is the nine, and what is above it would be printed as two digits.
    expect(read(`00`, digits.slice(0, 49) + binary(10, 4), { fill: `0` })).toBe(
      `101234567890129`
    );
    expect(
      read(`00`, digits.slice(0, 49) + binary(11, 4), { fill: `0` })
    ).toBeNull();
  });

  it.each([
    [`0100`, 1750, `3103001750`],
    [`0101`, 156, `3202000156`],
    [`0101`, 10_156, `3203000156`]
  ])(
    `reads a weight in the layout made for it: %s with %i`,
    (layout, weight, element) => {
      // WHY: the same field means grams under one identifier and pounds under another, and one of them starts counting at ten thousand.
      expect(readFixed(layout, GTIN + binary(weight, 15))).toBe(ITEM + element);
    }
  );

  it.each([
    [`000`, `3102012345`, `11`],
    [`001`, `3202012345`, `11`],
    [`010`, `3102012345`, `13`],
    [`011`, `3202012345`, `13`],
    [`100`, `3102012345`, `15`],
    [`101`, `3202012345`, `15`],
    [`110`, `3102012345`, `17`],
    [`111`, `3202012345`, `17`]
  ])(
    `reads a weight and a date in the layout made for them: 0111%s`,
    (kind, weight, date) => {
      // WHY: which date it is, sell-by or packed on, is only in these bits.
      const bits = GTIN + binary(212_345, 20);
      const day = (26 * 12 + 11) * 32 + 28;
      expect(readFixed(`0111${kind}`, bits + binary(day, 16))).toBe(
        `${ITEM}${weight}${date}261228`
      );
      // The number after the last day of the last year.
      expect(readFixed(`0111${kind}`, bits + binary(38_400, 16))).toBe(
        ITEM + weight
      );
    }
  );

  it(`reads a price, with its currency where it has one, and what comes after it`, () => {
    expect(read(`01100`, GTIN + binary(2, 2) + pairs(`79`, `5F`))).toBe(
      `${ITEM}3922795`
    );
    expect(
      read(
        `01101`,
        GTIN + binary(2, 2) + binary(40, 10) + pairs(`12`, `3F`, `10`, `77`)
      )
    ).toBe(`${ITEM}3932040123\u001D1077`);
  });

  it(`reads a GTIN of any kind, alone or with more after it`, () => {
    const gtin = binary(1, 4) + GTIN;
    expect(read(`1`, gtin)).toBe(`0110012345678902`);
    expect(read(`1`, gtin + pairs(`10`, `77`))).toBe(`01100123456789021077`);
  });

  it(`reads the same with the bit set that announces a 2D component above, which this reader does not read`, () => {
    const bits = `0100${GTIN}${binary(1750, 15)}`;
    expect(readExpandedText(`1${bits}`, 6)).toBe(`${ITEM}3103001750`);
  });

  it(`reads the latch some encoders put after an FNC1, though FNC1 is one itself`, () => {
    // WHY: five of the pictures in ZXing's tests are drawn like this, so labels are.
    const batch = pairs(`10`) + TO_LETTERS + short(`A`) + FNC1;
    expect(read(`00`, batch + TO_DIGITS + pairs(`42`))).toBe(`10A\u001D42`);
  });
});

describe(`bits that are no message`, () => {
  // WHY, for all of them: the checksum passes one wrong symbol in 211, and what the bits then spell would be reported as text.
  const FIELD = pairs(`10`, `12`, `34`, `56`);

  it(`are refused when the size they give is not the size of the symbol`, () => {
    const bits = `000`;
    // Thirty-three bits and a filling of three, in three characters and the check character.
    const content = `${FIELD}000`;
    expect(readExpandedText(`${bits}00${content}`, 4)).toBe(`10123456`);
    expect(readExpandedText(`${bits}10${content}`, 4)).toBeNull();
    expect(readExpandedText(`${bits}01${content}`, 4)).toBeNull();
  });

  it(`are refused when they do not end as an encoder ends them`, () => {
    const batch = pairs(`10`) + TO_LETTERS + short(`ABC`);
    expect(read(`00`, batch, { mode: `letters` })).toBe(`10ABC`);
    expect(read(`00`, batch, { mode: `letters`, fill: `01` })).toBeNull();
    // The filling, once begun, goes on to the end.
    const filled = batch + OTHER_SET + OTHER_SET;
    expect(read(`00`, filled, { mode: `letters` })).toBe(`10ABC`);
    expect(read(`00`, filled + short(`D`), { mode: `letters` })).toBeNull();
    // Too few bits for a pair hold a digit and zeros, or are filling as well.
    expect(readExpandedText(`00000${FIELD}001`, 4)).toBeNull();
  });

  it(`are refused when there are fewer than the layout fills, because a caller must never be handed a number read from bits that are not there`, () => {
    // WHY: the smallest symbol has thirty-six bits and a GTIN with its digits needs forty-eight. The rest of it came back as `NaN`, padded to three characters like any other group, from one in thirteen of such symbols with sound bars and any content.
    const gtin = binary(1, 4) + GTIN;
    expect(readExpandedText(`0100${gtin.slice(0, 32)}`, 4)).toBeNull();
    expect(readExpandedText(`0110${gtin}`, 5)).toBe(`0110012345678902`);
    // The same for the two with a price: forty-eight bits, and for the second sixty and no amount.
    for (const layout of [`01100`, `01101`]) {
      expect(readExpandedText(`0${layout}10${GTIN}`, 5)).toBeNull();
    }
    expect(
      readExpandedText(`00110100${GTIN}${binary(2, 2)}${binary(40, 10)}`, 6)
    ).toBeNull();
  });

  it(`spell text or nothing whatever they are, because one wrong symbol in 211 gets this far`, () => {
    const next = randoms(17);
    let spelt = 0;
    for (let trial = 0; trial < 40_000; trial++) {
      const characters = 3 + (trial % 5);
      const bits = Array.from({ length: characters }, () =>
        binary(Math.floor(next() * 4096), 12)
      ).join(``);
      const text = readExpandedText(bits, characters + 1);
      if (text === null) continue;
      spelt++;
      expect(text.replaceAll(`\u001D`, ``)).toMatch(/^\d\d[ -~]*$/u);
      expect(text).not.toMatch(/NaN|undefined/u);
      if (bits[1] === `1`) expect(text).toMatch(/^01\d{14}(?:\d\d|$)/u);
    }
    expect(spelt).toBeGreaterThan(1000);
  });

  it(`are refused when a group of three digits is a thousand or more`, () => {
    const wrong = GTIN.slice(0, 30) + binary(1000, 10);
    expect(readFixed(`0100`, wrong + binary(1750, 15))).toBeNull();
    expect(read(`1`, binary(1, 4) + wrong)).toBeNull();
    expect(read(`1`, binary(10, 4) + GTIN)).toBeNull();
    const price = binary(2, 2) + binary(1000, 10) + pairs(`12`);
    expect(read(`01101`, GTIN + price)).toBeNull();
  });

  it(`are refused when a weight or a date is past the largest there is`, () => {
    const date = binary(38_400, 16);
    expect(readFixed(`0111000`, GTIN + binary(999_999, 20) + date)).toBe(
      `${ITEM}3109099999`
    );
    expect(
      readFixed(`0111000`, GTIN + binary(1_000_000, 20) + date)
    ).toBeNull();
    expect(
      readFixed(`0111000`, GTIN + binary(212_345, 20) + binary(38_401, 16))
    ).toBeNull();
  });

  it(`are refused when a layout of one length has another`, () => {
    const weighed = GTIN + binary(1750, 15);
    expect(readFixed(`0100`, weighed)).not.toBeNull();
    expect(readFixed(`0100`, `${weighed}${`0`.repeat(12)}`)).toBeNull();
    expect(readFixed(`0100`, weighed.slice(0, -12))).toBeNull();
  });

  it(`are refused when an element does not start with digits, as every identifier does`, () => {
    expect(
      read(`00`, TO_LETTERS + short(`ABC`), { mode: `letters` })
    ).toBeNull();
    const batch = pairs(`10`, `5F`) + TO_LETTERS + short(`ABC`);
    expect(read(`00`, batch, { mode: `letters` })).toBeNull();
    expect(read(`00`, pairs(`10`, `5F`, `2F`, `21`))).toBeNull();
    expect(read(`00`, ``)).toBeNull();
    // Nor after the layouts that write the first identifiers themselves.
    const letters = TO_LETTERS + short(`ABC`);
    const gtin = binary(1, 4) + GTIN;
    expect(read(`1`, gtin + letters, { mode: `letters` })).toBeNull();
    expect(read(`1`, gtin + pairs(`10`) + letters, { mode: `letters` })).toBe(
      `011001234567890210ABC`
    );
    const price = GTIN + binary(2, 2) + pairs(`79`, `5F`);
    expect(read(`01100`, price + letters, { mode: `letters` })).toBeNull();
    expect(
      read(`01100`, price + pairs(`10`) + letters, { mode: `letters` })
    ).toBe(`${ITEM}3922795\u001D10ABC`);
  });

  it(`are refused when a price is not a number, or is missing`, () => {
    const price = GTIN + binary(2, 2);
    expect(read(`01100`, price)).toBeNull();
    expect(
      read(`01100`, price + TO_LETTERS + short(`EUR`), { mode: `letters` })
    ).toBeNull();
  });

  it(`are refused when a character is one no set has`, () => {
    const letters = pairs(`10`) + TO_LETTERS;
    expect(read(`00`, `${letters}111111`, { mode: `letters` })).toBeNull();
    expect(
      read(`00`, `${letters}${OTHER_SET}11111101`, { mode: `letters` })
    ).toBeNull();
  });
});
