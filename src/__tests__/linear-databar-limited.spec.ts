import { encodeEAN8, encodeGS1DataBarLimited, encodeITF } from "etiket";
import { describe, expect, it } from "vite-plus/test";
import { createLinearDecoder } from "../linear/decoder.js";
import type { DecodedSymbol } from "../types.js";
import {
  crop,
  randoms,
  renderWidths,
  rotate,
  type RenderOptions
} from "./helpers/linear.js";

const decoder = createLinearDecoder({
  timeBudgetMs: 0,
  formats: [`databar_limited`]
});

const read = (
  widths: readonly number[],
  render?: RenderOptions
): DecodedSymbol | null =>
  decoder.decode(renderWidths(widths, { height: 8, ...render }));

/** From the left guard bar to the right one, without the clear space some encoders add. */
const encode = (gtin: string, linkage = false): number[] =>
  encodeGS1DataBarLimited(gtin, { linkage }).slice(0, 45);

/** Runs in each of its three characters. */
const CHARACTER = 14;

/** What the check character has to stand for, from the runs of the other two. */
const remainderOf = (widths: readonly number[]): number => {
  const data = [
    ...widths.slice(1, 1 + CHARACTER),
    ...widths.slice(1 + 2 * CHARACTER, 1 + 3 * CHARACTER)
  ];
  let weight = 1;
  let sum = 0;
  for (const modules of data) {
    sum += modules * weight;
    weight = (weight * 3) % 89;
  }
  return sum % 89;
};

