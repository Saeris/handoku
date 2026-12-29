/**
 * From a finder pattern to a decoded symbol.
 *
 * The finder looks the same from every side. What says which way the strip runs from it is what stands beside it: paper on two sides, and next to a third the format field under the start of an alternating edge. The field also says how many rows and columns there are. From there the grid is let out along the strip a step at a time, settling at each on the alternating edges and columns, on the paper beyond them, and on every module being of one colour. At the far end the smaller finder and the second format field say whether it got there.
 */

import {
  cornersOf,
  fitThrough,
  resize,
  sample,
  settle,
  straighten,
  type Fit,
  type Straightened
} from "../aztec/grid.js";
import { brightness, project, type Corners } from "../datamatrix/grid.js";
import { sharpen } from "../datamatrix/sharpen.js";
import { bendToModules, flatWarp, sampleWarped } from "../datamatrix/warp.js";
import { softModules } from "../qr/soft-modules.js";
import type { GrayImage } from "../types.js";
import {
  decodeData,
  readFormat,
  readNearField,
  shareWrong,
  type FormatGuess,
  type RmqrDecodeResult
} from "./decode-matrix.js";
import {
  FIELD_MODULES,
  FORMAT_BITS,
  colourOf,
  farFieldModules,
  sequenceOf,
  type Format
} from "./layout.js";

/** A symbol that was read, and where it is. */
export interface Reading {
  readonly payload: RmqrDecodeResult;
  /** The outer corners, clockwise as seen in the image from the symbol's own top left. */
  readonly corners: Corners;
}

/** Modules along a side of the square that the outline of a finder gives. */
const SQUARE = 6;
/** Modules along a side of the finder with the light ones round it. */
const FINDER = 9;
/** Modules along a side of the square, with the finder in the middle, that takes in the format field whichever way the symbol lies. */
const AROUND = 17;

/** How well the image has to go with a finder before the grid is settled on it, and after. */
const MIN_START = 0.4;
const MIN_FINDER = 0.5;

/** The finder and the light modules round it. */
const FINDER_COLOURS = Uint8Array.from({ length: FINDER * FINDER }, (_, i) => {
  const ring = Math.max(
    Math.abs((i % FINDER) - 4),
    Math.abs(Math.trunc(i / FINDER) - 4)
  );
  return ring === 2 || ring === 4 ? 0 : 1;
});

/** The same in the middle of the larger square, where which side the paper is on is not known yet. */
const AROUND_COLOURS = Uint8Array.from({ length: AROUND * AROUND }, (_, i) => {
  const x = (i % AROUND) - 4;
  const y = Math.trunc(i / AROUND) - 4;
  const isInside = x >= 0 && y >= 0 && x < FINDER && y < FINDER;
  return isInside ? FINDER_COLOURS[y * FINDER + x] : 2;
});

/** How much lighter the light rings of a finder are than the dark ones. */
const contrastOf = (image: GrayImage, { grid }: Fit): number => {
  const sums = [0, 0];
  const counts = [0, 0];
  for (const [i, colour] of FINDER_COLOURS.entries()) {
    const at = project(grid, (i % FINDER) + 0.5, Math.trunc(i / FINDER) + 0.5);
    sums[colour] += brightness(image, at.x, at.y);
    counts[colour]++;
  }
  return sums[0] / counts[0] - sums[1] / counts[1];
};

/** What the surroundings of a finder say, and which way round. */
interface Found extends FormatGuess {
  /** Quarter turns to the symbol's own top left. */
  readonly quarters: number;
  /** Whether the symbol is a mirror image. */
  readonly isMirrored: boolean;
}

/** The most ways to read what stands round a finder that are gone into. */
const MAX_FOUND = 3;
/** The most of the paper beside a symbol that may look dark. In the middle of something else half of it does. */
const MAX_DARK = 1 / 3;
/** Modules of the alternating edge that are looked at, and how many of them may have the wrong colour. */
const EDGE = 4;
const MAX_EDGE_ERRORS = 1;

