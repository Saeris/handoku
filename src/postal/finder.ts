/**
 * Where there may be a postal barcode: stretches of a line on which things stand at an even pitch.
 *
 * Lines are followed across the image in sixteen directions. Of every dark run on a line only its middle is kept. A stretch of middles one after the other is taken as a whole: each is an arrow that points to where it is within a pitch, and if the arrows of all of them add up to something nearly as long as there are arrows, they stand at that pitch. A bar that the line ran past is only an arrow fewer. Every line stands alone, and what is found on it is a place to look at and nothing more.
 */

import type { BitMatrix, Point } from "../types.js";

/** Columns at an even pitch on a straight line, counted from the one nearest the middle, which is 0. */
export interface Stretch {
  /** Where column 0 is. */
  readonly middle: Point;
  /** From there to column 1. */
  readonly step: Point;
  /** How much further each column is than the pitch says, in columns, for the square of its number. Seen from the side, the far end of a symbol has less of a pitch than the near one. */
  readonly growth: number;
  /** The first and the last column. */
  readonly first: number;
  readonly last: number;
  /** How well the middles agree, up to 1. */
  readonly score: number;
}

/** Steps of direction to half a turn. Between two of them, a line leans from that of a symbol by up to 5.6 degrees, and is inside it for some thirty columns. */
const DIRECTIONS = 16;
/** Every direction, in the order to try: along the rows and columns of pixels, and then whatever is furthest from what was tried. */
export const ANGLES: readonly number[] = [
  0, 8, 4, 12, 1, 15, 7, 9, 2, 14, 6, 10, 3, 13, 5, 11
].map((i) => (i * Math.PI) / DIRECTIONS);

/** Middles to a stretch, and how many of them on the next one starts. Lines that lean see about half of the bars, so these can be of thirty columns. */
const MIDDLES = 16;
const HOP = 5;
const MOST_COLUMNS = 40;
/** How long the sum of the arrows has to be, for each of them. Of sixteen that point anywhere, one in 2,500 is. */
const EVEN = 0.7;
/** The same for the distances from one middle to the next, which is soon worked out and lets most of what is no barcode go. A distance has the errors of two middles. */
const ROUGHLY_EVEN = 0.35;
/** Pitches to try on either side of the one that the distances between middles suggest, and how far apart. */
const PITCHES = 7;
const PITCH_STEP = 0.008;
/** How much the pitch may change over a stretch, as the growth of a place for the square of its column. */
const GROWTHS = [0, 0.004, -0.004];

/** Lines and stretches are looked at so many at a time before the clock is. */
const STRETCHES_A_LOOK = 64;
const PIXELS_A_LOOK = 65_536;

const WAVES = 256;
const COSINES = Float64Array.from({ length: WAVES }, (_, i) =>
  Math.cos((2 * Math.PI * (i + 0.5)) / WAVES)
);
const SINES = Float64Array.from({ length: WAVES }, (_, i) =>
  Math.sin((2 * Math.PI * (i + 0.5)) / WAVES)
);
const waveAt = (turns: number): number =>
  Math.floor((turns - Math.floor(turns)) * WAVES);

const byNumber = (a: number, b: number): number => a - b;

/** An even pitch in a stretch of a line, in the unit that the middles are in. */
interface Pitch {
  readonly at: number;
  readonly pitch: number;
  readonly growth: number;
  readonly first: number;
  readonly last: number;
  readonly score: number;
}

const gaps = new Float64Array(MIDDLES - 1);

/** The pitch that most distances between neighbours are close to, or 0 if they have none in common. Distances past a bar that was missed are twice or three times as much, so the shorter ones say it. */
const roughPitch = (middles: Float64Array, from: number): number => {
  for (let i = 0; i < gaps.length; i++) {
    gaps[i] = middles[from + i + 1] - middles[from + i];
  }
  const short = gaps.toSorted(byNumber)[gaps.length >> 2];
  let sum = 0;
  let count = 0;
  for (const gap of gaps) {
    if (gap < short * 0.75 || gap > short * 1.3) continue;
    sum += gap;
    count++;
  }
  const pitch = sum / count;
  let along = 0;
  for (const gap of gaps) along += COSINES[waveAt(gap / pitch)];
  return along >= ROUGHLY_EVEN * gaps.length ? pitch : 0;
};

