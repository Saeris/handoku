/**
 * Finding the patterns that every row of a symbol starts and ends with.
 *
 * They are the same from the first row to the last, so together they are a set of long straight lines down each side of the symbol. A line of pixels that crosses them at whatever angle finds the same widths, all stretched alike. So looking along rows and columns of pixels is enough for a symbol that is turned any way, as long as it is as tall as the pattern is wide.
 */

import type { GrayImage, Point } from "../types.js";
import { createEdges, findEdges, type Edges } from "./edges.js";
import { MODULES } from "./patterns.js";
import { GUARD_LOOKS, createStrip, guardAt, type Strip } from "./soft.js";

/** One side of a symbol. */
export interface Guard {
  /** Whether it is the pattern that rows start with, and not the one they end with. */
  readonly isStart: boolean;
  /** Whether the symbol is light on dark. */
  readonly isInverted: boolean;
  /** The edge of the symbol, by the two ends of it that were seen, the end of its first row first unless it is mirrored. */
  readonly outer: readonly [Point, Point];
  /** The other side of the pattern at the same places, where the codewords begin. */
  readonly inner: readonly [Point, Point];
  /** The size of a module, in pixels, across the bars. */
  readonly module: number;
  /** How much wider bars are than they should be, in modules, and spaces narrower. */
  readonly spread: number;
  /** How many lines of pixels it was seen on. */
  readonly sights: number;
  /** The share that is of the lines it crosses. */
  readonly coverage: number;
}

/** What blur does to an edge between a wide element and a narrow one, in modules: the narrow one does not reach its own grey, so halfway to it is further into the wide one. This is for blur of half to three quarters of a module. */
const BLUR = 0.35;

/** How much narrower the modules at one end of a pattern look than those in its middle, and how much wider those at the other, as a share. Round a bottle the ones near the edge of sight are seen more and more from the side. */
const SKEW = 0.13;

/** Where bars start and where they end, in modules from the first, which is the wide one. In both patterns the last start is 17 modules on: in the first it is that of the codeword that follows. */
interface Pattern {
  readonly isStart: boolean;
  readonly starts: readonly number[];
  readonly ends: readonly number[];
}

const patternsWith = (blur: number, skew: number): readonly Pattern[] => {
  const seen = (module: number): number =>
    module + (skew * module * (module - MODULES)) / MODULES;
  return [
    {
      isStart: true,
      starts: [0, 9, 11, 13, 17].map(seen),
      ends: [8 - blur, 10, 12, 14 + blur].map(seen)
    },
    {
      isStart: false,
      starts: [0, 8, 12 - blur, 14, 17 - blur / 2].map(seen),
      ends: [7 - blur, 9 + blur, 13, 15 + blur / 2, 18 + blur].map(seen)
    }
  ];
};

/** Each as it is, as it looks when blurred, and as it looks round a bottle, to be tried in turn. */
const PATTERNS = /* @__PURE__ */ [
  [0, 0],
  [BLUR, 0],
  [0, SKEW],
  [0, -SKEW]
].map(([blur, skew]) => patternsWith(blur, skew));

/** How far, in modules, an edge may be from where it belongs. */
const MAX_OFF = 0.45;
/** How much wider or narrower than they should be bars may be. */
const MAX_SPREAD = 0.95;

/** A pattern seen on one line of pixels. */
interface Sight {
  readonly line: number;
  /** Its outer and inner edge, along the line. */
  readonly outer: number;
  readonly inner: number;
  /** The size of a module along the line. */
  readonly module: number;
  readonly spread: number;
}

/** The same pattern on one line after another. */
interface Trail {
  /** Which pattern it is, which way it runs, and whether it is light on dark. */
  readonly kind: number;
  readonly sights: Sight[];
  /** The last of those. */
  last: Sight;
}

