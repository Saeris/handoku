/**
 * Where the sides of a symbol end, and so where its first row begins and its last one ends.
 */

import { grayAt } from "../shapes.js";
import type { GrayImage, Point } from "../types.js";
import type { Guard } from "./finder.js";
import { MODULES, STOP_MODULES } from "./patterns.js";
import { between } from "./survey.js";

/** How many modules the pattern of a side is wide. */
export const widthOf = ({ isStart }: Guard): number =>
  isStart ? MODULES : STOP_MODULES;

/** Where to look at a side to see whether it is there, in modules from its outer edge: the middle of its wide bar and of its widest space. */
const LOOKED_AT = {
  start: { bar: 4, space: 15.5 },
  stop: { bar: 14.5, space: 7.5 }
} as const;
const lookedAt = ({ isStart }: Guard): { bar: number; space: number } =>
  LOOKED_AT[isStart ? `start` : `stop`];
/** Modules to either side of the middle of the bar, and of the space, to look at as well. */
const BESIDE = { bar: 0.8, space: 0.4 } as const;

/** A place on a side, by how far along it is and how many modules from its outer edge. */
const placeOnSide = (guard: Guard, along: number, module: number): Point =>
  between(
    [between(guard.outer, along), between(guard.inner, along)],
    module / widthOf(guard)
  );

const greyAt = (
  image: GrayImage,
  guard: Guard,
  along: number,
  middle: number,
  beside: number
): number => {
  let sum = 0;
  for (const by of [-beside, 0, beside]) {
    const { x, y } = placeOnSide(guard, along, middle + by);
    sum += grayAt(image, x, y);
  }
  return sum / 3;
};

/** How much darker the wide bar of a side is than its widest space, so far along. */
const contrastAt = (image: GrayImage, guard: Guard, along: number): number => {
  const { bar, space } = lookedAt(guard);
  const difference =
    greyAt(image, guard, along, space, BESIDE.space) -
    greyAt(image, guard, along, bar, BESIDE.bar);
  return guard.isInverted ? -difference : difference;
};

const isIn = ({ width, height }: GrayImage, { x, y }: Point): boolean =>
  x >= 0 && y >= 0 && x <= width && y <= height;

/** How far to go at a time to find where a side ends, and how much of it may be hidden, in modules. */
const STEP = 0.25;
const MAX_HIDDEN = 3;
/** Steps to go before the clock is looked at again. */
const STEPS = 512;

/** The end of a side: the middle of its wide bar there, and the outer and the inner edge of its pattern straight across from that. */
interface End {
  readonly at: Point;
  readonly across: readonly [outer: Point, inner: Point];
}

/** A side with where its first row begins and its last one ends, and how strong its print is. A line of pixels sees a pattern only where it crosses all of it, so the ends that one is found with are short of that. */
export interface Edge {
  readonly guard: Guard;
  readonly contrast: number;
  readonly ends: readonly [End, End];
}

/** The least difference in grey between the bars and the spaces of a side. */
const LEAST_CONTRAST = 6;

/** Follow a side to its ends. Returns `null` if it does not show where it was found. */
export const followSide = (
  image: GrayImage,
  guard: Guard,
  expired: () => boolean
): Edge | null => {
  const [a, b] = guard.outer;
  const step = (STEP * guard.module) / Math.hypot(b.x - a.x, b.y - a.y);
  const inside = Float64Array.from({ length: 9 }, (_, i) =>
    contrastAt(image, guard, (i + 1) / 10)
  ).toSorted();
  const contrast = inside[6];
  if (!(contrast >= LEAST_CONTRAST && step > 0 && step < 1)) return null;
  const { bar } = lookedAt(guard);
  /** How well the bar shows, from 1 where all of it does to -1 where there is none. */
  const shownAt = (along: number): number => {
    const shown = contrastAt(image, guard, along);
    return Math.max(-1, Math.min(1, (2 * shown) / contrast - 1));
  };
  /** The place nearest to where a side was found to end from which on it shows. Grain past its end can pass for more of it. */
  const shownFrom = (found: 0 | 1, way: 1 | -1): number => {
    const steps = MAX_HIDDEN / STEP;
    const seen: number[] = [];
    let sum = 0;
    for (let i = 0; i * step < 0.5; i++) {
      if (i % STEPS === STEPS - 1 && expired()) break;
      seen.push(shownAt(found - way * i * step));
      sum += seen[i] - (seen.at(-1 - steps) ?? 0);
      if (seen.length >= steps && sum > steps / 2) {
        return found - way * (i + 1 - steps) * step;
      }
    }
    return found;
  };
  /** How far along the bar goes from a place on it, one way or the other: as far as more of it shows than is hidden. */
  const endFrom = (from: number, way: 1 | -1): number => {
    let end = from;
    let before = 1;
    // How many more steps showed it than did not, and the most that ever was.
    let sum = 0;
    let most = 0;
    for (let i = 0; most - sum <= MAX_HIDDEN / STEP; i++) {
      const along = from + way * i * step;
      if (!isIn(image, placeOnSide(guard, along, bar))) break;
      if (i % STEPS === STEPS - 1 && expired()) break;
      const shown = shownAt(along);
      if (shown >= 0 && sum + shown >= most) end = along;
      else if (i > 0 && sum === most) {
        // It ends between the last step and this one.
        end += (way * step * before) / (before - shown);
      }
      sum += shown;
      most = Math.max(most, sum);
      before = shown;
    }
    return end;
  };
  const ends = ([-1, 1] as const).map((way): End => {
    const along = endFrom(shownFrom(way < 0 ? 0 : 1, way), way);
    return {
      at: placeOnSide(guard, along, bar),
      across: [between(guard.outer, along), between(guard.inner, along)]
    };
  });
  return { guard, contrast, ends: [ends[0], ends[1]] };
};
