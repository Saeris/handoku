import { encodeCode39 } from "etiket";
import { describe, expect, it } from "vite-plus/test";
import {
  createLinearDecoder,
  type LinearDecoderOptions
} from "../linear/decoder.js";
import type { BarcodeFormat, DecodedSymbol, GrayImage } from "../types.js";
import { encodeLinear } from "./helpers/bwip.js";
import { randoms, renderWidths, widthsOf } from "./helpers/linear.js";

/** Draw widths and read them back. */
const read = (
  widths: readonly number[],
  formats: readonly BarcodeFormat[],
  code39?: LinearDecoderOptions["code39"]
): DecodedSymbol | null =>
  createLinearDecoder({ timeBudgetMs: 0, formats, code39 }).decode(
    renderWidths(widths)
  );

const digitsFrom = (next: () => number, length: number): string =>
  Array.from({ length }, () => Math.floor(next() * 10)).join(``);

describe(`code 32`, () => {
  const ITALIAN = [`code_32`] as const;

  it(`reads the nine digits with the A that is printed before them, because the bars say neither`, () => {
    const next = randoms(5);
    for (let trial = 0; trial < 40; trial++) {
      const digits = digitsFrom(next, 8);
      const bars = encodeLinear(`code32`, digits);
      const symbol = read(bars, ITALIAN);
      expect(symbol?.format).toBe(`code_32`);
      expect(symbol?.value).toMatch(/^A\d{9}$/);
      expect(symbol?.value.slice(1, 9)).toBe(digits);
      // The same bars without the name are six letters and digits.
      expect(read(bars, [`code_39`])?.value).toMatch(/^[0-9B-Z]{6}$/);
    }
  });

  it(`spells and draws it as zint does`, () => {
    expect(read(encodeCode39(`3PRM8N`), ITALIAN)?.value).toBe(`A123456788`);
    expect(
      read(
        widthsOf(
          `1001011011010101101001011010110010110101011011010010101100101101011010010101101010101100110100101101101`
        ),
        ITALIAN
      )?.value
    ).toBe(`A345678902`);
  });

  it(`refuses a wrong check digit, which is all that tells it from six letters of anything else`, () => {
    // The next number has the same eight digits and another check digit, and comes in the last character.
    expect(read(encodeCode39(`3PRM8N`), ITALIAN)).not.toBeNull();
    for (const wrong of [`3PRM8M`, `3PRM8P`, `3PRM7N`, `4PRM8N`]) {
      expect(read(encodeCode39(wrong), ITALIAN)).toBeNull();
      expect(read(encodeCode39(wrong), [`code_39`, `code_32`])).toMatchObject({
        format: `code_39`,
        value: wrong
      });
    }
  });

  it(`refuses letters and lengths it does not have, and a number of ten digits`, () => {
    // The last is 1000000010, whose first nine digits would pass.
    for (const text of [`3PRM8`, `03PRM8N`, `XTPLJB`]) {
      expect(read(encodeCode39(text), ITALIAN)).toBeNull();
    }
    // Its alphabet has no vowels, and each is somewhere a digit could pass the check.
    for (const vowel of `AEIO`) {
      for (let at = 0; at < 6; at++) {
        for (const good of [`3PRM8N`, `0B0TSD`]) {
          const text = good.slice(0, at) + vowel + good.slice(at + 1);
          expect(read(encodeCode39(text), ITALIAN)).toBeNull();
        }
      }
    }
  });
});

describe(`pZN`, () => {
  const GERMAN = [`pzn`] as const;

  it(`reads seven digits and eight, without the dash that only says what they are`, () => {
    for (const [data, digits] of [
      [`123456`, `1234562`],
      [`1234567`, `12345678`],
      [`2758089`, `27580899`]
    ]) {
      const bars = encodeLinear(`pzn`, data, { pzn8: data.length === 7 });
      expect(read(bars, GERMAN)).toMatchObject({
        format: `pzn`,
        value: digits
      });
      expect(read(bars, [`code_39`])?.value).toBe(`-${digits}`);
    }
    // As zint draws the last of them.
    expect(
      read(
        widthsOf(
          `1001011011010100101011011010110010101101010010110110110100110101011010010110101010011011010110100101101010110010110101011001011010100101101101`
        ),
        GERMAN
      )?.value
    ).toBe(`27580899`);
  });

  it.each([`1234562`, `12345678`])(
    `refuses %s with any one digit changed, which its weights always notice`,
    (good) => {
      expect(read(encodeCode39(`-${good}`), GERMAN)?.value).toBe(good);
      for (let at = 0; at < good.length; at++) {
        for (let digit = 0; digit < 10; digit++) {
          const wrong = good.slice(0, at) + digit + good.slice(at + 1);
          if (wrong === good) continue;
          expect(read(encodeCode39(`-${wrong}`), GERMAN)).toBeNull();
        }
      }
    }
  );

  it(`refuses a number whose check comes to ten, because there is none`, () => {
    // 1000006 comes to ten, and 0 is what is left of it in one digit.
    for (let digit = 0; digit < 10; digit++) {
      expect(read(encodeCode39(`-1000006${digit}`), GERMAN)).toBeNull();
    }
  });

  it(`refuses a code without the dash, or with letters in it`, () => {
    for (const text of [`12345678`, `91234562`, `-1234567A`, `-123456789`]) {
      expect(read(encodeCode39(text), GERMAN)).toBeNull();
    }
  });
});