/** Whether the edges from `first` on are one of the patterns, read in the direction of `step`. */
const matchAt = (
  { at }: Edges,
  first: number,
  step: 1 | -1,
  { isStart, starts, ends }: Pattern,
  line: number
): Sight | null => {
  const zero = at[first];
  const place = (edge: number): number =>
    (at[first + step * edge] - zero) * step;
  const wide = place(1);
  const module = place(8) / starts[4];
  const spread = wide / module - ends[0];
  if (Math.abs(spread) > MAX_SPREAD) return null;
  for (let i = 1; i < 4; i++) {
    if (Math.abs(place(2 * i) / module - starts[i]) > MAX_OFF) return null;
  }
  for (let i = 1; i < ends.length; i++) {
    const width = (place(2 * i + 1) - wide) / module;
    if (Math.abs(width - (ends[i] - ends[0])) > MAX_OFF) return null;
  }
  const far = at[first + step * (isStart ? 8 : 9)];
  return {
    line,
    outer: isStart ? zero : far,
    inner: isStart ? far : zero,
    module,
    spread
  };
};

/** The same for one of the patterns in any of the ways that it can look. */
const matchAny = (
  edges: Edges,
  first: number,
  step: 1 | -1,
  which: 0 | 1,
  line: number
): Sight | null => {
  const { at } = edges;
  const wide = Math.abs(at[first + step] - at[first]);
  const rest = Math.abs(at[first + step * 8] - at[first]) - wide;
  // Quick, because it is asked at every edge there is.
  if (wide < rest * (which === 0 ? 0.55 : 0.4) || wide > rest * 1.5) {
    return null;
  }
  for (const looks of PATTERNS) {
    const sight = matchAt(edges, first, step, looks[which], line);
    if (sight !== null) return sight;
  }
  return null;
};

/** The least pixels to a wide bar to go by what a side looks like, below which anything looks like anything. */
const MIN_WIDE = 9;

/** The same by what it looks like as a whole, for one whose narrow bars have run into each other. Only the wide bar has to have edges. */
const lookAt = (
  strip: Strip,
  { at }: Edges,
  first: number,
  step: 1 | -1,
  which: 0 | 1,
  line: number,
  isInverted: boolean
): Sight | null => {
  const wide = at[first + step] - at[first];
  if (Math.abs(wide) < MIN_WIDE) return null;
  const looks = GUARD_LOOKS[which];
  const module = guardAt(strip, at[first], wide, looks, isInverted);
  if (module === 0) return null;
  const { isStart } = looks;
  const middle = at[first] + wide / 2;
  const near = middle - (isStart ? 4 : 3.5) * module;
  const far = near + (MODULES + (isStart ? 0 : 1)) * module;
  return {
    line,
    outer: isStart ? near : far,
    inner: isStart ? far : near,
    module: Math.abs(module),
    spread: 0
  };
};

/** Where an edge is on a line of pixels. */
type EdgeLine = (line: number) => number;

/** The line that is nearest to where an edge was seen, by least squares. */
const lineThrough = (
  sights: readonly Sight[],
  edge: "outer" | "inner"
): EdgeLine => {
  const from = sights[0].line;
  let n = 0;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  for (const sight of sights) {
    const x = sight.line - from;
    const y = sight[edge];
    n++;
    sx += x;
    sy += y;
    sxx += x * x;
    sxy += x * y;
  }
  const spread = n * sxx - sx * sx;
  const slope = spread === 0 ? 0 : (n * sxy - sx * sy) / spread;
  const level = (sy - slope * sx) / n - slope * from;
  return (line) => level + slope * line;
};

/** The same, leaving out what is far from it. */
const fitEdge = (
  sights: readonly Sight[],
  edge: "outer" | "inner"
): EdgeLine => {
  let fit = lineThrough(sights, edge);
  let count = sights.length;
  for (let round = 0; round < 2; round++) {
    const place = fit;
    const kept = sights.filter(
      (sight) =>
        Math.abs(sight[edge] - place(sight.line)) <
        Math.max(1, 0.6 * sight.module)
    );
    if (kept.length < 3 || kept.length === count) break;
    fit = lineThrough(kept, edge);
    count = kept.length;
  }
  return fit;
};

/** How many lines of pixels a pattern has to be seen on. */
const MIN_SIGHTS = 3;

