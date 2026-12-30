/**
 * Telling codewords apart by the whole of what they look like, for when blur or grain leaves no edges to go by.
 *
 * A bar one module wide that is blurred by half a module does not reach the grey of a wide one, and at three quarters of a module it can no longer be told from its neighbours by itself. But it still makes the seventeen modules of its codeword different from those of any other. So the patterns are blurred as the image is, which the known patterns at the sides show, and the codeword is the one that has the most in common with what is there.
 */

import type { GrayImage, Point } from "../types.js";
import type { Match, Place } from "./codeword.js";
import { CODEWORDS } from "./field.js";
import { ELEMENTS, MODULES, START, STOP, patterns } from "./patterns.js";

/** How dark it is along a strip across the symbol, as running totals, so that the average of any stretch of it is two lookups. */
export interface Strip {
  /** Where it starts, in pixels before the edge of the symbol. */
  lead: number;
  length: number;
  readonly totals: Float64Array;
}

export const createStrip = (length: number): Strip => ({
  lead: 0,
  length: 0,
  totals: new Float64Array(length + 1)
});

/** Average several lines across the symbol into one strip, from `lead` places before them to as many after. Each line is a path from point to point, and from one of those to the next there are as many places as `places` says. */
export const readStrip = (
  { data, width, height }: GrayImage,
  lines: ReadonlyArray<readonly Point[]>,
  places: ArrayLike<number>,
  lead: number,
  isInverted: boolean,
  strip: Strip
): Strip => {
  const { totals } = strip;
  const last = places.length - 1;
  let length = 0;
  for (let i = 0; i <= last; i++) length += places[i];
  const count = Math.min(totals.length - 1, Math.ceil(length + 2 * lead));
  strip.lead = lead;
  strip.length = count;
  totals.fill(0, 0, count + 1);
  const sign = (isInverted ? 1 : -1) / lines.length;
  for (const line of lines) {
    let piece = -1;
    let end = 0;
    let x = 0;
    let y = 0;
    let dx = 0;
    let dy = 0;
    for (let i = 1; i <= count; i++, x += dx, y += dy) {
      while (piece < 0 || (piece < last && i - 0.5 - lead > end)) {
        piece++;
        const from = line[piece];
        const to = line[piece + 1];
        dx = (to.x - from.x) / places[piece];
        dy = (to.y - from.y) / places[piece];
        x = from.x + dx * (i - 0.5 - lead - end) - 0.5;
        y = from.y + dy * (i - 0.5 - lead - end) - 0.5;
        end += places[piece];
      }
      const inX = Math.min(width - 1, Math.max(0, x));
      const inY = Math.min(height - 1, Math.max(0, y));
      const column = Math.trunc(inX);
      const row = Math.trunc(inY);
      const right = column + 1 < width ? 1 : 0;
      const below = row + 1 < height ? width : 0;
      const at = row * width + column;
      const u = inX - column;
      const v = inY - row;
      totals[i] +=
        sign *
        ((data[at] * (1 - u) + data[at + right] * u) * (1 - v) +
          (data[at + below] * (1 - u) + data[at + below + right] * u) * v);
    }
  }
  for (let i = 1; i <= count; i++) totals[i] += totals[i - 1];
  return strip;
};

const totalAt = ({ totals, lead, length }: Strip, place: number): number => {
  const at = Math.min(length, Math.max(0, place + lead));
  const before = Math.trunc(at);
  const total = totals[before];
  return before === length
    ? total
    : total + (totals[before + 1] - total) * (at - before);
};

/** Take the average, set the length to 1, and return whether there was anything to it. */
const normalize = (
  values: Float32Array,
  from: number,
  count: number
): boolean => {
  let sum = 0;
  for (let i = from; i < from + count; i++) sum += values[i];
  const mean = sum / count;
  let square = 0;
  for (let i = from; i < from + count; i++) {
    values[i] -= mean;
    square += values[i] ** 2;
  }
  if (square < count) return false;
  const scale = 1 / Math.sqrt(square);
  for (let i = from; i < from + count; i++) values[i] *= scale;
  return true;
};

