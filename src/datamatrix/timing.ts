/**
 * Counting the modules along the open half of the finder pattern, where dark and light alternate.
 *
 * Nothing in a symbol says how large it is, so this count has to be exact, and it is also the first evidence that a pair of dark edges is a symbol at all.
 */

import type { GrayImage, Point } from "../types.js";
import { brightness } from "./grid.js";

/** An alternating edge followed from the end of a leg. */
export interface TimingEdge {
  /** Modules along the edge, going by the dark ones seen. Always even. */
  readonly modules: number;
  /** Where one module gives way to the next, in the image, along the middle of the edge. The first is one module from the start. */
  readonly boundaries: readonly Point[];
  /** Whether it ran out into a light margin, and not into something it could not follow. */
  readonly isWhole: boolean;
}

const SAMPLES_PER_MODULE = 5;
/** The most an edge can turn from the leg it faces, by perspective. */
const MAX_TURN = 0.5;
/** How much longer than the facing leg an edge may be. */
const MAX_STRETCH = 1.45;
/** How much shorter. */
const MIN_STRETCH = 0.65;
/** What reaching a light margin counts for, in modules followed. */
const WHOLE_WORTH = 2.5;
/** What each radian of turn counts against a ray. A slanted one through the data of a flat symbol can find more to follow than there is along its edge. */
const TURN_COST = 8;

/** Follow the alternation along one ray. Returns the distances at which it changes. */
const follow = (
  levels: Float64Array,
  count: number,
  /** Samples to a module. */
  expected: number,
  contrast: number
): { changes: number[]; isClear: boolean } => {
  let module = expected;
  const changes: number[] = [];
  const window = Math.ceil(expected * 1.6);
  let isDark = true;
  let since = 0;
  for (let i = 1; i < count; i++) {
    let low = 255;
    let high = 0;
    for (
      let j = Math.max(0, i - window);
      j <= Math.min(count - 1, i + window);
      j++
    ) {
      low = Math.min(low, levels[j]);
      high = Math.max(high, levels[j]);
    }
    const threshold = (low + high) / 2;
    const isFlat = high - low < 0.25 * contrast;
    const nowDark: boolean = isFlat ? isDark : levels[i] < threshold;
    if (nowDark !== isDark) {
      const before = levels[i - 1];
      const at =
        i -
        1 +
        Math.min(
          1,
          Math.max(0, (threshold - before) / (levels[i] - before || 1))
        );
      const length = at - since;
      // The first module starts at the edge of the symbol, which is only known roughly.
      const least = changes.length === 0 ? 0.3 : 0.4;
      if (length < least * module || length > 1.75 * module) {
        return { changes, isClear: !isDark && length > 1.75 * module };
      }
      if (changes.length > 0) module += (length - module) * 0.2;
      changes.push(at);
      since = at;
      isDark = nowDark;
    } else if (i - since > 2 * module) {
      return { changes, isClear: !isDark };
    }
  }
  return { changes, isClear: !isDark && count - since > module };
};

/**
 * Follow the alternating edge that starts at the end of a leg.
 *
 * It is roughly parallel to the other leg, and exactly so only without perspective, so it is looked for by sweeping a ray about the leg's end and taking the direction in which the alternation goes on longest. Returns `null` if there is none, and if time runs out.
 */
export const followTiming = (
  image: GrayImage,
  corner: Point,
  /** The end of the leg the edge starts from. */
  start: Point,
  /** The end of the leg the edge faces. */
  facing: Point,
  module: number,
  contrast: number,
  expired: () => boolean
): TimingEdge | null => {
  const legLength = Math.hypot(start.x - corner.x, start.y - corner.y);
  const length = Math.hypot(facing.x - corner.x, facing.y - corner.y);
  const base = Math.atan2(facing.y - corner.y, facing.x - corner.x);
  const step = module / SAMPLES_PER_MODULE;
  const count = Math.min(1200, Math.ceil((length * MAX_STRETCH) / step));
  const levels = new Float64Array(count);
  const turn = Math.max(0.004, (0.3 * module) / length);
  const turns = Math.ceil(MAX_TURN / turn);

  interface Ray {
    readonly changes: readonly number[];
    readonly isWhole: boolean;
    readonly angle: number;
    readonly from: Point;
    readonly spread: number;
  }
  let best: Ray[] = [];
  let most = 0;
  for (const depth of [0.5, 0.8]) {
    const from = {
      x: start.x + ((corner.x - start.x) * depth * module) / legLength,
      y: start.y + ((corner.y - start.y) * depth * module) / legLength
    };
    for (let k = -turns; k <= turns; k++) {
      if (expired()) return null;
      const angle = base + k * turn;
      const dx = Math.cos(angle) * step;
      const dy = Math.sin(angle) * step;
      for (let i = 0; i < count; i++) {
        levels[i] = brightness(image, from.x + dx * i, from.y + dy * i);
      }
      const { changes, isClear } = follow(
        levels,
        count,
        SAMPLES_PER_MODULE,
        contrast
      );
      const end = ((changes.at(-1) ?? 0) + SAMPLES_PER_MODULE) * step;
      const isWhole = isClear && end > MIN_STRETCH * length;
      const worth =
        changes.length +
        (isWhole ? WHOLE_WORTH : 0) -
        TURN_COST * Math.abs(k * turn);
      if (changes.length < 5 || worth < most - 0.5) continue;
      // Of the rays that see as much, the one through the middle of the modules sees them most evenly.
      let spread = 0;
      const mean = ((changes.at(-1) ?? 0) - changes[0]) / (changes.length - 1);
      for (let i = 1; i < changes.length; i++) {
        spread += Math.abs(changes[i] - changes[i - 1] - mean);
      }
      if (worth > most + 0.5) best = [];
      most = Math.max(most, worth);
      best.push({
        changes,
        isWhole,
        angle,
        from,
        spread: spread / mean / changes.length
      });
    }
  }
  if (best.length === 0) return null;
  const { changes, isWhole, angle, from } = best.toSorted(
    (a, b) => a.spread - b.spread
  )[0];
  return {
    modules: 2 * Math.ceil(changes.length / 2),
    boundaries: changes.map((at) => ({
      x: from.x + Math.cos(angle) * step * at,
      y: from.y + Math.sin(angle) * step * at
    })),
    isWhole
  };
};
