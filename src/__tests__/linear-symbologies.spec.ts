import {
  encodeCodabar,
  encodeCode128,
  encodeCode39,
  encodeCode39Extended,
  encodeCode93,
  encodeCode93Extended,
  encodeGS1128,
  encodeGS1DataBarExpanded,
  encodeGS1DataBarLimited,
  encodeGS1DataBarOmni,
  encodeITF,
  encodeITF14
} from "etiket";
import { describe, expect, it } from "vite-plus/test";
import {
  createLinearDecoder,
  type LinearDecoderOptions
} from "../linear/decoder.js";
import { rankOf } from "../linear/symbologies/databar-characters.js";
import type { DecodedSymbol, GrayImage } from "../types.js";
import { encodeLinear } from "./helpers/bwip.js";
import {
  crop,
  encodeCode128Raw,
  randoms,
  renderWidths,
  type RenderOptions
} from "./helpers/linear.js";

/** Draw widths and read them back. */
const read = (
  widths: readonly number[],
  options: LinearDecoderOptions,
  render?: RenderOptions
): DecodedSymbol | null =>
  createLinearDecoder({ timeBudgetMs: 0, ...options }).decode(
    renderWidths(widths, render)
  );

describe(`code 128`, () => {
  const formats = [`code_128`] as const;

  it(`reads text in every code set, so that lower case, digits and control characters all survive`, () => {
    for (const text of [
      `Wikipedia`,
      `PJJ123C`,
      `0123456789`,
      `Ab1234567890cd`,
      `\u0001A\u001F\r\n`,
      ` !"#$%&'()*+,-./:;<=>?@[\\]^_\`{|}~`
    ]) {
      const symbol = read(encodeCode128(text), { formats });
      expect(symbol?.value).toBe(text);
      expect(symbol?.format).toBe(`code_128`);
      expect(symbol?.symbologyIdentifier).toBe(`]C0`);
    }
  });

  it(`applies a shift to one character only, or the rest of the text comes back in the wrong set`, () => {
    // Start B, "a", SHIFT, control-A, "b". Then start A, "A", SHIFT, "a", "B".
    expect(
      read(encodeCode128Raw([104, 65, 98, 65, 66]), { formats })?.value
    ).toBe(`a\u0001b`);
    expect(
      read(encodeCode128Raw([103, 33, 98, 65, 34]), { formats })?.value
    ).toBe(`AaB`);
  });

  it(`reads FNC4 as Latin-1, because without it an accented name silently becomes another one`, () => {
    // Start B, FNC4, "i" is é. Two in a row latch, one inside the latch is an exception, and two more end it.
    expect(read(encodeCode128Raw([104, 100, 73, 65]), { formats })?.value).toBe(
      `éa`
    );
    expect(
      read(
        encodeCode128Raw([104, 100, 100, 73, 73, 100, 65, 73, 100, 100, 65]),
        { formats }
      )?.value
    ).toBe(`ééaéa`);
  });

  it(`says when a symbol is GS1-128 and separates its elements, because a batch number has no other end`, () => {
    // WHY: with the separator dropped, batch "AB-1" followed by "17260101" is a batch called AB-117260101.
    const symbol = read(encodeGS1128(`(01)09501101530003(10)AB-1(17)260101`), {
      formats
    });
    expect(symbol?.symbologyIdentifier).toBe(`]C1`);
    expect(symbol?.value).toBe(`010950110153000310AB-1\u001D17260101`);
  });

  it(`separates elements inside code set C too, which a GS1-128 of digits never leaves`, () => {
    // Start C, FNC1, 01 02, FNC1, 03.
    const symbol = read(encodeCode128Raw([105, 102, 1, 2, 102, 3]), {
      formats
    });
    expect(symbol?.symbologyIdentifier).toBe(`]C1`);
    expect(symbol?.value).toBe(`0102\u001D03`);
  });

  it(`tells an AIM application indicator from GS1, because only one of them is application identifiers`, () => {
    // Start B, "a", FNC1, "b".
    const symbol = read(encodeCode128Raw([104, 65, 102, 66]), { formats });
    expect(symbol?.symbologyIdentifier).toBe(`]C2`);
    expect(symbol?.value).toBe(`ab`);
  });

  it(`rejects a symbol with any one character replaced, because the check is all that notices`, () => {
    const good = encodeCode128(`TRACK-0042`, { charset: `B` });
    expect(read(good, { formats })?.value).toBe(`TRACK-0042`);
    for (let at = 6; at + 13 < good.length; at += 6) {
      const swapped = [...good];
      // The character "&", which is not in this text.
      swapped.splice(at, 6, 1, 2, 2, 2, 1, 3);
      expect(read(swapped, { formats })).toBeNull();
    }
  });

  it(`reads print whose bars have spread by half a module, where measuring bar by bar would fail`, () => {
    // WHY: this is what a direct thermal label looks like.
    const widths = encodeCode128(`SPREAD-128`);
    expect(read(widths, { formats }, { scale: 4, spread: 2 })?.value).toBe(
      `SPREAD-128`
    );
    expect(read(widths, { formats }, { scale: 4, spread: -2 })?.value).toBe(
      `SPREAD-128`
    );
  });

  it(`reads one pixel per module, which is a long label across a whole phone frame`, () => {
    expect(
      read(encodeCode128(`SSCC 00340123`), { formats }, { scale: 1 })?.value
    ).toBe(`SSCC 00340123`);
  });
});

