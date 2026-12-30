/**
 * Reading the codewords along one line of a layout.
 *
 * Where each of them starts and how wide it is comes from the layout, for all of them at once. A codeword is looked for there and a little to either side, by as much for every one, and where it turns out to be has no bearing on the next.
 */

import type { GrayImage, Point } from "../types.js";
import { matchCodeword, type Match, type Place } from "./codeword.js";
import {
  findEdges,
  placesAlong,
  readProfile,
  type Edges,
  type Profile
} from "./edges.js";
import { CODEWORDS } from "./field.js";
import { CLUSTERS, ELEMENTS, MODULES } from "./patterns.js";
import { between } from "./survey.js";
import { matchSoft, readStrip, type Strip } from "./soft.js";

/** What lines are read into, one after another. */
export interface Buffers {
  readonly profile: Profile;
  readonly edges: Edges;
  readonly strip: Strip;
  readonly match: Match;
}

/** Read the edges along a path, from `margin` pixels before it to as many after. */
export const readEdges = (
  image: GrayImage,
  path: readonly Point[],
  margin: number,
  isInverted: boolean,
  { profile, edges }: Buffers
): Edges | null => {
  readProfile(image, path, margin, isInverted, profile);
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
  for (let i = 0; i < edges.count; i++) edges.at[i] += first - 0.5;
  return edges;
};

/** Tells what codeword is at a place, and corrects the place to where it is, or returns `false`. */
export type Reader = (place: Place, cluster: number) => boolean;

/** How far from where it should be, in modules, a codeword may start. */
const MAX_OFF = 1.2;
/** How much wider or narrower than it should be it may be. */
const MAX_STRETCH = 0.2;

/** Reads by edges, whatever cluster it finds. The bar that starts nearest to the place comes first, and then the others within reach, because not every bar begins a codeword. */
export const edgeReader = (
  edges: Edges,
  spread: number,
  match: Match
): Reader => {
  const { at, count, isFirstDark } = edges;
  const isCodeword = (first: number, width: number): boolean =>
    first >= 0 &&
    first + ELEMENTS < count &&
    Math.abs((at[first + ELEMENTS] - at[first]) / width - 1) <= MAX_STRETCH &&
    matchCodeword(edges, first, spread, match);
  return (place) => {
    const { from, to } = place;
    const reach = ((to - from) / MODULES) * MAX_OFF;
    // The first bar to start after the place, or right at it.
    let low = 0;
    let high = count;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (at[middle] < from) low = middle + 1;
      else high = middle;
    }
    if ((low % 2 === 0) !== isFirstDark) low++;
    let before = low - 2;
    let after = low;
    for (;;) {
      const back = before < 0 ? Infinity : from - at[before];
      const ahead = after < count ? at[after] - from : Infinity;
      if (Math.min(back, ahead) >= reach) return false;
      const first = back < ahead ? before : after;
      if (isCodeword(first, to - from)) {
        place.from = at[first];
        place.to = at[first + ELEMENTS];
        return true;
      }
      if (back < ahead) before -= 2;
      else after += 2;
    }
  };
};

/** Reads by looks, out of the cluster it is told. */
export const softReader =
  (strip: Strip, looks: Float32Array, match: Match): Reader =>
  (place, cluster) =>
    matchSoft(strip, place, looks, cluster, match);

/** A line that was read, ready to tell codewords from. */
export interface Line {
  /** Where each of its columns starts, in the image and along the line. */
  readonly path: readonly Point[];
  readonly places: ArrayLike<number>;
  readonly read: Reader;
}

/** The point of the image at a place along a line. */
export const pointAlong = (
  { path, places }: Pick<Line, "path" | "places">,
  place: number
): Point => {
  let i = 1;
  while (i < places.length - 1 && places[i] < place) i++;
  const share = (place - places[i - 1]) / (places[i] - places[i - 1]);
  return between([path[i - 1], path[i]], share);
};

/** Read a line for its edges. */
export const openByEdges = (
  image: GrayImage,
  path: readonly Point[],
  isInverted: boolean,
  spread: number,
  buffers: Buffers
): Line | null => {
  const places = placesAlong(path);
  if (places === null) return null;
  const margin = (3 * places[1]) / MODULES;
  const edges = readEdges(image, path, margin, isInverted, buffers);
  return (
    edges && { path, places, read: edgeReader(edges, spread, buffers.match) }
  );
};

/** Read a line and those beside it for their looks. `widths` are those of its columns in modules, and there are `density` places to a module. */
export const openByLooks = (
  image: GrayImage,
  paths: ReadonlyArray<readonly Point[]>,
  widths: readonly number[],
  density: number,
  isInverted: boolean,
  looks: Float32Array,
  { strip, match }: Buffers
): Line => {
  const steps = widths.map((width) => width * density);
  readStrip(image, paths, steps, 3 * density, isInverted, strip);
  const places = [0];
  for (const step of steps) places.push((places.at(-1) ?? 0) + step);
  return { path: paths[0], places, read: softReader(strip, looks, match) };
};

/** The row that a codeword is from, which is the one nearest to where it was read whose turn it is to use its cluster. */
export const rowOf = ({ pattern }: Match, expected: number): number => {
  const cluster = Math.trunc(pattern / CODEWORDS);
  return cluster + CLUSTERS * Math.round((expected - cluster) / CLUSTERS);
};
