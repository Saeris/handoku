/**
 * The two sides of a symbol: the lines from one to the other, the codewords next to them, and where exactly they are.
 */

import type { Point } from "../types.js";
import type { Match, Place } from "./codeword.js";
import { lengthOf } from "./edges.js";
import type { Guard } from "./finder.js";
import { MODULES, STOP_MODULES } from "./patterns.js";
import {
  between,
  moduleAt,
  surveyOf,
  type RowMap,
  type Sighting,
  type Survey
} from "./survey.js";

/** A line across the symbol, from the side that rows start on. */
export type Span = readonly [from: Point, to: Point];

/** The sides of a symbol. One can be missing: compact symbols have no second one, and either may be torn off or covered. */
export interface Sides {
  readonly start: Guard | null;
  readonly stop: Guard | null;
}

/** A line that starts at a side and leans by so much from straight across, for when the other side is not known. */
export const aheadOf = (
  { outer, inner, isStart }: Guard,
  at: number,
  reach: number,
  lean: number
): Span => {
  const [a, b] = outer;
  const height = Math.hypot(b.x - a.x, b.y - a.y);
  const along = { x: (b.x - a.x) / height, y: (b.y - a.y) / height };
  const from = between(outer, at);
  const near = between(inner, at);
  const sign =
    (near.x - from.x) * along.y - (near.y - from.y) * along.x < 0 ? -1 : 1;
  const to = {
    x: from.x + (along.y * sign + along.x * lean) * reach,
    y: from.y + (-along.x * sign + along.y * lean) * reach
  };
  return isStart ? [from, to] : [to, from];
};

/** The size of a module along a line, which crosses the bars at an angle if the symbol leans. */
export const moduleAlong = (
  guard: Guard,
  at: number,
  [from, to]: Span
): number => {
  const [a, b] = guard.outer;
  const across =
    Math.abs((to.x - from.x) * (b.y - a.y) - (to.y - from.y) * (b.x - a.x)) /
    (Math.hypot(b.x - a.x, b.y - a.y) * lengthOf(from, to));
  return moduleAt(guard, at) / Math.max(0.1, across);
};

/** How much wider than the pattern of the side the codeword next to it may look: as wide on what is flat, and wider or narrower on what is bent. How it is bent is not known before the codewords there have said how many there are to a row. */
export const WIDENINGS = [1, 1.13, 0.9, 1.26] as const;

/** Where the codeword next to a side should be on a line from it, if it looks so much wider. */
export const indicatorAt = (
  span: Span,
  module: number,
  isStart: boolean,
  widening = 1
): Place => {
  const width = MODULES * module * widening;
  if (isStart) {
    const from = MODULES * module;
    return { from, to: from + width };
  }
  const to = lengthOf(...span) - STOP_MODULES * module;
  return { from: to - width, to };
};

/** The most lines to read next to a side. */
const MAX_LINES = 72;

/** The line to read at each place along a side. */
type LineAt = (at: number) => Span;

/** How a line is read next to a side: `module` is the size of one along it. */
export type LineReader = (
  span: Span,
  module: number,
  isStart: boolean
) => boolean;

/** How far to read from a side, in modules: over the codeword next to it and a little further. */
const SURVEYED = 40;

/** How many lines to read next to a side to have some in every row. */
const linesAlong = ({ outer: [a, b], module }: Guard): number =>
  Math.max(
    8,
    Math.min(
      MAX_LINES,
      Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / Math.max(1, 0.7 * module))
    )
  );

/** The lines from a side to the other, or, if there is none, the ones that lean by so much. If it is known where the rows are, each stays in one. */
export const linesFrom = (
  guard: Guard,
  other: Guard | null,
  lean: number,
  rows: RowMap | null = null,
  otherRows: RowMap | null = null
): LineAt => {
  const { outer, isStart } = guard;
  return (at) => {
    const reach = SURVEYED * moduleAt(guard, at);
    if (other === null) return aheadOf(guard, at, reach, lean);
    const from = between(outer, at);
    const far = between(
      other.outer,
      rows && otherRows ? otherRows.placeOf(rows.rowOf(at)) : at
    );
    const to = between(
      [from, far],
      reach / Math.hypot(far.x - from.x, far.y - from.y)
    );
    return isStart ? [from, to] : [to, from];
  };
};

/** Read the codeword next to a side, all along it. */
const surveySide = (
  guard: Guard,
  lineAt: LineAt,
  read: LineReader,
  match: Match,
  expired: () => boolean
): Sighting[] => {
  const sightings: Sighting[] = [];
  const lines = linesAlong(guard);
  for (let i = 0; i < lines && !expired(); i++) {
    const at = (i + 0.5) / lines;
    const span = lineAt(at);
    if (read(span, moduleAlong(guard, at, span), guard.isStart)) {
      sightings.push({ at, pattern: match.pattern, weight: match.weight });
    }
  }
  return sightings;
};

/** Rows by which lines straight from one side to the other may be off before they are read again. */
const MAX_ASKEW = 0.3;

