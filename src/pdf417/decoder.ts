/**
 * The PDF417 decoder: pixels in, payload out.
 *
 * Every row of a symbol starts with the same pattern and ends with another, so down each side of it runs a set of long straight bars. Those are found first. The codewords next to them then say how many rows and columns there are, and with that the rest can be read.
 */

import { downscale } from "../binarize.js";
import type { DecodedSymbol, GrayImage, Point } from "../types.js";
import type { Pdf417DecodeResult } from "./decode-codewords.js";
import { findGuards, type Guard, type Search } from "./finder.js";
import type { Sides } from "./sides.js";
import { openSymbol, type Reading, type SymbolReader } from "./symbol.js";

/** Options for {@link createPdf417Decoder}. */
export interface Pdf417DecoderOptions {
  /**
   * Which polarities to attempt.
   *
   * `both` by default. Naming one takes less time, and a symbol of the other then fails as silence.
   */
  polarity?: `both` | `dark-on-light` | `light-on-dark`;

  /**
   * Milliseconds to spend before giving up, or `0` for no limit.
   *
   * Defaults to 120ms. The decoder checks the time between steps, so it can overrun by the length of one step.
   *
   * From 300ms on, and with no limit, it also looks for symbols so blurred or so small that the narrow bars at their sides have run into each other. That takes longer than everything else together where there is no symbol, so with less time it is left out.
   */
  timeBudgetMs?: number;
}

/** What a successful decode yields: what the codewords say, and where the symbol is. */
export interface Pdf417Symbol
  extends Pdf417DecodeResult, Pick<DecodedSymbol, "cornerPoints"> {
  readonly format: `pdf417`;
  /** From 3 to 90. */
  readonly rows: number;
  /** Codewords in each row that hold data or check it, from 1 to 30. */
  readonly columns: number;
}

/** A `SymbolDecoder` whose symbols are known to be PDF417. */
export interface Pdf417Decoder {
  decode(image: GrayImage): Pdf417Symbol | null;
}

/** How to look for symbols, in the order to try. */
const SEARCHES: readonly Search[] = [
  { swing: 24, thickness: 1 },
  { swing: 32, thickness: 5 },
  { swing: 8, thickness: 5 },
  { swing: 16, thickness: 5, isBlurred: true }
];

/**
 * The least budget, in milliseconds, for the last of those.
 *
 * In an ordinary photograph without a symbol it finds dozens of things that could be a side, and looking into them takes longer than the other three searches together. A camera loop would pay for that on nearly every frame. Two thirds of what it adds is read within this time.
 */
const BLURRED_SEARCH_FROM_MS = 300;

/** Pixels in the first view of a large image. A symbol that fills a good part of twelve megapixels is found in one of them, in a fraction of the time. */
const FIRST_VIEW = 1_500_000;

/** Pairs of sides to try with each search. */
const MAX_TRIES = 12;
/** How many modules of a side have to be seen. The lowest symbol there should be has nine, in three rows, and blur and grain can hide some. */
const MIN_TALL = 5;

const middleOf = ([a, b]: readonly [Point, Point]): Point => ({
  x: (a.x + b.x) / 2,
  y: (a.y + b.y) / 2
});

/** Whether enough was seen of a side for it to be one. */
const isTall = ({ outer: [a, b], module }: Guard): boolean =>
  Math.hypot(b.x - a.x, b.y - a.y) >= MIN_TALL * module;

/** Whether two sides can be of the same symbol. */
const isPair = (start: Guard, stop: Guard): boolean => {
  if (start.isInverted !== stop.isInverted) return false;
  const ratio = start.module / stop.module;
  if (ratio > 4 || ratio < 0.25) return false;
  const [outer, inner, innerFar, outerFar] = [
    start.outer,
    start.inner,
    stop.inner,
    stop.outer
  ].map(middleOf);
  const ahead = { x: inner.x - outer.x, y: inner.y - outer.y };
  const span = { x: innerFar.x - inner.x, y: innerFar.y - inner.y };
  const after = { x: outerFar.x - innerFar.x, y: outerFar.y - innerFar.y };
  // Both have to face the same way, with the one ahead of the other.
  const isAhead = ahead.x * span.x + ahead.y * span.y > 0;
  return isAhead && ahead.x * after.x + ahead.y * after.y > 0;
};

/** How likely two sides are to be of one symbol: more so the more was seen of both, and if as much was seen of one as of the other. Symbols that are printed one below another have sides that pass for a single long one, and each of those goes with the other long one. */
const likelihood = ({
  start,
  stop
}: Readonly<Record<"start" | "stop", Guard>>): number =>
  ((start.sights + stop.sights) * Math.min(start.sights, stop.sights)) /
  Math.max(start.sights, stop.sights);

