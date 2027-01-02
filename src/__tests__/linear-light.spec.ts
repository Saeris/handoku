import { encodeEAN13, encodeEAN8 } from "etiket";
import { describe, expect, it } from "vite-plus/test";
import { createLinearDecoder } from "../linear/decoder.js";
import { checkDigit } from "../linear/patterns.js";
import { isShadowed, lightOf } from "../linear/light.js";
import {
  createRowBuffer,
  fixedRows,
  localRows,
  localThresholds,
  reverseRow,
  rowOfBits
} from "../linear/rows.js";
import { readEanUpc } from "../linear/symbologies/ean-upc.js";
import { photograph, randoms, rotate } from "./helpers/linear.js";

const decoder = createLinearDecoder({ timeBudgetMs: 0 });

/** Numbers made of 1, 2, 7 and 8, of which two are told apart by nothing but how thick their bars are. */
const twins = (length: number, next: () => number): string => {
  const digits = Array.from(
    { length },
    () => [1, 2, 7, 8][Math.floor(next() * 4)]
  );
  return [...digits, checkDigit(digits)].join(``);
};

/** Any EAN-13 that is not a UPC-A with a zero before it. */
const anyCode = (next: () => number): string => {
  const digits = Array.from({ length: 12 }, () => Math.floor(next() * 10));
  digits[0] ||= 9;
  return [...digits, checkDigit(digits)].join(``);
};

/** The same number with two digits turned into their twins and a check digit that still passes, or as it was if there are no such two. */
const swapped = (code: string): string => {
  const digits = Array.from(code, Number);
  const twin = [0, 7, 8, 3, 4, 5, 6, 1, 2, 9];
  for (let i = 0; i < digits.length; i++) {
    for (let j = i + 1; j < digits.length; j++) {
      const other = digits.map((digit, at) =>
        at === i || at === j ? twin[digit] : digit
      );
      const [body, check] = [other.slice(0, -1), other.at(-1)];
      if (other.join(``) !== code && checkDigit(body) === check) {
        return other.join(``);
      }
    }
  }
  return code;
};

const barsOf = (code: string): number[] =>
  (code.length === 8 ? encodeEAN8(code) : encodeEAN13(code)).bars;

/** What a picture says that is one line of `bench/blurred.mjs` all the way down. */
const read = (line: readonly number[]) => {
  const [width, height] = [line.length, 60];
  const data = new Uint8ClampedArray(width * height);
  for (let y = 0; y < height; y++) data.set(line, y * width);
  return createLinearDecoder({
    formats: [`ean_13`, `ean_8`, `upc_a`, `upc_e`],
    timeBudgetMs: 0
  }).decode({ data, width, height })?.value;
};

