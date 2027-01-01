/**
 * From four corner patterns to a decoded symbol.
 *
 * How far apart they are says about how large the symbol is, and the stepped lines say which of the sizes near that it has. Then the grid is laid, flat to begin with and later over the shapes that paper takes. Each module is looked at once, in the thresholded image.
 */

import type { Corners } from "../datamatrix/grid.js";
import { shareWrong, type Leftovers } from "../readings.js";
import {
  GUESS_COST,
  layShapes,
  outlineGrid,
  placeOn,
  sampleGrid,
  settleOnEdges,
  type Grid,
  type Print
} from "../shapes.js";
import type { GrayImage } from "../types.js";
import {
  MAX_WRONG_KNOWN,
  decodeData,
  mirror,
  readInfo,
  type HanXinDecodeResult
} from "./decode-matrix.js";
import {
  createLayer,
  createRoughLayer,
  placeFinders,
  printOn,
  versionsFor,
  withoutDoubtful,
  type Finders
} from "./grid.js";
import type { UndeclaredCharset } from "./bitstream.js";
import type { Group } from "./groups.js";
import { planOf, sizeOf } from "./layout.js";

/** One image to work on. */
export interface Picture {
  readonly gray: GrayImage;
  /** The same with every pixel either black or white, which is what modules are read from. */
  readonly thresholded: GrayImage;
}

/** A symbol that was read, and where it is. */
export interface Reading {
  readonly payload: HanXinDecodeResult;
  /** The outer corners, clockwise as seen in the image from the symbol's own top left. */
  readonly corners: Corners;
}

/** What all the readings in a frame share: how often modules were decoded and came to nothing, and what the caller knows of the text. */
export interface Frame {
  readings: number;
  readonly undeclaredCharset: UndeclaredCharset | undefined;
}

/** What the count of readings starts from under a guessed grid, so that a repair has to leave as much more over as one does in the other readers. */
const GUESSED = 2 ** GUESS_COST - 1;
/** Bent grids to read a symbol through that would not read flat, and how well what is printed on every symbol of its size has to show through one. */
const MOST_BENT = 12;
const MIN_SHOWN = 0.4;
/** Sizes to go into for one group, the likeliest first. */
const MOST_VERSIONS = 3;
/** How well what is printed on every symbol of a size has to show through a flat grid before the symbol is taken for one of that size. */
const MIN_ROUGH = 0.3;
/** Sizes to lay over the shapes where none shows through a flat grid. */
const MOST_ROUND = 7;

/** How dark each module is, from -1 to 1. This is the one place where modules are looked at. */
const readModules = ({ thresholded }: Picture, grid: Grid): Float32Array =>
  sampleGrid(thresholded, grid).map((gray) => 1 - (2 * gray) / 255);

/** Decode the modules under a grid, taking the symbol for one that is not mirrored and then for one that is. */
const readThrough = (
  picture: Picture,
  grid: Grid,
  version: number,
  least: number,
  frame: Frame,
  expired: () => boolean
): { payload: HanXinDecodeResult; isMirrored: boolean } | null => {
  const seen = readModules(picture, grid);
  const { known, size } = planOf(version);
  if (shareWrong(seen, known) > MAX_WRONG_KNOWN) return null;
  for (const isMirrored of [false, true]) {
    const soft = isMirrored ? mirror(seen, size) : seen;
    const info = readInfo(soft, version);
    if (info === null) continue;
    const readings = Math.max(least, frame.readings++);
    const payload = decodeData(soft, version, info, {
      readings,
      undeclaredCharset: frame.undeclaredCharset,
      expired
    });
    if (payload !== null) return { payload, isMirrored };
    if (expired()) return null;
  }
  return null;
};

const outlineOf = (
  print: Print,
  grid: Grid,
  isMirrored: boolean,
  expired: () => boolean
): Corners => {
  const { image, pairs, contrast } = print;
  const better = outlineGrid(print, grid, expired);
  const settled = settleOnEdges(image, better, pairs, contrast);
  const { columns: size } = grid;
  const p = placeOn(settled, 0, 0);
  const q = placeOn(settled, size, 0);
  const r = placeOn(settled, size, size);
  const s = placeOn(settled, 0, size);
  // The mirror goes from the bottom left to the top right.
  return isMirrored ? [r, s, p, q] : [p, q, r, s];
};

