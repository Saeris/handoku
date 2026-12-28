/**
 * Telling which codeword eight bars and spaces are.
 */

import type { Edges } from "./edges.js";
import { CODEWORDS } from "./field.js";
import { ELEMENTS, MODULES, patterns } from "./patterns.js";

/** Edges inside a codeword. */
const INNER = ELEMENTS - 1;

/** The most, in modules squared and summed over all seven, that the edges may be off. Two patterns differ by at least 1 in two edges, so halfway between them is 0.5. */
const MAX_COST = 0.9;
/** How much further the next best has to be. */
const MIN_LEAD = 0.25;

/** The last codeword read, reused because there are thousands to a symbol. */
export interface Match {
  /** Which pattern it is, by `cluster * CODEWORDS + value`. */
  pattern: number;
  /** From 0, for one that might as well be another, to 1. */
  weight: number;
}

/** Where a codeword is, from its first bar to the first of the next, in pixels along the line. */
export interface Place {
  from: number;
  to: number;
}

const places = new Float64Array(INNER);

/** Tell which pattern the edges from `first` on are, or return `false` if they are none. Bars are taken to be `spread` modules wider than they should be. */
export const matchCodeword = (
  { at }: Edges,
  first: number,
  spread: number,
  into: Match
): boolean => {
  const { edges, lookup } = patterns();
  const from = at[first];
  const module = (at[first + ELEMENTS] - from) / MODULES;

  // Usually each edge is near enough to a whole module to say at once.
  let bits = 0;
  let last = 0;
  let cost = 0;
  for (let i = 0; i < INNER; i++) {
    // The odd ones start bars, like the first.
    const place =
      (at[first + i + 1] - from) / module - (i % 2 === 0 ? spread : 0);
    places[i] = place;
    const whole = Math.round(place);
    cost += (place - whole) ** 2;
    const width = whole - last;
    if (width < 1) {
      cost = Infinity;
      break;
    }
    bits = (bits << width) | (i % 2 === 0 ? 2 ** width - 1 : 0);
    last = whole;
  }
  if (cost < MAX_COST / 3 && last < MODULES) {
    const index =
      lookup[((bits << (MODULES - last)) >> 1) & (lookup.length - 1)];
    if (index >= 0) {
      into.pattern = index;
      into.weight = 1 - cost / MAX_COST;
      return true;
    }
  }
  if (last === 0) return false;

  let best = Infinity;
  let second = Infinity;
  let found = -1;
  for (let i = 0, edge = 0; i < 3 * CODEWORDS; i++, edge += INNER) {
    let sum = 0;
    for (let j = 0; j < INNER && sum < second; j++) {
      const off = places[j] - edges[edge + j];
      sum += off * off;
    }
    if (sum < best) {
      second = best;
      best = sum;
      found = i;
    } else if (sum < second) {
      second = sum;
    }
  }
  if (best > MAX_COST || second - best < MIN_LEAD) return false;
  into.pattern = found;
  into.weight = (1 - best / MAX_COST) * Math.min(1, second - best);
  return true;
};
