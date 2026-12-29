/**
 * From a finder pattern to a decoded symbol.
 *
 * The finder looks the same from every side. What says which way the strip runs from it is what stands beside it: paper on two sides, and next to a third the format field under the start of an alternating edge. The field also says how many rows and columns there are. From there the grid is let out along the strip a step at a time, settling at each on the alternating edges and columns, on the paper beyond them, and on every module being of one colour. At the far end the smaller finder and the second format field say whether it got there.
 */

import { fitThrough, resize, sample, settle, type Fit } from "../aztec/grid.js";
import { brightness, project, type Corners } from "../datamatrix/grid.js";
import { sharpen } from "../datamatrix/sharpen.js";
import { softModules } from "../qr/soft-modules.js";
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
const GROWTH = 2;
/** Distances to move corners by, in modules: to settle on the finder, after each step outwards, and at the last. */
const ON_FINDER = [0.2, 0.08] as const;
const ON_THE_WAY = [0.25, 0.1] as const;
const AT_LAST = [0.05] as const;
/** Points to judge the grid by on the way. Where it ends up is settled with more. */
const FEW_POINTS = 300;
/** The most of the modules with a fixed colour that may have the other one while the grid is let out. Where there is no symbol half of them do. */
const MAX_WRONG = 0.3;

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
 * `left` is the column that the grid starts at. The finder is left out: every QR code has one, and it was found before the grid was laid.
 */
const wrongUnder = (
  image: GrayImage,
  fit: Fit,
  known: Uint8Array,
  left = 0
): number => {
  const soft = softModules(sample(image, fit), fit.size, fit.rows);
  const beside = known.map((colour, i) =>
    (i % fit.size) + left < FINDER && i < FINDER * fit.size ? 2 : colour
  );
  return Math.min(
    shareWrong(soft, beside),
    shareWrong(sharpen(soft, known, fit.size), beside)
  );
};

/** So many columns of modules, from one of them on, of an area with so many across. */
const columnsOf = (
  known: Uint8Array,
  across: number,
  left: number,
  columns: number
): Uint8Array =>
  known.filter((_, i) => {
    const x = i % across;
    return x >= left && x < left + columns;
  });

/** Let the grid out from the finder over so many modules from left to right and the whole height, both with the modules round the symbol. `null` if there turns out to be no such symbol. */
const layGrid = (
  image: GrayImage,
  start: Fit,
  format: Format,
  across: number,
  contrast: number,
  expired: () => boolean
): Fit | null => {
  const down = format.size.rows + 2;
  let fit = start;
  while (fit.size < across || fit.rows < down) {
    if (expired()) return null;
    const columns = Math.min(across, Math.round(fit.size * GROWTH));
    const rows = Math.min(down, Math.round(fit.rows * GROWTH));
    const larger = cut(fit, [0, 0], [columns, rows]);
    if (larger === null) return null;
    const known = coloursOf(format, columns, rows);
    ({ fit } = settle(
      image,
      larger,
      known,
      contrast,
      ON_THE_WAY,
      -1,
      false,
      expired,
      FEW_POINTS
    ));
    if (wrongUnder(image, fit, known) > MAX_WRONG) return null;
  }
  if (expired()) return null;
  const known = coloursOf(format, across, down);
  return settle(image, fit, known, contrast, AT_LAST, -1, false, expired).fit;
};

/** From modules, with the ones round the symbol, to pixels. */
type Place = (x: number, y: number) => Point;

/** Modules from left to right in one of the pieces that a bent strip is followed by, and from each piece to the next. */
const PIECE = 15;
const STRIDE = 5;
/** Points to judge the grid of a piece by. There are many pieces, and little in each. */
const PIECE_POINTS = 150;
/** Pieces on end that may have nothing of the symbol under them, being covered. */
const MAX_ASTRAY = 3;

/**
 * Follow a strip that is not flat from its first piece to its far end, a short piece at a time, each flat enough for a grid of its own.
 *
 * A piece starts from where the one before it would put it and settles on the alternating edges to either side. A module is where the piece puts it whose middle is nearest.
 */
