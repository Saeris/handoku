import { describe, expect, it } from "vite-plus/test";
import { matchCodeword, type Match } from "../pdf417/codeword.js";
import type { Edges } from "../pdf417/edges.js";
import { CODEWORDS } from "../pdf417/field.js";
import { findGuards } from "../pdf417/finder.js";
import { ELEMENTS, MODULES, patterns } from "../pdf417/patterns.js";
import { edgeReader, flatLayout, followRow } from "../pdf417/rows.js";
import { blurPatterns, createStrip, matchSoft } from "../pdf417/soft.js";
import {
  indicatorOf,
  surveyOf,
  type Shape,
  type Sighting
} from "../pdf417/survey.js";
import type { GrayImage } from "../types.js";
import { encodeWithBwip, withRowsOf } from "./helpers/pdf417.js";
import { photograph } from "./render.js";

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
});

/** Whether a codeword is read that starts so many pixels from where it should and has modules of a size, where the last had four pixels each. */
const readBy = (start: number, module: number, isForward: boolean): boolean => {
  const match = makeMatch();
  const edges = codewordAt(edgesOf(100), 200 + start, module);
  const place = { from: 200, to: 200 + MODULES * 4 };
  const isRead = edgeReader(edges, 0, match)(place, isForward, 0);
  if (isRead) expect(match.pattern).toBe(100);
  return isRead;
};

/** Follow a row of ten columns of which some cannot be read, and say how many tries it took and which columns came of it. */
const follow = (
  isLost: (column: number) => boolean
): { tries: number; columns: number[] } => {
  const layout = flatLayout(10, 1);
  const length = (MODULES * 14 + 1) * 2;
  const columns: number[] = [];
  let tries = 0;
  followRow(
    layout,
    false,
    [2, 2],
    length,
    0,
    ({ from, to }) => {
      tries++;
      const middle = (from + to) / 2;
      return !isLost(Math.trunc(middle / (MODULES * 2)) - 1);
    },
    { pattern: 0, weight: 1 },
    (column) => {
      columns.push(column);
    }
  );
  return { tries, columns: columns.toSorted((a, b) => a - b) };
};

describe(`following a row`, () => {
  it.each([true, false])(
    `takes the next codeword from where it is, up to a module and a half away, but not one that is further, which is another (forward: %s)`,
    (isForward) => {
      for (const side of [1, -1]) {
        expect(readBy(side * 1.5 * 4, 4, isForward)).toBe(true);
        expect(readBy(side * 1.8 * 4, 4, isForward)).toBe(false);
      }
    }
  );

  it(`does not take one that is much wider or narrower than the last, because it is the edges of two, or of a part`, () => {
    for (const isWider of [true, false]) {
      expect(readBy(0, isWider ? 4.7 : 3.3, true)).toBe(true);
      expect(readBy(0, isWider ? 5 : 3, true)).toBe(false);
    }
  });

  it(`goes on past a few codewords that cannot be read, because what is between two scratches is good`, () => {
    // Twelve with the indicators. Neither scratch can be got round from the other side.
    const lost = [2, 3, 4, 7, 8, 9];
    expect(follow((column) => lost.includes(column)).columns).toStrictEqual([
      0, 1, 5, 6, 10, 11
    ]);
  });

  it(`gives up after a few more, because by then it is not known where the next would be`, () => {
    const { tries, columns } = follow((column) => column > 1 && column < 10);
    expect(columns).toStrictEqual([0, 1, 10, 11]);
    // The two and four that are lost, from either side.
    expect(tries).toBe(12);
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
      columns: 1 + Math.trunc(row / 3)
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

describe(`finding the sides`, () => {
  it.each([0, 20, 38])(
    `measures modules across the bars, and not along a line of pixels that crosses them at an angle of %i degrees`,
    (degrees) => {
      const { bits, width, height } = withRowsOf(
        3,
        encodeWithBwip(`HANDOKU 7`, { eclevel: 5, columns: 2 })
      );
      const module = 3;
      const angle = (degrees * Math.PI) / 180;
      const [cos, sin] = [Math.cos(angle) * module, Math.sin(angle) * module];
      const size = Math.ceil(Math.hypot(width + 8, height + 8) * module);
      const at = (x: number, y: number): { x: number; y: number } => ({
        x: size / 2 + (x - width / 2) * cos - (y - height / 2) * sin,
        y: size / 2 + (x - width / 2) * sin + (y - height / 2) * cos
      });
      const rows = Array.from({ length: height }, (_, y) =>
        Array.from({ length: width }, (__, x) => bits[y * width + x] === 1)
      );
      const image: GrayImage = photograph(rows, {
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