/** The symbols whose finder this could be, the likeliest first. */
const readAround = (soft: Float32Array): Found[] => {
  const found: Found[] = [];
  const middle = (AROUND - 1) / 2;
  for (let way = 0; way < 8; way++) {
    const quarters = way % 4;
    const isMirrored = way >= 4;
    /** A module by its place in a symbol that lies this way. */
    const at = (column: number, row: number): number => {
      const [x, y] = isMirrored ? [row - 3, column - 3] : [column - 3, row - 3];
      const [dx, dy] = [
        [x, y],
        [-y, x],
        [-x, -y],
        [y, -x]
      ][quarters];
      return soft[(middle + dy) * AROUND + middle + dx];
    };
    let edgeErrors = 0;
    for (let i = 8; i < 8 + EDGE; i++) {
      if (at(i, 0) > 0 !== (i % 2 === 0)) edgeErrors++;
    }
    if (edgeErrors > MAX_EDGE_ERRORS) continue;
    let dark = 0;
    let count = 0;
    for (const out of [-1, -2]) {
      for (let i = -2; i < 8 + EDGE; i++) {
        if (at(i, out) > 0) dark++;
        count++;
        // The least that a symbol is high.
        if (i > 6) continue;
        if (at(out, i) > 0) dark++;
        count++;
      }
    }
    if (dark > MAX_DARK * count) continue;
    const guess = readNearField(FIELD_MODULES.map(([x, y]) => at(x, y)));
    if (guess === null) continue;
    const errors = guess.errors + edgeErrors;
    found.push({ format: guess.format, errors, quarters, isMirrored });
  }
  return found.toSorted((a, b) => a.errors - b.errors).slice(0, MAX_FOUND);
};

/** The colours of the modules from one outside of the top left of a symbol, for so many across and down. */
const coloursOf = (
  { index, size }: Format,
  across: number,
  down: number
): Uint8Array => {
  const colours = Uint8Array.from({ length: across * down }, (_, i) => {
    const x = (i % across) - 1;
    const y = Math.trunc(i / across) - 1;
    const isInside = x >= 0 && y >= 0 && x < size.columns && y < size.rows;
    return isInside ? colourOf(x, y, size) : 0;
  });
  const fields = [FIELD_MODULES, farFieldModules(size)] as const;
  for (const which of [0, 1] as const) {
    const sequence = sequenceOf(index, which);
    for (let bit = 0; bit < FORMAT_BITS; bit++) {
      const [x, y] = fields[which][bit];
      if (x + 1 < across && y + 1 < down) {
        colours[(y + 1) * across + x + 1] = (sequence >> bit) & 1;
      }
    }
  }
  return colours;
};

/** The part of a grid from one place in it to another. `null` when it would reach over the horizon. */
const cut = (
  { grid }: Fit,
  [left, top]: readonly [number, number],
  [right, bottom]: readonly [number, number]
): Fit | null =>
  fitThrough(
    right - left,
    [
      project(grid, left, top),
      project(grid, right, top),
      project(grid, right, bottom),
      project(grid, left, bottom)
    ],
    undefined,
    bottom - top
  );

/** How much longer and higher the piece of the symbol under the grid gets with each step. */
const GROWTH = 1.5;
/** Distances to move corners by, in modules: to settle on the finder, after each step outwards, and at the last. */
const ON_FINDER = [0.2, 0.08] as const;
const ON_THE_WAY = [0.25, 0.1] as const;
const AT_LAST = [0.1, 0.05] as const;
/** The most of the modules with a fixed colour that may have the other one while the grid is let out. Where there is no symbol half of them do. */
const MAX_WRONG = 0.3;
/** Rounds of bending the grid to a symbol that would not read flat. */
const MAX_BENDS = 3;

/** The symbol without the modules round it. */
const inner = (soft: Float32Array, { size }: Format): Float32Array =>
  Float32Array.from(
    { length: size.columns * size.rows },
    (_, i) =>
      soft[
        (Math.trunc(i / size.columns) + 1) * (size.columns + 2) +
          (i % size.columns) +
          1
      ]
  );

