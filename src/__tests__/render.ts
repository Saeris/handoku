import { fitTransform } from "../qr/sample.js";
import type { GrayImage, Point } from "../types.js";

/** Draw a matrix of dark modules as a photograph-like grey image, with a quiet zone. */
export const render = (
  matrix: readonly (readonly boolean[])[],
  scale: number,
  { quiet = 4, dark = 0, light = 255 } = {}
): GrayImage => {
  const width = (matrix.length + quiet * 2) * scale;
  const data = new Uint8ClampedArray(width * width).fill(light);

  for (const [y, row] of matrix.entries()) {
    for (const [x, isDark] of row.entries()) {
      if (!isDark) continue;
      const left = (x + quiet) * scale;
      for (let line = 0; line < scale; line++) {
        const start = ((y + quiet) * scale + line) * width + left;
        data.fill(dark, start, start + scale);
      }
    }
  }

  return { data, width, height: width };
};

export interface PhotographOptions {
  readonly width: number;
  readonly height: number;
  /** Where the symbol's outer corners go, in pixels: its own top-left first, then clockwise as printed. */
  readonly corners: readonly [Point, Point, Point, Point];
  readonly dark?: number;
  readonly light?: number;
  /** Bend the symbol downwards by up to this many pixels across its middle, as a label round a bottle is. */
  readonly bend?: number;
}

/** Draw a symbol in perspective, each pixel averaged over its area as a camera would. */
export const photograph = (
  matrix: readonly (readonly boolean[])[],
  { width, height, corners, dark = 0, light = 255, bend = 0 }: PhotographOptions
): GrayImage => {
  const rows = matrix.length;
  const columns = matrix[0].length;
  const printed = [
    { x: 0, y: 0 },
    { x: columns, y: 0 },
    { x: columns, y: rows },
    { x: 0, y: rows }
  ];
  const toSymbol = fitTransform(
    corners.map((source, i) => ({ source, target: printed[i] }))
  );
  if (toSymbol === null) throw new Error(`The corners are not a quadrilateral`);

  const data = new Uint8ClampedArray(width * height);
  const steps = 4;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (let i = 0; i < steps * steps; i++) {
        const px = x + ((i % steps) + 0.5) / steps;
        const flat = y + (Math.floor(i / steps) + 0.5) / steps;
        const across = (px - corners[0].x) / (corners[1].x - corners[0].x);
        const py = bend === 0 ? flat : flat - bend * 4 * across * (1 - across);
        const w = toSymbol.a13 * px + toSymbol.a23 * py + toSymbol.a33;
        const u = (toSymbol.a11 * px + toSymbol.a21 * py + toSymbol.a31) / w;
        const v = (toSymbol.a12 * px + toSymbol.a22 * py + toSymbol.a32) / w;
        sum += matrix[Math.floor(v)]?.[Math.floor(u)] ? dark : light;
      }
      data[y * width + x] = sum / (steps * steps);
    }
  }
  return { data, width, height };
};

/** Cover a rectangle of the image with one shade, as glare or a sticker would. */
export const cover = (
  { data, width, height }: GrayImage,
  [left, top, right, bottom]: readonly [number, number, number, number],
  shade: number
): GrayImage => {
  const covered = data.slice();
  for (let y = top; y < bottom; y++) {
    covered.fill(shade, y * width + left, y * width + right);
  }
  return { data: covered, width, height };
};

/** Repeatable noise from -1 to 1. */
export const noise = (seed: number): (() => number) => {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) & 0x7fffffff;
    return ((state >> 15) & 0xffff) / 0x8000 - 1;
  };
};

/** The same symbol with its finders, timing and format intact and everything else at random: what a decoder should try hardest at and still not read. Version 6 and below. */
export const scramble = (
  matrix: readonly (readonly boolean[])[],
  random: () => number
): boolean[][] => {
  const near = 9;
  const far = matrix.length - 9;
  return matrix.map((row, y) =>
    row.map((isDark, x) => {
      const isFixed =
        x === 6 ||
        y === 6 ||
        (y < near && (x < near || x > far)) ||
        (x < near && y > far);
      return isFixed ? isDark : random() > 0;
    })
  );
};
