/**
 * How a postal barcode lies in the image: a matrix of three rows and a column for each bar.
 *
 * The middle row is dark in every column, and the rows above and below it are dark in those whose bars reach there. Where the rows are is not looked for at any bar. It follows from counts: for each distance from a trial line, in how many of all columns there is ink. That is nearly all of them in the middle row, a part in the others, and none beyond. The same counts say which trial line is the right one, because along any other the rows run into each other.
 */

import { solve } from "../datamatrix/sharpen.js";
import type { BitMatrix, Point } from "../types.js";
import type { Stretch } from "./finder.js";

/** The line that a symbol lies along, and the places of its columns on it. Each column is at a right angle to the line where it crosses it, so there is one direction for both. */
interface Line {
  /** What places are counted from. */
  readonly middle: Point;
  /** The way the line runs at column `centre`, as a vector of length 1. Distances from it are counted to the right of that, which is below a line that runs to the right. */
  readonly along: Point;
  /** How far along a column is, in pixels: for its number, and for the square and the cube of that. */
  readonly places: readonly [number, number, number, number];
  /** How far beside `middle` the line is at column `centre`, and how much further it gets for the square of the columns from there. */
  readonly beside: number;
  readonly curve: number;
  readonly centre: number;
}

/** Where a row of cells starts and ends, as distances from the line in pitches. */
interface Band {
  readonly from: number;
  readonly to: number;
}

/** A symbol that was laid out. */
export interface Layout {
  readonly line: Line;
  readonly pitch: number;
  /** The first column, and how many there are. */
  readonly first: number;
  readonly count: number;
  readonly strip: Band;
  /** `null` where no bar reaches. */
  readonly above: Band | null;
  readonly below: Band | null;
}

/** More columns than any symbol has that is likely to be met. */
const MOST_COLUMNS = 150;
/** Fewer than a stretch starts with, and than any symbol has, from which there is nothing to go on. */
const FEWEST_COLUMNS = 12;

/** How far on either side of a line to count, in pitches, and how many counts there are to a pitch. Symbols are up to some five pitches high. */
const REACH = 4.5;
const FINENESS = 8;
const DISTANCES = 2 * REACH * FINENESS + 1;
const distanceAt = (i: number): number => i / FINENESS - REACH;
const indexOf = (distance: number): number =>
  Math.round((distance + REACH) * FINENESS);

/** Share of the columns that have ink in the middle row. */
const NEARLY_ALL = 0.88;
/** Share that is as good as none. */
const NEARLY_NONE = 0.06;

/** Trial lines for a stretch: how far each is turned from the next, and how many there are on either side. */
const TURN = Math.PI / 180;
const TURNS = 7;
/** How far to move either end and the middle of a line to see whether the counts get sharper, in pitches. */
const WHILE_GROWING = [0.2];
const WHEN_WHOLE = [0.25, 0.1];
const MOST_MOVES = 3;
/** One in so many distances is enough to tell which of two lines is the better one. */
const COARSE = 2;

/** Columns that are added on each side at a time, for each that there is. */
const GROWTH = 0.25;
const LEAST_GROWTH = 4;
const ROUNDS = 14;
/** How many columns there have to be before a fit to them may bend a second time. */
const CUBIC_FROM = 30;
/** How far from the middle of a column a centre may be to count as its own, in columns. */
const NEAR = 0.3;
/** The most places to look at along a row. Symbols that are longer in pixels are followed in larger steps, and one that a fit has gone wrong on can be of any length. */
const MOST_STEPS = 8192;
/** Where to follow the middle row for centres, and to look whether a column has ink in it, in pitches from its middle. */
const HEIGHTS = [-0.25, 0, 0.25];

const placeOf = ([a, b, c, d]: Line["places"], column: number): number =>
  a + column * (b + column * (c + column * d));

/** How much further along and beside the line is at the next column, at the rate of this one. */
const headingOf = (
  { places: [, b, c, d], curve, centre }: Line,
  column: number
): Point => ({
  x: b + column * (2 * c + column * 3 * d),
  y: 2 * curve * (column - centre)
});

/** Where a column crosses the line, and the way that the line runs there, as a vector of length 1. */
const crossingOf = (
  line: Line,
  column: number
): { at: Point; along: Point } => {
  const { middle, along, places, beside, curve, centre } = line;
  const s = placeOf(places, column);
  const t = beside + curve * (column - centre) ** 2;
  const { x, y } = headingOf(line, column);
  const length = Math.hypot(x, y) || 1;
  return {
    at: {
      x: middle.x + s * along.x - t * along.y,
      y: middle.y + s * along.y + t * along.x
    },
    along: {
      x: (x * along.x - y * along.y) / length,
      y: (x * along.y + y * along.x) / length
    }
  };
};