describe(`a product code whose widths and light disagree`, () => {
  it.each([
    [2, 3, 0],
    [2.2, 2.5, 0.25],
    [2.2, 3, 0.25],
    [2.5, 3, 0],
    [2.9, 3, 0],
    [3, 4, 0.25],
    [3.2, 4, 0.5],
    [3.5, 4, 0]
  ])(
    `is not read as another number where the threshold is not level, at %s pixels to a module`,
    (scale, soft, phase) => {
      // WHY: the threshold rises at the right end of 4738624453877, where paper and three digits that are mostly paper lie together. Every bar there comes out a pixel or more too wide, and only there, so 877 was read as 211. That passes the check digit, and every row said so.
      const code = `4738624453877`;
      const image = photograph(barsOf(code), { scale, soft, phase });
      expect([code, undefined]).toContain(decoder.decode(image)?.value);
    }
  );

  it(`does not come back as another number, however many of its digits have a twin`, () => {
    // WHY: any two of them wrong together pass the check digit one time in several, so these numbers show the fault first. Of these drawings 6 used to come back as another number.
    const next = randoms(3);
    const wrong: string[] = [];
    let right = 0;
    for (let trial = 0; trial < 600; trial++) {
      const code = twins(trial % 2 === 0 ? 7 : 12, next);
      const scale = 2 + 2 * next();
      const image = photograph(barsOf(code), {
        scale,
        soft: scale * (1 + 0.5 * next()),
        phase: next()
      });
      const value = decoder.decode(image)?.value;
      if (value === code) right++;
      else if (value !== undefined) wrong.push(`${code} read as ${value}`);
    }
    expect(wrong).toEqual([]);
    // Refusing them all would pass as well.
    expect(right).toBeGreaterThan(500);
  });

  it(`is not taken for the shorter symbol its left half looks like`, () => {
    // WHY: this is 7288772717873. A single thin bar after its centre guard never crosses the threshold, so its left half looked like a UPC-E with clear space on both sides, and came back as 128200008777.
    const line = [
      231, 231, 230, 231, 231, 230, 230, 231, 231, 232, 231, 231, 232, 231, 231,
      232, 231, 230, 231, 232, 214, 167, 166, 213, 213, 167, 166, 216, 232, 231,
      206, 158, 180, 224, 233, 229, 206, 147, 108, 132, 193, 229, 235, 235, 235,
      230, 195, 168, 207, 231, 234, 226, 184, 174, 216, 216, 162, 113, 113, 164,
      217, 217, 167, 111, 100, 101, 122, 181, 226, 237, 235, 210, 169, 199, 234,
      240, 241, 240, 234, 200, 169, 210, 226, 183, 122, 102, 100, 108, 151, 210,
      219, 167, 113, 114, 167, 222, 240, 240, 223, 168, 114, 123, 184, 229, 213,
      151, 111, 136, 200, 229, 202, 159, 201, 231, 201, 173, 214, 230, 189, 165,
      216, 242, 246, 244, 245, 234, 193, 182, 227, 245, 246, 226
    ];
    expect([`7288772717873`, undefined]).toContain(read(line));
  });

  it(`is not taken for a shorter one either when all of its spaces are darker than paper`, () => {
    // WHY: this is 6265028841934. Its edges are so soft that no space in it gets as light as paper, and the thin bar after its centre guard is no darker than those spaces. It is a good deal darker than the paper on both sides of it. This came back as 126502000086.
    const line = [
      180, 179, 177, 177, 177, 179, 177, 178, 178, 179, 182, 177, 181, 176, 178,
      178, 183, 179, 182, 178, 179, 180, 176, 181, 178, 164, 144, 132, 138, 146,
      145, 140, 138, 160, 178, 169, 153, 135, 136, 155, 172, 169, 152, 127, 106,
      107, 135, 157, 175, 182, 181, 184, 184, 169, 148, 137, 136, 142, 141, 135,
      138, 144, 143, 129, 112, 102, 103, 110, 136, 153, 172, 170, 153, 138, 138,
      141, 138, 137, 135, 157, 175, 173, 159, 136, 112, 107, 105, 108, 128, 154,
      173, 179, 157, 137, 137, 155, 174, 173, 159, 139, 110, 107, 127, 141, 141,
      136, 112, 107, 130, 143, 144, 137, 114, 104, 106, 109, 127, 144, 142, 140,
      133, 143, 143, 139, 138, 145, 146, 139, 139, 156, 174, 180, 164, 146, 141,
      155, 175, 187, 187, 182, 165, 141, 136, 143, 144, 141, 123, 107, 105, 107,
      126, 153, 169, 178, 165, 147, 121, 107, 129, 147, 172, 178, 166, 147, 119,
      103, 126, 143, 148, 142, 122, 107, 104, 108, 128, 147, 147, 143, 143, 151,
      175, 183, 174, 151, 144, 150, 170, 183, 191, 187, 191, 186, 174, 152, 141,
      140, 145, 145, 139, 143, 149, 141, 126, 105, 112, 110, 124, 145, 168, 185,
      177, 154, 139, 144, 149, 142, 140, 148, 170, 187, 192, 191, 192, 190, 189,
      189, 191, 192, 192, 191, 189, 194, 194, 192, 191, 190, 192, 193, 190, 191,
      190, 196, 192, 188
    ];
    expect([`6265028841934`, undefined]).toContain(read(line));
  });

  it(`is refused when one edge is a module out, which leaves the ink of a digit nearly as it was`, () => {
    // WHY: this is 028234752236. A bar that is a module wider at the cost of the space beside it moves what a digit says by one dark module at most, which is within what weighing the whole digit allows. It came back as 3021744752236.
    const line = [
      217, 218, 218, 218, 217, 218, 220, 218, 217, 219, 217, 219, 217, 217, 216,
      218, 218, 217, 217, 218, 216, 162, 115, 198, 197, 115, 161, 214, 217, 214,
      220, 194, 125, 77, 101, 182, 219, 159, 137, 205, 217, 220, 177, 129, 192,
      218, 218, 193, 124, 75, 125, 196, 207, 144, 76, 99, 181, 218, 165, 76, 86,
      83, 98, 179, 219, 216, 205, 135, 156, 213, 215, 212, 164, 77, 77, 163,
      216, 180, 99, 82, 85, 86, 83, 99, 179, 216, 156, 134, 205, 192, 126, 174,
      217, 212, 212, 216, 190, 123, 78, 99, 179, 206, 137, 136, 206, 177, 107,
      176, 204, 136, 137, 201, 213, 212, 213, 200, 135, 136, 201, 214, 208, 156,
      112, 189, 213, 214, 176, 97, 82, 84, 77, 140, 204, 179, 98, 76, 121, 192,
      191, 120, 76, 97, 175, 213, 212, 188, 120, 77, 97, 177, 204, 141, 77, 74,
      159, 207, 210, 206, 153, 132, 198, 210, 207, 209, 208, 209, 197, 131, 152,
      210, 169, 124, 186, 198, 132, 152, 205, 208, 208, 209, 207, 209, 184, 122,
      169, 209, 151, 129, 195, 209, 206, 206, 206, 207, 206, 206, 205, 205, 206,
      206, 205, 206, 205, 205, 205, 205, 205, 204, 205, 204, 204, 204, 206, 205
    ];
    expect([`028234752236`, undefined]).toContain(read(line));
  });

  it(`is refused in a slanting light as well, where its edges look sharp`, () => {
    // WHY: this is 888888727888, lit from the right. A threshold that suits the bright end lies just under the paper at the other, and finds the far side of every edge there. It came back as 828822727888.
    const line = [
      206, 209, 206, 208, 205, 204, 206, 205, 207, 207, 204, 209, 210, 205, 206,
      206, 209, 207, 208, 209, 208, 207, 212, 207, 206, 207, 212, 210, 212, 207,
      212, 207, 209, 206, 207, 212, 209, 212, 208, 162, 98, 85, 133, 192, 208,
      202, 150, 95, 88, 146, 200, 210, 193, 132, 84, 75, 80, 80, 90, 152, 202,
      206, 184, 113, 80, 75, 79, 81, 80, 79, 78, 87, 131, 193, 206, 204, 148,
      91, 79, 78, 82, 82, 131, 195, 210, 205, 156, 90, 79, 81, 78, 81, 79, 80,
      84, 117, 185, 207, 207, 171, 103, 78, 81, 83, 82, 113, 182, 211, 207, 171,
      102, 81, 79, 83, 85, 82, 82, 82, 105, 174, 213, 212, 186, 115, 88, 79, 83,
      80, 101, 169, 215, 213, 187, 116, 81, 81, 84, 83, 81, 80, 83, 92, 158,
      201, 217, 199, 136, 89, 85, 82, 86, 92, 156, 206, 215, 201, 138, 88, 79,
      81, 82, 83, 85, 79, 86, 136, 197, 217, 205, 155, 92, 83, 80, 85, 86, 137,
      198, 218, 210, 154, 96, 82, 80, 83, 82, 83, 84, 84, 104, 170, 211, 212,
      172, 100, 89, 138, 206, 218, 206, 156, 91, 94, 152, 208, 214, 204, 136,
      89, 121, 186, 217, 226, 225, 221, 219, 221, 223, 218, 212, 158, 94, 97,
      157, 215, 224, 224, 220, 222, 216, 154, 92, 81, 85, 85, 89, 135, 207, 222,
      211, 160, 98, 83, 86, 87, 91, 140, 206, 219, 219, 220, 224, 215, 178, 108,
      86, 140, 205, 221, 222, 226, 224, 224, 226, 226, 222, 193, 121, 90, 123,
      194, 218, 223, 227, 227, 220, 190, 123, 89, 124, 193, 223, 229, 223, 222,
      219, 192, 121, 89, 122, 193, 225, 228, 231, 228, 227, 226, 226, 228, 207,
      142, 93, 109, 180, 222, 227, 227, 230, 227, 208, 144, 93, 106, 180, 218,
      229, 221, 231, 227, 228, 229, 226, 221, 162, 95, 100, 162, 219, 226, 231,
      229, 224, 213, 160, 101, 101, 160, 219, 230, 231, 227, 228, 233, 225, 231,
      224, 178, 109, 90, 144, 209, 228, 220, 161, 97, 98, 166, 219, 228, 229,
      231, 230, 230, 232, 232, 230, 227, 227, 232, 232, 229, 230, 231, 229, 230,
      232, 229, 230, 232, 228, 232, 233, 229, 234, 234, 232, 232, 231, 234, 233,
      232, 228, 233, 232, 232, 232
    ];
    expect([`888888727888`, undefined]).toContain(read(line));
  });

  it(`is refused when a digit is a module and a half out, though half a module is let through`, () => {
    // WHY: this is 4738624453877 with a reflection at its left end. A digit that holds that much more ink than it should is another digit. This came back as 4738624453211 where it was let through.
    const line = [
      204, 206, 205, 207, 203, 207, 208, 204, 204, 207, 206, 208, 207, 205, 206,
      209, 207, 208, 204, 207, 209, 204, 205, 208, 205, 208, 202, 183, 130, 69,
      70, 123, 155, 116, 62, 77, 131, 155, 108, 47, 26, 23, 20, 26, 36, 87, 148,
      146, 94, 40, 19, 32, 67, 137, 152, 111, 65, 83, 145, 190, 203, 204, 211,
      207, 202, 197, 177, 121, 66, 75, 127, 155, 117, 53, 29, 26, 52, 114, 159,
      128, 66, 25, 24, 21, 24, 31, 67, 131, 148, 111, 62, 76, 134, 153, 102, 48,
      24, 22, 24, 20, 22, 24, 25, 61, 127, 181, 202, 190, 149, 80, 34, 22, 33,
      84, 141, 148, 95, 44, 26, 28, 63, 130, 184, 204, 195, 150, 79, 36, 22, 20,
      25, 22, 57, 112, 154, 128, 74, 67, 122, 156, 117, 66, 73, 134, 152, 109,
      64, 80, 135, 156, 106, 61, 88, 141, 150, 93, 44, 20, 18, 21, 26, 44, 100,
      171, 204, 202, 167, 110, 62, 85, 145, 192, 199, 181, 130, 60, 31, 20, 22,
      20, 37, 68, 128, 156, 105, 64, 78, 142, 190, 208, 209, 207, 206, 205, 203,
      179, 123, 64, 74, 130, 151, 106, 62, 81, 142, 190, 200, 186, 134, 75, 66,
      126, 182, 199, 208, 209, 197, 171, 117, 63, 78, 142, 187, 207, 205, 202,
      198, 162, 99, 60, 97, 159, 195, 203, 179, 117, 76, 83, 149, 195, 211, 209,
      212, 205, 172, 121, 100, 130, 180, 217, 218, 204, 175, 148, 165, 200, 213,
      194, 187, 202, 226, 239, 241, 248, 244, 248, 245, 244, 244, 242, 246, 242,
      236, 233, 238, 235, 234, 229, 228, 226, 223, 225, 224, 214, 214, 215, 217,
      215, 214, 210
    ];
    expect([`4738624453877`, undefined]).toContain(read(line));
  });

  it(`is not taken for a shorter one when the bar beside that is half as dark as ink`, () => {
    // WHY: this is 2817788271816 under a reflection. The space beside its left half has a thin bar in it that is too light for the threshold and still much darker than paper. It came back as 181778000062.
    const line = [
      242, 243, 243, 237, 244, 243, 237, 241, 240, 243, 243, 243, 238, 243, 241,
      239, 242, 242, 244, 242, 243, 242, 244, 243, 242, 244, 200, 96, 106, 201,
      233, 150, 76, 156, 230, 197, 97, 57, 58, 83, 184, 239, 173, 75, 60, 56,
      57, 59, 81, 182, 242, 240, 242, 193, 91, 61, 61, 87, 188, 243, 245, 245,
      189, 89, 113, 207, 240, 240, 236, 162, 80, 140, 230, 240, 245, 240, 242,
      234, 162, 74, 140, 228, 242, 240, 224, 134, 79, 165, 240, 243, 241, 239,
      242, 228, 134, 81, 167, 240, 185, 83, 55, 58, 94, 195, 234, 157, 71, 59,
      56, 58, 60, 93, 195, 244, 239, 240, 240, 238, 204, 102, 105, 202, 241,
      242, 243, 186, 84, 132, 225, 219, 129, 86, 181, 241, 179, 86, 138, 226,
      223, 139, 71, 75, 87, 168, 236, 205, 114, 85, 88, 111, 200, 246, 244, 243,
      212, 138, 145, 224, 244, 249, 246, 246, 248, 215, 156, 162, 232, 246, 246,
      246, 208, 168, 164, 168, 190, 240, 254, 250, 252, 226, 203, 200, 203, 220,
      245, 244, 230, 228, 239, 251, 252, 251, 251, 241, 239, 249, 255, 252, 255,
      255, 255, 250, 251, 255, 255, 255, 255, 253, 255, 253, 253, 247, 250, 243,
      247, 247, 254, 251, 236, 239, 250, 252, 236, 226, 239, 249, 252, 250, 251,
      250, 252, 246, 247, 217, 183, 214, 248, 232, 183, 180, 227, 249, 246, 247,
      247, 250, 247, 248, 243, 250, 245, 246, 246, 245, 245, 247, 246, 242, 245,
      241, 243, 239, 241, 244, 243, 245, 243, 243
    ];
    expect([`2817788271816`, undefined]).toContain(read(line));
  });

  it(`is refused when its narrow spaces are dark from blur and not from a shadow`, () => {
    // WHY: this is 722877172870 in even light. Its edges are a module wide, so no narrow space gets as light as paper. Taking that for a shadow, and taking the shadow out, made every digit weigh what its widths said, and it came back as 722211172870.
    const line = [
      227, 227, 227, 227, 227, 227, 227, 227, 227, 227, 227, 227, 227, 227, 227,
      227, 227, 227, 227, 227, 227, 227, 227, 227, 227, 227, 227, 227, 227, 227,
      227, 227, 227, 227, 227, 227, 226, 226, 226, 226, 228, 227, 217, 203, 187,
      163, 150, 148, 155, 177, 182, 183, 181, 168, 145, 142, 148, 174, 182, 183,
      181, 176, 151, 124, 88, 71, 77, 77, 77, 73, 78, 117, 144, 170, 180, 183,
      182, 178, 157, 131, 99, 66, 69, 108, 138, 162, 182, 199, 214, 226, 226,
      213, 199, 181, 157, 149, 149, 157, 181, 199, 213, 226, 228, 216, 203, 186,
      167, 144, 116, 77, 63, 99, 131, 156, 177, 195, 210, 222, 230, 219, 206,
      190, 169, 150, 147, 150, 169, 190, 206, 219, 230, 222, 210, 194, 177, 155,
      131, 99, 63, 77, 116, 143, 168, 184, 186, 186, 182, 162, 137, 108, 68, 68,
      108, 137, 162, 181, 186, 186, 183, 168, 143, 116, 77, 73, 76, 76, 76, 67,
      98, 130, 155, 179, 185, 186, 184, 174, 149, 123, 87, 70, 76, 76, 76, 70,
      87, 123, 149, 174, 184, 186, 185, 179, 155, 130, 98, 63, 77, 116, 143,
      168, 183, 185, 185, 181, 161, 137, 108, 69, 75, 76, 76, 75, 69, 107, 136,
      161, 181, 185, 185, 183, 168, 143, 115, 77, 63, 98, 130, 155, 179, 184,
      185, 183, 171, 149, 146, 150, 171, 179, 181, 179, 171, 150, 146, 149, 171,
      183, 185, 184, 178, 155, 130, 98, 63, 77, 115, 142, 165, 184, 201, 214,
      226, 223, 211, 197, 180, 160, 136, 107, 67, 67, 107, 136, 161, 180, 184,
      184, 182, 162, 148, 146, 152, 173, 192, 207, 219, 226, 223, 223, 223, 226,
      216, 204, 188, 167, 149, 146, 149, 167, 188, 204, 217, 227, 217, 204, 188,
      170, 148, 122, 87, 65, 77, 115, 142, 168, 178, 180, 179, 175, 155, 129,
      97, 65, 68, 107, 135, 159, 179, 196, 210, 223, 223, 210, 196, 179, 154,
      141, 141, 148, 174, 192, 207, 219, 226, 213, 199, 183, 161, 142, 140, 145,
      168, 188, 203, 216, 224, 222, 222, 222, 224, 215, 203, 187, 167, 145, 139,
      142, 161, 183, 199, 213, 222, 223, 221, 221, 224, 218, 206, 191, 173, 148,
      140, 141, 154, 178, 195, 209, 222, 222, 209, 195, 178, 158, 135, 106, 68,
      74, 75, 75, 75, 66, 97, 128, 153, 174, 191, 206, 218, 226, 215, 202, 187,
      166, 148, 144, 148, 169, 177, 179, 177, 169, 148, 144, 148, 169, 181, 183,
      182, 174, 150, 145, 146, 159, 182, 198, 212, 221, 222, 220, 220, 220, 220,
      220, 220, 220, 220, 220, 220, 220, 220, 220, 220, 220, 220, 220, 220, 220,
      220, 220, 220, 220, 220, 220, 220, 220, 220, 220, 220, 220, 220, 220, 220,
      220, 220, 220, 220, 220, 220, 220, 220, 220
    ];
    expect([`722877172870`, undefined]).toContain(read(line));
  });

  it(`is refused under the edge of a shadow as well when a digit is nearly as far out as is let through elsewhere`, () => {
    // WHY: this is 7871882717880. Where a shadow was taken out the light is a guess between one space and the next, so what would pass in even light does not mean as much. It came back as 2821882717880.
    const line = [
      190, 190, 192, 191, 191, 190, 191, 191, 191, 189, 191, 192, 191, 192, 191,
      191, 191, 191, 190, 192, 191, 191, 192, 192, 191, 192, 192, 191, 183, 152,
      107, 107, 154, 180, 171, 129, 93, 117, 163, 181, 164, 117, 81, 73, 77,
      106, 154, 182, 172, 129, 87, 74, 73, 74, 73, 76, 96, 142, 179, 192, 193,
      190, 173, 130, 99, 130, 172, 186, 181, 171, 159, 147, 136, 119, 90, 68,
      89, 117, 130, 133, 131, 127, 106, 72, 53, 51, 56, 81, 113, 129, 133, 132,
      127, 107, 75, 74, 106, 128, 133, 133, 134, 133, 133, 130, 113, 82, 69, 98,
      124, 133, 133, 132, 120, 91, 69, 91, 120, 126, 106, 74, 53, 51, 53, 73,
      106, 125, 119, 90, 60, 50, 51, 51, 52, 54, 74, 106, 129, 133, 134, 131,
      115, 81, 56, 52, 52, 66, 100, 124, 125, 99, 66, 52, 52, 60, 90, 120, 126,
      107, 74, 76, 107, 127, 120, 90, 69, 92, 120, 129, 114, 83, 71, 99, 125,
      135, 135, 134, 135, 134, 130, 114, 82, 71, 99, 126, 135, 135, 134, 121,
      91, 61, 52, 52, 61, 91, 122, 133, 136, 134, 125, 100, 67, 53, 51, 61, 93,
      121, 127, 109, 77, 76, 108, 130, 136, 136, 135, 135, 135, 133, 115, 84,
      71, 100, 126, 135, 136, 134, 123, 93, 69, 91, 122, 133, 136, 136, 130,
      109, 76, 77, 108, 129, 135, 136, 136, 135, 136, 131, 109, 77, 76, 109,
      131, 136, 137, 133, 116, 83, 67, 92, 122, 135, 137, 137, 137, 137, 134,
      123, 93, 62, 53, 53, 52, 53, 56, 75, 109, 131, 136, 137, 135, 122, 93, 71,
      93, 122, 129, 110, 77, 77, 109, 129, 122, 92, 70, 93, 123, 135, 137, 138,
      137, 138, 137, 137, 138, 137, 137, 138, 138, 137, 138, 137, 136, 137, 138,
      138, 138, 138, 139, 138, 138, 138
    ];
    expect([`7871882717880`, undefined]).toContain(read(line));
  });

  it(`is refused under the edge of a shadow when it is a UPC-E, which has too little in it to be given a second look`, () => {
    // WHY: this is 010039000063. It is six digits long and its check digit is only in their parity, so more that is wrong passes. It came back as 010030000093 when the shadow was taken out.
    const line = [
      122, 124, 124, 123, 123, 123, 123, 124, 123, 123, 124, 123, 122, 123, 124,
      124, 123, 122, 124, 123, 124, 121, 123, 123, 123, 122, 122, 122, 121, 123,
      121, 123, 122, 122, 123, 122, 121, 123, 121, 115, 99, 74, 64, 76, 98, 112,
      109, 93, 70, 64, 81, 103, 112, 107, 87, 66, 55, 52, 53, 58, 75, 99, 114,
      121, 121, 120, 114, 98, 75, 57, 53, 52, 55, 66, 85, 105, 113, 101, 82, 63,
      69, 92, 110, 118, 121, 119, 117, 105, 84, 65, 53, 51, 52, 52, 51, 53, 56,
      69, 90, 109, 119, 120, 120, 120, 120, 120, 118, 109, 90, 68, 56, 52, 52,
      57, 74, 96, 111, 112, 94, 74, 62, 74, 95, 111, 108, 90, 67, 54, 52, 50,
      51, 51, 52, 51, 51, 53, 51, 59, 79, 101, 110, 106, 86, 66, 65, 85, 105,
      117, 119, 118, 120, 119, 121, 118, 115, 101, 78, 62, 68, 90, 106, 110, 95,
      74, 55, 52, 51, 55, 69, 90, 108, 117, 118, 120, 117, 118, 120, 119, 119,
      119, 119, 112, 99, 90, 83, 103, 145, 192, 215, 188, 144, 122, 143, 186,
      211, 211, 175, 135, 123, 151, 196, 214, 204, 165, 128, 127, 165, 200, 217,
      195, 150, 120, 133, 174, 209, 225, 233, 230, 232, 231, 231, 229, 230, 233,
      231, 233, 235, 231, 229, 232, 230, 232, 230, 229, 232, 231, 230, 230, 230,
      231, 232, 230, 228, 232, 229, 231, 231, 231, 231, 231, 229, 230, 231
    ];
    expect([`010039000063`, undefined]).toContain(read(line));
  });

  it(`is refused in a picture enlarged by repeating pixels, where every edge has a steep step`, () => {
    // WHY: this is 199200002065, blurred and then enlarged. Judged by the steepest step in them its edges are sharp, and a sharp symbol is not weighed. It came back as 089100002060.
    const line = [
      241, 239, 239, 241, 237, 242, 237, 237, 239, 239, 240, 241, 241, 235, 240,
      236, 240, 240, 241, 237, 239, 204, 204, 20, 113, 226, 37, 37, 79, 237,
      239, 238, 238, 235, 92, 28, 224, 224, 129, 14, 15, 70, 70, 238, 239, 191,
      13, 13, 135, 214, 22, 16, 16, 15, 11, 70, 236, 236, 242, 190, 16, 12, 12,
      27, 217, 124, 9, 9, 14, 72, 238, 238, 238, 239, 241, 106, 12, 12, 15, 101,
      228, 42, 42, 70, 238, 70, 46, 46, 229, 105, 15, 13, 13, 13, 15, 15, 60,
      60, 237, 238, 202, 19, 19, 15, 22, 211, 136, 136, 12, 15, 65, 239, 239,
      67, 38, 226, 103, 103, 27, 207, 132, 132, 10, 180, 243, 236, 236, 237,
      240, 240, 236, 236, 240, 237, 239, 240, 240, 241, 239, 241, 239, 239, 238,
      238, 236, 238, 238
    ];
    expect([`199200002065`, undefined]).toContain(read(line));
  });

  it(`is refused in a picture of a few shades, where every step is a steep one`, () => {
    // WHY: this is 17772815 with only four shades left of a soft edge. It came back as 11112815.
    const shades = `2222222222222222222222222222222222222211112211111222221100001122222211112211000000011221100001122110000000112221100011222100000001122211000112221111221111122110001112211000012222221111222222111122222222211000011222222110001122211112222221000000011222111122111122222322222222222222222222222222222222222`;
    const line = Array.from(shades, (shade) => Number(shade) * 85);
    expect([`17772815`, undefined]).toContain(read(line));
  });

  it(`is refused in a picture of few shades where only a pixel here and there is grey`, () => {
    // WHY: this is 21722776. Its edges measure four tenths of a module, a little more than what counts as sharp, and that is enough for it to come back as 21128776.
    const shades = `33333333333333333333333103311333311333310013333000233320232000002320013333113333100133113301330002320002333202333331033331133333311333311331133333332023202333333333333333333333333`;
    const line = Array.from(shades, (shade) => Number(shade) * 64);
    expect([`21722776`, undefined]).toContain(read(line));
  });
});

