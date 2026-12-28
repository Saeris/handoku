import { encodeGS1DataBarExpanded } from "etiket";
import { describe, expect, it } from "vite-plus/test";
import { createLinearDecoder } from "../linear/decoder.js";
import { databarExpanded } from "../linear/symbologies/databar-expanded.js";
import type { DecodedSymbol, GrayImage } from "../types.js";
import { renderWidths, rotate } from "./helpers/linear.js";

const decoder = createLinearDecoder({
  timeBudgetMs: 0,
  formats: [`databar_expanded`]
});

const read = (widths: readonly number[]): DecodedSymbol | null =>
  decoder.decode(renderWidths(widths, { height: 8 }));

/** A guard, a character, a finder and a character, as runs from the left guard bar on. */
const PAIR = 21;
const FINDER = 8;

/** Longer and longer numbers under one identifier, two and three, which between them need every number of characters from four to twenty-two. */
const NUMBERS = Array.from({ length: 60 }, (_, i) => {
  const digits = `31415926535897932384`.repeat(3).slice(0, i + 1);
  const elements = [`10`, `21`, `400`]
    .map((name, at) => [name, digits.slice(at * 20, at * 20 + 20)] as const)
    .filter(([, value]) => value !== ``);
  return [
    elements.map(([name, value]) => `(${name})${value}`).join(``),
    elements.map((element) => element.join(``)).join(`\u001D`)
  ] as const;
});