/** Where something is in a column that is so far beside the line, in pixels. */
const pointOn = (line: Line, column: number, beside: number): Point => {
  const { at, along } = crossingOf(line, column);
  return { x: at.x - beside * along.y, y: at.y + beside * along.x };
};

const turnedBy = ({ x, y }: Point, cos: number, sin: number): Point => ({
  x: x * cos - y * sin,
  y: x * sin + y * cos
});

/** The same line, told from another column: `along` is the way that it runs there. */
const toldFrom = (line: Line, column: number): Line => {
  const { along, places, beside, curve, centre } = line;
  const [a, b, c, d] = places;
  const heading = headingOf(line, column);
  const angle = Math.atan2(heading.y, heading.x);
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  const t = beside + curve * (column - centre) ** 2;
  return {
    ...line,
    along: turnedBy(along, cos, sin),
    places: [
      a * cos + (beside + curve * centre * centre) * sin,
      b * cos - 2 * curve * centre * sin,
      c * cos + curve * sin,
      d * cos
    ],
    beside: t * cos - placeOf(places, column) * sin,
    curve: curve * cos - (c + 3 * d * column) * sin,
    centre: column
  };
};

/** A line turned about the place where it is at `centre`, and all of its columns with it. */
const turned = (line: Line, angle: number): Line => {
  const { x, y } = pointOn(line, line.centre, 0);
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  const { middle } = line;
  const from = turnedBy({ x: middle.x - x, y: middle.y - y }, cos, sin);
  return {
    ...line,
    middle: { x: x + from.x, y: y + from.y },
    along: turnedBy(line.along, cos, sin)
  };
};

const isInside = ({ width, height }: BitMatrix, { x, y }: Point): boolean =>
  x >= 0 && y >= 0 && x < width && y < height;

const hasInk = (image: BitMatrix, point: Point): boolean =>
  isInside(image, point) &&
  image.bits[Math.trunc(point.y) * image.width + Math.trunc(point.x)] === 1;

/** Count for each distance in how many columns there is ink, or for some of the distances only. */
const countInk = (
  image: BitMatrix,
  line: Line,
  pitch: number,
  first: number,
  last: number,
  every = 1
): Float64Array => {
  const counts = new Float64Array(DISTANCES);
  const { bits, width, height } = image;
  const step = pitch / FINENESS;
  for (let column = first; column <= last; column++) {
    const { at, along } = crossingOf(line, column);
    for (let i = 0; i < DISTANCES; i += every) {
      const beside = i * step - REACH * pitch;
      const x = at.x - beside * along.y;
      const y = at.y + beside * along.x;
      if (x < 0 || y < 0 || x >= width || y >= height) continue;
      counts[i] += bits[Math.trunc(y) * width + Math.trunc(x)];
    }
  }
  return counts;
};

/** How clearly the counts tell rows apart. */
const sharpnessOf = (counts: Float64Array): number => {
  let sum = 0;
  for (const count of counts) sum += count * count;
  return sum;
};

/** How much more a distance has to say about where the middle row is if more columns have ink there, as a power of their number. One where half of them have some counts for next to nothing. */
const SAY = 8;
/** How far from a line the middle row can be, in pitches. What is further off can be something else that is printed there. */
const BESIDE = 1.5;

/** Where the middle row is, roughly: the mean of the distances near the line by how many columns have ink there. Where it ends is not asked. */
const middleIn = (counts: Float64Array): number => {
  let sum = 0;
  let total = 0;
  for (const [i, count] of counts.entries()) {
    if (Math.abs(distanceAt(i)) > BESIDE) continue;
    const weight = count ** SAY;
    sum += weight * distanceAt(i);
    total += weight;
  }
  return total === 0 ? 0 : sum / total;
};

/** The longest run of distances at which nearly all columns have ink, or `null` if there is none that ends on both sides. */
const stripIn = (counts: Float64Array, least: number): Band | null => {
  let longest = 0;
  let strip: Band | null = null;
  let start = 0;
  for (let i = 0; i < DISTANCES; i++) {
    if (counts[i] >= least) continue;
    if (start > 0 && i - start > longest) {
      longest = i - start;
      strip = { from: distanceAt(start), to: distanceAt(i - 1) };
    }
    start = i + 1;
  }
  return strip;
};

