/**
 * Which corner patterns belong to one symbol.
 *
 * Neighbours are taken together along the sides of a symbol. The line from one to the next goes the way that both of them lie, and on which sides of it their own lines are is different for the ends of every side but two: in a symbol the top left, the top right and the bottom right pattern have them outside, and the one at the bottom left has them above it and on its right. So a side can be told from any two patterns, and also says how many modules there are along it. Four sides that go round and agree on that are a symbol. Where a pattern is covered, the two sides without it are enough to say where it would be.
 *
 * A mirrored symbol looks the same as one that is not, but for what stands beside its corner patterns. So nothing here has to do with mirrors.
 */

import { VERSIONS, sizeOf } from "./layout.js";
import type { Axis, CornerCandidate } from "./finders.js";

/** Corner patterns that could be of one symbol. */
export interface Group {
  /** By corner, from the top left clockwise, taking the symbol not to be mirrored. At most one is missing. */
  readonly corners: ReadonlyArray<CornerCandidate | null>;
  /** Modules along a side, as far as can be told. */
  readonly size: number;
  /** How far it is from what a symbol looks like. */
  readonly cost: number;
}

/** Two patterns that are neighbours, the first of them the one that comes first clockwise. */
interface Side {
  readonly from: CornerCandidate;
  readonly to: CornerCandidate;
  readonly size: number;
  readonly cost: number;
}

/** How the ends of a side of the symbol lie. */
interface Ends {
  /** Quarter turns clockwise from the first of a pattern's own sides that have lines to the way along this side, for the pattern it starts and the one it ends with. */
  readonly turns: readonly [number, number];
  /** How many modules the squares at its ends are from one to the other, less than the symbol has, and how many the second one is farther to the right. */
  readonly inset: number;
  readonly aside: number;
}

/** The top and the right side are alike. */
const OUTER: Ends = { turns: [2, 1], inset: 11, aside: 0 };
const BOTTOM: Ends = { turns: [2, 3], inset: 7, aside: -4 };
const LEFT: Ends = { turns: [0, 1], inset: 7, aside: 4 };

/** How far the line from one pattern to the next may be from the way that they lie, in radians. Curved paper does most of that. */
const MAX_TURN = 0.5;
/** How far apart the sizes by two sides may be, as the logarithm of how many times one is the other. */
const MAX_APART = 0.35;

/** Sizes there are, with some to spare for how roughly they are measured. */
const LEAST_SIZE = 0.85 * sizeOf(1);
const MOST_SIZE = 1.15 * sizeOf(VERSIONS);

/** The way so many quarter turns clockwise from the first of a pattern's sides that have lines. */
const wayOf = ({ sides }: CornerCandidate, turns: number): Axis => {
  const { dx, dy, module } = sides[turns % 2];
  const sign = turns < 2 ? 1 : -1;
  return { dx: sign * dx, dy: sign * dy, module };
};

/** From one place to another in modules, by how a pattern lies: along one of its ways, and to the right of that. */
const measured = (
  candidate: CornerCandidate,
  turns: number,
  x: number,
  y: number
): readonly [along: number, aside: number] => {
  const way = wayOf(candidate, turns);
  const right = wayOf(candidate, (turns + 1) % 4);
  const area = way.dx * right.dy - way.dy * right.dx;
  return [
    (x * right.dy - y * right.dx) / (area * way.module),
    (y * way.dx - x * way.dy) / (area * right.module)
  ];
};

/** Two patterns as the ends of a side, or `null` if they do not lie as those do. */
const sideOf = (
  from: CornerCandidate,
  to: CornerCandidate,
  { turns, inset, aside }: Ends
): Side | null => {
  const seen = [from, to].map((end, i) =>
    measured(end, turns[i], to.x - from.x, to.y - from.y)
  );
  let cost = 0;
  for (const [along, right] of seen) {
    const turn = Math.abs(Math.atan2(right - aside, along));
    if (turn > MAX_TURN) return null;
    cost += turn / MAX_TURN;
  }
  // The geometric mean of the two ends is exact under perspective, where either end alone is not.
  const size = Math.sqrt(seen[0][0] * seen[1][0]) + inset;
  if (size < LEAST_SIZE || size > MOST_SIZE) return null;
  return { from, to, size, cost };
};

const mean = (values: readonly number[]): number =>
  values.reduce((sum, value) => sum + value, 0) / values.length;

/** A symbol with these sides, or `null` if they do not agree on how large it is. */
const groupOf = (
  corners: Group["corners"],
  sides: readonly Side[]
): Group | null => {
  const sizes = sides.map(({ size }) => Math.log(size));
  const apart = Math.max(...sizes) - Math.min(...sizes);
  if (apart > MAX_APART) return null;
  return {
    corners,
    size: Math.exp(mean(sizes)),
    cost:
      // As much for two sides as for four.
      4 * mean(sides.map(({ cost }) => cost)) + (4 * apart) / MAX_APART
  };
};

/** Groups of one kind that are gone into at a scale. */
const MOST = 8;

/** What it costs that a pattern is not one that is clean. */
const blemishOf = ({ corners }: Group): number =>
  corners.reduce((sum, corner) => sum + 1 - (corner?.quality ?? 1), 0);

const cheapest = (groups: ReadonlyArray<Group | null>): Group[] =>
  groups
    .filter((group) => group !== null)
    .map((group) => ({ ...group, cost: group.cost + 2 * blemishOf(group) }))
    .toSorted((a, b) => a.cost - b.cost)
    .slice(0, MOST);

/** The groups that look most like a symbol: those with all four corners first, and then those with three. */
export const groupCorners = (
  candidates: readonly CornerCandidate[]
): readonly Group[] => {
  /** Every side of a kind by the pattern that it starts from. */
  const sidesFrom = (ends: Ends): Map<CornerCandidate, Side[]> =>
    new Map(
      candidates.map((from) => [
        from,
        candidates.flatMap((to) => {
          const side = from === to ? null : sideOf(from, to, ends);
          return side === null ? [] : [side];
        })
      ])
    );
  const [outer, bottom, left] = [OUTER, BOTTOM, LEFT].map(sidesFrom);
  const whole: Array<Group | null> = [];
  const part: Array<Group | null> = [];
  for (const start of candidates) {
    for (const one of outer.get(start) ?? []) {
      for (const two of outer.get(one.to) ?? []) {
        // Either the top and the right side, or the one of them with what goes on from it.
        part.push(groupOf([start, one.to, two.to, null], [one, two]));
        for (const three of bottom.get(two.to) ?? []) {
          for (const four of left.get(three.to) ?? []) {
            if (four.to !== start) continue;
            whole.push(
              groupOf(
                [start, one.to, two.to, three.to],
                [one, two, three, four]
              )
            );
          }
        }
      }
      for (const two of bottom.get(one.to) ?? []) {
        part.push(groupOf([null, start, one.to, two.to], [one, two]));
      }
    }
    for (const one of bottom.get(start) ?? []) {
      for (const two of left.get(one.to) ?? []) {
        part.push(groupOf([two.to, null, start, one.to], [one, two]));
      }
    }
    for (const one of left.get(start) ?? []) {
      for (const two of outer.get(one.to) ?? []) {
        part.push(groupOf([one.to, two.to, null, start], [one, two]));
      }
    }
  }
  return [...cheapest(whole), ...cheapest(part)];
};
