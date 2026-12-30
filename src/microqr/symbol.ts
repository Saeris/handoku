/**
 * From a finder pattern to a decoded symbol.
 *
 * There is one finder and it looks the same from every side, so what says which way up the symbol is, and that it is one at all, is what stands round the finder: paper on two sides, and on the other two the format field with the start of a timing pattern at each end. The field also says how large the symbol is. From there the grid is let out from the finder and settled on the timing patterns, flat to begin with and then over the shapes that paper takes.
 */

import { fitThrough, resize, sample, settle, type Fit } from "../aztec/grid.js";
import { brightness, project, type Corners } from "../datamatrix/grid.js";
import { sharpen } from "../datamatrix/sharpen.js";
import { softModules } from "../qr/soft-modules.js";
import { readEachWay, shareWrong, type Leftovers } from "../readings.js";
import type { Attempts } from "../patches.js";
import {
  GUESS_COST,
  gridThrough,
  layShapes,
  outlineGrid,
  pairsOf,
  placeOn,
  sampleGrid,
  settleOnEdges,
  settleOutwards,
  type Layer,
  type Pairs,
  type Settled
} from "../shapes.js";
import type { GrayImage, MicroQrVersion } from "../types.js";
import {
  decodeData,
  readFormats,
  turn,
  type FormatGuess,
  type MicroQrDecodeResult
} from "./decode-matrix.js";
import { FORMAT_BITS, FORMAT_MODULES, colourOf, sequenceOf } from "./layout.js";

/** A symbol that was read, and where it is. */
export interface Reading {
  readonly payload: MicroQrDecodeResult;
  /** The outer corners, clockwise as seen in the image from the symbol's own top left. */
  readonly corners: Corners;
}

/** Modules along a side of the square that the outline of a finder gives. */
const SQUARE = 6;
/** Modules along a side of the finder with the light ones round it. */
const FINDER = 9;
/** Modules along a side of the square, with the finder in the middle, that takes in the format field whichever way the symbol lies. */
const AROUND = 11;
/** From the edge of that square to the edge of the finder. */
const MARGIN = (AROUND - 7) / 2;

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
  const x = (i % AROUND) - 1;
  const y = Math.trunc(i / AROUND) - 1;
  const isInside = x >= 0 && y >= 0 && x < FINDER && y < FINDER;
  return isInside ? FINDER_COLOURS[y * FINDER + x] : 2;
});

/** The most of the paper beside a symbol that may look dark. In the middle of something else half of it does. */
const MAX_DARK = 1 / 3;
/** The same beyond the far sides of a bent grid, one of which can be found to pass between dark spots that a flat one runs into. */
const MAX_DARK_BENT = 1 / 5;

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
interface Found {
  readonly format: FormatGuess;
  /** Quarter turns to the symbol's own top left. */
  readonly quarters: number;
}

/** The most ways to read what stands round a finder that are gone into. Of 3,519 symbols that were read, most of them blurred, partly covered or tiny, the right one was third once and first or second in all others. Modules can be made up so that eight pass, and laying a grid for each is what takes longest here. */
const MAX_FOUND = 3;

/** The symbols whose finder this could be, the likeliest first. */
const readAround = (
  soft: Float32Array,
  versions: readonly MicroQrVersion[]
): Found[] => {
  const found: Found[] = [];
  for (let quarters = 0; quarters < 4; quarters++) {
    const turned = turn(soft, AROUND, quarters);
    const at = (x: number, y: number): number =>
      turned[(y + MARGIN) * AROUND + x + MARGIN];
    // The first module of each timing pattern. Both have to be there, and with the field they are all there is on those sides.
    if (at(8, 0) <= 0 || at(0, 8) <= 0) continue;
    let dark = 0;
    for (let i = -MARGIN; i < AROUND - MARGIN; i++) {
      for (let out = 1; out <= MARGIN; out++) {
        if (at(i, -out) > 0) dark++;
        if (at(-out, i) > 0) dark++;
      }
    }
    if (dark > MAX_DARK * 2 * MARGIN * AROUND) continue;
    const field = FORMAT_MODULES.map(([x, y]) => at(x, y));
    for (const format of readFormats(field, versions)) {
      found.push({ format, quarters });
    }
  }
  return found
    .toSorted((a, b) => a.format.errors - b.format.errors)
    .slice(0, MAX_FOUND);
};