/** The line beside a stretch along which its columns make the clearest rows. */
const lineThrough = (
  image: BitMatrix,
  { middle, step, growth, first, last }: Stretch
): { line: Line; pitch: number } | null => {
  const spread = Math.hypot(step.x, step.y);
  let best = 0;
  let found: { line: Line; pitch: number } | null = null;
  for (let i = -TURNS; i <= TURNS; i++) {
    const cos = Math.cos(i * TURN);
    const sin = Math.sin(i * TURN);
    const along = {
      x: (step.x * cos - step.y * sin) / spread,
      y: (step.x * sin + step.y * cos) / spread
    };
    // Columns are where the stretch has them, and go from there at a right angle to this line.
    const pitch = spread * cos;
    const line: Line = {
      middle,
      along,
      places: [0, pitch, pitch * growth, 0],
      beside: 0,
      curve: 0,
      centre: 0
    };
    const counts = countInk(image, line, pitch, first, last);
    const sharpness = sharpnessOf(counts);
    if (sharpness <= best) continue;
    best = sharpness;
    found = { line: { ...line, beside: middleIn(counts) * pitch }, pitch };
  }
  return found;
};

/** Turn and bend a line by a little for as long as that makes the rows clearer, and then put it in the middle of the middle row. Its columns turn and bend with it. */
const settle = (
  image: BitMatrix,
  line: Line,
  pitch: number,
  first: number,
  last: number,
  moves: readonly number[]
): Line => {
  const half = (last - first) / 2;
  const sharpnessAlong = (trial: Line): number =>
    sharpnessOf(countInk(image, trial, pitch, first, last, COARSE));
  let best = toldFrom(line, (first + last) / 2);
  let sharpness = sharpnessAlong(best);
  /** A line turned so that its ends are `turn` pitches further beside it, and bent so that they go one way and its middle the other. */
  const moved = (from: Line, turn: number, bend: number): Line => ({
    // The ends are `half` pitches from there.
    ...turned(from, turn / half),
    beside: from.beside - (bend * pitch) / 2,
    curve: from.curve + (bend * pitch) / (half * half)
  });
  for (const move of moves) {
    for (let round = 0; round < MOST_MOVES; round++) {
      const before = best;
      for (const [turn, bend] of [
        [move, 0],
        [-move, 0],
        [0, move],
        [0, -move]
      ]) {
        const trial = moved(before, turn, bend);
        const sharp = sharpnessAlong(trial);
        if (sharp <= sharpness) continue;
        best = trial;
        sharpness = sharp;
      }
      if (best === before) break;
    }
  }
  const middle = middleIn(countInk(image, best, pitch, first, last));
  return { ...best, beside: best.beside + middle * pitch };
};

/** Whether there is ink in the middle row at some place, which most of the points there have to say. */
const isInked = (
  image: BitMatrix,
  line: Line,
  pitch: number,
  column: number
): boolean => {
  let inked = 0;
  for (const height of HEIGHTS) {
    if (hasInk(image, pointOn(line, column, height * pitch))) inked++;
  }
  return inked * 2 > HEIGHTS.length;
};

/** The longest stretch of columns with ink in the middle row round one of them, with one missing at most and none of those at an end. */
const extentOf = (
  image: BitMatrix,
  line: Line,
  pitch: number,
  from: number,
  to: number
): { first: number; last: number } => {
  const columns: number[] = [];
  for (let column = from; column <= to; column++) {
    if (isInked(image, line, pitch, column)) columns.push(column);
  }
  let best = { first: 0, last: -1 };
  for (const [i, first] of columns.entries()) {
    let missing = 0;
    let last = first;
    for (const next of columns.slice(i + 1)) {
      missing += next - last - 1;
      if (missing > 1) break;
      last = next;
    }
    if (last - first > best.last - best.first) best = { first, last };
  }
  return best;
};