/** What to try, the likeliest first: every pair of sides that can belong together, and then each side alone. */
const pairUp = (guards: readonly Guard[]): Sides[] => {
  const longest = guards.toSorted((a, b) => b.sights - a.sights).slice(0, 16);
  const starts = longest.filter(({ isStart }) => isStart);
  const stops = longest.filter(({ isStart }) => !isStart);
  const pairs = starts.flatMap((start) =>
    stops
      .filter((stop) => (isTall(start) || isTall(stop)) && isPair(start, stop))
      .map((stop) => ({ start, stop }))
  );
  pairs.sort((a, b) => likelihood(b) - likelihood(a));
  return [
    ...pairs,
    ...longest
      .filter(isTall)
      .map((guard) =>
        guard.isStart
          ? { start: guard, stop: null }
          : { start: null, stop: guard }
      )
  ].slice(0, MAX_TRIES);
};

/** Put the corners clockwise, from the one where the first row starts. A mirrored symbol has them the other way round. */
const clockwise = ([a, b, c, d]: Reading["corners"]): Reading["corners"] =>
  (b.x - a.x) * (d.y - a.y) - (b.y - a.y) * (d.x - a.x) < 0
    ? [a, d, c, b]
    : [a, b, c, d];

const scaleCorners = (
  [a, b, c, d]: Reading["corners"],
  by: number
): Reading["corners"] => {
  const scale = ({ x, y }: Point): Point => ({ x: x * by, y: y * by });
  return [scale(a), scale(b), scale(c), scale(d)];
};

/** Look for a symbol in one view of a frame. */
const readView = (
  image: GrayImage,
  searches: readonly Search[],
  isWanted: (guard: Guard) => boolean,
  expired: () => boolean
): Reading | null => {
  for (const search of searches) {
    const guards = findGuards(image, search, expired);
    if (guards === null) return null;
    const all = pairUp(guards.filter(isWanted));
    const pairs = all.filter(({ start, stop }) => start && stop);
    const singles = all.filter(({ start, stop }) => !start || !stop);
    const readers: SymbolReader[] = [];
    for (const some of [pairs, singles]) {
      const opened: SymbolReader[] = [];
      for (const sides of some) {
        if (expired()) return null;
        const reader = openSymbol(image, sides, expired);
        if (reader === null) continue;
        const reading = reader.byEdges();
        if (reading !== null) return reading;
        opened.push(reader);
      }
      // Bent shapes take longer than all that is flat, so every pair is read flat first.
      for (const reader of opened) {
        if (expired()) return null;
        const reading = reader.byShapes();
        if (reading !== null) return reading;
      }
      readers.push(...opened);
    }
    // Where no two sides belong together, one side is all there is to go by, and guessing how the symbol goes on from there is quicker than reading by looks.
    const steps = [`byLooks`, `byGuesses`] as const;
    for (const step of pairs.length > 0 ? steps : steps.toReversed()) {
      for (const reader of readers) {
        if (expired()) return null;
        const reading = reader[step]();
        if (reading !== null) return reading;
      }
    }
  }
  return null;
};

/** Work on one frame. Nothing outlives it, so a caller can reuse its buffer. */
const readFrame = (
  original: GrayImage,
  searches: readonly Search[],
  isWanted: (guard: Guard) => boolean,
  expired: () => boolean
): Pdf417Symbol | null => {
  // The smallest first, and the image itself last.
  const views = [original];
  while (views[0].width * views[0].height > FIRST_VIEW) {
    if (expired()) return null;
    views.unshift(downscale(views[0], 2));
  }
  for (const [i, view] of views.entries()) {
    const reading = readView(view, searches, isWanted, expired);
    if (reading === null) continue;
    const { payload, rows, columns, corners } = reading;
    return {
      ...payload,
      format: `pdf417`,
      rows,
      columns,
      cornerPoints: scaleCorners(
        clockwise(corners),
        2 ** (views.length - 1 - i)
      )
    };
  }
  return null;
};

/** Create a decoder. It keeps nothing between frames, so one can be shared and reused freely. */
export const createPdf417Decoder = ({
  polarity = `both`,
  timeBudgetMs = 120
}: Pdf417DecoderOptions = {}): Pdf417Decoder => {
  const isPatient =
    timeBudgetMs === 0 || timeBudgetMs >= BLURRED_SEARCH_FROM_MS;
  const searches = SEARCHES.filter(({ isBlurred }) => isPatient || !isBlurred);
  return {
    decode: (image) => {
      const deadline =
        timeBudgetMs > 0 ? performance.now() + timeBudgetMs : Infinity;
      return readFrame(
        image,
        searches,
        ({ isInverted }) =>
          polarity === `both` || isInverted === (polarity === `light-on-dark`),
        () => performance.now() >= deadline
      );
    }
  };
};
