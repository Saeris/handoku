import { describe, expect, it } from "vite-plus/test";
import { matchCodeword, type Match, type Place } from "../pdf417/codeword.js";
import { createEdges, type Edges } from "../pdf417/edges.js";
import { CODEWORDS } from "../pdf417/field.js";
import { followSide } from "../pdf417/ends.js";
import { FarSide } from "../pdf417/far-side.js";
import { findGuards, type Guard } from "../pdf417/finder.js";
import { ELEMENTS, MODULES, patterns } from "../pdf417/patterns.js";
import { layoutsOf, type Layout } from "../pdf417/layout.js";
import { edgeReader, openByEdges, rowOf } from "../pdf417/rows.js";
import { blurPatterns, createStrip, matchSoft } from "../pdf417/soft.js";
import {
  surveySides,
  type LineReader,
  type Sides,
  type Span
} from "../pdf417/sides.js";
import {
  indicatorOf,
  surveyOf,
  type Shape,
  type Sighting
} from "../pdf417/survey.js";
import { costOf, openSymbol, type SymbolReader } from "../pdf417/symbol.js";
import { GUESS_COST, SHAPES, placeOn } from "../shapes.js";
import type { BitMatrix, GrayImage, Point } from "../types.js";
import { Votes, decodeVotes } from "../pdf417/votes.js";
import { randoms } from "./helpers/linear.js";
import {
  encodeWithBwip,
  encodeWithEtiket,
  withRowsOf,
  writtenIn
} from "./helpers/pdf417.js";
import { cover, noise, photograph } from "./render.js";

/**
 * The limits that keep a codeword that is not there from being taken for one.
 *
 * A symbol that is whole reads the same without them, because error correction makes up for what they let through. What they save is the symbol that has nothing to spare, so each is tested by itself.
 */

const never = (): boolean => false;
const makeMatch = (): Match => ({ pattern: -1, weight: 0 });

/** Where the inner edges of a codeword are, in modules from its first bar. */
const edgesOf = (pattern: number): number[] =>
  Array.from(
    patterns().edges.subarray(
      pattern * (ELEMENTS - 1),
      (pattern + 1) * (ELEMENTS - 1)
    )
  );

/** One codeword by itself on a line, with a bar after it, starting at a place and with modules of a size. */
const codewordAt = (
  inner: readonly number[],
  start: number,
  module: number
): Edges => {
  const at = [0, ...inner, MODULES, MODULES + 2].map(
    (edge) => start + edge * module
  );
  return { count: at.length, isFirstDark: true, at: Float32Array.from(at) };
};

/** What is made of each of some codewords, one after another. */
const readAll = (all: readonly Edges[]): string[] =>
  all.map((edges) => {
    const match = makeMatch();
    const isRead = matchCodeword(edges, 0, 0, match);
    return isRead ? `${match.pattern} ${match.weight}` : `-`;
  });