/** Read `into.length` modules of a strip, from `from` on. Returns `false` where it is all the same grey. */
const readModules = (
  strip: Strip,
  from: number,
  module: number,
  into: Float32Array
): boolean => {
  let before = totalAt(strip, from);
  for (let i = 0; i < into.length; i++) {
    const after = totalAt(strip, from + (i + 1) * module);
    into[i] = (after - before) / module;
    before = after;
  }
  return normalize(into, 0, into.length);
};

/** How an image was blurred. */
export interface Blur {
  /** The standard deviation, in modules. */
  readonly sigma: number;
  /** How much wider bars are than they should be, in modules. */
  readonly spread: number;
}

/** How dark each module is that lies so many modules past an edge from light to dark. */
const stepOf = ({ sigma }: Blur, shift: number): ((away: number) => number) => {
  // The integral of a blurred step, by the logistic curve, which is as good a likeness of blur as a bell curve is.
  const scale = sigma * 0.55;
  const integral = (x: number): number =>
    x > 20 * scale ? x : scale * Math.log1p(Math.exp(x / scale));
  const known = Float64Array.from(
    { length: 4 * MODULES },
    (_, i) =>
      integral(i - 2 * MODULES + 1 - shift) - integral(i - 2 * MODULES - shift)
  );
  return (away) => known[away + 2 * MODULES];
};

/** What the pattern of one side looks like, with the codeword or the margin next to it. */
const renderGuard = (isStart: boolean, blur: Blur): Float32Array => {
  const starts = stepOf(blur, -blur.spread / 2);
  const ends = stepOf(blur, blur.spread / 2);
  const widths = isStart ? START : STOP;
  const count = widths.reduce((sum, width) => sum + width, 0);
  const values = new Float32Array(count);
  let at = 0;
  for (const [i, width] of [...widths, ...(isStart ? [1] : [])].entries()) {
    const step = i % 2 === 0 ? starts : ends;
    for (let j = 0; j < count; j++) {
      values[j] += (i % 2 === 0 ? 255 : -255) * step(j - at);
    }
    at += width;
  }
  if (!isStart) {
    for (let j = 0; j < count; j++) values[j] -= 255 * ends(j - at);
  }
  normalize(values, 0, count);
  return values;
};

const SIGMAS = [0.25, 0.4, 0.55, 0.7, 0.85, 1];
const SPREADS = [0, -0.25, 0.25, -0.5, 0.5];

/** What a side can look like, for each kind of blur. */
export interface GuardLooks {
  readonly isStart: boolean;
  readonly looks: ReadonlyArray<readonly [Blur, Float32Array]>;
}

const guardLooks = (isStart: boolean): GuardLooks => ({
  isStart,
  looks: SIGMAS.flatMap((sigma) =>
    SPREADS.map((spread) => {
      const blur = { sigma, spread };
      return [blur, renderGuard(isStart, blur)] as const;
    })
  )
});

/** What the side that rows start with looks like, and the one they end with. */
export const GUARD_LOOKS = /* @__PURE__ */ [true, false].map(guardLooks);

const dot = (a: Float32Array, b: Float32Array, from: number): number => {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[from + i];
  return sum;
};

/** How well the pattern of a side has to fit, from -1 to 1. */
const MIN_GUARD_FIT = 0.6;

