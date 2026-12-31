/**
 * From a bullseye to a decoded symbol.
 *
 * The ring round the bullseye says everything there is to know about the rest: which way up the symbol is, how many layers it has and how much of them is data. So nothing about the data has to be guessed, and its error correction is left to say whether it was read.
 */

import { sharpen } from "../datamatrix/sharpen.js";
import { brightness, project, type Corners } from "../datamatrix/grid.js";
import { softModules } from "../qr/soft-modules.js";
import { readEachWay, shareWrong, type Leftovers } from "../readings.js";
import type { Attempts } from "../patches.js";
import {
  GUESS_COST,
  gridThrough,
  layInTurn,
  outlineGrid,
  pairsOf,
  placeOn,
  sampleGrid,
  settle,
  settleOnEdges,
  settleOutwards,
  type Landmark,
  type Layer,
  type Pairs,
  type Settled
} from "../shapes.js";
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
  fitThrough,
  resize,
  sample,
  settle as settleCorners,
  type Fit
} from "./grid.js";
import {
  POSES,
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

/** The most pairs a grid is settled on in one step, and the middle of a symbol for each way that it could lie. Fewer tell those ways apart as well, and there are sixteen of them. */
const MOST_PAIRS = 400;
const MOST_CORE_PAIRS = 120;
/** How much a pair counts in the marks and the lines round the bullseye, where one of the bullseye counts 1. */
const OUTER_WEIGHT = 2;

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

/** Nine points of a square that has been placed, in a symbol that it lies so many modules inside of. */
const landmarksOf = ({ size, grid }: Fit, inset: number): Landmark[] =>
  Array.from({ length: 9 }, (_, i) => {
    const x = (size * (i % 3)) / 2;
    const y = (size * Math.trunc(i / 3)) / 2;
    return { column: inset + x, row: inset + y, ...project(grid, x, y) };
  });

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

/** What is printed in the middle of every symbol, for either kind and each way that it can lie. */
const CORES: readonly Pairs[] = ([`compact`, `full`] as const).flatMap(
  (kind) => {
    const known = knownModules({ kind, size: CORE });
    return POSES.map((pose) => {
      const seen = new Uint8Array(known.length);
      for (const [i, colour] of known.entries()) {
        const [x, y] = posed([(i % CORE) - 7, Math.trunc(i / CORE) - 7], pose);
        seen[(7 + y) * CORE + 7 + x] = colour;
      }
      return pairsOf(
        { columns: CORE, rows: CORE },
        (x, y) => seen[y * CORE + x] ?? 2,
        MOST_CORE_PAIRS,
        (x, y) =>
          Math.max(Math.abs(x - 7), Math.abs(y - 7)) > 4 ? OUTER_WEIGHT : 1
      );
    });
  }
);

/** The most ways for it to lie that the grid is settled for, of the sixteen, and the rounds that each of those gets first. In a blurred image the bullseye alone puts the marks so far off that with no round at all the right way is often not among the best. */
const MOST_POSES = 4;
const FIRST_ROUNDS = 4;

/**
 * The middle of a symbol, settled on the marks round its bullseye as well.
 *
 * Which way they lie is not known yet, so the grid is moved once for each, then settled for the few ways that show best, and the one that shows best in the end is kept. A bullseye by itself is too small to say where the ring round it is when the modules run into each other.
 */
const placeCore = (
  image: GrayImage,
  bullseye: Fit,
  contrast: number,
  expired: () => boolean
): Fit | null => {
  const inset = (CORE - bullseye.size) / 2;
  const start = gridThrough(
    image,
    { columns: CORE, rows: CORE },
    null,
    landmarksOf(bullseye, inset)
  );
  if (start === null) return null;
  const moved: Array<{ readonly pairs: Pairs; readonly score: number }> = [];
  for (const pairs of CORES) {
    if (expired()) return null;
    const { score } = settle(image, start, pairs, contrast, FIRST_ROUNDS);
    moved.push({ pairs, score });
  }
  moved.sort((a, b) => b.score - a.score);
  let best: Settled = { grid: start, score: -Infinity };
  for (const { pairs } of moved.slice(0, MOST_POSES)) {
    if (expired()) return null;
    const settled = settle(image, start, pairs, contrast);
    if (settled.score > best.score) best = settled;
  }
  const { grid } = best;
  return fitThrough(CORE, [
    placeOn(grid, 0, 0),
    placeOn(grid, CORE, 0),
    placeOn(grid, CORE, CORE),
    placeOn(grid, 0, CORE)
  ]);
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
/** How often a step moves the grid to the edges. With three times instead of one, two photographs of 88 took nearly three times as long to read: where the modules have run into each other, the edges are not where they were printed. */
const EDGE_PASSES = 1;
/** Distances to move corners by, in modules, to settle on the bullseye. */
const ON_BULLSEYE = [0.2, 0.08] as const;
/** Bent grids to read a symbol through that would not read flat, and how well what is printed on every symbol of its kind has to show through one. */
const MOST_BENT = 8;
const MIN_SHOWN = 0.4;

const STEPS = new Map<string, readonly Pairs[]>();
/** What a symbol is settled on as its grid is let out from the ring: the bullseye and the marks, and in a full-range one more and more of the reference grid. */
const stepsFor = (kind: LayeredKind, size: number): readonly Pairs[] => {
  const name = `${kind} ${size}`;
  const made = STEPS.get(name);
  if (made !== undefined) return made;
  const known = knownModules({ kind, size });
  const middle = (size - 1) / 2;
  const steps: Pairs[] = [];
  for (let reach: number = RING[kind]; ; reach *= GROWTH) {
    const isPrinted = (x: number, y: number): boolean =>
      Math.max(Math.abs(x - middle), Math.abs(y - middle)) <= reach &&
      Math.min(x, y) >= 0 &&
      Math.max(x, y) < size;
    const pairs = pairsOf(
      { columns: size, rows: size },
      (x, y) => (isPrinted(x, y) ? known[y * size + x] : 2),
      MOST_PAIRS
    );
    steps.push(pairs);
    // Nothing outside the ring of a compact symbol is the same in all of them.
    if (kind === `compact` || reach >= middle) break;
  }
  STEPS.set(name, steps);
  return steps;
};

/** Lays a symbol by its ring, and from there outwards. */
const createLayer = (
  image: GrayImage,
  ring: Fit,
  { kind, size }: { readonly kind: LayeredKind; readonly size: number },
  contrast: number,
  expired: () => boolean
): Layer => {
  const extent = { columns: size, rows: size };
  const landmarks = landmarksOf(ring, (size - ring.size) / 2);
  return (shape) => {
    const grid = gridThrough(image, extent, shape, landmarks);
    return (
      grid &&
      settleOutwards(
        image,
        grid,
        stepsFor(kind, size),
        contrast,
        expired,
        EDGE_PASSES
      )
    );
  };
};

/** Read the data of a symbol whose ring has been read, or return `null`. */
const readLayers = (
  image: GrayImage,
  core: Fit,
  { kind, mode, pose, format }: Extract<Found, { format: Format }>,
  contrast: number,
  leftovers: Leftovers<Reading>,
  expired: () => boolean
): Reading | null => {
  const { size } = format.shape;
  const outer = resize(core, 2 * RING[kind] + 1);
  const ring =
    outer && fitThrough(outer.size, turnCorners(outer.corners, pose));
  if (ring === null) return null;
  const layer = createLayer(image, ring, { kind, size }, contrast, expired);

  const known = knownModules({ kind, size }, bitsOfMode(mode));
  const read = (
    laid: Settled,
    cost: number,
    kept: Leftovers<Reading>,
    late: () => boolean
  ): Reading | null => {
    const outline = (isLate: () => boolean): Corners => {
      const steps = stepsFor(kind, size);
      const pairs = steps.at(-1) ?? new Float64Array(0);
      const print = { image, pairs, contrast };
      const outwards = steps.length > 1 ? layer : undefined;
      const grid = outlineGrid(print, laid.grid, isLate, outwards);
      const settled = settleOnEdges(image, grid, pairs, contrast);
      return nameCorners(
        [
          placeOn(settled, 0, 0),
          placeOn(settled, size, 0),
          placeOn(settled, size, size),
          placeOn(settled, 0, size)
        ],
        pose
      );
    };
    const decode = (
      soft: Float32Array,
      isLate: () => boolean,
      attempts?: Attempts
    ): Reading | null => {
      const payload = decodeData(
        Uint8Array.from(soft, (value) => (value > 0 ? 1 : 0)),
        format,
        { attempts, cost },
        isLate
      );
      return payload && { payload, corners: outline(isLate) };
    };
    return readEachWay(
      sampleGrid(image, laid.grid),
      {
        judge: (seen) => softModules(seen, size),
        sharpen: (plain) => sharpen(plain, known, size),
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
    let count = 0;
    for (const settled of layInTurn(flat.grid, layer, [flat.grid], isLate)) {
      if (isLate() || count++ === MOST_BENT) return null;
      if (settled.score < MIN_SHOWN) continue;
      const found = read(settled, GUESS_COST, kept, isLate);
      if (found !== null) return found;
    }
    return null;
  });
  return null;
};

/** Where a rune is whose ring has been read, and what it says. */
const readRune = (
  core: Fit,
  { mode, pose }: Extract<Found, { kind: `rune` }>
): Reading | null => {
  const fit = resize(core, 2 * RING.compact + 1);
  return (
    fit && {
      payload: decodeRune(mode),
      corners: nameCorners(turnCorners(fit.corners, pose), pose)
    }
  );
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
  const { fit, score } = settleCorners(
    image,
    rough,
    BULLSEYE_COLOURS,
    contrast,
    ON_BULLSEYE,
    MIN_START,
    expired
  );
  if (score < MIN_BULLSEYE) return null;
  const core = placeCore(image, fit, contrast, expired);
  if (core === null) return null;

  const plain = softModules(sample(image, core), CORE);
  for (const isSharpened of [false, true]) {
    const soft = isSharpened ? sharpen(plain, CORE_COLOURS, CORE) : plain;
    for (const found of readRing(soft, image, core, kinds)) {
      if (expired()) return null;
      const reading =
        found.kind === `rune`
          ? readRune(core, found)
          : readLayers(image, core, found, contrast, leftovers, expired);
      if (reading !== null) return reading;
    }
  }
  return null;
};