describe(`a product code with the edge of a shadow across it`, () => {
  it.each([0.3, 0.5, 0.7])(
    `reads, because its widths are right on every row and only its light bends more sharply than a lamp would have it: at %s of the picture`,
    (place) => {
      // WHY: a hand, a shelf or the phone itself throws such a shadow. Every row used to read the number and every one was refused.
      const code = `2012345678903`;
      const scale = 4;
      const image = photograph(barsOf(code), { scale, soft: 3 });
      for (let i = 0; i < image.data.length; i++) {
        const along = (i % image.width) - place * image.width;
        const shaded = Math.max(0, Math.min(1, along / (3 * scale) + 0.5));
        image.data[i] *= 1 - 0.6 * shaded;
      }
      expect(decoder.decode(image)?.value).toBe(code);
    }
  );

  it(`is told from one that is only blurred, whose narrow spaces are dark as well`, () => {
    // WHY: dividing by spaces that are dark from blur makes every digit weigh what its widths say, right or wrong, and then the light no longer checks anything.
    const scale = 4;
    const bars = barsOf(`7228771728708`);
    const isShaded = (keep: number): boolean => {
      const image = photograph(bars, { scale, soft: 1.4 * scale });
      const row = fixedRows(image, 128).read(0, createRowBuffer(image.width));
      // Every bar and space, and the paper on both sides.
      expect(row.count).toBe(bars.length + 2);
      // Once the edges are known, so that they are the same in both.
      for (let x = image.width / 2; x < image.width; x++) image.data[x] *= keep;
      const [at, end] = [1, row.count - 1];
      const light = lightOf(row, at, end);
      return light !== null && isShadowed(row, light, at, end, scale);
    };
    expect(isShaded(1)).toBe(false);
    expect(isShaded(0.5)).toBe(true);
  });
});