/** Find the pattern of a side near where it should be, set the place to where it is, and return whether it was there. Adds how well each kind of blur fits to `scores`. */
export const locateGuard = (
  strip: Strip,
  place: Place,
  { isStart, looks }: GuardLooks,
  scores: Float64Array
): boolean => {
  const values = new Float32Array(MODULES + (isStart ? 0 : 1));
  const module = (place.to - place.from) / values.length;
  const middle = (place.from + place.to) / 2;
  const middling = looks[SPREADS.length * 2][1];
  let best = MIN_GUARD_FIT;
  let found: Place | null = null;
  for (const stretch of [1, 0.94, 1.06]) {
    const half = (module * stretch * values.length) / 2;
    for (let off = -1.25; off <= 1.25; off += 0.125) {
      const from = middle + off * module - half;
      if (!readModules(strip, from, module * stretch, values)) continue;
      const score = dot(values, middling, 0);
      if (score > best) {
        best = score;
        found = { from, to: from + 2 * half };
      }
    }
  }
  if (found === null) return false;
  readModules(
    strip,
    found.from,
    (found.to - found.from) / values.length,
    values
  );
  for (const [i, [, look]] of looks.entries()) {
    scores[i] += dot(values, look, 0);
  }
  place.from = found.from;
  place.to = found.to;
  return true;
};

/** Kinds of blur to look for a side in, before anything is known of it. */
const LIKELY = [0.7, 1].map((sigma) => SIGMAS.indexOf(sigma) * SPREADS.length);
/** How well a side has to fit when there is nothing yet to say that there is one. */
const MIN_LIKENESS = 0.96;
/** And how well it has to before other sizes of it are tried. */
const MIN_NEAR = 0.8;

/** How dark the margin beside a side may be, from as light as the lightest space in it to as dark as its wide bar. */
const MAX_MARGIN = 0.35;

/** Whether there is a margin beside what may be a side, whose wide bar starts at `from`. */
const isMargined = (
  strip: Strip,
  from: number,
  module: number,
  isStart: boolean,
  isInverted: boolean
): boolean => {
  const greyOf = (a: number, b: number): number =>
    ((totalAt(strip, from + b * module) - totalAt(strip, from + a * module)) /
      ((b - a) * module)) *
    (isInverted ? -1 : 1);
  const dark = greyOf(2, 5);
  // The widest space, less where the bars beside it blur into it.
  const light = isStart ? greyOf(14.3, 16.7) : greyOf(9.3, 11.7);
  const grey = isStart
    ? greyOf(-1.6, -0.6)
    : greyOf(MODULES + 1.6, MODULES + 2.6);
  return dark > light && grey - light < MAX_MARGIN * (dark - light);
};

/** How large a module is, along a strip, of the pattern of a side whose wide bar starts at `from` and is so many pixels wide, or 0 if there is none. Both are negative if it runs the other way. */
export const guardAt = (
  strip: Strip,
  from: number,
  wide: number,
  { isStart, looks }: GuardLooks,
  isInverted: boolean
): number => {
  const values = new Float32Array(MODULES + (isStart ? 0 : 1));
  const bar = (isStart ? START : STOP)[0];
  let best = MIN_LIKENESS;
  let found = 0;
  let nearest = -1;
  if (!isMargined(strip, from, wide / bar, isStart, isInverted)) return 0;
  for (const stretch of [1, 0.95, 1.05, 0.9, 1.1]) {
    // The first says whether the rest are worth trying.
    if (stretch !== 1 && nearest < MIN_NEAR) break;
    const module = (wide / bar) * stretch;
    // Blur moves both edges of the bar, so it is the middle of it that can be relied on.
    const start = from + (wide - module * bar) / 2;
    if (!readModules(strip, start, module, values)) continue;
    for (const look of LIKELY) {
      const score = dot(values, looks[look][1], 0) * (isInverted ? -1 : 1);
      nearest = Math.max(nearest, score);
      if (score > best) {
        best = score;
        found = module;
      }
    }
  }
  return found;
};

/** Modules of a codeword to compare before the rest, which most patterns are ruled out without. */
const HEAD = 8;
/** Numbers to each pattern below: its modules, and then the length of what follows the head, as a vector. */
const STRIDE = MODULES + 1;

