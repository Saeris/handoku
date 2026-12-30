/**
 * From a finder pattern to a decoded symbol.
 *
 * The finder looks the same from every side. What says which way the strip runs from it is what stands beside it: paper on two sides, and next to a third the format field under the start of an alternating edge. The field also says how many rows and columns there are. From there one grid over the whole of the strip is let out along it a step at a time, settling at each on the alternating edges and columns and on the paper beyond them, flat to begin with and then over the shapes that a strip takes. At the far end the smaller finder and the second format field say whether it got there.
 */

import { fitThrough, resize, sample, settle, type Fit } from "../aztec/grid.js";
import { brightness, project, type Corners } from "../datamatrix/grid.js";
import { sharpen } from "../datamatrix/sharpen.js";
import { softModules } from "../qr/soft-modules.js";
import type { Leftovers } from "../readings.js";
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
  type Extent,
  type Grid,
  type Landmark,
  type Layer,
  type Pairs
} from "../shapes.js";
import type { GrayImage, Point } from "../types.js";
import {
  decodeData,
  readFormat,
  readNearField,
  shareWrong,
  type RmqrDecodeResult
} from "./decode-matrix.js";
import {
  FIELD_MODULES,
  FORMATS,
  FORMAT_BITS,
  colourOf,
  farFieldModules,
  formatOf,
  sequenceOf,
  type Format,
  type Size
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

/** How well the image has to go with a finder before the grid is settled on it. */
const MIN_FINDER = 0.4;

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

/** One of the eight ways a symbol can lie. */
interface Way {
  /** Quarter turns to the symbol's own top left. */
  readonly quarters: number;
  /** Whether the symbol is a mirror image. */
  readonly isMirrored: boolean;
}

/** What the surroundings of a finder say, and which way round. */
interface Found extends Way {
  readonly format: Format;
}

/** The most of the paper beside a symbol that may look dark. In the middle of something else half of it does. */
const MAX_DARK = 1 / 3;
/** Modules along the top of a symbol that have to have paper over them. */
const ALONG = 12;

/** The symbols whose finder this could be, and every way that one could lie by where the paper is. */
const readAround = (soft: Float32Array): { found: Found[]; ways: Way[] } => {
  const found: Found[] = [];
  const ways: Way[] = [];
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
    let dark = 0;
    let count = 0;
    for (const out of [-1, -2]) {
      for (let i = -2; i < ALONG; i++) {
        if (at(i, out) > 0) dark++;
        count++;
        // The least that a symbol is high.
        if (i > 6) continue;
        if (at(out, i) > 0) dark++;
        count++;
      }
    }
    if (dark > MAX_DARK * count) continue;
    ways.push({ quarters, isMirrored });
    const format = readNearField(FIELD_MODULES.map(([x, y]) => at(x, y)));
    if (format !== null) found.push({ format, quarters, isMirrored });
  }
  return { found, ways };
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

/** Modules from left to right in the first part of a strip, which a grid is laid over before the whole. It takes in the finder and the format field, and is short enough to be flat. */
const PIECE = 15;
/** How much farther each step goes: from the finder, and along a strip that is taken to be flat and one that is not. */
const GROWTH = { first: 1.4, flat: 1.15, bent: 1.3 } as const;
const MOST_PAIRS = 100;
/** Distances to move corners by, in modules, to settle on the finder. */
const ON_FINDER = [0.2, 0.08] as const;
/** The most of the modules with a fixed colour that may have the other one under a grid. Where there is no symbol half of them do. */
const MAX_WRONG = 0.3;
/** Bent grids to read a symbol through that would not read flat, and how well what is printed on every symbol of its size has to show through one. */
const MOST_BENT = 12;
const MIN_SHOWN = 0.4;

/** The colour of a module that is the same on every symbol that may be there, counted from one outside of it. */
type Print = (x: number, y: number) => number;

/** What is printed on every symbol of a size, with the paper round it. */
const printOf =
  (size: Size): Print =>
  (x, y) => {
    const isPaper =
      x === 0 || y === 0 || x === size.columns + 1 || y === size.rows + 1;
    return isPaper ? 0 : colourOf(x - 1, y - 1, size);
  };

/** What a grid is settled on as it is let out from the first `from` modules, a step at a time. */
const stepsFrom = (
  extent: Extent,
  from: number,
  growth: number,
  print: Print
): readonly Pairs[] => {
  const steps: Pairs[] = [];
  const last = Math.max(extent.columns, extent.rows);
  for (let reach = from; ; reach *= growth) {
    steps.push(
      pairsOf(
        extent,
        (x, y) => (Math.max(x, y) < reach ? print(x, y) : 2),
        MOST_PAIRS
      )
    );
    if (reach >= last) return steps;
  }
};

/** Places all over so many modules of a grid, to lay another by. */
const landmarksOn = (
  { columns, rows }: Extent,
  place: (column: number, row: number) => Point
): Landmark[] =>
  Array.from({ length: 9 }, (_, i) => {
    const column = (columns * (i % 3)) / 2;
    const row = (rows * Math.trunc(i / 3)) / 2;
    return { column, row, ...place(column, row) };
  });

/** The place of the finder, to lay a flat grid by. */
const finderMarks = ({ size, grid }: Fit): Landmark[] =>
  landmarksOn({ columns: size, rows: size }, (x, y) => project(grid, x, y));

/** The symbol without the modules round it. */
const inner = (soft: Float32Array, size: Size): Float32Array =>
  Float32Array.from(
    { length: size.columns * size.rows },
    (_, i) =>
      soft[
        (Math.trunc(i / size.columns) + 1) * (size.columns + 2) +
          (i % size.columns) +
          1
      ]
  );

/**
 * How many of the modules with a fixed colour have the other one, as a share of them, as they are or sharpened, whichever goes better.
 *
 * `from` is the first column to look at. The finder is left out: every QR code has one, and it was found before the grid was laid.
 */
const wrongAmong = (
  readings: readonly Float32Array[],
  known: Uint8Array,
  across: number,
  from = 0
): number => {
  const beside = known.map((colour, i) => {
    const x = i % across;
    return x < from || (x < FINDER && i < FINDER * across) ? 2 : colour;
  });
  return Math.min(...readings.map((soft) => shareWrong(soft, beside)));
};

/** Modules as they look under a grid, and with blur taken out. */
const readModules = (
  image: GrayImage,
  grid: Grid,
  known: Uint8Array
): readonly [plain: Float32Array, sharp: Float32Array] => {
  const plain = softModules(sampleGrid(image, grid), grid.columns, grid.rows);
  return [plain, sharpen(plain, known, grid.columns)];
};

/** Lay a grid over the first part of a strip of some height. `null` if there turns out to be no such strip. */
const layPiece = (
  image: GrayImage,
  finder: Fit,
  format: Format,
  contrast: number,
  expired: () => boolean
): Grid | null => {
  const extent = { columns: PIECE, rows: format.size.rows + 2 };
  const start = gridThrough(image, extent, null, finderMarks(finder));
  if (start === null) return null;
  const { grid } = settleOutwards(
    image,
    start,
    stepsFrom(extent, FINDER, GROWTH.first, printOf(format.size)),
    contrast,
    expired
  );
  if (expired()) return null;
  const known = coloursOf(format, extent.columns, extent.rows);
  const wrong = wrongAmong(readModules(image, grid, known), known, PIECE);
  return wrong > MAX_WRONG ? null : grid;
};

/** The most of the modules with a fixed colour at the far end of a symbol that may have the other one under a grid that got there. */
const MAX_WRONG_END = 0.15;

/** How far it got with one finder. */
interface Progress {
  /** How often modules were decoded and came to nothing. */
  readings: number;
  /** Whether a grid went from the finder to the far end of a symbol, and everything there was in its place. */
  hasEnd: boolean;
}

/** What the count of readings starts from under a guessed grid, so that a repair has to leave as much more over as one does in the other readers. */
const GUESSED = 2 ** GUESS_COST - 1;

/** Read the symbol that has this finder and this format, or return `null`. */
const readStrip = (
  image: GrayImage,
  finder: Fit,
  format: Format,
  isMirrored: boolean,
  contrast: number,
  progress: Progress,
  leftovers: Leftovers<Reading>,
  expired: () => boolean
): Reading | null => {
  const { size } = format;
  const extent = { columns: size.columns + 2, rows: size.rows + 2 };
  const piece = layPiece(image, finder, format, contrast, expired);
  if (piece === null || expired()) return null;

  const landmarks = landmarksOn(piece, (x, y) => placeOn(piece, x, y));
  const stepsBy = (growth: number): readonly Pairs[] =>
    stepsFrom(extent, PIECE * growth, growth, printOf(size));
  const [steps, shorter] = [GROWTH.flat, GROWTH.bent].map(stepsBy);
  const layerWith =
    (out: readonly Pairs[], isLate: () => boolean): Layer =>
    (shape) => {
      const grid = gridThrough(image, extent, shape, landmarks);
      return grid && settleOutwards(image, grid, out, contrast, isLate);
    };
  const { columns: across } = extent;
  const known = coloursOf(format, across, extent.rows);

  /** Whether a grid is where it should be at the far end, by what was read there. */
  const getsThere = (readings: readonly Float32Array[]): boolean =>
    wrongAmong(readings, known, across, across - PIECE) <= MAX_WRONG_END;

  const outline = (
    read: Grid,
    isWhole: boolean,
    isLate: () => boolean
  ): Corners => {
    const pairs = steps.at(-1) ?? new Float64Array(0);
    // If the far end is nowhere near where the grid that read has it, a shape has to be let out to it from the finder. With longer steps it slips along the alternating edges by two modules more often, and here nothing makes up for that.
    const outwards = isWhole ? undefined : layerWith(steps, isLate);
    const print = { image, pairs, contrast };
    const grid = outlineGrid(print, read, isLate, outwards);
    const settled = settleOnEdges(image, grid, pairs, contrast);
    const p = placeOn(settled, 1, 1);
    const q = placeOn(settled, size.columns + 1, 1);
    const r = placeOn(settled, size.columns + 1, size.rows + 1);
    const s = placeOn(settled, 1, size.rows + 1);
    return isMirrored ? [p, s, r, q] : [p, q, r, s];
  };
  const decode = (
    readings: readonly Float32Array[],
    least: number
  ): RmqrDecodeResult | null => {
    for (const soft of readings) {
      const symbol = inner(soft, size);
      const sure = readFormat(symbol, size);
      const before = Math.max(least, progress.readings);
      const payload = sure && decodeData(symbol, sure, before);
      if (payload !== null) return payload;
      if (sure !== null) progress.readings++;
    }
    return null;
  };

  const flat = layerWith(steps, expired)(null);
  if (flat === null || expired()) return null;
  const readings = readModules(image, flat.grid, known);
  const isFlat = getsThere(readings);
  if (isFlat) progress.hasEnd = true;
  const payload = decode(readings, 0);
  if (payload !== null) {
    return { payload, corners: outline(flat.grid, isFlat, expired) };
  }
  leftovers.bend((_, isLate) => {
    const layer = layerWith(shorter, isLate);
    const bent = layShapes(flat.grid, [layer], [flat.grid], isLate);
    for (const { grid, score } of bent.slice(0, MOST_BENT)) {
      if (isLate() || score < MIN_SHOWN) return null;
      const modules = readModules(image, grid, known);
      const found = decode(modules, GUESSED);
      if (found !== null) {
        const corners = outline(grid, getsThere(modules), isLate);
        return { payload: found, corners };
      }
    }
    return null;
  });
  return null;
};

/** The finder with the top left of the symbol first. */
const turn = ({ corners }: Fit, { quarters, isMirrored }: Way): Fit | null => {
  const [a, b, c, d] = [0, 1, 2, 3].map((i) => corners[(i + quarters) % 4]);
  return fitThrough(FINDER, isMirrored ? [a, d, c, b] : [a, b, c, d]);
};

/** How much shorter a strip can look than its finder makes it out to be, leaning away or wrapped round something. */
const MOST_SHORTENED = 0.5;

/** Whether an image is large enough for a symbol of this size with this finder. */
const hasRoomFor = (
  { width, height }: GrayImage,
  { corners: [a, b] }: Fit,
  { columns }: Size
): boolean => {
  const module = Math.hypot(b.x - a.x, b.y - a.y) / FINDER;
  return columns * module * MOST_SHORTENED <= Math.hypot(width, height);
};

/** Every size, the shortest first. */
const SIZES = Array.from(
  { length: FORMATS / 2 },
  (_, index) => formatOf(index).size
).toSorted((a, b) => a.columns - b.columns);
const HEIGHTS = [...new Set(SIZES.map(({ rows }) => rows))];

/** The most of the edges of the first piece that may have the wrong colour for its height to be believed. No field has vouched for it. */
const MAX_WRONG_EDGES = 0.2;

/** The colours that everything of one height has in common for so many columns: the finder, the alternating edges and the paper. The far end is not among them. */
const edgesOf = (rows: number, across: number): Uint8Array =>
  Uint8Array.from({ length: across * (rows + 2) }, (_, i) => {
    const x = (i % across) - 1;
    const y = Math.trunc(i / across) - 1;
    if (x < 0 || y < 0 || y === rows) return 0;
    if (x < 8 && y < 8) return FINDER_COLOURS[(y + 1) * FINDER + x + 1];
    return y === 0 || y === rows - 1 ? (x + 1) % 2 : 2;
  });

/** The same without the paper. There is some beside anything narrow, and with it counted the edges could be all wrong and still be no more than a quarter of what is looked at. */
const withoutPaper = (known: Uint8Array, across: number): Uint8Array =>
  known.map((colour, i) => {
    const isBeside = i % across === 0;
    const isAboveOrBelow = i < across || i >= known.length - across;
    return isBeside || isAboveOrBelow ? 2 : colour;
  });

/**
 * The format of a symbol whose field beside the finder is past reading, by the field at the far end. `null` if there is none.
 *
 * Where the far end is depends on the size, and that is found by the edges: how far apart they are, and then how far they go.
 */
const formatFromFarEnd = (
  image: GrayImage,
  finder: Fit,
  contrast: number,
  expired: () => boolean
): Format | null => {
  let landmarks = finderMarks(finder);
  let height = 0;
  let least = MAX_WRONG_EDGES;
  for (const rows of HEIGHTS) {
    if (expired()) return null;
    const extent = { columns: PIECE, rows: rows + 2 };
    const grid = gridThrough(image, extent, null, landmarks);
    if (grid === null) continue;
    const known = edgesOf(rows, PIECE);
    const wrong = wrongAmong(readModules(image, grid, known), known, PIECE);
    if (wrong >= least) continue;
    least = wrong;
    height = rows;
  }

  let reach = FINDER;
  for (const size of SIZES) {
    if (size.rows !== height) continue;
    // Those after it are longer still.
    if (!hasRoomFor(image, finder, size)) return null;
    const across = size.columns + 2;
    const extent = { columns: across, rows: height + 2 };
    const start = gridThrough(image, extent, null, landmarks);
    if (start === null) return null;
    const edges = edgesOf(height, across);
    // The last of them may be the paper beyond the far end.
    const { grid } = settleOutwards(
      image,
      start,
      stepsFrom(
        extent,
        reach * GROWTH.flat,
        GROWTH.flat,
        (x, y) => edges[y * across + x]
      ),
      contrast,
      expired
    );
    if (expired()) return null;
    const readings = readModules(image, grid, edges);
    if (wrongAmong(readings, withoutPaper(edges, across), across) > MAX_WRONG) {
      return null;
    }
    landmarks = landmarksOn(extent, (x, y) => placeOn(grid, x, y));
    reach = across;
    const [soft] = readings;
    const format = readFormat(inner(soft, size), size);
    if (format === null) continue;
    const known = coloursOf(format, across, height + 2);
    if (wrongAmong([soft], known, across, across - PIECE) <= MAX_WRONG_END) {
      return format;
    }
  }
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
    MIN_FINDER,
    expired
  );
  if (score < MIN_FINDER || expired() || isKnown(finder.corners)) return null;
  const around = resize(finder, AROUND);
  if (around === null) return null;

  const plain = softModules(sample(image, around), AROUND);
  const sharp = sharpen(plain, AROUND_COLOURS, AROUND);
  const progress: Progress = { readings: 0, hasEnd: false };
  const tried = new Set<string>();
  const attempt = (
    format: Format,
    way: Way,
    from: Fit,
    kept: Leftovers<Reading>,
    isLate: () => boolean
  ): Reading | null => {
    const name = `${format.index} ${way.isMirrored} ${way.quarters}`;
    if (tried.has(name)) return null;
    tried.add(name);
    if (!hasRoomFor(image, from, format.size)) return null;
    return readStrip(
      image,
      from,
      format,
      way.isMirrored,
      contrast,
      progress,
      kept,
      isLate
    );
  };
  for (const { found } of [readAround(plain), readAround(sharp)]) {
    for (const guess of found) {
      const from = turn(finder, guess);
      const reading =
        from && attempt(guess.format, guess, from, leftovers, expired);
      // Where one symbol was followed to its far end there is no other to look for.
      if (reading !== null || progress.hasEnd) return reading;
    }
  }
  // Last, because a symbol whose field can be read is the likelier even if it does not lie flat.
  leftovers.bend((others, isLate) => {
    for (const way of readAround(plain).ways) {
      if (isLate()) return null;
      const from = turn(finder, way);
      const format = from && formatFromFarEnd(image, from, contrast, isLate);
      const reading = format && attempt(format, way, from, others, isLate);
      if (reading) return reading;
    }
    return null;
  });
  return null;
};