/** Let the grid out from the finder until it covers the symbol and the modules round it. `null` if there turns out to be no such symbol. */
const layGrid = (
  image: GrayImage,
  start: Fit,
  format: Format,
  contrast: number,
  canBow: boolean,
  expired: () => boolean
): Fit | null => {
  const across = format.size.columns + 2;
  const down = format.size.rows + 2;
  let fit = start;
  while (fit.size < across || fit.rows < down) {
    if (expired()) return null;
    const columns = Math.min(across, Math.round(fit.size * GROWTH));
    const rows = Math.min(down, Math.round(fit.rows * GROWTH));
    const larger = cut(fit, [0, 0], [columns, rows]);
    if (larger === null) return null;
    const known = coloursOf(format, columns, rows);
    const isWhole = columns === across && rows === down;
    ({ fit } = settle(
      image,
      larger,
      known,
      contrast,
      isWhole ? [...ON_THE_WAY, ...AT_LAST] : ON_THE_WAY,
      -1,
      canBow,
      expired
    ));
    const soft = softModules(sample(image, fit), columns, rows);
    if (
      shareWrong(soft, known) > MAX_WRONG &&
      shareWrong(sharpen(soft, known, columns), known) > MAX_WRONG
    ) {
      return null;
    }
  }
  return fit;
};

/** Read the symbol that has this finder and this format, or return `null`. */
const readStrip = (
  image: GrayImage,
  finder: Fit,
  { format, quarters, isMirrored }: Found,
  contrast: number,
  expired: () => boolean
): Reading | null => {
  const turned = finder.corners.map(
    (_, i) => finder.corners[(i + quarters) % 4]
  );
  const start = fitThrough(
    FINDER,
    isMirrored
      ? [turned[0], turned[3], turned[2], turned[1]]
      : [turned[0], turned[1], turned[2], turned[3]]
  );
  if (start === null) return null;
  const fit = layGrid(image, start, format, contrast, false, expired);
  if (fit === null || expired()) return null;

  const { size: columns, rows } = fit;
  const known = coloursOf(format, columns, rows);
  const box = { rows, columns };
  let grays = sample(image, fit);
  let warp = flatWarp(box);
  let flat: Straightened | null = null;
  for (let round = 0; ; round++) {
    const plain = softModules(grays, columns, rows);
    const sharp = sharpen(plain, known, columns);
    for (const soft of [plain, sharp]) {
      const symbol = inner(soft, format);
      const sure = readFormat(symbol, format.size);
      const payload = sure && decodeData(symbol, sure);
      if (payload === null) continue;
      const whole = cut(fit, [1, 1], [columns - 1, rows - 1]);
      if (whole === null) return null;
      const [p, q, r, s] = cornersOf(whole);
      return { payload, corners: isMirrored ? [p, s, r, q] : [p, q, r, s] };
    }
    if (round === MAX_BENDS || expired()) return null;
    flat ??= straighten(image, fit);
    const bent = bendToModules(
      flat.image,
      box,
      flat.grid,
      warp,
      sharp,
      known,
      expired
    );
    if (bent === null) return null;
    warp = bent;
    grays = sampleWarped(flat.image, box, flat.grid, warp);
  }
};

/**
 * Read the symbol whose finder has this square of 6 modules, or return `null` if there is none or it is past reading.
 *
 * `isKnown` is asked about the corners of the finder with the light modules round it, once they are settled. What it knows is not gone into again.
 */
export const readSymbol = (
  image: GrayImage,
  outline: Corners,
  isKnown: (finder: Corners) => boolean,
  expired: () => boolean
): Reading | null => {
  const start = fitThrough(SQUARE, outline);
  const rough = start && resize(start, FINDER);
  if (rough === null) return null;
  const contrast = contrastOf(image, rough);
  if (!(contrast > 0)) return null;
  const { fit: finder, score } = settle(
    image,
    rough,
    FINDER_COLOURS,
    contrast,
    ON_FINDER,
    MIN_START,
    false,
    expired
  );
  if (score < MIN_FINDER || isKnown(finder.corners)) return null;
  const around = resize(finder, AROUND);
  if (around === null) return null;

  const plain = softModules(sample(image, around), AROUND);
  const tried = new Set<string>();
  for (const isSharpened of [false, true]) {
    const soft = isSharpened ? sharpen(plain, AROUND_COLOURS, AROUND) : plain;
    for (const found of readAround(soft)) {
      const { format, quarters, isMirrored } = found;
      const name = `${format.index} ${isMirrored} ${quarters}`;
      if (tried.has(name)) continue;
      tried.add(name);
      if (expired()) return null;
      const reading = readStrip(image, finder, found, contrast, expired);
      if (reading !== null) return reading;
    }
  }
  return null;
};
