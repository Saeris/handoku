import type { GrayImage } from "../types.js";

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