/** Survey both sides, given a way to read the codeword next to one. */
export const surveySides = (
  { start, stop }: Sides,
  lean: number,
  read: LineReader,
  match: Match,
  expired: () => boolean
): Survey | null => {
  const survey = (before: Survey | null): Survey | null => {
    const starts = before?.startRows;
    const stops = before?.stopRows;
    return surveyOf(
      start
        ? surveySide(
            start,
            linesFrom(start, stop, lean, starts, stops),
            read,
            match,
            expired
          )
        : [],
      stop
        ? surveySide(
            stop,
            linesFrom(stop, start, lean, stops, starts),
            read,
            match,
            expired
          )
        : []
    );
  };
  const found = survey(null);
  const starts = found?.startRows;
  const stops = found?.stopRows;
  if (!starts || !stops) return found;
  // If more was seen of one side than of the other, the lines between them cross rows, and what was read is not from the row they started in.
  const askew = Math.max(
    ...[0, 1].map((at) => Math.abs(starts.rowOf(at) - stops.rowOf(at)))
  );
  return askew > MAX_ASKEW ? (survey(found) ?? found) : found;
};

/** Lines to look for the pattern of a side on, from well before where it was seen to well after. */
const GUARD_LINES = 90;
const GUARD_REACH = 0.75;
/** How far off, in modules, a place may be from the line through the others. */
const MAX_GUARD_OFF = 0.5;
/** The share of the lines a side crosses that it has to be seen on to be left as it was. */
const MIN_COVERAGE = 0.8;
/** On how many of the lines it has to be. */
const MIN_GUARD_LINES = 6;

/** Follow a side again, given a way to find it on a line, to where it ends. Blur and grain hide much of one when it is first found, and a line through the rest is not good enough to go by. */
export const settleGuard = (
  guard: Guard,
  lineAt: LineAt,
  locate: (span: Span, place: Place, isStart: boolean) => boolean,
  expired: () => boolean
): Guard => {
  const { outer, isStart } = guard;
  const [a, b] = outer;
  const height = Math.hypot(b.x - a.x, b.y - a.y);
  const along = { x: (b.x - a.x) / height, y: (b.y - a.y) / height };
  /** Where it is, by how far that is along the side as it was and how far off it, for the outer edge and then the inner. */
  const seen: Array<readonly [number, number, number, number]> = [];
  for (let i = 0; i < GUARD_LINES && !expired(); i++) {
    const at = ((i + 0.5) / GUARD_LINES) * (1 + 2 * GUARD_REACH) - GUARD_REACH;
    const span = lineAt(at);
    const [from, to] = span;
    const length = lengthOf(from, to);
    const module = moduleAlong(guard, at, span);
    const width = (isStart ? MODULES : STOP_MODULES) * module;
    const place = isStart
      ? { from: 0, to: width }
      : { from: length - width, to: length };
    if (!locate(span, place, isStart)) continue;
    const ends = [
      isStart ? place.from : place.to,
      isStart ? place.to : place.from
    ].flatMap((end) => {
      const { x, y } = between(span, end / length);
      return [
        (x - a.x) * along.x + (y - a.y) * along.y,
        (y - a.y) * along.x - (x - a.x) * along.y
      ];
    });
    seen.push([ends[0], ends[1], ends[2], ends[3]]);
  }

  // The line through two of them that most of the others are on.
  const reach = MAX_GUARD_OFF * guard.module;
  const isNear = (
    place: (typeof seen)[number],
    one: (typeof seen)[number],
    slope: number
  ): boolean =>
    Math.abs(place[1] - one[1] - slope * (place[0] - one[0])) < reach;
  let kept: typeof seen = [];
  for (const [i, one] of seen.entries()) {
    for (const other of seen.slice(i + 1)) {
      if (Math.abs(other[0] - one[0]) < guard.module) continue;
      const slope = (other[1] - one[1]) / (other[0] - one[0]);
      if (Math.abs(slope) > 0.5) continue;
      let count = 0;
      for (const place of seen) if (isNear(place, one, slope)) count++;
      if (count > kept.length) {
        kept = seen.filter((place) => isNear(place, one, slope));
      }
    }
  }
  if (kept.length < MIN_GUARD_LINES) return guard;
  // One that was seen all along is known better than this can tell.
  const longest = Math.max(...kept.map(([u]) => Math.abs(u - height / 2)));
  if (guard.coverage > MIN_COVERAGE && longest < 0.55 * height) return guard;

  /** The best fit to the places of one edge, as a point for every distance along the side. */
  const edgeOf = (edge: 0 | 2): ((u: number) => Point) => {
    let sx = 0;
    let sy = 0;
    let sxx = 0;
    let sxy = 0;
    for (const place of kept) {
      const x = place[edge];
      const y = place[edge + 1];
      sx += x;
      sy += y;
      sxx += x * x;
      sxy += x * y;
    }
    const n = kept.length;
    const slope = (n * sxy - sx * sy) / (n * sxx - sx * sx);
    const level = (sy - slope * sx) / n;
    return (u) => {
      const v = level + slope * u;
      return {
        x: a.x + u * along.x - v * along.y,
        y: a.y + u * along.y + v * along.x
      };
    };
  };
  const endsOf = (edge: 0 | 2): readonly [Point, Point] => {
    const places = kept.map((place) => place[edge]);
    const pointAt = edgeOf(edge);
    return [pointAt(Math.min(...places)), pointAt(Math.max(...places))];
  };
  const settled = { ...guard, outer: endsOf(0), inner: endsOf(2) };
  return { ...settled, module: moduleAt(settled, 0.5) };
};