/** Find the pitch of the middles from one of them on. */
const pitchIn = (middles: Float64Array, from: number): Pitch | null => {
  const length = middles[from + MIDDLES - 1] - middles[from];
  const rough = roughPitch(middles, from);
  if (rough === 0 || length > MOST_COLUMNS * rough) return null;

  const centre = middles[from] + length / 2;
  let best = EVEN * MIDDLES;
  let found: { pitch: number; growth: number; turn: number } | null = null;
  for (const growth of GROWTHS) {
    for (let i = -PITCHES; i <= PITCHES; i++) {
      const pitch = rough * (1 + i * PITCH_STEP);
      let along = 0;
      let across = 0;
      for (let j = from; j < from + MIDDLES; j++) {
        const columns = (middles[j] - centre) / pitch;
        const wave = waveAt(columns - growth * columns * columns);
        along += COSINES[wave];
        across += SINES[wave];
      }
      const sum = Math.hypot(along, across);
      if (sum <= best) continue;
      best = sum;
      found = { pitch, growth, turn: Math.atan2(across, along) };
    }
  }
  if (found === null) return null;
  const { pitch, growth, turn } = found;
  const half = length / 2 / pitch;
  const shift = turn / (2 * Math.PI);
  return {
    at: centre + shift * pitch,
    pitch,
    growth,
    first: -Math.round(half + shift),
    last: Math.round(half - shift),
    score: best / MIDDLES
  };
};

/**
 * Look along every line of one direction.
 *
 * `expired` is looked at on each line, and along it where it is long. Once it says so, what was found until then is returned.
 */
export const findStretches = (
  { bits, width, height }: BitMatrix,
  angle: number,
  /** Pixels from one line to the next. */
  between: number,
  expired: () => boolean
): Stretch[] => {
  const found: Stretch[] = [];
  // Lines go from column to column of pixels, or from row to row if they are nearer to upright, and lean from there.
  const isUpright = Math.abs(angle - Math.PI / 2) <= Math.PI / 4;
  const lean = isUpright ? 1 / Math.tan(angle) : Math.tan(angle);
  const length = isUpright ? height : width;
  const breadth = isUpright ? width : height;
  const middles = new Float64Array((length >> 1) + 1);
  const spacing = between * Math.hypot(1, lean);

  const start = Math.min(0, -lean * length) + spacing / 2;
  const end = breadth + Math.max(0, -lean * length);
  for (let line = start; line < end; line += spacing) {
    if (expired()) return found;
    // The part of the line that is in the image.
    const crossings =
      lean === 0 ? [0, length] : [-line / lean, (breadth - line) / lean];
    const from = Math.max(0, Math.ceil(Math.min(...crossings)));
    const to = Math.min(length, Math.floor(Math.max(...crossings)));

    let count = 0;
    let wasDark = 0;
    let ofBoth = 0;
    for (let i = from; i < to; i++) {
      if (i % PIXELS_A_LOOK === PIXELS_A_LOOK - 1 && expired()) return found;
      const across = Math.min(
        breadth - 1,
        Math.max(0, Math.trunc(line + lean * (i + 0.5)))
      );
      const isDark = isUpright
        ? bits[i * width + across]
        : bits[across * width + i];
      if (isDark === wasDark) continue;
      // The place where it starts and the place where it is over, added up as they come. Half of that is its middle.
      if (isDark === 1) ofBoth = i;
      else middles[count++] = (ofBoth + i) / 2;
      wasDark = isDark;
    }

    for (let i = 0; i + MIDDLES <= count; i += HOP) {
      if ((i / HOP) % STRETCHES_A_LOOK === STRETCHES_A_LOOK - 1 && expired()) {
        return found;
      }
      const pitch = pitchIn(middles, i);
      if (pitch === null) continue;
      const across = line + lean * pitch.at;
      const step = lean * pitch.pitch;
      found.push({
        middle: isUpright
          ? { x: across, y: pitch.at }
          : { x: pitch.at, y: across },
        step: isUpright
          ? { x: step, y: pitch.pitch }
          : { x: pitch.pitch, y: step },
        growth: pitch.growth,
        first: pitch.first,
        last: pitch.last,
        score: pitch.score
      });
    }
  }
  return found;
};