const lengthOfTail = (from: ArrayLike<number>, start: number): number => {
  let sum = 0;
  for (let i = start + HEAD; i < start + MODULES; i++) sum += from[i] ** 2;
  return Math.sqrt(sum);
};

/** What all codewords look like when blurred, `STRIDE` numbers to each. */
export const blurPatterns = (blur: Blur): Float32Array => {
  const { edges } = patterns();
  const starts = stepOf(blur, -blur.spread / 2);
  const ends = stepOf(blur, blur.spread / 2);
  const looks = new Float32Array((edges.length / (ELEMENTS - 1)) * STRIDE);
  // What is next to it is in part known: before it a space, and after it a bar.
  const around = Float32Array.from(
    { length: MODULES },
    (_, i) => 1 - ends(i + 2) + starts(i) + starts(i - MODULES)
  );
  for (let look = 0, edge = 0; look < looks.length; look += STRIDE) {
    for (let i = 0; i < MODULES; i++) looks[look + i] = 255 * around[i];
    for (let j = 0; j < ELEMENTS - 1; j++, edge++) {
      const at = edges[edge];
      const isEnd = j % 2 === 0;
      for (let i = 0; i < MODULES; i++) {
        looks[look + i] += isEnd ? -255 * ends(i - at) : 255 * starts(i - at);
      }
    }
    normalize(looks, look, MODULES);
    looks[look + MODULES] = lengthOfTail(looks, look);
  }
  return looks;
};

/** How well a codeword has to fit, from -1 to 1. */
const MIN_FIT = 0.7;
/** How far off, in modules, to look for a better fit. */
const OFFS = [-0.4, -0.2, 0, 0.2, 0.4];
/** And how much narrower or wider. */
const STRETCHES = [1, 0.95, 1.05];

const values = new Float32Array(MODULES);

const bestLook = (
  looks: Float32Array,
  first: number,
  last: number,
  into: Match
): number => {
  let best = -1;
  let second = -1;
  const tail = lengthOfTail(values, 0);
  for (let i = first; i < last; i++) {
    const at = i * STRIDE;
    let score = 0;
    for (let j = 0; j < HEAD; j++) score += values[j] * looks[at + j];
    // The rest cannot add more than the two lengths multiplied.
    if (score + tail * looks[at + MODULES] <= second) continue;
    for (let j = HEAD; j < MODULES; j++) score += values[j] * looks[at + j];
    if (score > best) {
      second = best;
      best = score;
      into.pattern = i;
    } else if (score > second) {
      second = score;
    }
  }
  into.weight = best - second;
  return best;
};

/** Tell which pattern is in a strip at a place, in one cluster or, for -1, in any, and set the place to where it fits best. Returns `false` if it is none. */
export const matchSoft = (
  strip: Strip,
  place: Place,
  looks: Float32Array,
  cluster: number,
  into: Match
): boolean => {
  const first = Math.max(0, cluster) * CODEWORDS;
  const last = cluster < 0 ? looks.length / STRIDE : first + CODEWORDS;
  const { from } = place;
  const module = (place.to - from) / MODULES;
  if (!readModules(strip, from, module, values)) return false;
  let best = bestLook(looks, first, last, into);
  let bestFrom = from;
  let bestModule = module;
  for (const stretch of STRETCHES) {
    const wide = module * stretch;
    for (const off of OFFS) {
      // Stretched about its middle.
      const start = from + off * module - ((wide - module) * MODULES) / 2;
      readModules(strip, start, wide, values);
      const score = dot(values, looks, into.pattern * STRIDE);
      if (score > best) {
        best = score;
        bestFrom = start;
        bestModule = wide;
      }
    }
  }
  if (bestFrom !== from) {
    readModules(strip, bestFrom, bestModule, values);
    best = bestLook(looks, first, last, into);
  }
  place.from = bestFrom;
  place.to = bestFrom + MODULES * bestModule;
  return best >= MIN_FIT;
};