const followStrip = (
  image: GrayImage,
  first: Fit,
  format: Format,
  contrast: number,
  expired: () => boolean
): Place | null => {
  const across = format.size.columns + 2;
  const down = format.size.rows + 2;
  const known = coloursOf(format, across, down);
  const pieces = [{ left: 0, fit: first }];
  let last = first;
  let astray = 0;
  for (let left = 0; left + PIECE < across;) {
    if (expired()) return null;
    const next = Math.min(left + STRIDE, across - PIECE);
    const by = next - left;
    const onwards = cut(last, [by, 0], [by + PIECE, down]);
    if (onwards === null) return null;
    left = next;
    const colours = columnsOf(known, across, left, PIECE);
    const { fit } = settle(
      image,
      onwards,
      colours,
      contrast,
      ON_THE_WAY,
      -1,
      false,
      expired,
      PIECE_POINTS
    );
    const isLost = wrongUnder(image, fit, colours, left) > MAX_WRONG;
    astray = isLost ? astray + 1 : 0;
    if (astray > MAX_ASTRAY) return null;
    last = fit;
    pieces.push({ left, fit: last });
  }
  return (x, y) => {
    const passed = Math.round((x - PIECE / 2) / STRIDE);
    const at = Math.max(0, Math.min(pieces.length - 1, passed));
    const { left, fit } = pieces[at];
    return project(fit.grid, x - left, y);
  };
};

/** Average brightness of every module of a strip, over the middle of it. */
const sampleStrip = (
  image: GrayImage,
  place: Place,
  { size }: Format
): Float32Array => {
  const across = size.columns + 2;
  return Float32Array.from({ length: across * (size.rows + 2) }, (_, i) => {
    let sum = 0;
    for (let point = 0; point < 9; point++) {
      const { x, y } = place(
        (i % across) + 0.25 * (1 + (point % 3)),
        Math.trunc(i / across) + 0.25 * (1 + Math.trunc(point / 3))
      );
      sum += brightness(image, x, y);
    }
    return sum / 9;
  });
};

/** The most of the modules with a fixed colour at the far end of a symbol that may have the other one under a grid that got there. */
const MAX_WRONG_END = 0.15;

/** Whether a grid over the whole of a symbol has the far end where it is. */
const reachesEnd = (image: GrayImage, fit: Fit, format: Format): boolean => {
  const { size: across, rows: down } = fit;
  const end = cut(fit, [across - PIECE, 0], [across, down]);
  if (end === null) return false;
  const known = coloursOf(format, across, down);
  const left = across - PIECE;
  return (
    wrongUnder(image, end, columnsOf(known, across, left, PIECE), left) <=
    MAX_WRONG_END
  );
};

/** How far it got with one finder. */
interface Progress {
  /** How often modules were decoded and came to nothing. */
  readings: number;
  /** Whether a grid went from the finder to the far end of a symbol, and everything there was in its place. */
  hasEnd: boolean;
}

/** Decode the modules once they have been sampled, as they are and then with blur taken out. */
const readModules = (
  grays: Float32Array,
  format: Format,
  progress: Progress
): RmqrDecodeResult | null => {
  const across = format.size.columns + 2;
  const down = format.size.rows + 2;
  const plain = softModules(grays, across, down);
  const sharp = sharpen(plain, coloursOf(format, across, down), across);
  for (const soft of [plain, sharp]) {
    const symbol = inner(soft, format.size);
    const sure = readFormat(symbol, format.size);
    const payload = sure && decodeData(symbol, sure, progress.readings++);
    if (payload !== null) return payload;
  }
  return null;
};

