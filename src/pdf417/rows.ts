/**
 * Reading one row of a symbol, codeword after codeword.
 *
 * No grid is laid over the symbol in advance. A row is followed from the sides inward, each codeword starting where the one before it ended and about as wide, so a label that curves round a bottle is read as a flat one is.
 */

import type { GrayImage } from "../types.js";
import { matchCodeword, type Match, type Place } from "./codeword.js";
import {
  findEdges,
  lengthOf,
  readProfile,
  type Edges,
  type Profile
} from "./edges.js";
import { CODEWORDS } from "./field.js";
import { CLUSTERS, ELEMENTS, MODULES } from "./patterns.js";
import { STOP_MODULES, type Span } from "./sides.js";
import { matchSoft, type Strip } from "./soft.js";

/** What lines are read into, one after another. */
export interface Buffers {
  readonly profile: Profile;
  readonly edges: Edges;
  readonly strip: Strip;
  readonly match: Match;
}

/** Read the edges along a line, from `margin` pixels before it to as many after. */
export const readEdges = (
  image: GrayImage,
  [from, to]: Span,
  margin: number,
  isInverted: boolean,
  { profile, edges }: Buffers
): Edges | null => {
  const length = lengthOf(from, to);
  const dx = ((to.x - from.x) / length) * margin;
  const dy = ((to.y - from.y) / length) * margin;
  readProfile(
    image,
    { x: from.x - dx, y: from.y - dy },
    { x: to.x + dx, y: to.y + dy },
    isInverted,
    profile
  );
  const { values, length: count, first } = profile;
  if (count < MODULES) return null;
  // How dark and how light it gets says how large a turn has to be to count. The darkest and lightest tenth are left out, because a glint is neither.
  const histogram = new Uint16Array(64);
  for (let i = 0; i < count; i++) histogram[values[i] >> 2]++;
  let low = 0;
  for (let n = histogram[0]; n < count * 0.1;) n += histogram[++low];
  let high = 63;
  for (let n = histogram[63]; n < count * 0.1;) n += histogram[--high];
  const contrast = (high - low) * 4;
  if (contrast < 8) return null;
  findEdges(values, 0, 1, count, Math.max(4, contrast * 0.16), edges);
  // From where the line starts, and not from where reading did.
  for (let i = 0; i < edges.count; i++) edges.at[i] += first - 0.5 - margin;
  return edges;
};

/** The start of a bar nearest to a place, or -1 if there is none within reach. */
const barNear = (
  { at, count, isFirstDark }: Edges,
  place: number,
  reach: number
): number => {
  let low = 0;
  let high = count;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (at[middle] < place) low = middle + 1;
    else high = middle;
  }
  let best = -1;
  let nearest = reach;
  for (let i = Math.max(0, low - 2); i < Math.min(count, low + 2); i++) {
    if ((i % 2 === 0) !== isFirstDark) continue;
    const off = Math.abs(at[i] - place);
    if (off < nearest) {
      nearest = off;
      best = i;
    }
  }
  return best;
};

/** Tells what codeword is at a place, and corrects the place to where it is, or returns `false`. If it is read forward, the start of the place is what can be relied on, and otherwise the end. */
export type Reader = (
  place: Place,
  isForward: boolean,
  cluster: number
) => boolean;

/** How far from where it should be, in modules, a codeword may start. */
const MAX_DRIFT = 1.6;
/** How much wider or narrower than the one before a codeword may be. */
const MAX_STRETCH = 0.2;

/** Reads by edges, whatever cluster it finds. */
export const edgeReader =
  (edges: Edges, spread: number, match: Match): Reader =>
  (place, isForward) => {
    const width = place.to - place.from;
    const edge = barNear(
      edges,
      isForward ? place.from : place.to,
      (width / MODULES) * MAX_DRIFT
    );
    const first = isForward ? edge : edge - ELEMENTS;
    if (edge < 0 || first < 0 || first + ELEMENTS >= edges.count) return false;
    const from = edges.at[first];
    const to = edges.at[first + ELEMENTS];
    if (Math.abs((to - from) / width - 1) > MAX_STRETCH) return false;
    if (!matchCodeword(edges, first, spread, match)) return false;
    place.from = from;
    place.to = to;
    return true;
  };

/** Reads by looks, out of the cluster it is told. */
export const softReader =
  (strip: Strip, looks: Float32Array, match: Match): Reader =>
  (place, _, cluster) =>
    matchSoft(strip, place, looks, cluster, match);