const median = (values: readonly number[]): number =>
  values.toSorted((a, b) => a - b)[values.length >> 1];

/** Turn a trail into a side of a symbol. */
const guardOf = (
  { kind, sights, last: end }: Trail,
  isDown: boolean,
  step: number
): Guard => {
  const isForward = (kind & 1) === 0;
  const isStart = (kind & 2) === 0;
  const outer = fitEdge(sights, `outer`);
  const inner = fitEdge(sights, `inner`);
  const point = (line: number, along: number): Point =>
    isDown ? { x: line + 0.5, y: along } : { x: along, y: line + 0.5 };
  // The pattern goes on until halfway to the next line of pixels that was looked at.
  const ends = [sights[0].line - step / 2, end.line + step / 2];
  // Along rows of pixels, a symbol that is the right way up has its first row at the first line. Reading the other way turns that round, and so does looking down columns.
  if (isForward === isDown) ends.reverse();
  const [first, last] = ends;
  const outerEnds = [
    point(first, outer(first)),
    point(last, outer(last))
  ] as const;
  const innerEnds = [
    point(first, inner(first)),
    point(last, inner(last))
  ] as const;
  const [a, b] = outerEnds;
  const along = (b.x - a.x) / (b.y - a.y);
  // The bars lean, so a line of pixels crosses them at an angle and they seem wider than they are.
  const lean = isDown ? 1 / along : along;
  const slant = Math.abs(last - first) < 1e-6 ? 1 : 1 / Math.hypot(1, lean);
  return {
    isStart,
    isInverted: (kind & 4) !== 0,
    outer: outerEnds,
    inner: innerEnds,
    module: median(sights.map(({ module }) => module)) * slant,
    spread: median(sights.map(({ spread }) => spread)),
    sights: sights.length,
    coverage: (sights.length * step) / (end.line - sights[0].line + step)
  };
};

/** What to take for a bar. */
export interface Search {
  /** The least difference in grey between a bar and a space. Less than that is taken for grain. */
  readonly swing: number;
  /** How many lines of pixels to average, side by side, which takes out grain and not bars unless they lean a lot. */
  readonly thickness: number;
  /** Whether to go by what the patterns look like when their narrow bars have run into each other, and not by where bars start and end. */
  readonly isBlurred?: boolean;
}

/** Trails to look through for pieces of the same pattern. More than that is not what a symbol leaves. */
const MAX_TRAILS = 64;

/** Put together the trails that are one pattern with a gap in it, where something covers it. The pieces are returned as well, because two symbols of which one is printed right below the other look the same. */
const joinTrails = (trails: readonly Trail[]): Trail[] => {
  const joined: Trail[] = [];
  const pieces = new Set<Trail>();
  // The outer edge of each of those.
  const edges: EdgeLine[] = [];
  const longest = trails
    .filter(({ sights }) => sights.length >= MIN_SIGHTS)
    .toSorted((a, b) => b.sights.length - a.sights.length)
    .slice(0, MAX_TRAILS);
  for (const trail of longest) {
    const { kind, sights, last } = trail;
    const middle = sights[sights.length >> 1];
    const same = joined.findIndex((other, i) => {
      if (other.kind !== kind) return false;
      const near = other.sights[other.sights.length >> 1];
      if (Math.abs(near.module / middle.module - 1) > 0.2) return false;
      // The line through the longer one has to pass through this one.
      return (
        Math.abs(edges[i](middle.line) - middle.outer) < 1.5 * middle.module
      );
    });
    if (same < 0) {
      joined.push(trail);
      edges.push(fitEdge(sights, `outer`));
    } else {
      const before = joined[same];
      const all = [...before.sights, ...sights];
      all.sort((a, b) => a.line - b.line);
      if (longest.includes(before)) pieces.add(before);
      pieces.add(trail);
      joined[same] = { kind, sights: all, last: all.at(-1) ?? last };
      edges[same] = fitEdge(all, `outer`);
    }
  }
  return [...joined, ...pieces];
};