describe(`telling codewords apart by their edges`, () => {
  it(`says nothing of one that is halfway between two, because either would be a guess`, () => {
    const one = edgesOf(100);
    const others = Array.from({ length: 3 * CODEWORDS }, (_, i) => i);
    const isNear = (other: number): boolean =>
      edgesOf(other).reduce((sum, edge, i) => sum + (edge - one[i]) ** 2, 0) ===
      2;
    const other = others.find((pattern) => isNear(pattern)) ?? -1;
    expect(other).toBeGreaterThanOrEqual(0);
    const towards = (share: number): number[] => {
      const far = edgesOf(other);
      return one.map((edge, i) => edge + (far[i] - edge) * share);
    };
    const match = makeMatch();
    const read = (share: number): boolean =>
      matchCodeword(codewordAt(towards(share), 0, 4), 0, 0, match);
    expect(read(0.2)).toBe(true);
    expect(match.pattern).toBe(100);
    expect(read(0.5)).toBe(false);
    expect(read(0.8)).toBe(true);
    expect(match.pattern).toBe(other);
  });

  it(`is surer of one the nearer its edges are to where they should be, because lines that read different ones cannot all be right`, () => {
    // WHY: on a page of large symbols, lines that disagree and count the same leave so many codewords wrong that it does not decode the first time.
    const match = makeMatch();
    const sureOf = (off: number): number => {
      const inner = edgesOf(100).map((edge, i) => edge + (i % 2 ? off : -off));
      expect(matchCodeword(codewordAt(inner, 0, 4), 0, 0, match)).toBe(true);
      expect(match.pattern).toBe(100);
      return match.weight;
    };
    const [sure, less, least] = [0, 0.1, 0.2].map(sureOf);
    expect(sure).toBe(1);
    expect(less).toBeLessThan(0.95);
    expect(least).toBeLessThan(0.75);
    const votes = new Votes(1);
    votes.add(0, 7, least);
    votes.add(0, 8, sure);
    expect(votes.best(0)).toBe(8);
  });

  it(`says the same of one whatever it was shown before, because lines come in any order`, () => {
    // WHY: a codeword with a bar of no width has fewer edges than others, and what is compared with patterns must not be what an earlier one left in their place.
    const random = randoms(11);
    const shown = Array.from({ length: 4000 }, () => {
      const inner = edgesOf(Math.trunc(random() * 3 * CODEWORDS)).map(
        (edge) => edge + (random() - 0.5) * 1.4
      );
      return codewordAt(inner, 0, 4);
    });
    const forward = readAll(shown);
    expect(new Set(forward).size).toBeGreaterThan(100);
    expect(readAll(shown.toReversed()).toReversed()).toStrictEqual(forward);
  });
});

/** Pixels to a module, where a line is read. */
const MODULE = 4;

/** What is left of a codeword that is scratched: specks at its start. */
const SPECKS = [0.5, 1, 1.5, 2, 2.5, 3, 3.5];

/** A line of codewords, each so many modules from where a layout has it or, by `null`, scratched, and what is read at the places of that layout. */
const readLine = (
  offs: readonly (number | null)[],
  order: readonly number[] = offs.map((_, i) => i)
): (number | null)[] => {
  const codewords = offs.map((_, i) => 100 + 7 * i);
  const at = codewords.flatMap((pattern, i) =>
    [0, ...(offs[i] === null ? SPECKS : edgesOf(pattern))].map(
      (edge) => 200 + (MODULES * i + (offs[i] ?? 0) + edge) * MODULE
    )
  );
  const end = 200 + (MODULES * offs.length + (offs.at(-1) ?? 0)) * MODULE;
  at.push(end, end + 2 * MODULE);
  const edges = {
    count: at.length,
    isFirstDark: true,
    at: Float32Array.from(at)
  };
  const match = makeMatch();
  const read = edgeReader(edges, 0, match);
  const found: (number | null)[] = offs.map(() => null);
  for (const i of order) {
    const from = 200 + MODULES * i * MODULE;
    const place = { from, to: from + MODULES * MODULE };
    if (read(place, 0) && match.pattern === codewords[i]) {
      found[i] = match.pattern;
    }
  }
  return found;
};

/** Whether a codeword is read that starts so many modules from its place and has modules of so many pixels. */
const isReadAt = (off: number, module = MODULE): boolean => {
  const match = makeMatch();
  const from = 200 + off * MODULE;
  const edges = codewordAt(edgesOf(100), from, module);
  const place: Place = { from: 200, to: 200 + MODULES * MODULE };
  const isRead = edgeReader(edges, 0, match)(place, 0);
  if (isRead) {
    expect(match.pattern).toBe(100);
    expect(place.from).toBeCloseTo(from, 3);
  }
  return isRead;
};

const inClusterOf = (cluster: number): Match => ({
  pattern: cluster * CODEWORDS + 5,
  weight: 1
});