/** Read the symbol that has this finder and this format, or return `null`. */
const readStrip = (
  image: GrayImage,
  start: Fit,
  format: Format,
  isMirrored: boolean,
  contrast: number,
  progress: Progress,
  expired: () => boolean
): Reading | null => {
  const { columns, rows } = format.size;
  const reading = (payload: RmqrDecodeResult, place: Place): Reading => {
    const [p, q, r, s] = [
      place(1, 1),
      place(columns + 1, 1),
      place(columns + 1, rows + 1),
      place(1, rows + 1)
    ];
    return { payload, corners: isMirrored ? [p, s, r, q] : [p, q, r, s] };
  };

  const first = layGrid(image, start, format, PIECE, contrast, expired);
  if (first === null) return null;
  const flat = layGrid(image, first, format, columns + 2, contrast, expired);
  const readFlat = (): Reading | null => {
    if (flat === null || expired()) return null;
    const payload = readModules(sample(image, flat), format, progress);
    return payload && reading(payload, (x, y) => project(flat.grid, x, y));
  };
  const readBent = (): Reading | null => {
    const place = followStrip(image, first, format, contrast, expired);
    if (place === null || expired()) return null;
    const payload = readModules(
      sampleStrip(image, place, format),
      format,
      progress
    );
    return payload && reading(payload, place);
  };
  // Error correction can make up for a flat grid that misses the far end of a bent strip, but the corners would be wrong.
  if (flat === null || !reachesEnd(image, flat, format)) {
    return readBent() ?? readFlat();
  }
  progress.hasEnd = true;
  return readFlat() ?? readBent();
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
  start: Fit,
  contrast: number,
  expired: () => boolean
): Format | null => {
  let height = 0;
  let least = MAX_WRONG_EDGES;
  for (const rows of HEIGHTS) {
    if (expired()) return null;
    const fit = cut(start, [0, 0], [PIECE, rows + 2]);
    if (fit === null) continue;
    const wrong = wrongUnder(image, fit, edgesOf(rows, PIECE));
    if (wrong >= least) continue;
    least = wrong;
    height = rows;
  }

  let fit = start;
  for (const size of SIZES) {
    if (size.rows !== height) continue;
    // Those after it are longer still.
    if (!hasRoomFor(image, start, size)) return null;
    const across = size.columns + 2;
    while (fit.size < across) {
      if (expired()) return null;
      const columns = Math.min(across, Math.round(fit.size * GROWTH));
      const larger = cut(fit, [0, 0], [columns, height + 2]);
      if (larger === null) return null;
      const known = edgesOf(height, columns);
      // The last of them may be the paper beyond the far end.
      ({ fit } = settle(
        image,
        larger,
        known,
        contrast,
        ON_THE_WAY,
        -1,
        false,
        expired,
        FEW_POINTS
      ));
      const edges = withoutPaper(known, columns);
      if (wrongUnder(image, fit, edges) > MAX_WRONG) return null;
    }
    if (expired()) return null;
    const soft = softModules(sample(image, fit), across, height + 2);
    const format = readFormat(inner(soft, size), size);
    if (format === null) continue;
    const known = coloursOf(format, across, height + 2);
    const end = (all: ArrayLike<number>): number[] =>
      Array.from(all).filter((_, i) => i % across >= across - PIECE);
    if (
      shareWrong(Float32Array.from(end(soft)), Uint8Array.from(end(known))) <=
      MAX_WRONG_END
    ) {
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
    false,
    expired
  );
  if (score < MIN_FINDER || isKnown(finder.corners)) return null;
  const around = resize(finder, AROUND);
  if (around === null) return null;

  const plain = softModules(sample(image, around), AROUND);
  const sharp = sharpen(plain, AROUND_COLOURS, AROUND);
  const progress: Progress = { readings: 0, hasEnd: false };
  const tried = new Set<string>();
  const attempt = (format: Format, way: Way, from: Fit): Reading | null => {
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
      expired
    );
  };
  for (const { found } of [readAround(plain), readAround(sharp)]) {
    for (const guess of found) {
      const from = turn(finder, guess);
      const reading = from && attempt(guess.format, guess, from);
      // Where one symbol was followed to its far end there is no other to look for.
      if (reading !== null || progress.hasEnd) return reading;
    }
  }
  for (const way of readAround(plain).ways) {
    if (expired()) return null;
    const from = turn(finder, way);
    const format = from && formatFromFarEnd(image, from, contrast, expired);
    const reading = format && attempt(format, way, from);
    if (reading) return reading;
  }
  return null;
};