/** How many edges and trails to go through before the clock is looked at again, on a line that has more. No photograph comes near it. An image that is one line of a million pixels does, and there every pattern would be compared with every trail. */
const MAX_COMPARED = 50_000;

/** Look along every so many rows of an image, or down its columns. */
const search = (
  { data, width, height }: GrayImage,
  isDown: boolean,
  { swing, thickness, isBlurred = false }: Search,
  expired: () => boolean
): Guard[] | null => {
  const lines = isDown ? width : height;
  const length = isDown ? height : width;
  const step = Math.max(1, Math.round(Math.min(width, height) / 500));
  const edges = createEdges(length);
  const [along, across] = isDown ? [width, 1] : [1, width];
  const average = new Float32Array(thickness > 1 ? length : 0);
  const strip = createStrip(isBlurred ? length : 0);
  strip.length = length;
  const open: Trail[] = [];
  const done: Trail[] = [];

  for (let line = step >> 1; line < lines; line += step) {
    if (expired()) return null;
    if (thickness > 1) {
      const first = Math.max(0, line - (thickness >> 1));
      const last = Math.min(lines, first + thickness);
      average.fill(0);
      for (let i = first; i < last; i++) {
        for (let j = 0, pixel = i * across; j < length; j++, pixel += along) {
          average[j] += data[pixel];
        }
      }
      for (let j = 0; j < length; j++) average[j] /= last - first;
      findEdges(average, 0, 1, length, swing, edges);
      if (isBlurred) {
        for (let j = 0; j < length; j++) {
          strip.totals[j + 1] = strip.totals[j] - average[j];
        }
      }
    } else {
      findEdges(data, line * across, along, length, swing, edges);
    }
    const { count, isFirstDark } = edges;
    // What this line adds is seen on it already, so nothing else on it goes there.
    const earlier = open.length;
    let compared = 0;
    for (let edge = 0; edge < count; edge++) {
      if (++compared > MAX_COMPARED) {
        if (expired()) return null;
        compared = 0;
      }
      const isFall = (edge % 2 === 0) === isFirstDark;
      for (const step_ of [1, -1] as const) {
        const left = step_ > 0 ? count - 1 - edge : edge;
        for (const which of [0, 1] as const) {
          if (left < (isBlurred ? 1 : 8 + which)) continue;
          // Backwards, what starts a bar is where it was left.
          const isInverted = isFall !== step_ > 0;
          const sight = isBlurred
            ? lookAt(strip, edges, edge, step_, which, line, isInverted)
            : matchAny(edges, edge, step_, which, line);
          if (sight === null) continue;
          const kind = (step_ > 0 ? 0 : 1) + 2 * which + (isInverted ? 4 : 0);
          let best: Trail | undefined;
          let nearest = Infinity;
          compared += earlier;
          for (let i = 0; i < earlier; i++) {
            const trail = open[i];
            if (trail.kind !== kind) continue;
            const { last } = trail;
            const gap = line - last.line;
            const off = Math.abs(sight.outer - last.outer);
            if (
              gap === 0 ||
              off > 0.8 * sight.module + 1.2 * gap ||
              off >= nearest ||
              Math.abs(sight.module - last.module) > 0.3 * last.module
            ) {
              continue;
            }
            best = trail;
            nearest = off;
          }
          if (best === undefined) {
            open.push({ kind, sights: [sight], last: sight });
          } else {
            best.sights.push(sight);
            best.last = sight;
          }
        }
      }
    }
    // Damage to the pattern can hide it for a while.
    for (let i = open.length - 1; i >= 0; i--) {
      const { line: before, module } = open[i].last;
      if (line - before > Math.max(4 * step, 6 * module)) {
        done.push(...open.splice(i, 1));
      }
    }
  }
  return joinTrails([...done, ...open]).map((trail) =>
    guardOf(trail, isDown, step)
  );
};

/** Find the sides of all symbols in an image, or `null` if time ran out. */
export const findGuards = (
  image: GrayImage,
  by: Search,
  expired: () => boolean
): Guard[] | null => {
  const across = search(image, false, by, expired);
  const down = across && search(image, true, by, expired);
  return down && [...across, ...down];
};
