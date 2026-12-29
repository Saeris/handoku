/**
 * From a bullseye to a decoded symbol.
 *
 * The ring round the bullseye says everything there is to know about the rest: which way up the symbol is, how many layers it has and how much of them is data. So nothing about the data has to be guessed, and its error correction is left to say whether it was read.
 */

import { sharpen } from "../datamatrix/sharpen.js";
import { bendToModules, flatWarp, sampleWarped } from "../datamatrix/warp.js";
import { brightness, project, type Corners } from "../datamatrix/grid.js";
import { softModules } from "../qr/soft-modules.js";
import { readEachWay, shareWrong, type Leftovers } from "../readings.js";
import type { Attempts } from "../patches.js";
import type { AztecKind, GrayImage } from "../types.js";
import {
  bitsOfMode,
  decodeData,
  decodeRune,
  formatOf,
  posesOf,
  readMode,
  type AztecDecodeResult,
  type Format,
  type Mode,
  type ModuleAt
} from "./decode-matrix.js";
import {
  cornersOf,
  fitThrough,
  resize,
  sample,
  settle,
  straighten,
  type Fit,
  type Straightened
} from "./grid.js";
import {
  RING,
  knownModules,
  posed,
  type LayeredKind,
  type Pose
} from "./layout.js";

/** A symbol that was read, and where it is. */
export interface Reading {
  readonly payload: AztecDecodeResult;
  /** The outer corners, clockwise as seen in the image from the symbol's own top left. */
  readonly corners: Corners;
}

/** Modules along a side of the square that the outline of a bullseye gives. */
const SQUARE = 6;
/** Modules along a side of a compact bullseye, which is also the middle of a full-range one. */
const BULLSEYE = 9;
/** Modules along a side of the square that holds the ring of either kind. */
const CORE = 15;
/** How well the image has to go with a bullseye before the grid is settled on it, and after. Of the symbols read while this was written none came much under 0.5 at either, and 98 in 100 of what was not a bullseye did not reach 0.35 and 0.55. */
const MIN_START = 0.4;
const MIN_BULLSEYE = 0.45;

const BULLSEYE_COLOURS = knownModules({ kind: `full`, size: BULLSEYE });

/** How much lighter the light rings of a bullseye are than the dark ones. */
const contrastOf = (image: GrayImage, { grid }: Fit): number => {
  const sums = [0, 0];
  const counts = [0, 0];
  for (const [i, colour] of BULLSEYE_COLOURS.entries()) {
    const at = project(
      grid,
      (i % BULLSEYE) + 0.5,
      Math.trunc(i / BULLSEYE) + 0.5
    );
    sums[colour] += brightness(image, at.x, at.y);
    counts[colour]++;
  }
  return sums[0] / counts[0] - sums[1] / counts[1];
};

/** What the ring said, and which way round. */
type Found =
  | { readonly kind: `rune`; readonly mode: Mode; readonly pose: Pose }
  | {
      readonly kind: LayeredKind;
      readonly mode: Mode;
      readonly pose: Pose;
      readonly format: Format;
    };

/** A module of the core by its offset from the middle. */
const lookAt =
  (soft: Float32Array): ModuleAt =>
  ([x, y]) =>
    soft[(7 + y) * CORE + 7 + x] > 0 ? 1 : 0;

/** The most modules of the ring round a rune that may look dark, of 48. */
const MAX_AROUND = 2;

/** Whether nothing is printed round the ring, as there is not round a rune. */
const isAlone = (
  at: ModuleAt,
  { width, height }: GrayImage,
  { grid }: Fit
): boolean => {
  const darkAt = (x: number, y: number): number => {
    const place = project(grid, x + CORE / 2, y + CORE / 2);
    // A rune needs no margin, so the image may end where it does.
    const isInside =
      place.x >= 0 && place.y >= 0 && place.x < width && place.y < height;
    return isInside ? at([x, y]) : 0;
  };
  let dark = 0;
  for (let i = -6; i < 6; i++) {
    dark += darkAt(i, -6) + darkAt(6, i) + darkAt(-i, 6) + darkAt(-6, -i);
  }
  return dark <= MAX_AROUND;
};

/** The least of a symbol that has to be in the image, as a share of its area. With little to say, one still reads with half of it cut off by the edge, and the rest of the allowance is for one that is seen at a slant. */
const LEAST_IN_VIEW = 0.25;

