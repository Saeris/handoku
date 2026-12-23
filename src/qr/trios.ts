/** Deciding which three finders make a symbol. */

import type { GrayImage } from "../types.js";
import { moduleAlong, type FinderCandidate } from "./finders.js";
import {
  MAX_SIZE,
  bestTiming,
  refineFinder,
  roughTrio,
  seekFinder,
  type CandidateTrio,
  type Pose,
  type Trio
} from "./pose.js";

/** Trios whose timing patterns are worth checking. Each check costs microseconds. */
const VETTED = 1000;

/** Modules between two finder centres in the smallest symbol, less a margin for a bad estimate. */
const MIN_SPAN = 10;

/**
 * Every plausible trio of candidates, best first, each with its top-left finder at the front and the rest clockwise.
 *
 * Distances are counted in modules measured along the line between the two finders, and those survive perspective where pixel distances and angles do not. The timing patterns then have the last word, because in a frame full of symbols many trios have perfect geometry and only the ones from a single symbol have alternating modules between them.
 *
 * Returns none if `expired` turns true on the way.
 */
export const rankTrios = (
  image: GrayImage,
  candidates: readonly FinderCandidate[],
  expired: () => boolean = () => false
): CandidateTrio[] => {
  const count = candidates.length;
  const pixels = new Float64Array(count * count);
  const module = new Float64Array(count * count);
  for (const [i, from] of candidates.entries()) {
    for (const [j, to] of candidates.entries()) {
      if (i === j) continue;
      const dx = to.x - from.x;
      const dy = to.y - from.y;
      const distance = Math.hypot(dx, dy);
      pixels[i * count + j] = distance;
      module[i * count + j] =
        distance > 0 ? moduleAlong(from, dx / distance, dy / distance) : 0;
    }
  }

  /** Modules from one finder to another and the log-ratio of module sizes at the two ends, or `null` when no symbol could have them. */
  const arm = (
    i: number,
    j: number
  ): { span: number; taper: number } | null => {
    const near = module[i * count + j];
    const far = module[j * count + i];
    const span = pixels[i * count + j] / Math.sqrt(near * far);
    const taper = Math.abs(Math.log(near / far));
    return span > MIN_SPAN && span < MAX_SIZE + 20 && taper < 0.95
      ? { span, taper }
      : null;
  };

  const trios: Array<{ trio: CandidateTrio; cost: number }> = [];
  for (const [i, a] of candidates.entries()) {
    if (expired()) return [];
    for (const [j, b] of candidates.entries()) {
      const right = i === j ? null : arm(i, j);
      if (right === null) continue;
      const ux = b.x - a.x;
      const uy = b.y - a.y;

      for (const [k, c] of candidates.entries()) {
        if (k === i || k === j) continue;
        const vx = c.x - a.x;
        const vy = c.y - a.y;
        if (ux * vy - uy * vx <= 0) continue;
        const down = arm(i, k);
        if (down === null) continue;

        const uneven = Math.abs(Math.log(right.span / down.span));
        const lengths = pixels[i * count + j] * pixels[i * count + k];
        const slant = Math.abs(ux * vx + uy * vy) / lengths;
        if (uneven > 0.4 || slant > 0.85) continue;

        const stretch = Math.abs(
          Math.log(pixels[i * count + j] / pixels[i * count + k])
        );
        trios.push({
          trio: [a, b, c],
          cost:
            2 * uneven +
            0.7 * slant +
            0.5 * stretch +
            0.3 * (right.taper + down.taper) -
            (a.quality + b.quality + c.quality) / 20
        });
      }
    }
  }

  const vetted: typeof trios = [];
  const plausible = trios.toSorted((p, q) => p.cost - q.cost);
  for (const { trio, cost } of plausible.slice(0, VETTED)) {
    if (expired()) return [];
    const timing = bestTiming(image, roughTrio(trio, 1));
    vetted.push({ trio, cost: cost - 2 * timing });
  }
  return vetted.toSorted((p, q) => p.cost - q.cost).map(({ trio }) => trio);
};

/** The same finder with its axes turned a quarter turn at a time. */
const turned = (pose: Pose, quarters: 0 | 1 | 2 | 3): Pose => {
  const { ux, uy, vx, vy } = pose;
  switch (quarters) {
    case 0: {
      return pose;
    }
    case 1: {
      return { ...pose, ux: vx, uy: vy, vx: -ux, vy: -uy };
    }
    case 2: {
      return { ...pose, ux: -ux, uy: -uy, vx: -vx, vy: -vy };
    }
    case 3: {
      return { ...pose, ux: -vx, uy: -vy, vx: ux, vy: uy };
    }
  }
};

const trioOf = (
  quarters: 0 | 1 | 2 | 3,
  topLeft: Pose,
  topRight: Pose,
  bottomLeft: Pose
): Trio => ({
  topLeft: turned(topLeft, quarters),
  topRight: turned(topRight, quarters),
  bottomLeft: turned(bottomLeft, quarters)
});

/** Pose two finders with their x axes in a given direction, or `null` if either does not fit one. */
const poseBoth = (
  image: GrayImage,
  p: FinderCandidate,
  q: FinderCandidate,
  dx: number,
  dy: number
): readonly [Pose, Pose] | null => {
  const [first, second] = [p, q].map((candidate) => {
    const across = moduleAlong(candidate, dx, dy);
    const along = moduleAlong(candidate, -dy, dx);
    return refineFinder(image, {
      x: candidate.x - 0.5,
      y: candidate.y - 0.5,
      ux: dx * across,
      uy: dy * across,
      vx: -dy * along,
      vy: dx * along
    });
  });
  return first.score < 0.6 || second.score < 0.6 ? null : [first, second];
};

