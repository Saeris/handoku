import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { findGuards } from "../pdf417/finder.js";
import { openSymbol, type SymbolReader } from "../pdf417/symbol.js";
import type { GrayImage } from "../types.js";
import { encodeWithBwip, withRowsOf } from "./helpers/pdf417.js";

/** What each repair was asked to leave over beyond what it always has to, in bits. */
const asked: number[] = [];
vi.mock(import(`../pdf417/votes.js`), async (original) => {
  const votes = await original();
  return {
    ...votes,
    decodeVotes: (read, count, level, _, cost = 0) => {
      asked.push(cost);
      return votes.decodeVotes(read, count, level, () => false, cost);
    }
  };
});

const never = (): boolean => false;

const ROWS = 6;
const COLUMNS = 14;
const HIGH = 4;
const { bits, width, height } = withRowsOf(
  HIGH,
  encodeWithBwip(`HANDOKU`, { eclevel: 5, columns: COLUMNS, rows: ROWS })
);
/** What there is of it: all but the pattern that rows end with and the codeword before that. */
const WIDTH = width - 35;
const [MODULE, QUIET] = [2, 8];

/** Draw a symbol with one side, taking the codeword next to that from another row by `saidIn`, or from none, and the others of each row in the opposite order, so that each is sound and together they say nothing. */
const draw = (saidIn: (row: number) => number | null): GrayImage => {
  const across = (WIDTH + 2 * QUIET) * MODULE;
  const down = (height + 2 * QUIET) * MODULE;
  const isDark = (x: number, y: number): boolean => {
    if (x < 0 || y < 0 || x >= WIDTH || y >= height) return false;
    const row = Math.trunc(y / HIGH);
    const from = x >= 17 && x < 34 ? saidIn(row) : row;
    if (from === null) return false;
    const column = Math.trunc(x / 17);
    const other = column > 1 ? COLUMNS + 3 - column : column;
    return bits[from * HIGH * width + 17 * other + (x % 17)] === 1;
  };
  return {
    data: new Uint8ClampedArray(across * down).map((_, i) => {
      const x = Math.trunc((i % across) / MODULE) - QUIET;
      const y = Math.trunc(i / across / MODULE) - QUIET;
      return isDark(x, y) ? 20 : 230;
    }),
    width: across,
    height: down
  };
};

const open = (
  image: GrayImage,
  expired: () => boolean = never
): SymbolReader | null => {
  const guards = findGuards(image, { swing: 24, thickness: 1 }, never) ?? [];
  const start = guards.find(({ isStart }) => isStart) ?? null;
  return openSymbol(image, { start, stop: null }, expired);
};

describe(`a symbol that is read through one guess after another`, () => {
  beforeEach(() => {
    asked.length = 0;
  });

  it(`has to leave over more of its check codewords the more there were, because one in so many would come out as a wrong text`, () => {
    const reader = open(draw((row) => row));
    expect(reader?.byEdges()).toBeNull();
    expect(asked.slice(0, 3)).toStrictEqual([0, 6, 6]);
    expect(reader?.byGuesses()).toBeNull();
    // What is not a guess has to leave over no more than ever.
    const guesses = asked.filter((cost) => cost > 0);
    expect(guesses.length).toBeGreaterThan(64);
    expect(guesses.toSorted((a, b) => a - b)).toStrictEqual(guesses);
    expect(guesses.at(-1)).toBe(7);
  });

  it(`is read on as many lines whichever rows the codewords next to its side say they are from, because where lines go is not for what is read to say`, () => {
    /** How often the clock is looked at, which is once for every line, until the first grid has been read through, when the upper half says that it is so many rows further down. */
    const looksFor = (further: number): number => {
      asked.length = 0;
      let looks = 0;
      const said = (row: number): number | null =>
        row < ROWS / 2 ? row + further : null;
      const reader = open(draw(said), () => {
        if (asked.length === 0) looks++;
        return asked.length > 0;
      });
      expect(reader?.byEdges()).toBeNull();
      expect(asked).toStrictEqual([0]);
      return looks;
    };
    expect(looksFor(ROWS / 2)).toBe(looksFor(0));
  });
});