/** What stays the same while one symbol is read. */
interface Attempt {
  readonly picture: Picture;
  readonly finders: Finders;
  readonly frame: Frame;
}

/** Read the symbol of a version through a grid, or return `null`. */
const readGrid = (
  { picture, finders, frame }: Attempt,
  version: number,
  grid: Grid,
  expired: () => boolean
): Reading | null => {
  const least = grid.shape === null ? 0 : GUESSED;
  const found = readThrough(picture, grid, version, least, frame, expired);
  if (found === null) return null;
  const print = printOn(picture.gray, finders, version);
  const corners = outlineOf(print, grid, found.isMirrored, expired);
  return { payload: found.payload, corners };
};

/** Read a symbol through the shapes that it shows best over, starting from a grid that is about right for it. */
const readBent = (
  attempt: Attempt,
  version: number,
  rough: Grid,
  expired: () => boolean
): Reading | null => {
  const { picture, finders } = attempt;
  const print = printOn(picture.gray, finders, version);
  const layer = createLayer(print, finders, version, rough, expired);
  if (layer === null) return null;
  const known = rough.shape === null ? [rough] : [];
  const bent = layShapes(rough, [layer], known, expired);
  for (const { grid, score } of bent.slice(0, MOST_BENT)) {
    if (expired() || score < MIN_SHOWN) return null;
    const reading = readGrid(attempt, version, grid, expired);
    if (reading !== null) return reading;
  }
  return null;
};

/** Read a symbol whose size does not show while it is taken to be flat. */
const readRound = (
  attempt: Attempt,
  expired: () => boolean
): Reading | null => {
  const { picture, finders } = attempt;
  const laid = [];
  for (const version of versionsFor(finders, true).slice(0, MOST_ROUND)) {
    if (expired()) return null;
    const print = printOn(picture.gray, finders, version);
    const layer = createRoughLayer(print, finders, version);
    const extent = { columns: sizeOf(version), rows: sizeOf(version) };
    const [best] = layShapes(extent, [layer], [], expired, false);
    laid.push(...[best].filter(Boolean).map((one) => ({ version, ...one })));
  }
  const [likeliest] = laid.toSorted((a, b) => b.score - a.score);
  return laid.length === 0 || likeliest.score < MIN_ROUGH
    ? null
    : readBent(attempt, likeliest.version, likeliest.grid, expired);
};

/**
 * Read the symbol that has these corner patterns, or return `null` if there is none or it is past reading.
 *
 * `scale` is how many times larger the picture is than the image that they were found in. `isKnown` is asked about the patterns once they are in their places. What it knows is not gone into again.
 */
export const readSymbol = (
  picture: Picture,
  group: Group,
  scale: number,
  isKnown: (finders: Finders) => boolean,
  frame: Frame,
  leftovers: Leftovers<Reading>,
  expired: () => boolean
): Reading | null => {
  const { gray } = picture;
  const finders = placeFinders(gray, group, scale);
  if (finders === null || isKnown(finders)) return null;
  const laid = [];
  for (const own of [finders, withoutDoubtful(finders)]) {
    if (own === null) continue;
    for (const version of versionsFor(own, false)) {
      if (expired()) return null;
      const print = printOn(gray, own, version);
      const rough = createRoughLayer(print, own, version)(null);
      if (rough === null || rough.score < MIN_ROUGH) continue;
      laid.push({
        attempt: { picture, finders: own, frame },
        version,
        print,
        ...rough
      });
    }
  }
  // Each version once, by the corners that go best with it.
  const likeliest = laid
    .toSorted((a, b) => b.score - a.score)
    .filter(
      ({ version }, i, all) =>
        all.findIndex((other) => other.version === version) === i
    );
  for (const { attempt, version, print, grid } of likeliest.slice(
    0,
    MOST_VERSIONS
  )) {
    const layer = createLayer(print, attempt.finders, version, grid, expired);
    const flat = layer?.(null) ?? null;
    if (flat === null || expired()) return null;
    const reading = readGrid(attempt, version, flat.grid, expired);
    if (reading !== null) return reading;
    leftovers.bend((_, isLate) =>
      readBent(attempt, version, flat.grid, isLate)
    );
  }
  if (likeliest.length === 0) {
    leftovers.bend((_, isLate) =>
      readRound({ picture, finders, frame }, isLate)
    );
  }
  return null;
};