/** A symbol with one more bar after it, so many modules from its last. */
const withBarAfter = (
  bars: readonly number[],
  distance: number,
  tone: number
): GrayImage => {
  const scale = 4;
  const image = renderWidths(bars, { scale, quiet: 14 });
  const end = 14 + bars.reduce((sum, width) => sum + width, 0);
  for (let y = 0; y < image.height; y++) {
    const from = y * image.width + (end + distance) * scale;
    image.data.fill(tone, from, from + scale);
  }
  return image;
};
const decode = (asked: BarcodeFormat, image: GrayImage): string | undefined =>
  createLinearDecoder({ timeBudgetMs: 0, formats: [asked] }).decode(image)
    ?.value;

describe(`what is beside a medicine number`, () => {
  const SYMBOLS = [
    [`pzn`, encodeLinear(`pzn`, `1234567`, { pzn8: true }), `12345678`],
    [`code_32`, encodeCode39(`3PRM8N`), `A123456788`]
  ] as const;

  it.each(SYMBOLS)(
    `is paper and not a bar too faint for the threshold, or a %s is a piece of something longer`,
    (format, bars, value) => {
      // WHY: 31017247 came back as 3101724, out of focus. Its last digit passed for the asterisk that closes the symbol, and the thin first bar of the asterisk was too faint to be one.
      for (const distance of [2, 4]) {
        const faint = withBarAfter(bars, distance, 150);
        expect(decode(format, faint)).toBeUndefined();
        // Asked for as what it is printed as, it is what the bars say.
        expect(decode(`code_39`, faint)).toBeDefined();
        expect(decode(format, withBarAfter(bars, distance, 230))).toBe(value);
      }
      // Other print has to be farther away than from any other Code 39.
      expect(decode(format, withBarAfter(bars, 8, 0))).toBe(value);
      expect(decode(format, withBarAfter(bars, 5, 0))).toBeUndefined();
      expect(decode(`code_39`, withBarAfter(bars, 5, 0))).toBeDefined();
    }
  );
});

describe(`a medicine number near the edge of the frame`, () => {
  const BARS = encodeLinear(`pzn`, `1234567`, { pzn8: true });

  // Six modules of paper at one end, and something dark far from the other, up to the frame.
  it.each([
    [`the line above ends with`, [...BARS, 12, 6], 0],
    [`the line below starts with`, [6, 12, ...BARS], 6 * 4]
  ])(
    `is judged by the paper in the frame, and not by what %s`,
    (_, widths, skipped) => {
      const symbol = renderWidths(widths, { scale: 4, quiet: 6 });
      const width = symbol.width - 6 * 4;
      const data = new Uint8ClampedArray(width * symbol.height);
      for (let y = 0; y < symbol.height; y++) {
        const from = y * symbol.width + skipped;
        data.set(symbol.data.subarray(from, from + width), y * width);
      }
      const image = { data, width, height: symbol.height };
      expect(decode(`pzn`, image)).toBe(`12345678`);
    }
  );
});

describe(`medicine numbers beside other Code 39s`, () => {
  const ALL = [`code_39`, `code_32`, `pzn`] as const;

  it(`names each of them when all are asked for, because only the name tells a caller what the digits are`, () => {
    expect(read(encodeCode39(`3PRM8N`), ALL)?.format).toBe(`code_32`);
    expect(read(encodeCode39(`-12345678`), ALL)?.format).toBe(`pzn`);
    expect(read(encodeCode39(`SHELF-7`), ALL)?.format).toBe(`code_39`);
  });

  it(`returns no other Code 39 when only a medicine number is asked for`, () => {
    for (const format of [`code_32`, `pzn`] as const) {
      expect(read(encodeCode39(`SHELF-7`), [format])).toBeNull();
    }
  });

  it(`finds them although other Code 39s have a modulo 43 check character, which these do not`, () => {
    expect(
      read(encodeCode39(`-12345678`), ALL, { checkCharacter: true })?.value
    ).toBe(`12345678`);
  });
});
