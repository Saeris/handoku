/**
 * Finding the row address patterns that a symbol has down each side of it, and down its middle if it has three columns or four.
 *
 * There is no pattern that is the same from the first row to the last, as there is in PDF417. Three bars of ten modules are all that there is, and nearly any three bars make one of the patterns. What gives them away is that they count: a line of pixels that sees one is followed by lines that see the same again, and then the one after it, and so on down the symbol. Next to them, as far as a codeword is wide, eight bars and spaces end as well.
 *
 * From one row to the next a single edge moves by one module. So a line that crosses from one row to another within a pattern still sees one of the two. Rows are as low as two modules, so no line may lean by much more than one part in five from how the rows run. That is why lines are followed in eight directions, and not only along the rows and columns of pixels.
 */

import { createEdges, findEdges, type Edges } from "../pdf417/edges.js";
import { ELEMENTS, MODULES } from "../pdf417/patterns.js";
import type { GrayImage, Point } from "../types.js";
import {
  ADDRESSES,
  ADDRESS_ELEMENTS,
  ADDRESS_MODULES,
  ADDRESS_PATTERNS,
  type Role
} from "./sizes.js";

/** Lines to follow, by how far they fall for every pixel along the axis that they run closest to. `isDown` is for those that run closest to the columns of pixels. */
export interface Direction {
  readonly isDown: boolean;
  readonly slope: number;
}

/** What to take for a bar. */
export interface Search {
  readonly directions: readonly Direction[];
  /** The least difference in grey between a bar and a space. Less than that is taken for grain. */
  readonly swing: number;
  /** How many lines to average, side by side. */
  readonly thickness: number;
  /** How far the distances in a pattern may be from whole modules, squared and summed over all five. The more, the more of what is no pattern is taken for one, up to most of it at 0.45. */
  readonly strayed: number;
}

/** What a position on a line goes by along the lines beside it, by least squares. */
type Line = (line: number) => number;

/** The patterns down one side of a symbol, or down its middle. */
export interface Side {
  readonly role: Role;
  /** Whether the symbol is light on dark. */
  readonly isInverted: boolean;
  /** Lines of pixels that it was seen on, the first and the last. */
  readonly lines: readonly [first: number, last: number];
  /** The point of the image where a line meets the start of the pattern, and its end. */
  readonly startAt: (line: number) => Point;
  readonly endAt: (line: number) => Point;
  /** Which pattern a line sees, from any number on that is the first of them modulo 52. Halves are between two rows. */
  readonly addressAt: Line;
  /** The patterns that were seen, counted the same way. */
  readonly seen: readonly number[];
  /** The size of a module, in pixels. */
  readonly module: number;
  /** How much wider bars are than they should be, in modules, and spaces narrower. */
  readonly spread: number;
}

/** A pattern seen on one line. */
interface Sight {
  readonly line: number;
  /** Where it starts and ends, along the line. The end is where the next bar starts, on the far side from the start. */
  readonly start: number;
  readonly end: number;
  /** Which pattern it is. In a trail they are counted on past the last. */
  readonly address: number;
  readonly spread: number;
}

/** The shortest way from one pattern to another, counting round. */
export const stepsBetween = (from: number, to: number): number => {
  const steps = (((to - from) % ADDRESSES) + ADDRESSES) % ADDRESSES;
  return steps > ADDRESSES / 2 ? steps - ADDRESSES : steps;
};

/** The least and the most that a row may be high, in modules. Two is the least that is allowed. */
const ROW_HEIGHT = [1.1, 24] as const;
/** For how many modules a side that was seen on a few lines may be hidden, by a scratch or a spot. */
const MOST_HIDDEN = 9;
/** How far a pattern may be from where it was last seen, in modules, and how much farther for each line in between. */
const NEAR = { modules: 0.8, lean: 0.9 } as const;
/** Pixels along a line to one group of trails, and the most groups there are, however long a line is. */
const CELL = 16;
const MOST_CELLS = 500;

/** The same side on one line after another. */
interface Trail {
  readonly sights: Sight[];
  last: Sight;
}

/** Trails that go on, by where they were last seen along a line. */
class Trails {
  readonly all: Trail[] = [];
  readonly #cell: number;
  readonly #cells: Trail[][];

