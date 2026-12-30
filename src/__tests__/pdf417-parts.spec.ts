import { describe, expect, it } from "vite-plus/test";
import { matchCodeword, type Match, type Place } from "../pdf417/codeword.js";
import type { Edges } from "../pdf417/edges.js";
import { CODEWORDS } from "../pdf417/field.js";
import { followSide } from "../pdf417/ends.js";
import { findGuards, type Guard } from "../pdf417/finder.js";
import { ELEMENTS, MODULES, patterns } from "../pdf417/patterns.js";
import { layoutsOf, type Layout } from "../pdf417/layout.js";
import { edgeReader, rowOf } from "../pdf417/rows.js";
import { blurPatterns, createStrip, matchSoft } from "../pdf417/soft.js";
import type { Sides } from "../pdf417/sides.js";
import {
  indicatorOf,
  surveyOf,
  type Shape,
  type Sighting
} from "../pdf417/survey.js";
import { GUESS_COST, SHAPES } from "../shapes.js";
import type { BitMatrix, GrayImage } from "../types.js";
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

  it(`says the same of one whatever it was shown before, because lines come in any order`, () => {
    // WHY: bars of no width once left the edges of an earlier codeword standing, to be compared with patterns.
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

  it(`looks past a speck beside the first bar of one, which is nearer to its place than the bar is`, () => {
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
    expect(edgeReader(edges, 0, match)(place, 0)).toBe(true);
    expect(match.pattern).toBe(100);
  });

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

  it(`asks more check of a symbol for each way to lay it that is a guess, because every try is one more chance for a wrong text`, () => {
    const image = drawAslant(matrix);
    const [start, stop] = [sideOf(image, true), sideOf(image, false)];
    const costsOf = (sides: Sides, isBent: boolean): number[] =>
      [
        ...layoutsOf(image, sides, shape, { isBent, isBlurred: false }, never)
      ].map(({ cost }) => cost);
    // As its sides were found, and settled on them. What comes after is a guess.
    const [found, settled, ...others] = costsOf({ start, stop }, false);
    expect([found, settled]).toStrictEqual([0, 0]);
    // With one side, nothing says how the rows run on from it.
    const [straight, ...leaning] = costsOf({ start, stop: null }, false);
    expect(straight).toBe(0);
    const bent = costsOf({ start, stop }, true);
    for (const guesses of SHAPES.isOn ? [others, leaning, bent] : [others]) {
      expect(new Set(guesses)).toStrictEqual(new Set([GUESS_COST]));
    }
  });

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

describe(`repairing what was read`, () => {
  it(`refuses through a guess what it takes where nothing was guessed, if there is little to spare`, () => {
    // With two check codewords and nothing wrong there is 19.7 bits, which is over the 18 it always takes.
    const { codewords, level } = writtenIn(
      encodeWithEtiket(`HANDOKU`, { ecLevel: 0, columns: 3 }),
      false
    );
    const votes = new Votes(codewords.length);
    codewords.forEach((value, cell) => {
      votes.add(cell, value, 1);
    });
    const read = (cost: number): string | undefined =>
      decodeVotes(votes, codewords.length, level, never, cost)?.value;
    expect(read(0)).toBe(`HANDOKU`);
    expect(read(GUESS_COST)).toBeUndefined();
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
