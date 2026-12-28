/**
 * Reading a symbol whose sides have been found.
 *
 * There are two ways to. One goes by where bars start and end, which is quick, and is all that most symbols take. The other goes by what each codeword looks like as a whole, and takes blur and grain that have left no edges. Neither lays a grid over the symbol in advance. Each row is followed from the sides inward, one codeword after another, so a label that curves round a bottle is read as a flat one is.
 */

import type { GrayImage, Point } from "../types.js";
import { matchCodeword, type Match, type Place } from "./codeword.js";
import type { Pdf417DecodeResult } from "./decode-codewords.js";
import {
  createEdges,
  findEdges,
  lengthOf,
  readProfile,
  type Edges,
  type Profile
} from "./edges.js";
import { CODEWORDS } from "./field.js";
import type { Guard } from "./finder.js";
import { CLUSTERS, ELEMENTS, MODULES } from "./patterns.js";
import {
  blurPatterns,
  createStrip,
  guardLooks,
  locateGuard,
  matchSoft,
  readStrip,
  type Blur,
  type Strip
} from "./soft.js";
import {
  between,
  moduleAt,
  surveyOf,
  type Sighting,
  type Survey
} from "./survey.js";
import { Votes, decodeVotes } from "./votes.js";

/** What a symbol says, and where in the image it is. */
export interface Reading {
  readonly payload: Pdf417DecodeResult;
  readonly rows: number;
  readonly columns: number;
  /** Clockwise from where the first row starts, or the other way round if the symbol is mirrored. */
  readonly corners: readonly [Point, Point, Point, Point];
}

/** The sides of a symbol. One can be missing: compact symbols have no second one, and either may be torn off or covered. */
export interface Sides {
  readonly start: Guard | null;
  readonly stop: Guard | null;
}

/** A line across the symbol, from the side that rows start on. */
type Span = readonly [from: Point, to: Point];

/** Where every row runs. */
type Spans = (row: number) => Span;

/** Modules in the pattern that rows end with. */
const STOP_MODULES = MODULES + 1;

/** What lines are read into, one after another. */
interface Buffers {
  readonly profile: Profile;
  readonly edges: Edges;
  readonly strip: Strip;
  readonly match: Match;
}