describe(`reading the codewords along a line of a layout`, () => {
  it(`takes one that is up to a module to either side of its place, but not one that is further, which is another`, () => {
    for (const side of [1, -1]) {
      expect(isReadAt(side * 1.1)).toBe(true);
      expect(isReadAt(side * 1.3)).toBe(false);
    }
  });

  it(`does not take one that is much wider or narrower than its place, because it is the edges of two, or of a part`, () => {
    for (const isWider of [true, false]) {
      expect(isReadAt(0, isWider ? 4.7 : 3.3)).toBe(true);
      expect(isReadAt(0, isWider ? 5 : 3)).toBe(false);
    }
  });

  it(`finds none that has strayed from its place little by little, because where one was found has no bearing on the next`, () => {
    // Each is half a module further from its place than the one before it, which is as near to that one as it should be. From the third on they are out of reach.
    const found = readLine([0, 0.5, 1, 1.5, 2, 2.5]);
    expect(found.map((value) => value !== null)).toStrictEqual([
      true,
      true,
      true,
      false,
      false,
      false
    ]);
  });

  it(`reads one all the same after any number that cannot be read, because its place does not depend on theirs`, () => {
    const found = readLine([0, null, null, null, null, null, 0, 0]);
    expect(found.map((value) => value !== null)).toStrictEqual([
      true,
      false,
      false,
      false,
      false,
      false,
      true,
      true
    ]);
  });

  it(`reads the same in any order`, () => {
    const offs = [0.4, -0.9, 1.6, 0.8, -1.1, 0];
    const forward = readLine(offs);
    expect(readLine(offs, [5, 3, 1, 0, 2, 4])).toStrictEqual(forward);
  });

  it(`leaves one unread when a speck beside its first bar is nearer to its place than the bar is, because the layout and not a search among the bars says where a codeword starts`, () => {
    const inner = edgesOf(100);
    const at = [-1.4, -1.2, 0, ...inner, MODULES, MODULES + 2].map(
      (edge) => 200 + (edge + 0.9) * MODULE
    );
    const edges = {
      count: at.length,
      isFirstDark: true,
      at: Float32Array.from(at)
    };
    const match = makeMatch();
    const place = { from: 200, to: 200 + MODULES * MODULE };
    expect(edgeReader(edges, 0, match)(place, 0)).toBe(false);
    expect(place).toStrictEqual({ from: 200, to: 200 + MODULES * MODULE });
  });

  it.each([-1, 1])(
    `finds one that starts %i modules from the end of a line, because a line that is read for the codeword next to a side alone is no longer than that codeword should be`,
    (off) => {
      const start = 200 + off * MODULE;
      const { at, count } = codewordAt(edgesOf(100), start, MODULE);
      const width = 400;
      const image: GrayImage = {
        data: new Uint8ClampedArray(width * 9).map((_, i) => {
          const x = (i % width) + 0.5;
          const edge = at.slice(0, count).filter((place) => place <= x).length;
          return edge % 2 === 1 ? 20 : 230;
        }),
        width,
        height: 9
      };
      const match = makeMatch();
      const size = 2 * width;
      const buffers = {
        profile: { length: 0, first: 0, values: new Float32Array(size) },
        edges: createEdges(size),
        strip: createStrip(size),
        match
      };
      const path = [200, 200 + MODULES * MODULE].map((x) => ({ x, y: 4.5 }));
      const line = openByEdges(image, path, false, 0, buffers);
      const place = { from: 0, to: MODULES * MODULE };
      expect(line?.read(place, 0)).toBe(true);
      expect(match.pattern).toBe(100);
      expect(place.from).toBeCloseTo(off * MODULE, 0);
    }
  );

  it(`puts one in the nearest row that uses its cluster, so that a line which strays into the next row does no harm`, () => {
    expect(rowOf(inClusterOf(1), 3.6)).toBe(4);
    expect(rowOf(inClusterOf(0), 3.6)).toBe(3);
    expect(rowOf(inClusterOf(2), 3.6)).toBe(5);
    expect(rowOf(inClusterOf(2), 3.4)).toBe(2);
  });
});