describe(`interleaved 2 of 5`, () => {
  const formats = [`itf`] as const;

  it(`reads an ITF-14 and says that its check digit holds`, () => {
    const symbol = read(encodeITF(`00012345678905`), { formats });
    expect(symbol?.format).toBe(`itf`);
    expect(symbol?.value).toBe(`00012345678905`);
    expect(symbol?.symbologyIdentifier).toBe(`]I1`);
  });

  it(`rejects fourteen digits whose check digit is wrong, because nothing else in the symbol would notice`, () => {
    const wrong = encodeITF(`00012345678906`);
    expect(read(wrong, { formats })).toBeNull();
    expect(
      read(wrong, { formats, itf: { checkDigit: false } })?.symbologyIdentifier
    ).toBe(`]I0`);
  });

  it(`reads only fourteen digits until told otherwise, because any other even length is also a valid symbol`, () => {
    for (const digits of [`1234`, `070429`, `0053611912`, `1234567890123456`]) {
      const widths = encodeITF(digits);
      expect(read(widths, { formats })).toBeNull();
      expect(
        read(widths, { formats, itf: { lengths: [digits.length] } })?.value
      ).toBe(digits);
    }
  });

  it(`holds to the lengths it was given when they are far apart, not only to the longest`, () => {
    const options = { formats, itf: { lengths: [6, 14] } };
    expect(read(encodeITF(`0704291234`), options)).toBeNull();
    expect(read(encodeITF(`070429`), options)?.value).toBe(`070429`);
  });

  it(`does not read part of a longer symbol as a shorter one, wherever the scan line leaves it`, () => {
    // WHY: this is the misread the symbology is known for. A line at a slant enters or leaves through the top edge, so what it sees is a stretch of the symbol with paper on either side.
    const next = randoms(5);
    const decoder = createLinearDecoder({
      timeBudgetMs: 0,
      formats,
      agreement: 1
    });
    for (let trial = 0; trial < 4; trial++) {
      const digits = Array.from({ length: 24 }, () => Math.floor(next() * 10));
      const widths = encodeITF(digits.join(``));
      for (let cut = 2; cut < widths.length; cut += 2) {
        for (const part of [widths.slice(cut), widths.slice(0, -cut)]) {
          expect(decoder.decode(renderWidths(part, { height: 4 }))).toBeNull();
        }
      }
    }
  });

  it(`requires clear space on both sides, and does not take the edge of the frame for it`, () => {
    // WHY: a symbol cut off by the frame looks the same as one that starts there.
    const decoder = createLinearDecoder({ timeBudgetMs: 0, formats });
    const whole = renderWidths(encodeITF(`00012345678905`), { quiet: 8 });
    const cropped = (left: number, right: number): GrayImage =>
      crop(whole, left, 0, whole.width - left - right, whole.height);

    expect(decoder.decode(whole)?.value).toBe(`00012345678905`);
    expect(decoder.decode(cropped(15, 0))).toBeNull();
    expect(decoder.decode(cropped(0, 15))).toBeNull();
  });
});

