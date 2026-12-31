/**
 * Telling which codeword eight bars and spaces are.
 */

import type { Edges } from "./edges.js";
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

/** The pattern whose edges are nearest to `places`, how far off they are, and how far off the next best is. */
const nearest = { pattern: -1, cost: Infinity, second: Infinity };

/** Try the whole modules round each edge in turn, from the edge `i` on. That leaves out most patterns that are far off without a look at them. */
const search = (i: number, last: number, bits: number, cost: number): void => {
  if (i === INNER) {
    const { lookup } = patterns();
    const pattern =
      lookup[((bits << (MODULES - last)) >> 1) & (lookup.length - 1)];
    if (pattern < 0) return;
    if (cost < nearest.cost) {
      nearest.second = nearest.cost;
      nearest.cost = cost;
      nearest.pattern = pattern;
    } else {
      nearest.second = Math.min(nearest.second, cost);
    }
    return;
  }
  const near = Math.round(places[i]);
  for (const at of [near, near - 1, near + 1]) {
    const sum = cost + (places[i] - at) ** 2;
    // A next best that is more than 1 further off makes no difference.
    const limit = Math.min(nearest.second, nearest.cost + 1, MAX_COST + 1);
    if (at <= last || at >= MODULES || sum >= limit) continue;
    const width = at - last;
    // The even ones end bars.
    const own = i % 2 === 0 ? 2 ** width - 1 : 0;
    search(i + 1, at, (bits << width) | own, sum);
  }
};

/** Tell which pattern the edges from `first` on are, or return `false` if they are none. Bars are taken to be `spread` modules wider than they should be. */
export const matchCodeword = (
  { at }: Edges,
  first: number,
  spread: number,
  into: Match
): boolean => {
  const from = at[first];
  const module = (at[first + ELEMENTS] - from) / MODULES;
  let least = 0;
  for (let i = 0; i < INNER; i++) {
    // The odd ones start bars, like the first.
    const place =
      (at[first + i + 1] - from) / module - (i % 2 === 0 ? spread : 0);
    places[i] = place;
    least += (place - Math.round(place)) ** 2;
  }
  // The edges of a pattern are at whole modules, so none can be nearer than those are.
  if (least > MAX_COST) return false;
  nearest.pattern = -1;
  nearest.cost = Infinity;
  nearest.second = Infinity;
  search(0, 0, 0, 0);
  const { pattern, cost, second } = nearest;
  // Usually each edge is near enough to a whole module to say at once.
  const isClear = cost === least && cost < MAX_COST / 3;
  const lead = isClear ? 1 : second - cost;
  if (cost > MAX_COST || lead < MIN_LEAD) return false;
  into.pattern = pattern;
  into.weight = (1 - cost / MAX_COST) * Math.min(1, lead);
  return true;
};