/** Whether enough of a symbol of so many modules is in the image, going by the size and place of its middle. The error correction of a large one takes long, and any 15 modules can claim to be the middle of one. */
const isInView = (
  size: number,
  { width, height }: GrayImage,
  { size: across, corners }: Fit
): boolean => {
  const [a, b, c, d] = corners;
  const area =
    Math.abs((c.x - a.x) * (d.y - b.y) - (c.y - a.y) * (d.x - b.x)) / 2;
  const side = (size * Math.sqrt(area)) / across;
  const inView = (middle: number, length: number): number =>
    Math.min(length, middle + side / 2) - Math.max(0, middle - side / 2);
  return (
    inView((a.x + b.x + c.x + d.x) / 4, width) *
      inView((a.y + b.y + c.y + d.y) / 4, height) >=
    LEAST_IN_VIEW * side * side
  );
};

/** Every symbol that the ring could be the middle of. */
const readRing = (
  soft: Float32Array,
  image: GrayImage,
  core: Fit,
  kinds: readonly AztecKind[]
): Found[] => {
  const at = lookAt(soft);
  const found: Found[] = [];
  for (const kind of [`compact`, `full`] as const) {
    if (
      !kinds.includes(kind) &&
      !(kind === `compact` && kinds.includes(`rune`))
    ) {
      continue;
    }
    for (const pose of posesOf(kind, at)) {
      const mode = kinds.includes(kind) ? readMode(kind, at, pose) : null;
      const format = mode === null ? null : formatOf(kind, mode);
      if (
        mode !== null &&
        format !== null &&
        isInView(format.shape.size, image, core)
      ) {
        found.push({ kind, mode, pose, format });
      }
      if (
        kind === `compact` &&
        kinds.includes(`rune`) &&
        isAlone(at, image, core)
      ) {
        const rune = readMode(`rune`, at, pose);
        // It has nothing else to vouch for it, so none of it may be damaged.
        if (rune?.errors === 0) found.push({ kind: `rune`, mode: rune, pose });
      }
    }
  }
  return found;
};

/** Name the corners as the symbol does that lies this way. In a mirrored one they then go round the other way, as its columns and rows do. */
const turnCorners = (corners: Corners, pose: Pose): Corners => {
  const byPlace = (x: number, y: number): Corners[number] => {
    const [px, py] = posed([x, y], pose);
    return corners[py < 0 ? (px < 0 ? 0 : 1) : px < 0 ? 3 : 2];
  };
  return [byPlace(-1, -1), byPlace(1, -1), byPlace(1, 1), byPlace(-1, 1)];
};

/** Corners that go round as the symbol does, clockwise as seen in the image. */
const nameCorners = (
  [topLeft, topRight, bottomRight, bottomLeft]: Corners,
  { isMirrored }: Pose
): Corners =>
  isMirrored
    ? [topLeft, bottomLeft, bottomRight, topRight]
    : [topLeft, topRight, bottomRight, bottomLeft];

const CORE_COLOURS = knownModules({ kind: `compact`, size: CORE }).map(
  (colour, i) => {
    const x = Math.abs((i % CORE) - 7);
    const y = Math.abs(Math.trunc(i / CORE) - 7);
    return Math.max(x, y) < RING.compact ? colour : 2;
  }
);

/** How much further out each step goes than the last. */
const GROWTH = 1.5;
/** Distances to move corners by, in modules: to settle on the bullseye, after each step outwards, and at the last. */
const ON_BULLSEYE = [0.2, 0.08] as const;
const ON_THE_WAY = [0.25, 0.1] as const;
const AT_LAST = [0.1, 0.05] as const;

/** Rounds of bending the grid to a ring that would not read flat. */
const MAX_CORE_BENDS = 2;
/** Rounds of bending the grid to a symbol that would not read flat. */
const MAX_BENDS = 4;