  constructor(length: number) {
    this.#cell = Math.max(CELL, length / MOST_CELLS);
    this.#cells = Array.from(
      { length: Math.ceil(length / this.#cell) + 1 },
      () => []
    );
  }

  #cellAt(start: number): Trail[] {
    return this.#cells[Math.trunc(start / this.#cell)];
  }

  add(trail: Trail): void {
    this.all.push(trail);
    this.#cellAt(trail.last.start).push(trail);
  }

  #take(trail: Trail): void {
    const cell = this.#cellAt(trail.last.start);
    cell.splice(cell.indexOf(trail), 1);
  }

  moveOn(trail: Trail, sight: Sight): void {
    this.#take(trail);
    trail.sights.push(sight);
    trail.last = sight;
    this.#cellAt(sight.start).push(trail);
  }

  /** Remove the one at this place in `all`. */
  removeAt(i: number): Trail {
    const trail = this.all[i];
    this.#take(trail);
    // What comes last takes its place.
    const last = this.all.pop();
    if (last !== undefined && last !== trail) this.all[i] = last;
    return trail;
  }

  /** The nearest one that a pattern can go on from, or `undefined` if there is none. */
  nearest({ line, start, end, address }: Sight): Trail | undefined {
    const module = Math.abs(end - start) / ADDRESS_MODULES;
    const reach = (NEAR.modules + NEAR.lean * MOST_HIDDEN) * module;
    const from = Math.max(0, Math.trunc((start - reach) / this.#cell));
    const to = Math.min(
      this.#cells.length - 1,
      Math.trunc((start + reach) / this.#cell)
    );
    let best: Trail | undefined;
    let nearest = Infinity;
    for (let cell = from; cell <= to; cell++) {
      for (const trail of this.#cells[cell]) {
        const { last } = trail;
        const gap = line - last.line;
        const off = Math.abs(start - last.start);
        if (
          gap === 0 ||
          off >= nearest ||
          off > NEAR.modules * module + NEAR.lean * gap
        ) {
          continue;
        }
        const before = Math.abs(last.end - last.start) / ADDRESS_MODULES;
        const steps = Math.abs(stepsBetween(last.address, address));
        if (
          Math.abs(before - module) > 0.2 * module ||
          steps > 1 + gap / (ROW_HEIGHT[0] * module)
        ) {
          continue;
        }
        best = trail;
        nearest = off;
      }
    }
    return best;
  }
}

/** How wide two elements can be together, at the least, and in how many ways. */
const LEAST_PAIR = 2;
const PAIR_WIDTHS = 6;

/** What tells a pattern from the others: how far it is from the start of each of its elements to the start of the next but one. That is the same however much ink has spread, and different for all 104 of them. */
const keyOf = (pairs: ArrayLike<number>): number => {
  let key = 0;
  for (let i = 0; i < ADDRESS_ELEMENTS - 1; i++) {
    key = key * PAIR_WIDTHS + pairs[i] - LEAST_PAIR;
  }
  return key;
};

interface Known {
  readonly isMiddle: boolean;
  readonly address: number;
  /** How wide its bars are together. */
  readonly dark: number;
}

const widthsOf = (modules: readonly number[]): number[] => {
  const widths: number[] = [];
  for (const [i, module] of modules.entries()) {
    if (i > 0 && module === modules[i - 1]) widths[widths.length - 1]++;
    else widths.push(1);
  }
  return widths;
};

let known: ReadonlyArray<Known | undefined> | undefined;

/** The patterns by their key. */
const knownPatterns = (): ReadonlyArray<Known | undefined> => {
  if (known !== undefined) return known;
  const table = Array.from(
    { length: PAIR_WIDTHS ** (ADDRESS_ELEMENTS - 1) },
    (): Known | undefined => undefined
  );
  for (const kind of [`side`, `middle`] as const) {
    for (const [address, modules] of ADDRESS_PATTERNS[kind].entries()) {
      const widths = widthsOf(modules);
      table[keyOf(widths.slice(1).map((width, i) => width + widths[i]))] = {
        isMiddle: kind === `middle`,
        address,
        dark: modules.reduce((sum, module) => sum + module, 0)
      };
    }
  }
  known = table;
  return table;
};

/** How much wider or narrower than its share the codeword next to a pattern may be. */
const MAX_STRETCH = 0.28;
const pairs = new Uint8Array(ADDRESS_ELEMENTS - 1);

/** What was seen from an edge on, reused because it is asked at every edge there is. */
const seen = { address: 0, role: 0, end: 0, spread: 0 };
const ROLES: readonly Role[] = [`left`, `middle`, `right`];

/** Whether the edges from `first` on are an address pattern with what belongs next to it, going in the direction of `step`. */
const matchAt = (
  { at, count }: Edges,
  first: number,
  step: 1 | -1,
  strayed: number,
  table: ReadonlyArray<Known | undefined>
): boolean => {
  const zero = at[first];
  const end = at[first + step * ADDRESS_ELEMENTS];
  const module = ((end - zero) * step) / ADDRESS_MODULES;
  let cost = 0;
  for (let i = 0; i < pairs.length; i++) {
    const pair =
      ((at[first + step * (i + 2)] - at[first + step * i]) * step) / module;
    const whole = Math.round(pair);
    if (whole < LEAST_PAIR || whole >= LEAST_PAIR + PAIR_WIDTHS) return false;
    cost += (pair - whole) ** 2;
    pairs[i] = whole;
  }
  if (cost > strayed) return false;
  const found = table[keyOf(pairs)];
  if (found === undefined) return false;

  const has = (edge: number): boolean => edge >= 0 && edge < count;
  const isCodeword = (from: number, to: number): boolean =>
    has(from) &&
    has(to) &&
    Math.abs(((at[to] - at[from]) * step) / module / MODULES - 1) <=
      MAX_STRETCH;
  const before = isCodeword(first - step * ELEMENTS, first);
  const last = first + step * ADDRESS_ELEMENTS;
  const after = isCodeword(last, last + step * ELEMENTS);
  if (found.isMiddle) {
    if (!before && !after) return false;
    seen.role = 1;
  } else if (after && has(first - step)) {
    seen.role = 0;
  } else if (before && has(last + 2 * step)) {
    // The bar that a symbol ends with has two edges more.
    seen.role = 2;
  } else {
    return false;
  }
  let dark = 0;
  for (let i = 0; i < ADDRESS_ELEMENTS; i += 2) {
    dark += (at[first + step * (i + 1)] - at[first + step * i]) * step;
  }
  seen.address = found.address;
  seen.end = end;
  seen.spread = (dark / module - found.dark) / (ADDRESS_ELEMENTS / 2);
  return true;
};

/** Lines that a pattern has to be seen on, and how many different ones there have to be. The lowest symbol has four rows. */
const MIN_SIGHTS = 3;
const MIN_ADDRESSES = 3;
/** How far off, in rows, a sight may be from the line through the others. */
const MAX_OFF = 0.85;
/** Sights that are paired up to look for that line. */
const PAIRED = 24;

/** The straight line nearest to some points, or `null` if they are all at one place. */
const lineThrough = (
  points: ReadonlyArray<readonly [at: number, value: number]>
): Line | null => {
  let at = 0;
  let value = 0;
  for (const [x, y] of points) {
    at += x / points.length;
    value += y / points.length;
  }
  let across = 0;
  let along = 0;
  for (const [x, y] of points) {
    across += (x - at) ** 2;
    along += (x - at) * (y - value);
  }
  if (across === 0) return null;
  return (x) => value + (along / across) * (x - at);
};

const median = (values: readonly number[]): number =>
  values.toSorted((a, b) => a - b)[values.length >> 1];

/** The sights of a trail that count on evenly, or `null` if too few of them do. */
const countingIn = (sights: readonly Sight[]): readonly Sight[] | null => {
  if (sights.length < MIN_SIGHTS) return null;
  const step = Math.max(1, Math.ceil(sights.length / PAIRED));
  const some = sights.filter((_, i) => i % step === 0);
  let kept: readonly Sight[] = [];
  for (const [i, one] of some.entries()) {
    for (const other of some.slice(i + 1)) {
      if (other.address === one.address || other.line === one.line) continue;
      const rise = (other.address - one.address) / (other.line - one.line);
      const near = sights.filter(({ line, address }) => {
        const off = address - one.address - rise * (line - one.line);
        return Math.abs(off) < MAX_OFF;
      });
      if (near.length > kept.length) kept = near;
    }
  }
  return kept.length >= MIN_SIGHTS ? kept : null;
};

/** Turn a trail into a side of a symbol, or return `null` if it does not count as one does. */
const sideOf = (
  { sights }: Trail,
  role: Role,
  isInverted: boolean,
  { isDown, slope }: Direction
): Side | null => {
  const kept = countingIn(sights);
  if (kept === null) return null;
  const addresses = new Set(kept.map(({ address }) => address));
  if (addresses.size < MIN_ADDRESSES) return null;
  const first = kept[0].line;
  const last = (kept.at(-1) ?? kept[0]).line;
  const [address, start, end] = ([`address`, `start`, `end`] as const).map(
    (value) => lineThrough(kept.map((sight) => [sight.line, sight[value]]))
  );
  if (address === null || start === null || end === null) return null;
  // The lines lean, and so are nearer together than they are along the edge of the image.
  const lean = Math.hypot(1, slope);
  const module =
    (median(kept.map((sight) => Math.abs(sight.end - sight.start))) * lean) /
    ADDRESS_MODULES;
  const rows = Math.abs(address(last) - address(first));
  const height = (last - first) / lean / module / rows;
  if (!(height > ROW_HEIGHT[0] && height < ROW_HEIGHT[1])) return null;
  const pointOn = (line: number, along: number): Point => {
    const across = line + slope * along + 0.5;
    return isDown ? { x: across, y: along } : { x: along, y: across };
  };
  return {
    role,
    isInverted,
    lines: [first, last],
    startAt: (line) => pointOn(line, start(line)),
    endAt: (line) => pointOn(line, end(line)),
    addressAt: address,
    seen: kept.map((sight) => sight.address),
    module,
    spread: median(kept.map((sight) => sight.spread))
  };
};

/** The most patterns to follow at once for each kind of side. On a line of a million pixels there would be tens of thousands, and those in one group are all compared with each that comes. */
const MAX_OPEN = 160;
/** How many edges and trails to go through before the clock is looked at again, on a line that has more. */
const MAX_COMPARED = 5000;
/** How many lines apart to look: so many of them to the shorter side of an image. */
const LINES = 640;

/** The part of a line that is in an image, for it and those to either side of it. */
const partInside = (
  { width, height }: GrayImage,
  { isDown, slope }: Direction,
  line: number,
  thickness: number
): readonly [from: number, to: number] => {
  const [size, across] = isDown ? [height, width] : [width, height];
  const beside = (thickness - 1) / 2;
  // Where the last of them comes into the image and where the first leaves it.
  const ends = [
    (Math.sign(slope) * beside - line) / slope,
    (across - 1.001 - Math.sign(slope) * beside - line) / slope
  ];
  return [
    Math.max(0, Math.ceil(Math.min(...ends))),
    Math.min(size - 1, Math.floor(Math.max(...ends)))
  ];
};

/** Read the grey values along a line that leans, between two rows of pixels by how near they are, and average it with those beside it. Returns where in the line they start. */
const readLeaning = (
  image: GrayImage,
  { isDown, slope: exact }: Direction,
  line: number,
  thickness: number,
  values: Float32Array
): readonly [from: number, length: number] => {
  const { data, width } = image;
  const slope = exact || 1e-9;
  const [from, to] = partInside(image, { isDown, slope }, line, thickness);
  const length = Math.max(0, to - from + 1);
  const [ahead, sideways] = isDown ? [width, 1] : [1, width];
  values.fill(0, 0, length);
  for (let i = 0; i < thickness; i++) {
    const start = line + i - (thickness - 1) / 2 + slope * from;
    for (let j = 0; j < length; j++) {
      const at = start + slope * j;
      const row = Math.trunc(at);
      const pixel = row * sideways + (from + j) * ahead;
      const near = data[pixel];
      values[j] +=
        (near + (data[pixel + sideways] - near) * (at - row)) / thickness;
    }
  }
  return [from, length];
};

/** Follow the lines of one direction across an image. */
const searchAlong = (
  image: GrayImage,
  direction: Direction,
  { swing, thickness, strayed }: Search,
  isWanted: (isInverted: boolean) => boolean,
  expired: () => boolean
): Side[] | null => {
  const { data, width, height } = image;
  const { isDown, slope } = direction;
  const [length, lines] = isDown ? [height, width] : [width, height];
  // In an image a few pixels high there are as many lines down it as it is long, and as many that lean, and all are too short to hold a codeword.
  if (length < MODULES || lines < MODULES * Math.abs(slope)) return [];
  const step = Math.max(1, Math.trunc(Math.min(width, height) / LINES));
  const table = knownPatterns();
  const edges = createEdges(length);
  const values = new Float32Array(length);
  /** By role, then by which way the symbol runs, and then by whether it is light on dark. */
  const open = Array.from({ length: 12 }, () => new Trails(length));
  const found: Side[] = [];
  const close = (kind: number, trail: Trail): void => {
    const side = sideOf(trail, ROLES[kind >> 2], (kind & 1) !== 0, direction);
    if (side !== null) found.push(side);
  };

  const [first, last] = [
    Math.min(0, -slope * (length - 1)),
    lines - 1 + Math.max(0, -slope * (length - 1))
  ];
  for (let line = Math.trunc(first) + (step >> 1); line <= last; line += step) {
    if (expired()) return null;
    let from = 0;
    let read: number;
    if (slope === 0 && thickness === 1) {
      const [along, across] = isDown ? [width, 1] : [1, width];
      findEdges(data, line * across, along, length, swing, edges);
    } else {
      [from, read] = readLeaning(image, direction, line, thickness, values);
      if (read < MODULES) continue;
      findEdges(values, 0, 1, read, swing, edges);
    }
    const { count, isFirstDark, at } = edges;
    let compared = 0;
    for (let edge = 0; edge < count; edge++) {
      if (++compared > MAX_COMPARED) {
        if (expired()) return null;
        compared = 0;
      }
      const isFall = (edge % 2 === 0) === isFirstDark;
      for (const way of [1, -1] as const) {
        const left = way > 0 ? count - 1 - edge : edge;
        // Backwards, what starts a bar is where it was left.
        const isInverted = isFall !== way > 0;
        if (left < ADDRESS_ELEMENTS + 1 || !isWanted(isInverted)) continue;
        if (!matchAt(edges, edge, way, strayed, table)) continue;
        const kind = seen.role * 4 + (way > 0 ? 0 : 2) + (isInverted ? 1 : 0);
        const trails = open[kind];
        const { address, spread } = seen;
        const start = at[edge] + from;
        const sight = { line, start, end: seen.end + from, address, spread };
        compared += 20;
        const trail = trails.nearest(sight);
        if (trail !== undefined) {
          const { address: before } = trail.last;
          trails.moveOn(trail, {
            ...sight,
            address: before + stepsBetween(before, address)
          });
        } else if (trails.all.length < MAX_OPEN) {
          trails.add({ sights: [sight], last: sight });
        }
      }
    }
    // Damage to a pattern can hide it for a while.
    for (const [kind, trails] of open.entries()) {
      for (let i = trails.all.length - 1; i >= 0; i--) {
        const { last: before, sights } = trails.all[i];
        const module = Math.abs(before.end - before.start) / ADDRESS_MODULES;
        const most = sights.length > 2 ? MOST_HIDDEN : 3;
        if (line - before.line > Math.max(3 * step, most * module)) {
          if (expired()) return null;
          close(kind, trails.removeAt(i));
        }
      }
    }
  }
  for (const [kind, trails] of open.entries()) {
    for (const trail of trails.all) {
      // A thousand may be open at the end, and each can take a tenth of a millisecond and more.
      if (expired()) return null;
      close(kind, trail);
    }
  }
  return found;
};

/** Find the sides of all symbols in an image, or `null` if time ran out. */
export const findSides = (
  image: GrayImage,
  search: Search,
  isWanted: (isInverted: boolean) => boolean,
  expired: () => boolean
): Side[] | null => {
  const found: Side[] = [];
  for (const direction of search.directions) {
    const sides = searchAlong(image, direction, search, isWanted, expired);
    if (sides === null) return null;
    found.push(...sides);
  }
  return found;
};