/** Follow the rows at some distances from the middle one, and fit the places of all columns to the middles of what is dark there, all at once. */
const fitPlaces = (
  image: BitMatrix,
  line: Line,
  pitch: number,
  first: number,
  last: number,
  heights: readonly number[]
): Line => {
  const terms = last - first < CUBIC_FROM ? 3 : 4;
  const half = (last - first) / 2;
  const centre = (first + last) / 2;
  const rows = Array.from({ length: terms }, () => new Float64Array(terms + 1));
  const powers = new Float64Array(terms);
  const columns = last - first + 1;
  const steps = Math.min(MOST_STEPS, Math.ceil(columns * pitch));
  for (const height of heights) {
    let wasDark = false;
    let ofBoth = 0;
    for (let i = 0; i <= steps; i++) {
      const at = first - 0.5 + (i / steps) * columns;
      const isDark = hasInk(image, pointOn(line, at, height * pitch));
      if (isDark === wasDark) continue;
      wasDark = isDark;
      if (isDark) {
        ofBoth = at;
        continue;
      }
      // Both ends are noted at the first point past them, which is half a step late.
      const middle = (ofBoth + at - columns / steps) / 2;
      const column = Math.round(middle);
      if (Math.abs(middle - column) > NEAR) continue;
      powers[0] = 1;
      const t = (column - centre) / half;
      for (let n = 1; n < terms; n++) powers[n] = powers[n - 1] * t;
      const place = placeOf(line.places, middle);
      for (const [n, row] of rows.entries()) {
        for (let m = 0; m < terms; m++) row[m] += powers[n] * powers[m];
        row[terms] += powers[n] * place;
      }
    }
  }
  const fitted = solve(rows);
  if (fitted === null) return line;
  // From numbers that run from -1 to 1 over the symbol back to those of the columns.
  const [a, b, c = 0, d = 0] = fitted;
  const u = 1 / half;
  const v = -centre / half;
  return {
    ...line,
    places: [
      a + v * (b + v * (c + v * d)),
      u * (b + v * (2 * c + 3 * v * d)),
      u * u * (c + 3 * v * d),
      u * u * u * d
    ]
  };
};

/** The row of cells beside the middle row, going out from it one way. `null` if no bar reaches there, and `undefined` if the counts never come down to none. */
const bandFrom = (
  counts: Float64Array,
  columns: number,
  edge: number,
  way: 1 | -1
): { band: Band | null; edge: number } | undefined => {
  let end = edge;
  while (counts[end] > NEARLY_NONE * columns) {
    end += way;
    if (end < 0 || end >= DISTANCES) return undefined;
  }
  // What most distances on the way have, which is how many bars go there.
  const between: number[] = [];
  for (let i = edge; i !== end; i += way) between.push(counts[i]);
  const share = between.toSorted((a, b) => a - b)[between.length >> 1] ?? 0;
  if (between.length < FINENESS / 2) {
    return { band: null, edge: distanceAt(edge) };
  }
  // The middle row ends half way between all of the bars and those that go on, and they end where half of them do.
  let inner = edge;
  while (counts[inner] > (columns + share) / 2) inner += way;
  let outer = end;
  while (counts[outer] < share / 2) outer -= way;
  const [from, to] = [distanceAt(inner), distanceAt(outer)];
  return {
    band: way === 1 ? { from, to } : { from: to, to: from },
    edge: from
  };
};

/** Lay out the symbol that a stretch is part of. Returns `null` if it is not part of one. */
export const layOut = (
  image: BitMatrix,
  stretch: Stretch,
  expired: () => boolean
): Layout | null => {
  const start = lineThrough(image, stretch);
  if (start === null) return null;
  let { line, pitch } = start;
  let { first, last } = stretch;
  let isWhole = false;
  for (let round = 0; round < ROUNDS; round++) {
    if (expired()) return null;
    line = fitPlaces(image, line, pitch, first, last, HEIGHTS);
    pitch =
      (placeOf(line.places, last) - placeOf(line.places, first)) /
      (last - first);
    line = settle(
      image,
      line,
      pitch,
      first,
      last,
      isWhole ? WHEN_WHOLE : WHILE_GROWING
    );

    const more = Math.max(
      LEAST_GROWTH,
      Math.round(GROWTH * (last - first + 1))
    );
    const extent = extentOf(image, line, pitch, first - more, last + more);
    const isSame = extent.first === first && extent.last === last;
    ({ first, last } = extent);
    if (isSame && isWhole) break;
    isWhole = isSame;
    const count = last - first + 1;
    if (count < FEWEST_COLUMNS || count > MOST_COLUMNS) break;
  }

  // Only now that no more columns are to be had is it asked whether they make a symbol, and where its rows are.
  const count = last - first + 1;
  if (count < FEWEST_COLUMNS || count > MOST_COLUMNS) return null;
  const counts = countInk(image, line, pitch, first, last);
  const strip = stripIn(counts, NEARLY_ALL * count);
  if (strip === null) return null;
  const up = bandFrom(counts, count, indexOf(strip.from), -1);
  const down = bandFrom(counts, count, indexOf(strip.to), 1);
  if (up === undefined || down === undefined) return null;
  // Up to here the columns are where the middle row has them. All of the rows have a say in where they are sampled.
  const heights = [up.band, { from: up.edge, to: down.edge }, down.band]
    .filter((band) => band !== null)
    .flatMap(({ from, to }) =>
      HEIGHTS.map((height) => (from + to) / 2 + height * (to - from))
    );
  return {
    line: fitPlaces(image, line, pitch, first, last, heights),
    pitch,
    first,
    count,
    strip: { from: up.edge, to: down.edge },
    above: up.band,
    below: down.band
  };
};