describe(`code 39`, () => {
  const formats = [`code_39`] as const;

  it(`reads every character of its alphabet, without the asterisks that frame it`, () => {
    for (const text of [
      `0123456789`,
      `ABCDEFGHIJKLM`,
      `NOPQRSTUVWXYZ`,
      `A-B. C$/+%`
    ]) {
      const symbol = read(encodeCode39(text), { formats });
      expect(symbol?.value).toBe(text);
      expect(symbol?.format).toBe(`code_39`);
      expect(symbol?.symbologyIdentifier).toBe(`]A0`);
    }
  });

  it(`verifies and removes the check character when told there is one, and refuses a code without`, () => {
    // WHY: turned on for codes that have none, it must not eat their last character.
    const options = { formats, code39: { checkCharacter: true } };
    const symbol = read(encodeCode39(`CODE39`, { checkDigit: true }), options);
    expect(symbol?.value).toBe(`CODE39`);
    expect(symbol?.symbologyIdentifier).toBe(`]A3`);
    expect(read(encodeCode39(`CODE39`), options)).toBeNull();
  });

  it(`spells out full ASCII only when asked, because "+A" is also just a plus and an A`, () => {
    const widths = encodeCode39Extended(`aB$1!`);
    const plain = read(widths, { formats });
    const ascii = read(widths, { formats, code39: { fullAscii: true } });
    expect(plain?.value).toBe(`+AB/D1/A`);
    expect(ascii?.value).toBe(`aB$1!`);
    expect(ascii?.symbologyIdentifier).toBe(`]A4`);
  });

  it(`leaves a value as printed when it turns out not to be full ASCII`, () => {
    expect(
      read(encodeCode39(`5% OFF`), { formats, code39: { fullAscii: true } })
        ?.value
    ).toBe(`5% OFF`);
  });
});

describe(`codabar`, () => {
  const formats = [`codabar`] as const;

  it(`reads every character, and drops the letters that only frame it`, () => {
    for (const text of [`1234567890`, `29-4$58:6/0.1+7`]) {
      const symbol = read(encodeCodabar(text), { formats });
      expect(symbol?.value).toBe(text);
      expect(symbol?.format).toBe(`codabar`);
    }
  });

  it(`keeps the framing letters when asked, for the systems that give them a meaning`, () => {
    expect(
      read(encodeCodabar(`3419500`, { start: `B`, stop: `D` }), {
        formats,
        codabar: { startStop: true }
      })?.value
    ).toBe(`B3419500D`);
  });

  it(`refuses one or two characters, which ordinary artwork spells by accident`, () => {
    expect(read(encodeCodabar(`12`), { formats })).toBeNull();
  });
});

/** Code 93 characters between a start and a stop, with no check added. */
const drawCode93 = (text: string): number[] => {
  const characters = Array.from(text, (character) =>
    encodeCode93(character).slice(6, 12)
  ).flat();
  const frame = encodeCode93(`A`);
  return [...frame.slice(0, 6), ...characters, ...frame.slice(-7)];
};