/** Read the edges along a line, from `margin` pixels before it to as many after. */
const readEdges = (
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
type Reader = (place: Place, isForward: boolean, cluster: number) => boolean;

/** How far from where it should be, in modules, a codeword may start. */
const MAX_DRIFT = 1.6;
/** How much wider or narrower than the one before a codeword may be. */
const MAX_STRETCH = 0.2;

/** Reads by edges, whatever cluster it finds. */
const edgeReader =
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
const softReader =
  (strip: Strip, looks: Float32Array, match: Match): Reader =>
  (place, _, cluster) =>
    matchSoft(strip, place, looks, cluster, match);

/** Where the codewords of a row start and end along it, from one indicator to the other, as a share of the length of the row. */
type Layout = Float64Array;

/** The layout of a flat symbol. In perspective, modules get smaller from one side to the other by `ratio` in all. */
const flatLayout = (columns: number, ratio: number): Layout => {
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
class Traces {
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

/** Codewords in a row that can go missing before it is given up, if it can be read from the other side as well. */
const MAX_LOST = 3;
/** How much of a change in width from one codeword to the next to believe. */
const TRUST = 0.7;

/** Follow a row from both sides inward. `modules` is how large they are next to each side, or 0 for a side that is missing. `give` gets every codeword there is, indicators included. */
const followRow = (
  layout: Layout,
  isLearned: boolean,
  modules: readonly [start: number, stop: number],
  length: number,
  cluster: number,
  read: Reader,
  give: (column: number, place: Place) => void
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
    for (let i = 0; i < count; i++) {
      const column = isForward ? i : count - 1 - i;
      const expected = (layout[column + 1] - layout[column]) * scale;
      const place = isForward
        ? { from: edge, to: edge + expected }
        : { from: edge - expected, to: edge };
      if (read(place, isForward, cluster)) {
        lost = 0;
        if (seen[column] === 0) give(column, place);
        seen[column] = 1;
        scale *= 1 + ((place.to - place.from) / expected - 1) * TRUST;
      } else if (++lost > MAX_LOST && !isOnly) {
        break;
      }
      edge = isForward ? place.to : place.from;
    }
  }
};

/** A line that starts at a side and leans by so much from straight across, for when the other side is not known. */
const aheadOf = (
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
const moduleAlong = (guard: Guard, at: number, [from, to]: Span): number => {
  const [a, b] = guard.outer;
  const across =
    Math.abs((to.x - from.x) * (b.y - a.y) - (to.y - from.y) * (b.x - a.x)) /
    (Math.hypot(b.x - a.x, b.y - a.y) * lengthOf(from, to));
  return moduleAt(guard, at) / Math.max(0.1, across);
};

/** The most lines to read next to a side. */
const MAX_LINES = 120;

/** Read the codeword next to a side, all along it. */
const surveySide = (
  guard: Guard,
  other: Guard | null,
  lean: number,
  read: (span: Span, module: number, isStart: boolean) => boolean,
  match: Match,
  expired: () => boolean
): Sighting[] => {
  const sightings: Sighting[] = [];
  const { outer, module, isStart } = guard;
  const height = Math.hypot(outer[1].x - outer[0].x, outer[1].y - outer[0].y);
  const lines = Math.max(
    8,
    Math.min(MAX_LINES, Math.ceil(height / Math.max(1, 0.7 * module)))
  );
  for (let i = 0; i < lines && !expired(); i++) {
    const at = (i + 0.5) / lines;
    // A little further than the codeword goes.
    const reach = 40 * moduleAt(guard, at);
    let span: Span;
    if (other === null) {
      span = aheadOf(guard, at, reach, lean);
    } else {
      const from = between(outer, at);
      const far = between(other.outer, at);
      const to = between(
        [from, far],
        reach / Math.hypot(far.x - from.x, far.y - from.y)
      );
      span = isStart ? [from, to] : [to, from];
    }
    if (read(span, moduleAlong(guard, at, span), isStart)) {
      sightings.push({ at, pattern: match.pattern, weight: match.weight });
    }
  }
  return sightings;
};

/** How far rows may lean from straight across, as a slope, in the first look at a symbol of which one side is known. One codeword is so near that a few will do. */
const LEANS = [0, 0.15, -0.15, 0.3, -0.3];
/** And how many ways to try once it is known how long they are. Each is a module and a half on from the one before. */
const FINE_LEANS = 41;

/** Every way that rows could run. Two sides settle it, and one leaves it open how far they lean. */
const spansOf = (
  { start, stop }: Sides,
  { shape: { columns }, startRows, stopRows }: Survey
): readonly Spans[] => {
  if (start && stop && startRows && stopRows) {
    return [
      (row) => [
        between(start.outer, startRows(row)),
        between(stop.outer, stopRows(row))
      ]
    ];
  }
  const side = startRows ? start : stop;
  const rows = startRows ?? stopRows;
  if (side === null || rows === null) return [];
  // Room for modules to be larger further on.
  const modules = 1.2 * MODULES * (columns + 4);
  return Array.from({ length: FINE_LEANS }, (_, i) => {
    const lean = ((i % 2 === 0 ? 1 : -1) * Math.ceil(i / 2) * 1.5) / modules;
    return (row: number) =>
      aheadOf(side, rows(row), modules * side.module, lean);
  });
};

/** Where in a row to read lines, from its middle. A line that is a quarter off still is in it if the row is not quite where it should be. */
const EDGE_LINES = [0, -0.25, 0.25];
/** Where to read the lines that are averaged into one, as many of them as the row is pixels high. */
const SOFT_LINES = [0, -0.12, 0.12, -0.24, 0.24, -0.36, 0.36];

/** How many rows down from the one that was meant a codeword is from, by its cluster: -1, 0 or 1. */
const strayOf = ({ pattern }: Match, row: number): number =>
  ((Math.trunc(pattern / CODEWORDS) -
    ((row + CLUSTERS) % CLUSTERS) +
    CLUSTERS +
    1) %
    CLUSTERS) -
  1;

/** What a first reading leaves for a second to go on. */
interface Findings {
  readonly reading: Reading | null;
  readonly layout: Layout;
}

/** A symbol to be read, one way or the other. */
export interface SymbolReader {
  /** By where bars start and end. */
  readonly byEdges: () => Reading | null;
  /** By what codewords look like. Several times slower. */
  readonly byLooks: () => Reading | null;
}

/** Take on the symbol between two sides. */
export const openSymbol = (
  image: GrayImage,
  sides: Sides,
  expired: () => boolean
): SymbolReader | null => {
  const { start, stop } = sides;
  const known = start ?? stop;
  if (known === null) return null;
  const { isInverted } = known;
  const spread =
    start && stop ? (start.spread + stop.spread) / 2 : known.spread;
  const size = 2 * Math.max(image.width, image.height);
  const buffers: Buffers = {
    profile: { length: 0, first: 0, values: new Float32Array(size) },
    edges: createEdges(size),
    strip: createStrip(size),
    match: { pattern: 0, weight: 0 }
  };
  const { match, strip } = buffers;

  /** Survey both sides, given a way to read the codeword next to one. */
  const survey = (
    lean: number,
    read: (span: Span, module: number, isStart: boolean) => boolean
  ): Survey | null =>
    surveyOf(
      start ? surveySide(start, stop, lean, read, match, expired) : [],
      stop ? surveySide(stop, start, lean, read, match, expired) : []
    );

  /** Read all rows, by looks if it is given any. */
  const readRows = (
    found: Survey,
    looks: Float32Array | null,
    learned: Layout | null
  ): Findings | null => {
    const {
      shape: { rows, columns, level },
      startRows,
      stopRows
    } = found;
    const ways = spansOf(sides, found);
    const layout =
      learned ??
      flatLayout(
        columns,
        start && stop && ways.length === 1 ? start.module / stop.module : 1
      );

    const readRow = (
      spans: Spans,
      row: number,
      off: number,
      give: (column: number, place: Place, length: number) => void
    ): void => {
      const span = spans(row + off);
      const length = lengthOf(...span);
      if (!(length > MODULES * columns)) return;
      const modules = [
        start && startRows ? moduleAlong(start, startRows(row), span) : 0,
        stop && stopRows ? moduleAlong(stop, stopRows(row), span) : 0
      ] as const;
      const margin = 3 * Math.max(...modules);
      let read: Reader;
      if (looks === null) {
        const edges = readEdges(image, span, margin, isInverted, buffers);
        if (edges === null) return;
        read = edgeReader(edges, spread, match);
      } else {
        const [a] = spans(row);
        const [b] = spans(row + 1);
        const height = Math.round(Math.hypot(b.x - a.x, b.y - a.y));
        readStrip(
          image,
          SOFT_LINES.slice(0, Math.max(1, height)).map((by) => spans(row + by)),
          length,
          margin,
          isInverted,
          strip
        );
        read = softReader(strip, looks, match);
      }
      followRow(
        layout,
        learned !== null,
        modules,
        length,
        (row + CLUSTERS) % CLUSTERS,
        read,
        (column, place) => {
          give(column, place, length);
        }
      );
    };

    // Rows run the way that has the most codewords where they belong.
    let spans = ways.at(0);
    if (spans === undefined) return null;
    let most = 0;
    const scoreOf = (way: Spans): number => {
      const seen = { weight: 0 };
      const count = (row: number): void => {
        if (strayOf(match, row) === 0) seen.weight += match.weight;
      };
      for (let row = 0; row < rows; row += Math.ceil(rows / 10)) {
        if (expired()) break;
        readRow(way, row, 0, count.bind(null, row));
      }
      return seen.weight;
    };
    for (const way of ways.length > 1 ? ways : []) {
      const score = scoreOf(way);
      if (score > most) {
        most = score;
        spans = way;
      }
    }

    const votes = new Votes(rows * columns);
    const traces = new Traces(columns);
    for (let row = -1; row <= rows; row++) {
      for (const off of looks === null ? EDGE_LINES : [0]) {
        if (expired()) return null;
        readRow(spans, row, off, (column, { from, to }, length) => {
          if (off === 0) {
            traces.add(column, from / length);
            traces.add(column + 1, to / length);
          }
          // The line may have strayed into the row above or below.
          const stray = strayOf(match, row);
          const at = row + stray;
          if (column === 0 || column > columns || at < 0 || at >= rows) return;
          votes.add(
            at * columns + column - 1,
            match.pattern % CODEWORDS,
            stray === 0 ? match.weight : match.weight / 2
          );
        });
      }
    }
    const seen = traces.correct(layout);
    const payload = decodeVotes(votes, rows * columns, level, expired);
    if (payload === null) return { reading: null, layout: seen };

    const [topLeft, topRight] = spans(-0.5);
    const [bottomLeft, bottomRight] = spans(rows - 0.5);
    return {
      reading: {
        payload,
        rows,
        columns,
        corners: [topLeft, topRight, bottomRight, bottomLeft]
      },
      layout: seen
    };
  };

  /** What the first reading found, for the second. */
  let sharp: Survey | null = null;
  let layout: Layout | null = null;

  const byEdges = (): Reading | null => {
    for (const lean of start && stop ? [0] : LEANS) {
      if (expired()) return null;
      sharp = survey(lean, (span, module, isStart) => {
        const edges = readEdges(image, span, 2 * module, isInverted, buffers);
        if (edges === null) return false;
        const inner = isStart
          ? MODULES * module
          : lengthOf(...span) - STOP_MODULES * module;
        const place = isStart
          ? { from: inner, to: inner + MODULES * module }
          : { from: inner - MODULES * module, to: inner };
        return edgeReader(edges, spread, match)(place, isStart, 0);
      });
      if (sharp !== null) break;
    }
    if (sharp === null) return null;
    const findings = readRows(sharp, null, null);
    layout = findings?.layout ?? null;
    return findings?.reading ?? null;
  };

  /** A line and those to either side of it, for as far as they are likely to be in the same row. */
  const beside = ([from, to]: Span): Span[] => {
    const length = lengthOf(from, to);
    const x = -(to.y - from.y) / length;
    const y = (to.x - from.x) / length;
    const most = Math.min(2, Math.round(0.8 * known.module));
    return Array.from({ length: 2 * most + 1 }, (_, i) => {
      const by = 0.75 * (i - most);
      return [
        { x: from.x + x * by, y: from.y + y * by },
        { x: to.x + x * by, y: to.y + y * by }
      ];
    });
  };

  const byLooks = (): Reading | null => {
    const looksOf = { start: guardLooks(true), stop: guardLooks(false) };
    let soft: Survey | null = null;
    let looks: Float32Array | null = null;
    for (const lean of start && stop ? [0] : LEANS) {
      if (expired()) return null;
      const scores = new Float64Array(looksOf.start.looks.length);
      const inners: Array<number | null> = [];
      // Once along the patterns at the sides, to see how blurred they are and where on each line they end.
      survey(lean, (span, module, isStart) => {
        const length = lengthOf(...span);
        readStrip(image, beside(span), length, 2 * module, isInverted, strip);
        const from = isStart ? 0 : length - STOP_MODULES * module;
        const off = locateGuard(
          strip,
          from,
          module,
          isStart ? looksOf.start : looksOf.stop,
          scores
        );
        inners.push(
          off === null
            ? null
            : from + (off + (isStart ? MODULES : -MODULES)) * module
        );
        return false;
      });
      const best = Math.max(...scores);
      if (best <= 0) continue;
      const blur: Blur = looksOf.start.looks[scores.indexOf(best)][0];
      const blurred = blurPatterns(blur);
      looks ??= blurred;
      // And once more for the codewords next to them.
      let next = 0;
      soft = survey(lean, (span, module) => {
        const from = inners[next++];
        if (from === null) return false;
        const length = lengthOf(...span);
        readStrip(image, beside(span), length, 2 * module, isInverted, strip);
        const place = { from, to: from + MODULES * module };
        return matchSoft(strip, place, blurred, -1, match);
      });
      if (soft !== null) {
        looks = blurred;
        break;
      }
    }
    if (looks === null) return null;
    if (sharp !== null) {
      const findings = readRows(sharp, looks, layout);
      if (findings?.reading) return findings.reading;
    }
    if (soft === null || expired()) return null;
    return readRows(soft, looks, null)?.reading ?? null;
  };

  return { byEdges, byLooks };
};