/** Points of a cell to look at, from its middle: along the line in columns, and across it in heights of the row. The same ones for every cell. */
const PATCH = [-0.06, 0, 0.06].flatMap((across) =>
  [-0.15, 0, 0.15].map((down) => ({ across, down }))
);
/** How many of them have to agree for a cell to be dark or light. */
const MOST = 6;
/** The same for a format that has too little to check it. A spot that hides a part of a bar leaves some of the nine in doubt, and two bars changed by spots can be another character. */
export const NEARLY_EVERY = 8;

/** Whether a cell is ink, or `null` if too few of its points agree. */
const sampleCell = (
  image: BitMatrix,
  { line, pitch }: Layout,
  column: number,
  { from, to }: Band,
  least: number
): boolean | null => {
  let inked = 0;
  for (const { across, down } of PATCH) {
    const beside = (from + to) / 2 + down * (to - from);
    if (hasInk(image, pointOn(line, column + across, beside * pitch))) inked++;
  }
  return inked >= least ? true : inked <= PATCH.length - least ? false : null;
};

/** Share of the places halfway between columns that have to be free of ink. Where bars touch there is no telling them apart. */
const CLEAR_BETWEEN = 0.9;
/** How far past the first and the last column there has to be nothing, in columns. */
const MARGINS = [0.75, 1, 1.25, 1.5];

/** Whether bars stand apart, with nothing printed right before the first of them or right after the last. */
const isApart = (image: BitMatrix, layout: Layout): boolean => {
  const { line, pitch, first, count, strip, above, below } = layout;
  const last = first + count - 1;
  let clear = 0;
  for (let column = first; column < last; column++) {
    if (!isInked(image, line, pitch, column + 0.5)) clear++;
  }
  if (clear < CLEAR_BETWEEN * (count - 1)) return false;
  return [above, strip, below].every((band) => {
    if (band === null) return true;
    const beside = ((band.from + band.to) / 2) * pitch;
    return MARGINS.every((margin) =>
      [first - margin, last + margin].every((column) => {
        const point = pointOn(line, column, beside);
        return isInside(image, point) && !hasInk(image, point);
      })
    );
  });
};

const LETTERS = { both: `F`, above: `A`, below: `D`, neither: `T` };
/** For a bar that could not be read. */
const UNREAD = `?`;

/** Read the bars of a symbol that was laid out, from its first column to its last, as the letters of `bars.ts`. `least` is how many of the nine points of a cell have to agree. Returns `null` if the bars do not stand apart, or not alone. */
export const readBars = (
  image: BitMatrix,
  layout: Layout,
  least = MOST
): string | null => {
  if (!isApart(image, layout)) return null;
  const { first, count, strip, above, below } = layout;
  let bars = ``;
  for (let column = first; column < first + count; column++) {
    const isThere = sampleCell(image, layout, column, strip, least);
    const goesUp =
      above !== null && sampleCell(image, layout, column, above, least);
    const goesDown =
      below !== null && sampleCell(image, layout, column, below, least);
    if (isThere !== true || goesUp === null || goesDown === null) {
      bars += UNREAD;
    } else if (goesUp) {
      bars += goesDown ? LETTERS.both : LETTERS.above;
    } else {
      bars += goesDown ? LETTERS.below : LETTERS.neither;
    }
  }
  return bars;
};

/** The corners of a symbol, clockwise from where its first column begins at the top, in the image that it was laid out in. */
export const cornersOf = ({
  line,
  pitch,
  first,
  count,
  strip,
  above,
  below
}: Layout): [Point, Point, Point, Point] => {
  const top = (above ?? strip).from * pitch;
  const bottom = (below ?? strip).to * pitch;
  const [left, right] = [first - 0.5, first + count - 0.5];
  return [
    pointOn(line, left, top),
    pointOn(line, right, top),
    pointOn(line, right, bottom),
    pointOn(line, left, bottom)
  ];
};