describe(`gS1 DataBar Expanded`, () => {
  it(`reads every length, either way up, because each number of finders has an order of its own`, () => {
    // WHY: ten different orders say which finders there have to be, and a wrong one would show at that length alone.
    const lengths = new Set<number>();
    for (const [text, value] of NUMBERS) {
      const widths = encodeGS1DataBarExpanded(text);
      lengths.add(widths.length);
      const image = renderWidths(widths, { height: 8 });
      for (const seen of [image, rotate(rotate(image))]) {
        const symbol = decoder.decode(seen);
        expect(symbol?.value).toBe(value);
        expect(symbol?.format).toBe(`databar_expanded`);
        expect(symbol?.symbologyIdentifier).toBe(`]e0`);
      }
    }
    expect(lengths.size).toBe(19);
  });

  it.each([
    [`(01)90012345678908(3103)001750`, `01900123456789083103001750`],
    [`(01)90012345678908(3202)000156`, `01900123456789083202000156`],
    [
      `(01)90012345678908(3102)012345(15)261228`,
      `0190012345678908310201234515261228`
    ],
    [`(01)90012345678908(3922)795`, `01900123456789083922795`],
    [`(01)90012345678908(3932)0401234`, `019001234567890839320401234`],
    [
      `(01)00012345678905(10)AB-1(17)261228`,
      `010001234567890510AB-1\u001D17261228`
    ],
    [`(21)a_b?c`, `21a_b?c`]
  ])(
    `reads %s as element strings run together, which is what GS1 parsers take`,
    (text, value) => {
      expect(read(encodeGS1DataBarExpanded(text))?.value).toBe(value);
    }
  );

  it(`reads with dark print right up to its guards, because it has no clear space by design`, () => {
    const widths = encodeGS1DataBarExpanded(`(10)TIGHT`);
    const image = renderWidths(widths, { quiet: 1, surround: 0 });
    expect(decoder.decode(image)?.value).toBe(`10TIGHT`);
  });

  it(`refuses a character from another symbol, which only the checksum can tell`, () => {
    // WHY: the character is a sound one in a place where it could be, so its widths, the finders and the length all hold.
    const one = encodeGS1DataBarExpanded(`(10)ABCDEFGH`);
    const other = encodeGS1DataBarExpanded(`(10)QRSTUVWX`);
    expect(one).toHaveLength(other.length);
    let swapped = 0;
    for (const at of [1 + PAIR, 1 + PAIR + FINDER + 5, 1 + 2 * PAIR]) {
      const mixed = [...one];
      mixed.splice(at, FINDER, ...other.slice(at, at + FINDER));
      if (mixed.join(",") === one.join(",")) continue;
      swapped++;
      expect(read(mixed)).toBeNull();
    }
    expect(swapped).toBeGreaterThan(1);
  });

  it(`refuses a finder that has no place there, though every character is right`, () => {
    // WHY: which finder is where is the only thing in a row that says how the pairs go together, and it is not under the checksum of this symbol, which was computed for the right one.
    const widths = encodeGS1DataBarExpanded(`(10)ABCDEFGH`);
    const at = 1 + PAIR + FINDER;
    const { length } = widths;
    expect(read(widths)).not.toBeNull();
    for (const finder of [
      [1, 1, 4, 6, 3],
      [1, 1, 6, 4, 3],
      [1, 1, 8, 2, 3],
      [1, 1, 5, 6, 2],
      [1, 1, 9, 2, 2]
    ]) {
      const other = [...widths];
      other.splice(at, 5, ...finder);
      expect(other).toHaveLength(length);
      if (other.join(",") === widths.join(",")) continue;
      expect(read(other)).toBeNull();
    }
  });

  it(`refuses a symbol that goes on after its end, because it is a piece of something else`, () => {
    // WHY: with no clear space to ask for, the guard is all there is to say that this is the end.
    const widths = encodeGS1DataBarExpanded(`(10)ABCDEFGH`);
    expect(read([...widths, 4, 3])).not.toBeNull();
    // The last run is the guard bar, or the space after one.
    const wide = [...widths];
    const guard =
      widths.length % 2 === 1 ? widths.length - 1 : widths.length - 2;
    wide[guard] = 4;
    expect(read(wide)).toBeNull();
    wide[guard] = 1;
    wide[0] = 4;
    expect(read(wide)).toBeNull();
  });

  it(`refuses a character drawn wider than the finder beside it, because one symbol is printed at one size`, () => {
    const widths = encodeGS1DataBarExpanded(`(10)ABCDEFGH`);
    for (const from of [1, 1 + PAIR, 1 + PAIR + FINDER + 5]) {
      const other = widths.map((width, i) => {
        const inside = i >= from && i < from + FINDER;
        return width * (inside ? 4 : 3);
      });
      expect(
        decoder.decode(renderWidths(other, { scale: 1, quiet: 30, height: 8 }))
      ).toBeNull();
    }
  });

  it(`refuses a number of characters that no symbol has, rather than looking for the order of their finders`, () => {
    // WHY: twenty-two is the most, and the check character has a few values left above that.
    const widths = encodeGS1DataBarExpanded(NUMBERS[59][0]);
    widths.splice(1, FINDER, 1, 8, 1, 1, 1, 1, 1, 3);
    expect(read(widths)).toBeNull();
  });

  it.each([
    `111326121184111114124332151131114812113153111`,
    `111213261184115212213121413312114811221325111`
  ])(
    `refuses sound bars too few for what they announce, because a caller must never be handed text that no encoder could have meant: %s`,
    (widths) => {
      // WHY: four characters whose bits say that a GTIN starts, which takes five. These came back as 015231258212NaNNaN and 012398237028NaNNaN.
      expect(read(Array.from(widths, Number))).toBeNull();
    }
  );

  it(`refuses a character past twelve bits, because only the check character has those`, () => {
    // WHY: its checksum holds and it would spell 18954 and 879.
    const widths = `121415112184114111315112162221114813223321111`;
    expect(read(Array.from(widths, Number))).toBeNull();
  });

  it(`refuses a symbol that the row ends in, though the row before it left the rest behind`, () => {
    // WHY: one buffer holds every row in turn, and what is past the end of this one is of another.
    const bars = encodeGS1DataBarExpanded(`(10)ABCDEFGH`);
    // It ends with the guard bar, or with a space after that which the paper takes in.
    const widths = [
      30,
      ...bars
        .slice(0, bars.length - 1 + (bars.length % 2))
        .map((width) => width * 3),
      30
    ];
    const edges = [0];
    for (const width of widths) edges.push((edges.at(-1) ?? 0) + width);
    const row = {
      count: widths.length,
      widths: Int32Array.from(widths),
      edges: Int32Array.from(edges)
    };
    const { read: readRow } = databarExpanded();
    expect(readRow(row)?.value).toBe(`10ABCDEFGH`);
    expect(readRow({ ...row, count: row.count - 4 })).toBeNull();
  });

  it(`is not read from half of its height being another symbol's, which would be two readings of one`, () => {
    const top = renderWidths(encodeGS1DataBarExpanded(`(10)ABC`), {
      height: 3
    });
    const bottom = renderWidths(encodeGS1DataBarExpanded(`(10)XYZ`), {
      height: 3
    });
    const image: GrayImage = {
      width: top.width,
      height: 6,
      data: Uint8ClampedArray.from([...top.data, ...bottom.data])
    };
    expect(decoder.decode(image)).toBeNull();
  });
});