describe(`the light of a product code`, () => {
  it(`can refuse a reading and never change one`, () => {
    // WHY: what is read is read from the widths, once. If the light could put another digit in place of a doubtful one, or have the next best reading taken instead, a mistake in measuring it would be a wrong number instead of a missing one.
    const next = randoms(11);
    let kept = 0;
    let refused = 0;
    for (let trial = 0; trial < 400; trial++) {
      const scale = 2.2 + 2 * next();
      const options = { scale, soft: scale * (0.8 + 0.4 * next()) };
      const code = twins(trial % 2 === 0 ? 7 : 12, next);
      // Two of them side by side, and the same with two digits of the first turned into their twins: the light of that is what a reader that mends a number would be looking for.
      const [row, other] = [code, swapped(code)].map((first) => {
        const image = photograph([...barsOf(first), 12, ...barsOf(code)], {
          ...options
        });
        return fixedRows(image, 128).read(0, createRowBuffer(image.width));
      });
      const { count, widths, edges } = row;
      const alone = readEanUpc({ count, widths, edges });
      for (const { line } of [row, other]) {
        const lit = readEanUpc({ count, widths, edges, line });
        if (lit?.refused) refused++;
        else if (lit !== null) kept++;
        expect(lit).toEqual(lit?.refused ? { ...alone, refused: true } : alone);
      }
    }
    // Both have to happen, or nothing was compared.
    expect(kept).toBeGreaterThan(100);
    expect(refused).toBeGreaterThan(100);
  });

  it(`is measured in the pixels of the row's own line, whichever way that is read`, () => {
    // WHY: a line read backwards or down a column finds its pixels by other steps, and looking at the wrong ones refuses what is sound.
    const code = `4006381333931`;
    const image = photograph(barsOf(code), { scale: 3, soft: 2.5 });
    const sideways = rotate(image);
    const upsideDown = rotate(sideways);
    for (const turned of [image, sideways, upsideDown, rotate(upsideDown)]) {
      expect(decoder.decode(turned)?.value).toBe(code);
    }
  });

  it(`is the same to the pixel for a line read backwards`, () => {
    // WHY: one pixel off is a third of a module here, and moves ink from every bar into the space beside it. All that would show it is numbers refused upside down that are read the right way up.
    const image = photograph(barsOf(`4006381333931`), { scale: 3, soft: 2.5 });
    const row = fixedRows(image, 128).read(0, createRowBuffer(image.width));
    const back = reverseRow(row, createRowBuffer(image.width));
    const [ahead, astern] = [row, back].map((line) => {
      const light = lightOf(line, 1, line.count - 1);
      return Array.from({ length: image.width }, (_, x) => light?.shade(x));
    });
    for (const [x, shade] of astern.toReversed().entries()) {
      expect(shade).toBeCloseTo(ahead[x] ?? NaN, 9);
    }
  });

  it.each([
    [`as it is`, (value: number) => value],
    [`in six shades`, (value: number) => Math.round(value / 51) * 51]
  ])(
    `says how wide a soft edge is in a picture %s, whichever step in it is the steepest`,
    (_, shown) => {
      // WHY: a blurred symbol that passes for a sharp one is not weighed. Few shades make every step of an edge a steep one.
      for (const soft of [3, 5, 7]) {
        const { data, width } = photograph(barsOf(`4006381333931`), {
          // Not a whole number, so that the edges fall in all parts of a pixel.
          scale: 10.3,
          soft
        });
        const image = { data: data.map(shown), width, height: 60 };
        const row = fixedRows(image, 128).read(0, createRowBuffer(width));
        const softness = lightOf(row, 1, row.count - 1)?.softness ?? NaN;
        expect(Math.abs(softness - soft)).toBeLessThan(0.25 * soft);
      }
    }
  );

  it(`does not take the shading of a wide bar for a soft edge`, () => {
    // WHY: in a large photograph a bar is ten pixels wide and more, and never one shade. Counted as blur, that has sharp symbols weighed for no reason and costs photographs.
    const { data, width } = photograph(barsOf(`4006381333931`), {
      scale: 10,
      soft: 1
    });
    const image = {
      // Darker and lighter by a tenth, over and over, whatever is there.
      data: data.map((value, x) => value + 20 * Math.sin((x % width) / 4)),
      width,
      height: 60
    };
    const row = fixedRows(image, 128).read(0, createRowBuffer(width));
    expect(lightOf(row, 1, row.count - 1)?.softness).toBeLessThan(1.5);
  });

  it(`does not call edges sharp where there is no step in them`, () => {
    // WHY: what is not sharp is weighed, and what cannot be measured must not pass for sharp. A threshold that changes along a row can make bars of one flat grey.
    const line = {
      data: new Uint8ClampedArray(40).fill(90),
      offset: 0,
      stride: 1
    };
    const edges = Int32Array.from({ length: 11 }, (_, i) => i * 4);
    const widths = new Int32Array(10).fill(4);
    const light = lightOf({ count: 10, widths, edges, line }, 1, 9);
    expect(light).not.toBeNull();
    expect(light?.softness).toBeNaN();
  });

  it(`does not take a pixel lighter than the space beside its bar for a sharp edge`, () => {
    // WHY: where the threshold rises along a row, a bar can end on such a pixel. Every edge here has one that is halfway, and the lighter one must not make up for that.
    const line = {
      data: Uint8ClampedArray.from({ length: 40 }, (_, x) =>
        x % 8 < 4 ? 100 : [75, 50, 50, 130][x % 4]
      ),
      offset: 0,
      stride: 1
    };
    const edges = Int32Array.from({ length: 11 }, (_, i) => i * 4);
    const widths = new Int32Array(10).fill(4);
    const light = lightOf({ count: 10, widths, edges, line }, 1, 9);
    expect(light?.softness).toBeGreaterThan(1);
  });

  it(`is not asked where the edges are sharp, because a lamp mirrored in a large one is not ink`, () => {
    // WHY: at nine pixels to a module no threshold moves an edge far enough to matter, and bars under the reflection of a lamp are grey and yet as wide as ever. Without this, focused photographs that were read are lost.
    const code = `4006381333931`;
    const image = photograph(barsOf(code), { scale: 9, soft: 2, glare: 0.5 });
    expect(decoder.decode(image)?.value).toBe(code);
  });

  it(`does not weigh every bar until an edge can be a whole module out, because photographs have a little glare`, () => {
    // WHY: one bar and one space are a small thing to weigh, and a faint reflection over them is enough to look like a wrong width. Asked of symbols this sharp, it costs photographs and has caught nothing.
    const code = `4006381333931`;
    const image = photograph(barsOf(code), {
      scale: 5,
      soft: 2.6,
      glare: 0.3
    });
    expect(decoder.decode(image)?.value).toBe(code);
  });

  it(`reads a large symbol a little out of focus on the first rows it looks at, because a frame filled by one has no time for more`, () => {
    // WHY: at twenty pixels to a module the blur darkens ten pixels of the paper beside the symbol. Taken for clean paper, those had every row of the first pass refused, and the time budget was over before another pass read it.
    const code = `4006381333931`;
    for (const share of [0.8, 1]) {
      const image = photograph(barsOf(code), { scale: 20, soft: 20 * share });
      const surface = localThresholds(image, () => false);
      expect(surface).not.toBeNull();
      if (surface === null) return;
      const buffer = createRowBuffer(image.width);
      const row = localRows(image, surface).read(30, buffer);
      expect(readEanUpc(row)).toMatchObject({
        digits: Array.from(code, Number)
      });
      expect(readEanUpc(row)?.refused).toBeUndefined();
    }
  });

  it.each([
    [
      `the paper on both sides of it, because digits that all have a twin say nothing of how the light changes`,
      `1782787728818`,
      { scale: 2.9, soft: 2.3, glare: 0.2 }
    ],
    [
      `bars that have gained nothing unless something says so, because the light would pass for a gain`,
      `3155948831173`,
      { scale: 2.1, soft: 2.6, glare: 0.2 }
    ]
  ])(`is weighed against %s`, (_, code, options) => {
    // WHY: each of these is a sound row that is refused without it.
    const image = photograph(barsOf(code), options);
    const row = fixedRows(image, 128).read(0, createRowBuffer(image.width));
    const reading = readEanUpc(row);
    expect(reading?.digits.join(``)).toBe(code);
    expect(reading?.refused).toBeUndefined();
  });

  it(`is not looked for in a row of bits, which has none`, () => {
    // WHY: bits kept as pixels would pass for a picture without a soft edge in it, and whatever they were read as for something the light agrees with.
    expect(rowOfBits(Uint8Array.of(0, 1, 1, 0), 0, 4).line).toBeUndefined();
  });

  it(`follows the light along the symbol, because a bottle is darker at both sides`, () => {
    // WHY: measured by one brightness for all of it, or by one that only rises or falls, the digits at the ends hold too much ink and those in the middle too little, and nearly none of these are read.
    const next = randoms(5);
    for (let trial = 0; trial < 40; trial++) {
      const code = anyCode(next);
      const { data, width, height } = photograph(barsOf(code), {
        scale: 3,
        soft: 3,
        phase: next()
      });
      const image = {
        data: data.map(
          (value, i) => value * (1 - 0.4 * (2 * ((i % width) / width) - 1) ** 2)
        ),
        width,
        height
      };
      expect(decoder.decode(image)?.value).toBe(code);
    }
  });

  it.each([
    [`a third of a module thin`, -0.3, 3, 3.6],
    [`a third of a module thick`, 0.3, 4, 4.4],
    [`nearly half a module thick`, 0.45, 4, 3.2]
  ])(
    `does not hold it against a number that all of its bars are %s`,
    (_, grown, scale, soft) => {
      // WHY: ink spreads on some paper and a press is set thin for others, by the same amount for every bar. A digit that holds more or less ink for that reason is still that digit.
      const next = randoms(5);
      for (let trial = 0; trial < 60; trial++) {
        const code = anyCode(next);
        const bars = barsOf(code).map(
          (width, i) => width + (i % 2 === 0 ? grown : -grown)
        );
        const image = photograph(bars, { scale, soft, phase: next() });
        expect(decoder.decode(image)?.value).toBe(code);
      }
    }
  );
});