describe(`code 93`, () => {
  const formats = [`code_93`] as const;

  it(`reads its alphabet and full ASCII, whose shifts are unambiguous here`, () => {
    for (const text of [`TEST93`, `CODE 93-$/+%.`]) {
      const symbol = read(encodeCode93(text), { formats });
      expect(symbol?.value).toBe(text);
      expect(symbol?.format).toBe(`code_93`);
    }
    expect(read(encodeCode93Extended(`aB$1!~`), { formats })?.value).toBe(
      `aB$1!~`
    );
  });

  it(`rejects a symbol with any one character replaced`, () => {
    const good = encodeCode93(`ABCDEFGHIJ`);
    expect(read(good, { formats })?.value).toBe(`ABCDEFGHIJ`);
    for (let at = 6; at + 7 < good.length; at += 6) {
      const swapped = [...good];
      // The space, which is not in this text.
      swapped.splice(at, 6, 3, 1, 1, 2, 1, 1);
      expect(read(swapped, { formats })).toBeNull();
    }
  });

  it(`requires both check characters, because each alone lets one symbol in 47 through`, () => {
    const alphabet = `0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. $/+%`;
    const weigh = (text: string): string => {
      let sum = 0;
      for (const [index, character] of Array.from(text).entries()) {
        sum += alphabet.indexOf(character) * (text.length - index);
      }
      return alphabet[sum % 47];
    };

    const first = weigh(`TEST93`);
    const second = weigh(`TEST93${first}`);
    expect(
      read(drawCode93(`TEST93${first}${second}`), { formats })?.value
    ).toBe(`TEST93`);
    // The first check wrong and the second right for it, then the other way round.
    expect(
      read(drawCode93(`TEST93A${weigh(`TEST93A`)}`), { formats })
    ).toBeNull();
    expect(read(drawCode93(`TEST93${first}A`), { formats })).toBeNull();
  });
});

describe(`gS1 DataBar`, () => {
  const formats = [`databar`] as const;

  it(`reads the GTIN across the range of values, because each group of characters has tables of its own`, () => {
    // WHY: a wrong entry in one of them would show in some numbers and not in others.
    const next = randoms(11);
    for (let trial = 0; trial < 60; trial++) {
      const digits = Array.from({ length: 13 }, () =>
        Math.floor(next() * 10)
      ).join(``);
      const symbol = read(
        encodeGS1DataBarOmni(digits),
        { formats },
        { height: 8 }
      );
      expect(symbol?.value.slice(0, 13)).toBe(digits);
      expect(symbol?.format).toBe(`databar`);
    }
  });

  it(`computes the check digit, which is not in the symbol`, () => {
    expect(
      read(encodeGS1DataBarOmni(`2001234567890`), { formats })?.value
    ).toBe(`20012345678909`);
  });

  it(`rejects the halves of two different symbols, which only the checksum can tell apart`, () => {
    const one = encodeGS1DataBarOmni(`2001234567890`);
    const other = encodeGS1DataBarOmni(`0950110153000`);
    // Two guards and a pair of characters around a finder is half of it.
    const mixed = [...one.slice(0, 22), ...other.slice(22)];
    expect(read(mixed, { formats })).toBeNull();
  });

  it(`reads without a quiet zone, because the symbology has none and fruit stickers leave none`, () => {
    expect(
      read(
        encodeGS1DataBarOmni(`2001234567890`),
        { formats },
        { quiet: 1, surround: 0 }
      )?.value
    ).toBe(`20012345678909`);
  });

  it(`reads the same number when a 2D component is announced, which is added to it in the bars`, () => {
    const linked = encodeGS1DataBarOmni(`0950110153000`, { linkage: true });
    expect(linked).not.toEqual(encodeGS1DataBarOmni(`0950110153000`));
    expect(read(linked, { formats })?.value).toBe(`09501101530003`);
  });

  it(`refuses a number that no GTIN has, though the finders spell its checksum`, () => {
    // WHY: the characters can hold twice ten trillion and a little more. Without the limit this is 105832514333725, fifteen digits.
    const widths = Array.from(
      `118121111157112212241112122232115531231113411`,
      Number
    );
    expect(read(widths, { formats })).toBeNull();
  });

  it(`refuses a guard as wide as a bar of data, because with no clear space to ask for it is all that marks the ends`, () => {
    const widths = encodeGS1DataBarOmni(`0950110153000`);
    // The left guard bar, and the right one after its space.
    for (const guard of [0, 43]) {
      expect(read(widths.with(guard, 2), { formats })).not.toBeNull();
      expect(read(widths.with(guard, 4), { formats })).toBeNull();
    }
  });

  it(`lets one edge of a finder be out by less than half a module and not by more, because the next finder is an edge or two away`, () => {
    // WHY: the two finders spell the checksum, and are the only part of the symbol that nothing else checks.
    const widths = encodeGS1DataBarOmni(`0950110153000`).map((w) => w * 10);
    const moved = (by: number): number[] =>
      widths.with(10, widths[10] + by).with(11, widths[11] - by);
    const options = { scale: 1, quiet: 100, height: 8 };
    for (const by of [-4, 4]) {
      expect(read(moved(by), { formats }, options)?.value).toBe(
        `09501101530003`
      );
    }
    for (const by of [-6, 6]) {
      expect(read(moved(by), { formats }, options)).toBeNull();
    }
  });

  it(`gives no value to widths that are no character, because the number that comes out belongs to another one`, () => {
    expect(rankOf([8, 2, 1, 1], 8, false)).not.toBeNull();
    expect(rankOf([9, 1, 1, 1], 8, false)).toBeNull();
  });
});