const rowsOf = ({ bits, width, height }: BitMatrix): boolean[][] =>
  Array.from({ length: height }, (_, y) =>
    Array.from({ length: width }, (__, x) => bits[y * width + x] === 1)
  );

/** The longest side of either kind in an image. */
const sideOf = (image: GrayImage, isStart: boolean): Guard | null =>
  (findGuards(image, { swing: 24, thickness: 1 }, never) ?? [])
    .filter((guard) => guard.isStart === isStart)
    .toSorted((a, b) => b.sights - a.sights)
    .at(0) ?? null;

/** Take on the symbol between the longest side of either kind. */
const openBetween = (image: GrayImage): SymbolReader | null => {
  const sides = { start: sideOf(image, true), stop: sideOf(image, false) };
  return openSymbol(image, sides, never);
};

/** Draw it seen from one side and bent a little. */
const drawAslant = (from: BitMatrix): GrayImage =>
  photograph(rowsOf(from), {
    width: 640,
    height: 260,
    corners: [
      { x: 40, y: 50 },
      { x: 600, y: 30 },
      { x: 590, y: 200 },
      { x: 50, y: 180 }
    ],
    bend: 12
  });

/** The first half of an edge. */
const halved = ([a, b]: Guard["outer"]): Guard["outer"] => [
  a,
  { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
];

describe(`laying a symbol`, () => {
  const matrix = withRowsOf(
    3,
    encodeWithBwip(`HANDOKU 7`, { eclevel: 3, columns: 4 })
  );
  const shape: Shape = { rows: matrix.height / 3, columns: 4, level: 3 };
  /** The same symbol, with other modules in every codeword but not in the patterns at its sides. */
  const random = randoms(3);
  const other: BitMatrix = {
    ...matrix,
    bits: matrix.bits.map((bit, i) => {
      const x = i % matrix.width;
      // The first bar of the first codeword and the last space before the last pattern are always there.
      return x < 18 || x >= matrix.width - 19 ? bit : Number(random() < 0.5);
    })
  };

  it.each([
    [`both sides`, true, true, false],
    [`both sides, bent`, true, true, true],
    [`the first side alone`, true, false, false],
    [`the last side alone`, false, true, false]
  ])(
    `goes by the patterns at its sides and by nothing between them, with %s`,
    (_, hasStart, hasStop, isBent) => {
      const [one, two] = [drawAslant(matrix), drawAslant(other)];
      const start = hasStart ? sideOf(one, true) : null;
      const stop = hasStop ? sideOf(one, false) : null;
      const how = { isBent, isBlurred: false };
      const lay = (image: GrayImage): Layout[] => [
        ...layoutsOf(image, { start, stop }, shape, how, never)
      ];
      const laid = lay(one);
      if (!isBent || SHAPES.isOn) expect(laid.length).toBeGreaterThan(1);
      expect(one.data).not.toStrictEqual(two.data);
      expect(lay(two)).toStrictEqual(laid);
    }
  );

  it(`says of each way to lay a symbol whether it is a guess, because more check is asked of what is read through one`, () => {
    const image = drawAslant(matrix);
    const [start, stop] = [sideOf(image, true), sideOf(image, false)];
    const guessesOf = (sides: Sides, isBent: boolean): boolean[] =>
      [
        ...layoutsOf(image, sides, shape, { isBent, isBlurred: false }, never)
      ].map(({ isGuess }) => isGuess);
    // As its sides were found, and settled on them. What comes after is a guess.
    const [found, settled, ...others] = guessesOf({ start, stop }, false);
    expect([found, settled]).toStrictEqual([false, false]);
    // With one side, nothing says how the rows run on from it.
    const [straight, ...leaning] = guessesOf({ start, stop: null }, false);
    expect(straight).toBe(false);
    const bent = guessesOf({ start, stop }, true);
    for (const all of SHAPES.isOn
      ? [others, leaning, bent]
      : [others, leaning]) {
      expect(new Set(all)).toStrictEqual(new Set([true]));
    }
    // One side does not say how it is bent, and trying what is flat again would only take time.
    expect(guessesOf({ start, stop: null }, true)).toStrictEqual([]);
  });

  it(`lets rows be as high as they are printed and not as high as the symbol is wide, because corners go wherever a guess has the rows end`, () => {
    const image = drawAslant(matrix);
    const sides = { start: sideOf(image, true), stop: sideOf(image, false) };
    const how = { isBent: false, isBlurred: false };
    const [{ plan }] = layoutsOf(image, sides, shape, how, never);
    const [least, most] = plan.extent.stretches ?? [0, Infinity];
    const inModules = plan.extent.rows / shape.rows;
    expect(least * inModules).toBeLessThan(2);
    expect(most * inModules).toBeGreaterThan(12);
    expect(most * inModules).toBeLessThan(20);
  });

  it.runIf(SHAPES.isOn).each([0.8, 1])(
    `puts every codeword of one round a bottle within a third of a module of where it is, though it goes by the sides alone, turned by %f there`,
    (turn) => {
      // WHY: a codeword that is more than a module off is not found, and what a grid is off by at the sides it is off by several times over between them. That takes enough places on the patterns, and going to their edges.
      const upright = withRowsOf(
        3,
        encodeWithBwip(`HANDOKU 7, stacked in rows`, { eclevel: 3, columns: 6 })
      );
      const module = 4;
      const degrees = (12 * Math.PI) / 180;
      const [cos, sin] = [Math.cos(degrees), Math.sin(degrees)];
      const [columns, high] = [upright.width, upright.height];
      const width = Math.ceil((columns * cos + high * sin + 16) * module);
      const height = Math.ceil((columns * sin + high * cos + 16) * module);
      /** Where a place in the symbol would be if it were flat. */
      const flatAt = (column: number, row: number): Point => {
        const [x, y] = [column - columns / 2, row - high / 2];
        return {
          x: width / 2 + (x * cos - y * sin) * module,
          y: height / 2 + (x * sin + y * cos) * module
        };
      };
      const flat = photograph(rowsOf(upright), {
        width,
        height,
        corners: [
          flatAt(0, 0),
          flatAt(columns, 0),
          flatAt(columns, high),
          flatAt(0, high)
        ]
      });
      const middle = width / 2;
      const radius = (flatAt(columns, 0).x - middle) / turn;
      const image: GrayImage = {
        ...flat,
        data: flat.data.map((_, i) => {
          const x = i % width;
          const share = (x + 0.5 - middle) / radius;
          if (Math.abs(share) >= 1) return 255;
          const from = Math.floor(middle + radius * Math.asin(share));
          return flat.data[i - x + from] ?? 255;
        })
      };
      const sides = { start: sideOf(image, true), stop: sideOf(image, false) };
      const size: Shape = { rows: high / 3, columns: 6, level: 3 };
      const how = { isBent: true, isBlurred: false };
      const [first] = [...layoutsOf(image, sides, size, how, never)];
      let most = 0;
      for (
        let column = MODULES;
        column < columns - MODULES;
        column += MODULES
      ) {
        for (let row = 1.5; row < high; row += 3) {
          const at = placeOn(first.grid, column, row);
          const { x } = flatAt(column, row);
          const bent = middle + radius * Math.sin((x - middle) / radius);
          most = Math.max(most, Math.abs(at.x - bent) / module);
        }
      }
      expect(most).toBeLessThan(1 / 3);
    }
  );

  it(`follows a side past a scratch to where it ends, because the rows after it are rows as well`, () => {
    const module = 4;
    const { width, height } = matrix;
    const [left, top] = [30, 30];
    const [right, bottom] = [left + width * module, top + height * module];
    const image = photograph(rowsOf(matrix), {
      width: right + 30,
      height: bottom + 30,
      corners: [
        { x: left, y: top },
        { x: right, y: top },
        { x: right, y: bottom },
        { x: left, y: bottom }
      ]
    });
    // Two modules high, and three from the end.
    const scratched = cover(
      image,
      [left, bottom - 5 * module, right, bottom - 3 * module],
      255
    );
    const side = sideOf(image, true);
    if (side === null) throw new Error(`There is no side`);
    const upper = {
      ...side,
      outer: halved(side.outer),
      inner: halved(side.inner)
    };
    const ends = followSide(scratched, upper, never)?.ends;
    expect(ends?.[0].at.y).toBeCloseTo(top, 0);
    expect(ends?.[1].at.y).toBeCloseTo(bottom, 0);
  });

  it(`starts from where a side shows, when grain past its end was taken for more of it`, () => {
    const image = drawAslant(matrix);
    const side = sideOf(image, true);
    if (side === null) throw new Error(`There is no side`);
    const grain = noise(5);
    const grainy: GrayImage = {
      ...image,
      data: image.data.map((value) => 64 + value * 0.5 + 40 * grain())
    };
    /** The side as if it had been found to go on by such a share of itself. */
    const stretched = (by: number): Guard => {
      const longer = ([a, b]: Guard["outer"]): Guard["outer"] => [
        { x: a.x - (b.x - a.x) * by, y: a.y - (b.y - a.y) * by },
        { x: b.x + (b.x - a.x) * by, y: b.y + (b.y - a.y) * by }
      ];
      return { ...side, outer: longer(side.outer), inner: longer(side.inner) };
    };
    const expected = followSide(image, side, never);
    const found = followSide(grainy, stretched(0.15), never);
    for (const end of [0, 1] as const) {
      const [a, b] = [expected?.ends[end].at, found?.ends[end].at];
      const off = a && b ? Math.hypot(a.x - b.x, a.y - b.y) : Infinity;
      // A module is some four pixels.
      expect(off).toBeLessThan(5);
    }
  });
});

describe(`telling codewords by what they look like`, () => {
  it(`says that a shadow or a line is no codeword, though one of 2,787 is always the most like it`, () => {
    const module = 4;
    const looks = blurPatterns({ sigma: 0.55, spread: 0 });
    const read = (greyAt: (module: number) => number): boolean => {
      const strip = createStrip(200);
      strip.length = 200;
      for (let i = 0; i < 200; i++) {
        strip.totals[i + 1] = strip.totals[i] - greyAt((i - 20) / module);
      }
      const place = { from: 20, to: 20 + MODULES * module };
      return matchSoft(strip, place, looks, 0, makeMatch());
    };
    const edges = [0, ...edgesOf(100), MODULES, MODULES + 2];
    const isDark = (at: number): boolean =>
      edges.filter((edge) => edge <= at).length % 2 === 1;
    expect(read((at) => (isDark(at) ? 20 : 230))).toBe(true);
    expect(read((at) => 200 - 6 * at)).toBe(false);
    expect(read((at) => (at >= 8 && at < 9 ? 20 : 230))).toBe(false);
  });
});

describe(`what the sides say of a symbol`, () => {
  const shape: Shape = { rows: 12, columns: 5, level: 3 };
  const sightingsOf = (shapeAt: (row: number) => Shape): Sighting[] =>
    Array.from({ length: shape.rows }, (_, row) => ({
      at: (row + 0.5) / shape.rows,
      pattern: indicatorOf(shapeAt(row), row, true),
      weight: 1
    }));

  it(`is what most of the codewords next to them agree on`, () => {
    const sightings = sightingsOf((row) =>
      row === 2 ? { ...shape, columns: 9 } : shape
    );
    expect(surveyOf(sightings, [])?.shape).toStrictEqual(shape);
  });

  it(`is nothing if they say as many things as there are of them, though the rows are where they should be, because one is as likely as the next`, () => {
    // Every third row says how many columns there are.
    const sightings = sightingsOf((row) => ({
      ...shape,
      columns: 5 + Math.trunc(row / 3)
    }));
    expect(surveyOf(sightings, [])).toBeNull();
  });

  it(`is nothing if it comes to more codewords than there can be, before any time goes into reading them`, () => {
    expect(
      surveyOf(
        sightingsOf(() => shape),
        []
      )
    ).not.toBeNull();
    const largest = { rows: 90, columns: 30, level: 3 };
    expect(
      surveyOf(
        sightingsOf(() => largest),
        []
      )
    ).toBeNull();
  });
});

describe(`where lines are read to survey the sides`, () => {
  it(`is the same whatever the codewords there say, because they say what a symbol is and not where`, () => {
    const matrix = withRowsOf(
      3,
      encodeWithBwip(`HANDOKU 7`, { eclevel: 3, columns: 4 })
    );
    const image = drawAslant(matrix);
    const sides: Sides = {
      start: sideOf(image, true),
      stop: sideOf(image, false)
    };
    const shape: Shape = { rows: 12, columns: 4, level: 3 };
    /** All lines that are read when the last codewords of rows say that they are so many rows further down than the first ones do. */
    const linesFor = (askew: number): Span[] => {
      const lines: Span[] = [];
      const counts = { start: 0, stop: 0 };
      const match = makeMatch();
      const read: LineReader = (span, _, isStart) => {
        lines.push(span);
        const seen = counts[isStart ? `start` : `stop`]++;
        const row = Math.min(11, Math.trunc(seen / 4) + (isStart ? 0 : askew));
        match.pattern = indicatorOf(shape, row, isStart);
        match.weight = 1;
        return true;
      };
      expect(surveySides(sides, 0, read, match, never)).not.toBeNull();
      return lines;
    };
    const straight = linesFor(0);
    expect(straight.length).toBeGreaterThan(20);
    expect(linesFor(3)).toStrictEqual(straight);
  });
});

describe(`reading between two sides`, () => {
  const text = `HANDOKU 7, stacked in rows`;
  const [module, quiet] = [3, 24];
  const drawFlat = (matrix: BitMatrix): GrayImage => {
    const right = quiet + matrix.width * module;
    const bottom = quiet + matrix.height * module;
    return photograph(rowsOf(matrix), {
      width: right + quiet,
      height: bottom + quiet,
      corners: [
        { x: quiet, y: quiet },
        { x: right, y: quiet },
        { x: right, y: bottom },
        { x: quiet, y: bottom }
      ]
    });
  };

  it.each([2, 3])(
    `knows which row it is in all the way across %i columns when one side is covered for longer than the other, though a line then goes from one row to another`,
    (columns) => {
      // WHY: a torn corner leaves one side shorter. By what the first side says alone, what is near the other one would be taken for rows that are some way up.
      const options = { eclevel: 4, columns, rows: 40 };
      const tall = withRowsOf(3, encodeWithBwip(text, options));
      const image = drawFlat(tall);
      const from = image.width - quiet - 120;
      const to = quiet + Math.round(0.1 * tall.height * module);
      const torn = cover(image, [from, 0, image.width, to], 255);
      expect(openBetween(torn)?.byEdges()?.payload.value).toBe(text);
    }
  );

  it(`compares what a codeword looks like with those that its row can have and no others, because all of them take three times as long`, () => {
    const matrix = withRowsOf(
      3,
      encodeWithBwip(text, { eclevel: 4, columns: 4 })
    );
    const { bits, width } = matrix;
    // What is between the sides is a row higher than it should be, and so are the codewords that belong to other rows.
    const raised = {
      ...matrix,
      bits: bits.map((bit, i) => {
        const x = i % width;
        return x < 34 || x >= width - 35 ? bit : (bits[i + 3 * width] ?? 0);
      })
    };
    expect(openBetween(drawFlat(matrix))?.byLooks()?.payload.value).toBe(text);
    expect(openBetween(drawFlat(raised))?.byLooks()).toBeNull();
    // Edges say which one it is without being told the row.
    expect(openBetween(drawFlat(raised))?.byEdges()?.payload.value).toBe(text);
  });
});

describe(`repairing what was read`, () => {
  it(`refuses through a guess what it takes where nothing was guessed, if there is little to spare`, () => {
    // With four check codewords and one of about 75 wrong there are 23.3 bits, which is over the 18 it always takes, and over 21, but not over 24.
    const text = `HANDOKU 7 `.repeat(12);
    const { codewords, level } = writtenIn(
      encodeWithEtiket(text, { ecLevel: 1, columns: 6 }),
      false
    );
    codewords[5] = (codewords[5] + 1) % CODEWORDS;
    const votes = new Votes(codewords.length);
    codewords.forEach((value, cell) => {
      votes.add(cell, value, 1);
    });
    const read = (cost: number): string | undefined =>
      decodeVotes(votes, codewords.length, level, never, cost)?.value;
    expect(read(0)).toBe(text);
    expect(read(3)).toBe(text);
    expect(GUESS_COST).toBe(6);
    expect(read(GUESS_COST)).toBeUndefined();
  });

  it(`asks for more the more guesses there were, because each is one more chance for a wrong text`, () => {
    expect([1, 2, 64].map(costOf)).toStrictEqual([6, 6, 6]);
    expect([65, 128, 129, 1000].map(costOf)).toStrictEqual([7, 7, 8, 10]);
  });
});

describe(`finding the sides`, () => {
  it.each([0, 20, 38])(
    `measures modules across the bars, and not along a line of pixels that crosses them at an angle of %i degrees`,
    (degrees) => {
      const matrix = withRowsOf(
        3,
        encodeWithBwip(`HANDOKU 7`, { eclevel: 5, columns: 2 })
      );
      const { width, height } = matrix;
      const module = 3;
      const angle = (degrees * Math.PI) / 180;
      const [cos, sin] = [Math.cos(angle) * module, Math.sin(angle) * module];
      const size = Math.ceil(Math.hypot(width + 8, height + 8) * module);
      const at = (x: number, y: number): { x: number; y: number } => ({
        x: size / 2 + (x - width / 2) * cos - (y - height / 2) * sin,
        y: size / 2 + (x - width / 2) * sin + (y - height / 2) * cos
      });
      const image: GrayImage = photograph(rowsOf(matrix), {
        width: size,
        height: size,
        corners: [at(0, 0), at(width, 0), at(width, height), at(0, height)]
      });
      const guards = findGuards(image, { swing: 24, thickness: 1 }, never);
      const [longest] = (guards ?? []).toSorted((a, b) => b.sights - a.sights);
      expect(longest.module).toBeGreaterThan(0.95 * module);
      expect(longest.module).toBeLessThan(1.05 * module);
    }
  );
});

describe(`the side of a symbol that is missing`, () => {
  it(`ends about as far across at the first row as where a few in the middle were read, because the least error in those would grow on the way there`, () => {
    const [rows, columns, module] = [30, 2, 4];
    const across = 100 * module;
    const side = new FarSide(columns, true);
    const path = Array.from({ length: columns + 5 }, (_, i) => ({
      x: (i * across) / (columns + 3),
      y: 0
    }));
    // Three rows, of which the first ends 0.4 modules too soon and the last as much too late.
    for (const [row, off] of [
      [14, -0.4],
      [15, 0],
      [16, 0.4]
    ]) {
      const place = { from: 0, to: 0 };
      const y = row * 3 * module;
      const end = { x: across + off * module, y };
      side.add(columns + 1, row, place, () => end, path);
    }
    const spanAt = (row: number): Span => [
      { x: 0, y: row * 3 * module },
      { x: across, y: row * 3 * module }
    ];
    const edges = side.edges(spanAt, rows);
    expect(edges).not.toBeNull();
    for (const [, far] of edges ?? []) {
      expect(Math.abs(far.x - across)).toBeLessThan(module);
    }
  });
});
