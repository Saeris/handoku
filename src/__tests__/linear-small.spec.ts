import { encodeCode128 } from "etiket";
import { describe, expect, it } from "vite-plus/test";
import {
  G_CODES,
  L_CODES,
  PARITY_PATTERNS,
  R_CODES,
  checkDigit
} from "../linear/patterns.js";
import { eanUpc } from "../linear/symbologies/ean-upc.js";
import type { ScanRow } from "../linear/symbology.js";
import { randoms, widthsOf } from "./helpers/linear.js";

/** Clear space on either side of every symbol here, in modules. */
const QUIET = 10;

/** A row from the widths of its runs, the first of them light. */
const rowOf = (widths: readonly number[]): ScanRow => {
  const edges = [0];
  for (const width of widths) edges.push((edges.at(-1) ?? 0) + width);
  return {
    count: widths.length,
    widths: Int32Array.from(widths),
    edges: Int32Array.from(edges)
  };
};

/**
 * The row a camera sees of a symbol `scale` pixels to the module, its bars wider than drawn by `growth` modules, every edge on a whole pixel.
 */
const photographed = (
  modules: readonly number[],
  scale: number,
  growth: number
): ScanRow => {
  const edges = [0];
  let position = QUIET;
  for (let i = 0; i <= modules.length; i++) {
    const shift = (i % 2 === 0 ? -growth : growth) / 2;
    edges.push(Math.round((position + shift) * scale));
    position += modules[i] ?? 0;
  }
  edges.push(Math.round((position + QUIET) * scale));
  return rowOf(edges.slice(1).map((edge, i) => edge - edges[i]));
};

const ean13 = (code: string): number[] => {
  const digits = Array.from(code, Number);
  const parity = PARITY_PATTERNS[digits[0]];
  const left = digits
    .slice(1, 7)
    .flatMap((digit, i) => (parity[i] === 1 ? G_CODES : L_CODES)[digit]);
  const right = digits.slice(7).flatMap((digit) => R_CODES[digit]);
  return widthsOf(`101${left.join(``)}01010${right.join(``)}101`);
};

const ean8 = (code: string): number[] => {
  const digits = Array.from(code, Number);
  const left = digits.slice(0, 4).flatMap((digit) => L_CODES[digit]);
  const right = digits.slice(4).flatMap((digit) => R_CODES[digit]);
  return widthsOf(`101${left.join(``)}01010${right.join(``)}101`);
};

const { read } = eanUpc();

describe(`a product code too small to be sure of`, () => {
  it(`is not another product, in the photograph that was`, () => {
    // WHY: 5029730074254 on a sandwich label, 1.2 pixels to the module, came back as 6122238072254. Seven rows of the picture had these very widths, so they agreed. From the DEAL set (T. Do and D. Kim, CC BY 4.0).
    const label =
      `24 1 1 2 3 2 2 1 2 3 1 2 2 2 1 3 2 3 1 3 1 5 1 1 1 2 2 4 1 1 1 1 2 3 3 1 1 1 4 1 2 2 1 3 3 2 1 3 2 1 3 3 2 1 1 4 2 1 2 1 24`
        .split(` `)
        .map(Number);
    expect(read(rowOf(label))).toBeNull();
  });

  it(`is read as what it says or not at all, down to a pixel to the module`, () => {
    // WHY: the digits that pass the check digit by chance are somebody's product. One symbol in two thousand at these sizes used to.
    const next = randoms(1);
    const wrong: string[] = [];
    let right = 0;
    for (let trial = 0; trial < 20_000; trial++) {
      const digits = Array.from({ length: 12 }, () => Math.floor(next() * 10));
      digits[0] ||= 9;
      const code = [...digits, checkDigit(digits)].join(``);
      const scale = 1 + next() * 1.5;
      const growth = (next() - 0.5) / 2;
      const match = read(photographed(ean13(code), scale, growth));
      if (match?.value === code) right++;
      else if (match) wrong.push(`${code} read as ${match.value}`);
    }
    expect(wrong).toEqual([]);
    // Refusing them all would pass as well.
    expect(right).toBeGreaterThan(8000);
  });

  it.each([
    [`8671197077070`, 1.98, 0.2, `8611197011070`],
    [`8883737388496`, 1.98, 0.22, `8823737322496`],
    [`9783452023933`, 2.12, 0.19, `6783172023933`]
  ])(
    `does not take a 7 for a 1 or an 8 for a 2 because the ink has spread: %s`,
    (code, scale, growth, mistaken) => {
      // WHY: the two of a pair have their edges in the same places and differ only in how thick the bars are, which is what ink changes. Each of these was read as the other number, whose check digit is right.
      const value = read(photographed(ean13(code), scale, growth))?.value;
      expect(value).not.toBe(mistaken);
      expect([code, undefined]).toContain(value);
    }
  );

  it(`measures the ink by the guards when nearly every digit is a 1, 2, 7 or 8`, () => {
    // WHY: those digits say nothing about the ink, and with only the others to go by this was 1880222122785.
    const row = photographed(ean13(`1820228122785`), 1.69, -0.24);
    expect(read(row)).toBeNull();
  });

  it(`is refused when the next number fits nearly as well, though it would be right this time`, () => {
    // WHY: it is right this time by luck. Two digits decide it, since one wrong digit alone fails the check.
    expect(read(photographed(ean13(`8671197077070`), 1.98, 0.2))).toBeNull();
    const clearer = photographed(ean13(`8883737388496`), 1.98, 0.22);
    expect(read(clearer)?.value).toBe(`8883737388496`);
  });

  it(`is not read under one and a half pixels to the module, where a rounded edge is most of one`, () => {
    // WHY: with no such limit the short ones still come back wrong: these as 96907887, 10020678 and 00193887.
    for (const [code, growth] of [
      [`96907221`, 0.09],
      [`10080672`, -0.06],
      [`00193221`, 0.06]
    ] as const) {
      expect(read(photographed(ean8(code), 1.28, growth))).toBeNull();
    }
    expect(read(photographed(ean13(`2242087358744`), 1.45, 0.22))).toBeNull();
    expect(read(photographed(ean13(`1402284621046`), 1.52, 0.01))?.value).toBe(
      `1402284621046`
    );
  });
});

describe(`a stretch of a Code 128 that passes the check digit`, () => {
  it.each([
    [`digits that fit badly`, `47188846`, 2.18, -0.08],
    [`digits that fit badly`, `TX:O`, 3.06, -0.04],
    [`guards that fit badly`, `52272915`, 2.3, 0.2],
    [`digits of uneven width`, `29538762`, 2.09, 0.03]
  ])(`is given away by %s: %s`, (_, text, scale, growth) => {
    // WHY: any four runs are nearest to some digit, so being nearest is no evidence. Each of these came back as a product with one of the limits off.
    expect(read(photographed(encodeCode128(text), scale, growth))).toBeNull();
  });
});
