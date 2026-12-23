/** The modules every symbol of a size has in common. */

import { alignmentCentersFor } from "./alignment.js";

const TEMPLATES = new Map<number, Int8Array>();

/** Finder, timing and alignment modules of a symbol: 1 for light, -1 for dark and 0 where the module is data. */
export const knownModules = (size: number): Int8Array => {
  const cached = TEMPLATES.get(size);
  if (cached !== undefined) return cached;

  const known = new Int8Array(size * size);
  const set = (x: number, y: number, value: number): void => {
    if (x >= 0 && y >= 0 && x < size && y < size) known[y * size + x] = value;
  };
  const stamp = (
    cx: number,
    cy: number,
    reach: number,
    isLight: (ring: number) => boolean
  ): void => {
    for (let y = -reach; y <= reach; y++) {
      for (let x = -reach; x <= reach; x++) {
        const ring = Math.max(Math.abs(x), Math.abs(y));
        set(cx + x, cy + y, isLight(ring) ? 1 : -1);
      }
    }
  };

  for (let i = 8; i < size - 8; i++) {
    const value = i % 2 === 1 ? 1 : -1;
    set(i, 6, value);
    set(6, i, value);
  }

  const far = size - 4;
  for (const [x, y] of [
    [3, 3],
    [far, 3],
    [3, far]
  ]) {
    // One module past the finder is its separator.
    stamp(x, y, 4, (ring) => ring === 2 || ring === 4);
  }

  const centers = alignmentCentersFor((size - 17) / 4);
  for (const y of centers) {
    for (const x of centers) {
      const underFinder =
        (x <= 8 && y <= 8) ||
        (x <= 8 && y >= size - 9) ||
        (x >= size - 9 && y <= 8);
      if (!underFinder) stamp(x, y, 2, (ring) => ring === 1);
    }
  }

  // The one module that is always dark.
  set(8, size - 8, -1);
  TEMPLATES.set(size, known);
  return known;
};