describe(`asking for formats`, () => {
  const samples = {
    code_128: encodeCode128(`HELLO-128`),
    itf: encodeITF(`00012345678905`),
    code_39: encodeCode39(`HELLO39`),
    codabar: encodeCodabar(`1234567`),
    code_93: encodeCode93(`HELLO93`),
    databar: encodeGS1DataBarOmni(`2001234567890`),
    databar_expanded: encodeGS1DataBarExpanded(`(01)20012345678909(10)AB1`),
    databar_limited: encodeGS1DataBarLimited(`0950110153000`).slice(0, 45),
    code_11: encodeLinear(`code11`, `12345678901`, { includecheck: true }),
    msi: encodeLinear(`msi`, `12345678`, {
      includecheck: true,
      checktype: `mod10`
    }),
    telepen: encodeLinear(`telepen`, `HELLO-T`),
    code_32: encodeLinear(`code32`, `12345678`),
    pzn: encodeLinear(`pzn`, `1234567`, { pzn8: true })
  } as const;
  const names = Object.keys(samples) as (keyof typeof samples)[];
  const msi = { lengths: [8] };

  it(`reads none of them by default, because a caller looking up products cannot use a shipping label`, () => {
    for (const name of names) expect(read(samples[name], {})).toBeNull();
  });

  it(`never reads one symbology as another, alone or all together`, () => {
    // WHY: a fragment of one matching inside another is where every misread this decoder has had came from.
    for (const present of names) {
      expect(read(samples[present], { formats: names, msi })?.format).toBe(
        present
      );
      for (const asked of names) {
        // A medicine number is a Code 39, and comes back as one from a decoder that was asked for nothing else.
        const isCode39 = present === `code_32` || present === `pzn`;
        if (asked === present || (isCode39 && asked === `code_39`)) continue;
        expect(
          read(samples[present], { formats: [asked], agreement: 1, msi })
        ).toBeNull();
      }
    }
  });

  it(`reads an ITF-14 inside its bearer bars, which is how a carton is printed`, () => {
    expect(encodeITF14(`0001234567890`)).toHaveLength(77);
    const image = renderWidths(samples.itf, { height: 60 });
    // Thick bars above and below, touching the symbol.
    image.data.fill(0, 0, image.width * 10);
    image.data.fill(0, image.width * 50);
    expect(
      createLinearDecoder({ timeBudgetMs: 0, formats: [`itf`] }).decode(image)
        ?.value
    ).toBe(`00012345678905`);
  });

  it(`refuses a format it cannot read, or the caller waits for one that never comes`, () => {
    expect(() => createLinearDecoder({ formats: [`qr_code`] })).toThrow(
      /handoku: .*qr_code/
    );
    expect(() => createLinearDecoder({ formats: [] })).toThrow(/handoku:/);
    expect(() =>
      createLinearDecoder({ formats: [`itf`], itf: { lengths: [13] } })
    ).toThrow(/handoku: itf lengths/);
  });
});