/** Where the codewords of a row start and end along it, from one indicator to the other, as a share of the length of the row. */
export type Layout = Float64Array;

/** The layout of a flat symbol. In perspective, modules get smaller from one side to the other by `ratio` in all. */
export const flatLayout = (columns: number, ratio: number): Layout => {
  const modules = MODULES * (columns + 4) + 1;
  // Modules are measured where the patterns at the sides are, which is not quite at the ends.
  const root = Math.sqrt(ratio);
  const c = (root - 1) / (modules - 9 - root * 8.5);
  return Float64Array.from({ length: columns + 3 }, (_, i) => {
    const module = MODULES * (i + 1);
    return (module * (1 + c * modules)) / (modules * (1 + c * module));
  });
};

/** Gathers where codewords were in fact, to correct a layout by. */
export class Traces {
  readonly #seen: number[][];

  constructor(columns: number) {
    this.#seen = Array.from({ length: columns + 3 }, () => []);
  }

  add(boundary: number, share: number): void {
    this.#seen[boundary].push(share);
  }

  /** The layout that was seen. Where nothing was, it is as far from the one that was expected as the nearest that were. */
  correct(expected: Layout): Layout {
    const known: Array<readonly [boundary: number, off: number]> = [];
    for (const [i, shares] of this.#seen.entries()) {
      if (shares.length < 3) continue;
      const middle = Float64Array.from(shares).toSorted()[shares.length >> 1];
      known.push([i, middle - expected[i]]);
    }
    if (known.length === 0) return expected;
    let next = 0;
    return expected.map((share, i) => {
      while (next < known.length - 1 && known[next][0] < i) next++;
      const [after, off] = known[next];
      const [before, offBefore] = known[Math.max(0, next - 1)];
      const part =
        after === before ? 1 : (Math.min(i, after) - before) / (after - before);
      return share + offBefore + (off - offBefore) * Math.max(0, part);
    });
  }
}

/** How many rows down from the one that was meant a codeword is from, by its cluster: -1, 0 or 1. */
const strayOf = ({ pattern }: Match, row: number): number =>
  ((Math.trunc(pattern / CODEWORDS) -
    ((row + 2 * CLUSTERS) % CLUSTERS) +
    CLUSTERS +
    1) %
    CLUSTERS) -
  1;

/** Codewords in a row that can go missing before it is given up, if it can be read from the other side as well. */
const MAX_LOST = 3;
/** How much of a change in width from one codeword to the next to believe. */
const TRUST = 0.7;

/** Follow a row from both sides inward. `modules` is how large they are next to each side, or 0 for a side that is missing. `give` gets every codeword there is, indicators included, and the row it is from: a line that is straight where the symbol is not strays into other rows, one after another, and the clusters tell. */
export const followRow = (
  layout: Layout,
  isLearned: boolean,
  modules: readonly [start: number, stop: number],
  length: number,
  row: number,
  read: Reader,
  match: Match,
  give: (column: number, place: Place, row: number) => void
): void => {
  const count = layout.length - 1;
  const seen = new Uint8Array(count);
  for (const isForward of [true, false]) {
    const module = modules[isForward ? 0 : 1];
    if (module === 0) continue;
    const isOnly = modules[isForward ? 1 : 0] === 0;
    const width = MODULES * module;
    const nearest = isForward
      ? layout[1] - layout[0]
      : layout[count] - layout[count - 1];
    // Pixels to a share of the layout. On a curve they get more and then fewer, so it goes by the last codeword that was read.
    let scale = isLearned ? length : width / nearest;
    let edge = isForward ? width : length - STOP_MODULES * module;
    let lost = 0;
    let current = row;
    for (let i = 0; i < count; i++) {
      const column = isForward ? i : count - 1 - i;
      const expected = (layout[column + 1] - layout[column]) * scale;
      const place = isForward
        ? { from: edge, to: edge + expected }
        : { from: edge - expected, to: edge };
      if (read(place, isForward, (current + 2 * CLUSTERS) % CLUSTERS)) {
        lost = 0;
        current += strayOf(match, current);
        if (seen[column] === 0) give(column, place, current);
        seen[column] = 1;
        scale *= 1 + ((place.to - place.from) / expected - 1) * TRUST;
      } else if (++lost > MAX_LOST && !isOnly) {
        break;
      }
      edge = isForward ? place.to : place.from;
    }
  }
};