describe(`gS1 DataBar Limited`, () => {
  it(`reads the GTIN across the range of values, either way up, because each group of characters has tables of its own`, () => {
    // WHY: a wrong entry in one of them would show in some numbers and not in others.
    const next = randoms(5);
    for (let trial = 0; trial < 80; trial++) {
      const digits = Array.from({ length: 13 }, (_, i) =>
        Math.floor(next() * (i === 0 ? 2 : 10))
      ).join(``);
      const image = renderWidths(encode(digits), { height: 8 });
      for (const seen of [image, rotate(rotate(image))]) {
        const symbol = decoder.decode(seen);
        expect(symbol?.value.slice(0, 13)).toBe(digits);
        expect(symbol?.format).toBe(`databar_limited`);
        expect(symbol?.symbologyIdentifier).toBe(`]e0`);
      }
    }
  });

  it(`computes the check digit, which is not in the symbol`, () => {
    expect(read(encode(`1501234567890`))?.value).toBe(`15012345678907`);
  });

  it(`reads the same number when a 2D component is announced, which is added to it in the bars`, () => {
    expect(read(encode(`1501234567890`, true))?.value).toBe(`15012345678907`);
  });

  it(`refuses a character from another symbol, which only the check character can tell`, () => {
    // WHY: the character is a sound one in the right place, and every GTIN is some product.
    const one = encode(`0950110153000`);
    const other = encode(`1501234567890`);
    for (const character of [0, 1, 2]) {
      const at = 1 + character * CHARACTER;
      const mixed = [...one];
      mixed.splice(at, CHARACTER, ...other.slice(at, at + CHARACTER));
      expect(mixed).not.toEqual(one);
      expect(read(mixed)).toBeNull();
    }
  });

  it(`asks for five modules of clear space on its right and for a little on its left, because without them it is a piece of something else`, () => {
    // WHY: the standard added those on the right after pieces of a UPC-A were read as this. On the left it asks for none, and other bars that near are a guard.
    const widths = encode(`0950110153000`);
    // Each side has a bar beyond it, and then paper.
    const beside = (left: number, right: number): number[] => [
      2,
      left,
      ...widths,
      right,
      2
    ];
    expect(read(beside(2, 5))?.value).toBe(`09501101530003`);
    expect(read(beside(1, 5))).toBeNull();
    expect(read(beside(5, 4))).toBeNull();
  });

  it(`reads one cropped to its first bar but not to its last, because the clear space it is printed with is on the right`, () => {
    const image = renderWidths(encode(`0950110153000`), { height: 8 });
    const cropped = (left: number, right: number): DecodedSymbol | null => {
      const from = (10 - left) * 3;
      const width = image.width - from - (10 - right) * 3;
      return decoder.decode(crop(image, from, 0, width, 8));
    };
    expect(cropped(1, 5)?.value).toBe(`09501101530003`);
    expect(cropped(0, 5)).toBeNull();
    // The edge of the frame is no clear space, because more bars may be behind it.
    expect(cropped(5, 4)).toBeNull();
  });

  it(`refuses a guard as wide as a bar of data, because a symbol does not start there`, () => {
    const widths = encode(`0950110153000`);
    for (const guard of [0, 43, 44]) {
      const other = [...widths];
      other[guard] = 4;
      expect(read(other)).toBeNull();
    }
  });

  it.each([`47350783009570`, `21857793650652`])(
    `is not found in the end of a whole ITF, which has clear space beyond it: %s`,
    (code) => {
      // WHY: one in a million of them ends like this, upside down, and each gave the number of some other product.
      const image = renderWidths(encodeITF(code), { height: 8 });
      expect(decoder.decode(rotate(rotate(image)))).toBeNull();
    }
  );

  it.each([
    [`01104734486228`, `111311171337113131121311313123115531311151311`],
    [`08560105104413`, `141312131355112231213121422112118321114131411`],
    [`01182977594887`, `111312161355113212321111123223114723113123211`],
    [`01684073824214`, `111412151337113232111213131123117511114141311`],
    [`00116059781903`, `111113171319112212124131312113115531117111311`],
    [`01684284228269`, `111412151319113131131212231213115531121134311`]
  ])(
    `is not found in a whole DataBar, whose bars pass every check there is: %s`,
    (gtin, bars) => {
      // WHY: that is one in five million, with clear space on both sides and the same number of bars, and each gave the number of some other product. Only that the widths fit badly tells them apart, so it has to at every size.
      const widths = Array.from(bars, Number);
      const itself = createLinearDecoder({
        timeBudgetMs: 0,
        formats: [`databar`]
      });
      expect(itself.decode(renderWidths(widths))?.value).toBe(gtin);
      for (const scale of [2, 3, 5, 12]) {
        expect(read(widths, { scale })).toBeNull();
      }
    }
  );

  it.each([
    [`66140726`, `95186573`],
    [`50285754`, `25186352`],
    [`56180541`, `19186467`]
  ])(
    `is not found in the guard of an EAN-8 and the whole one to its right: %s %s`,
    (left, right) => {
      // WHY: these are whole modules of a Limited too, so nothing but the bars beyond the guard gives them away. They came back as 03596642041640, 03585379148876 and 03588245384217.
      const pair = [...encodeEAN8(left).bars, 7, ...encodeEAN8(right).bars];
      expect(read(pair)).toBeNull();
    }
  );

  it(`allows less unevenness the larger it is, because what rounding to pixels explains in a small one nothing explains in a large one`, () => {
    // WHY: a limit wide enough for the small ones lets the bars of other symbols through at any size.
    const widths =
      `3 4 9 12 11 12 12 8 3 8 9 3 5 4 4 3 4 6 10 6 2 5 3 5 4 13 3 5 4 7 5 4 19 15 4 5 4 3 9 4 9 2 12 5 5`
        .split(` `)
        .map(Number);
    expect(read(widths, { scale: 1, quiet: 40 })?.value).toBe(`09105990760703`);
    expect(read(widths, { scale: 10, quiet: 40 })).toBeNull();
  });

  it(`refuses a character drawn wider than the rest, because one symbol is printed at one size`, () => {
    const widths = encode(`0950110153000`);
    for (const wide of [0, 1, 2]) {
      const other = widths.map((width, i) => {
        const inside = Math.floor((i - 1) / CHARACTER) === wide;
        return width * (inside ? 4 : 3);
      });
      expect(read(other, { scale: 1, quiet: 30 })).toBeNull();
    }
    expect(
      read(
        widths.map((width) => width * 3),
        { scale: 1, quiet: 30 }
      )
    ).not.toBeNull();
  });

  it(`refuses a check character that is not one of the eighty-nine, because it is what tells this from other bars`, () => {
    // WHY: its last two elements are always one module each. Without them the rest still stands for a remainder, sometimes the right one.
    let tried = 0;
    for (let number = 0; number < 40; number++) {
      const widths = encode(String(950_110_153_000 + number).padStart(13, `0`));
      for (const last of [2 * CHARACTER - 1, 2 * CHARACTER]) {
        for (let at = 1 + CHARACTER; at < last; at++) {
          if (widths[at] < 2) continue;
          const other = [...widths];
          other[at]--;
          other[last]++;
          tried++;
          expect(read(other)).toBeNull();
        }
      }
    }
    expect(tried).toBeGreaterThan(200);
  });

  it(`refuses a number that no GTIN has, though the check character agrees`, () => {
    // WHY: numbers from two trillion on are not used, and cut to fourteen digits they would be somebody's.
    const beyond = Array.from(`36161111111111`, Number);
    let made = 0;
    for (let left = 1; left < 900 && made === 0; left++) {
      // Another character on the left each time, because that is the one replaced.
      const widths = encode(String(left * 2_013_571).padStart(13, `0`));
      const other = [...widths];
      other.splice(1, CHARACTER, ...beyond);
      if (remainderOf(other) !== remainderOf(widths)) continue;
      made++;
      expect(read(widths)).not.toBeNull();
      expect(read(other)).toBeNull();
    }
    expect(made).toBe(1);
  });
});