/** Read the data of a symbol whose ring has been read, or return `null`. */
const readLayers = (
  image: GrayImage,
  bullseye: Fit,
  { kind, mode, pose, format }: Extract<Found, { format: Format }>,
  contrast: number,
  leftovers: Leftovers<Reading>,
  expired: () => boolean
): Reading | null => {
  const { size } = format.shape;
  const message = bitsOfMode(mode);
  const coloursOf = (side: number): Uint8Array =>
    knownModules({ kind, size: side }, message);

  const ring = resize(bullseye, 2 * RING[kind] + 1);
  if (ring === null) return null;
  let fit = fitThrough(ring.size, turnCorners(ring.corners, pose), ring.bow);
  while (fit !== null) {
    if (expired()) return null;
    const isWhole = fit.size === size;
    fit = settle(
      image,
      fit,
      coloursOf(fit.size),
      contrast,
      isWhole ? AT_LAST : ON_THE_WAY,
      -1,
      true,
      expired
    ).fit;
    if (isWhole) break;
    fit = resize(
      fit,
      Math.min(size, Math.round((fit.size * GROWTH) / 2) * 2 + 1)
    );
  }
  if (fit === null || expired()) return null;

  const known = coloursOf(size);
  const corners = nameCorners(cornersOf(fit), pose);
  const decode = (
    soft: Float32Array,
    isLate: () => boolean,
    attempts?: Attempts
  ): Reading | null => {
    const payload = decodeData(
      Uint8Array.from(soft, (value) => (value > 0 ? 1 : 0)),
      format,
      { attempts },
      isLate
    );
    return payload && { payload, corners };
  };
  const square = { rows: size, columns: size };
  let grays = sample(image, fit);
  let warp = flatWarp(square);
  let flat: Straightened | null = null;
  for (let round = 0; ; round++) {
    if (expired()) return null;
    const reading = readEachWay(
      grays,
      {
        judge: (seen) => softModules(seen, size),
        sharpen: (plain) => sharpen(plain, known, size),
        decode: (soft) => decode(soft, expired),
        leave: (soft) =>
          leftovers.leave(shareWrong(soft, known), (attempts, isLate) =>
            decode(soft, isLate, attempts)
          )
      },
      expired
    );
    if (reading !== null) return reading;
    // Bending the grid takes far longer than this, and what lies over a symbol is likelier than that it does not lie flat.
    const covered = round === 0 ? leftovers.retry(expired, 1) : null;
    if (covered !== null) return covered;
    if (round === MAX_BENDS || expired()) return null;
    const soft = sharpen(softModules(grays, size), known, size);
    flat ??= straighten(image, fit);
    const bent = bendToModules(
      flat.image,
      square,
      flat.grid,
      warp,
      soft,
      known,
      expired
    );
    if (bent === null) return null;
    warp = bent;
    grays = sampleWarped(flat.image, square, flat.grid, warp);
  }
};

/** Where a rune is whose ring has been read, and what it says. */
const readRune = (
  bullseye: Fit,
  { mode, pose }: Extract<Found, { kind: `rune` }>
): Reading | null => {
  const fit = resize(bullseye, 2 * RING.compact + 1);
  return (
    fit && {
      payload: decodeRune(mode),
      corners: nameCorners(turnCorners(fit.corners, pose), pose)
    }
  );
};

/** Whether the orientation marks of either kind are there. */
const hasMarks = (soft: Float32Array): boolean => {
  const at = lookAt(soft);
  return posesOf(`compact`, at).length + posesOf(`full`, at).length > 0;
};

/** Read the symbol round the square of 6 modules in the middle of its bullseye, or return `null` if it is not one or is past reading. */
export const readSymbol = (
  image: GrayImage,
  outline: Corners,
  kinds: readonly AztecKind[],
  leftovers: Leftovers<Reading>,
  expired: () => boolean
): Reading | null => {
  const start = fitThrough(SQUARE, outline);
  const rough = start && resize(start, BULLSEYE);
  if (rough === null) return null;
  const contrast = contrastOf(image, rough);
  if (!(contrast > 0)) return null;
  const { fit, score } = settle(
    image,
    rough,
    BULLSEYE_COLOURS,
    contrast,
    ON_BULLSEYE,
    MIN_START,
    false,
    expired
  );
  if (score < MIN_BULLSEYE) return null;
  const core = resize(fit, CORE);
  if (core === null || expired()) return null;

  const square = { rows: CORE, columns: CORE };
  let warp = flatWarp(square);
  for (let round = 0; ; round++) {
    const plain = softModules(
      sampleWarped(image, square, core.grid, warp),
      CORE
    );
    let soft = plain;
    for (const isSharpened of [false, true]) {
      if (isSharpened) soft = sharpen(plain, CORE_COLOURS, CORE);
      for (const found of readRing(soft, image, core, kinds)) {
        if (expired()) return null;
        const reading =
          found.kind === `rune`
            ? readRune(fit, found)
            : readLayers(image, fit, found, contrast, leftovers, expired);
        if (reading !== null) return reading;
      }
    }
    if (round === MAX_CORE_BENDS) return null;
    // One round may be what brings the marks out, and without them a second is wasted.
    if (round > 0 && !hasMarks(soft)) return null;
    const bent = bendToModules(
      image,
      square,
      core.grid,
      warp,
      soft,
      CORE_COLOURS,
      expired
    );
    if (bent === null) return null;
    warp = bent;
  }
};