/** Offset between two poses in modules, counted along the average of their axes. */
const offsetBetween = (p: Pose, q: Pose): { across: number; along: number } => {
  const ux = (p.ux + q.ux) / 2;
  const uy = (p.uy + q.uy) / 2;
  const vx = (p.vx + q.vx) / 2;
  const vy = (p.vy + q.vy) / 2;
  const dx = q.x - p.x;
  const dy = q.y - p.y;
  const area = ux * vy - uy * vx;
  return {
    across: (dx * vy - dy * vx) / area,
    along: (ux * dy - uy * dx) / area
  };
};

/** How far from its predicted place to look for the third finder, in modules. */
const searchReach = (span: number): number => 2 + 0.12 * span;

/** Take the pair as sharing an edge of the symbol. Which edge is unknown, so the third may be at either end and on either side. */
const alongEdge = (
  image: GrayImage,
  p: FinderCandidate,
  q: FinderCandidate
): Trio[] => {
  const length = Math.hypot(q.x - p.x, q.y - p.y);
  const poses = poseBoth(
    image,
    p,
    q,
    (q.x - p.x) / length,
    (q.y - p.y) / length
  );
  if (poses === null) return [];

  const [a, b] = poses;
  const { across: span, along } = offsetBetween(a, b);
  if (Math.abs(along) > 0.3 * Math.abs(span)) return [];
  const seek = (from: Pose, side: 1 | -1): Pose[] =>
    seekFinder(
      image,
      {
        ...from,
        x: from.x + side * span * from.vx,
        y: from.y + side * span * from.vy
      },
      searchReach(span)
    );
  return [
    ...seek(a, 1).map((third) => trioOf(0, a, b, third)),
    ...seek(a, -1).map((third) => trioOf(3, a, third, b)),
    ...seek(b, 1).map((third) => trioOf(1, b, third, a)),
    ...seek(b, -1).map((third) => trioOf(2, b, a, third))
  ];
};

/** Take the pair as opposite corners, with the top-left finder at one of the other two. */
const acrossDiagonal = (
  image: GrayImage,
  p: FinderCandidate,
  q: FinderCandidate
): Trio[] => {
  const length = Math.hypot(q.x - p.x, q.y - p.y);
  const dx = (q.x - p.x) / length;
  const dy = (q.y - p.y) / length;
  const poses = poseBoth(
    image,
    p,
    q,
    Math.SQRT1_2 * (dx + dy),
    Math.SQRT1_2 * (dy - dx)
  );
  if (poses === null) return [];

  const [a, b] = poses;
  const { across, along } = offsetBetween(a, b);
  if (across <= 0 || along <= 0 || Math.abs(Math.log(across / along)) > 0.4) {
    return [];
  }
  // The pair's average axes, which is the best guess for a corner between them.
  const between = {
    ux: (a.ux + b.ux) / 2,
    uy: (a.uy + b.uy) / 2,
    vx: (a.vx + b.vx) / 2,
    vy: (a.vy + b.vy) / 2
  };
  const reach = searchReach(Math.max(across, along));
  const beside = seekFinder(
    image,
    {
      ...between,
      x: a.x + (across * (a.ux + between.ux)) / 2,
      y: a.y + (across * (a.uy + between.uy)) / 2
    },
    reach
  );
  const below = seekFinder(
    image,
    {
      ...between,
      x: a.x + (along * (a.vx + between.vx)) / 2,
      y: a.y + (along * (a.vy + between.vy)) / 2
    },
    reach
  );
  return [
    ...beside.map((third) => trioOf(1, third, b, a)),
    ...below.map((third) => trioOf(3, third, a, b))
  ];
};

/** Quality from which two finders are trusted to point at a third. */
const STRONG = 8;
const MAX_STRONG = 10;
const MAX_PAIRS = 12;

/**
 * Complete pairs of good finders by looking for the third where a symbol would have it.
 *
 * Glare, a hard shadow or a torn corner usually costs a symbol one finder and leaves the other two perfect. Two are enough to know its scale, its direction and roughly its perspective, so the third is searched for in the grey image, where a finder too faint for the threshold still correlates.
 */
export const completePairs = (
  image: GrayImage,
  candidates: readonly FinderCandidate[],
  expired: () => boolean
): Trio[] => {
  const strong = candidates
    .filter(({ quality }) => quality >= STRONG)
    .slice(0, MAX_STRONG);
  const pairs = strong
    .flatMap((p, i) =>
      strong.slice(i + 1).map((q) => {
        const scale = Math.abs(Math.log(p.module / q.module));
        return { p, q, scale, rank: p.quality + q.quality - 4 * scale };
      })
    )
    .filter(
      ({ p, q, scale }) =>
        scale < 0.8 &&
        Math.hypot(p.x - q.x, p.y - q.y) > 9 * Math.min(p.module, q.module)
    )
    .toSorted((a, b) => b.rank - a.rank)
    .slice(0, MAX_PAIRS);

  const trios: Trio[] = [];
  for (const { p, q } of pairs) {
    if (expired()) break;
    trios.push(...alongEdge(image, p, q), ...acrossDiagonal(image, p, q));
  }

  const score = (trio: Trio): number =>
    (trio.topLeft.score + trio.topRight.score + trio.bottomLeft.score) / 3 +
    2 * bestTiming(image, trio);
  return trios
    .flatMap((trio) => (expired() ? [] : [{ trio, score: score(trio) }]))
    .toSorted((a, b) => b.score - a.score)
    .map(({ trio }) => trio);
};