/** The colours of a square of modules that starts one outside of the symbol. */
const coloursOf = (side: number, { shape, index }: FormatGuess): Uint8Array => {
  const colours = Uint8Array.from({ length: side * side }, (_, i) => {
    const x = (i % side) - 1;
    const y = Math.trunc(i / side) - 1;
    const isInside = x >= 0 && y >= 0 && x < shape.size && y < shape.size;
    return isInside ? colourOf(x, y) : 0;
  });
  const sequence = sequenceOf(index);
  for (const [i, [x, y]] of FORMAT_MODULES.entries()) {
    const at = (y + 1) * side + x + 1;
    if (x + 1 < side && y + 1 < side) {
      colours[at] = (sequence >> (FORMAT_BITS - 1 - i)) & 1;
    }
  }
  return colours;
};

/** How much more of the timing patterns each step takes in. */
const GROWTH = 1.4;
/** How much a pair of modules counts in the timing patterns, where one of the finder counts 1. There are few of them, and they are all there is outside the finder. */
const TIMING_WEIGHT = 3;
const MOST_PAIRS = 400;
/** Distances to move corners by, in modules, to settle on the finder. */
const ON_FINDER = [0.2, 0.08] as const;
/** Bent grids to read a symbol through that would not read flat, and how well what is printed on every symbol of its size has to show through one. */
const MOST_BENT = 12;
const MIN_SHOWN = 0.4;

const STEPS = new Map<number, readonly Pairs[]>();
/** What a symbol is settled on as its grid is let out from the finder. Counted from one module outside of it. */
const stepsFor = (side: number): readonly Pairs[] => {
  const made = STEPS.get(side);
  if (made !== undefined) return made;
  const extent = { columns: side, rows: side };
  const steps: Pairs[] = [];
  for (let reach = FINDER; ; reach *= GROWTH) {
    const colourAt = (x: number, y: number): number => {
      if (Math.max(x, y) >= reach || Math.min(x, y) < 0) return 2;
      const isPaper = Math.min(x, y) === 0 || Math.max(x, y) === side - 1;
      return isPaper ? 0 : colourOf(x - 1, y - 1);
    };
    steps.push(
      pairsOf(extent, colourAt, MOST_PAIRS, (x, y) =>
        Math.max(x, y) > 7 ? TIMING_WEIGHT : 1
      )
    );
    if (reach >= side) break;
  }
  STEPS.set(side, steps);
  return steps;
};

/** Lays a symbol, with one module more on every side, by its finder and from there outwards. */
const createLayer = (
  image: GrayImage,
  finder: Fit,
  side: number,
  contrast: number,
  expired: () => boolean
): Layer => {
  const extent = { columns: side, rows: side };
  const landmarks = Array.from({ length: 9 }, (_, i) => {
    const column = (finder.size * (i % 3)) / 2;
    const row = (finder.size * Math.trunc(i / 3)) / 2;
    return { column, row, ...project(finder.grid, column, row) };
  });
  return (shape) => {
    const grid = gridThrough(image, extent, shape, landmarks);
    return (
      grid && settleOutwards(image, grid, stepsFor(side), contrast, expired)
    );
  };
};

/** Whether there is paper round a symbol. `soft` is the symbol with one module more on every side. */
const isAlone = (soft: Float32Array, side: number, most: number): boolean => {
  const last = side - 1;
  let right = 0;
  let below = 0;
  for (let i = 1; i < last; i++) {
    if (soft[i * side + last] > 0) right++;
    if (soft[last * side + i] > 0) below++;
  }
  return Math.max(right, below) <= most * (side - 2);
};

/** The symbol without the modules round it. */
const inner = (soft: Float32Array, side: number): Float32Array => {
  const size = side - 2;
  return Float32Array.from(
    { length: size * size },
    (_, i) => soft[(Math.trunc(i / size) + 1) * side + (i % size) + 1]
  );
};

/** Read the symbol that has this finder and this format, or return `null`. */
const readFormat = (
  image: GrayImage,
  finder: Fit,
  { format, quarters }: Found,
  contrast: number,
  leftovers: Leftovers<Reading>,
  expired: () => boolean
): Reading | null => {
  const turned = finder.corners.map(
    (_, i) => finder.corners[(i + quarters) % 4]
  );
  const [a, b, c, d] = format.isMirrored
    ? [turned[0], turned[3], turned[2], turned[1]]
    : turned;
  const { size } = format.shape;
  const side = size + 2;

  const turnedFinder = fitThrough(FINDER, [a, b, c, d]);
  if (turnedFinder === null) return null;
  const layer = createLayer(image, turnedFinder, side, contrast, expired);
  const known = coloursOf(side, format);

  const read = (
    laid: Settled,
    cost: number,
    kept: Leftovers<Reading>,
    late: () => boolean
  ): Reading | null => {
    const grays = sampleGrid(image, laid.grid);
    const plain = softModules(grays, side);
    const sharp = sharpen(plain, known, side);
    const most = cost === 0 ? MAX_DARK : MAX_DARK_BENT;
    if (!isAlone(plain, side, most) && !isAlone(sharp, side, most)) return null;
    const last = side - 1;
    const outline = (isLate: () => boolean): Corners => {
      const pairs = stepsFor(side).at(-1) ?? new Float64Array(0);
      const grid = outlineGrid({ image, pairs, contrast }, laid.grid, isLate);
      const settled = settleOnEdges(image, grid, pairs, contrast);
      const p = placeOn(settled, 1, 1);
      const q = placeOn(settled, last, 1);
      const r = placeOn(settled, last, last);
      const s = placeOn(settled, 1, last);
      return format.isMirrored ? [p, s, r, q] : [p, q, r, s];
    };
    const decode = (
      soft: Float32Array,
      isLate: () => boolean,
      attempts?: Attempts
    ): Reading | null => {
      const payload = decodeData(
        inner(soft, side),
        format,
        { attempts, cost },
        isLate
      );
      return payload && { payload, corners: outline(isLate) };
    };
    return readEachWay(
      grays,
      {
        judge: () => plain,
        sharpen: () => sharp,
        decode: (soft) => decode(soft, late),
        leave: (soft) =>
          kept.leave(shareWrong(soft, known), (attempts, isLate) =>
            decode(soft, isLate, attempts)
          )
      },
      late
    );
  };

  const flat = layer(null);
  if (flat === null || expired()) return null;
  const reading = read(flat, 0, leftovers, expired);
  if (reading !== null) return reading;
  leftovers.bend((kept, isLate) => {
    const bent = layShapes(flat.grid, [layer], [flat.grid], isLate);
    for (const settled of bent.slice(0, MOST_BENT)) {
      if (isLate() || settled.score < MIN_SHOWN) return null;
      const found = read(settled, GUESS_COST, kept, isLate);
      if (found !== null) return found;
    }
    return null;
  });
  return null;
};

/**
 * Read the symbol whose finder has this square of 6 modules, or return `null` if there is none or it is past reading.
 *
 * `isKnown` is asked about the corners of the finder with the light modules round it, once they are settled. What it knows is not gone into again.
 */
export const readSymbol = (
  image: GrayImage,
  outline: Corners,
  versions: readonly MicroQrVersion[],
  isKnown: (finder: Corners) => boolean,
  leftovers: Leftovers<Reading>,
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
    expired
  );
  if (score < MIN_FINDER || isKnown(finder.corners)) return null;
  const around = resize(finder, AROUND);
  if (around === null) return null;

  const plain = softModules(sample(image, around), AROUND);
  const tried = new Set<string>();
  for (const isSharpened of [false, true]) {
    const soft = isSharpened ? sharpen(plain, AROUND_COLOURS, AROUND) : plain;
    for (const found of readAround(soft, versions)) {
      const { format, quarters } = found;
      const name = `${format.index} ${format.isMirrored} ${quarters}`;
      if (tried.has(name)) continue;
      tried.add(name);
      if (expired()) return null;
      const reading = readFormat(
        image,
        finder,
        found,
        contrast,
        leftovers,
        expired
      );
      if (reading !== null) return reading;
    }
  }
  return null;
};
