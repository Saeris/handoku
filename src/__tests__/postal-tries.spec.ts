import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type { PostalFormat } from "../postal/decode-bars.js";
import { createPostalDecoder } from "../postal/decoder.js";
import { ANGLES, findStretches, type Stretch } from "../postal/finder.js";
import {
  cornersOf,
  layOut,
  NEARLY_EVERY,
  readBars,
  type Layout
} from "../postal/layout.js";
import { drawBars } from "./helpers/postal.js";

vi.mock(`../postal/finder.js`, { spy: true });
vi.mock(`../postal/layout.js`, { spy: true });

/** Bars beside each other, so far to the right. */
const stretchAt = (x: number): Stretch => ({
  middle: { x, y: 0 },
  step: { x: 1, y: 0 },
  growth: 0,
  first: -8,
  last: 8,
  score: 1
});

const IMAGE = {
  data: new Uint8ClampedArray(1600).fill(255),
  width: 40,
  height: 40
};
/** How often an image of this size is looked at. */
const LOOKS = 5;
const PER_DIRECTION = 60;

/** Decode an image in which every line finds these, and count how many of them are gone into after each direction. */
const triesIn = (placeAt: (i: number) => number): number[] => {
  const tries: number[] = [];
  let found = 0;
  vi.mocked(findStretches).mockImplementation(() => {
    tries.push(vi.mocked(layOut).mock.calls.length);
    return Array.from({ length: PER_DIRECTION }, () =>
      stretchAt(placeAt(found++))
    );
  });
  expect(createPostalDecoder({ timeBudgetMs: 0 }).decode(IMAGE)).toBeNull();
  tries.push(vi.mocked(layOut).mock.calls.length);
  return tries;
};

describe(`the bars of a symbol`, () => {
  afterEach(() => {
    vi.resetAllMocks();
  });

  it(`are read a second time for Japan Post alone, because no other format has to be surer of them`, () => {
    const { image } = drawBars(`FADTTFDA`.repeat(5));
    const readsFor = (
      formats: readonly PostalFormat[]
    ): (number | undefined)[] => {
      vi.mocked(readBars).mockClear();
      createPostalDecoder({ formats, timeBudgetMs: 0 }).decode(image);
      return vi.mocked(readBars).mock.calls.map(([, , least]) => least);
    };
    expect(new Set(readsFor([`usps_imb`, `rm4scc`, `australia_post`]))).toEqual(
      new Set([undefined])
    );
    expect(readsFor([`usps_imb`, `japan_post`])).toContain(NEARLY_EVERY);
  });
});

/**
 * With no time limit, the work on an image that holds no symbol is the number of places that are gone into.
 *
 * A wall of bricks or a page of text has thousands that look a little like one.
 */
describe(`the places that the postal decoder goes into`, () => {
  afterEach(() => {
    vi.resetAllMocks();
  });

  it(`are a few for each direction at first, and then so many of the others, because a sheet of bars has thousands`, () => {
    vi.mocked(layOut).mockReturnValue(null);
    const tries = triesIn((i) => 100 * i);
    expect(tries).toHaveLength(LOOKS * ANGLES.length + 1);
    expect(tries[1]).toBe(10);
    expect(tries[ANGLES.length - 1]).toBe(10 * (ANGLES.length - 1));
    // The others come once every direction was looked in.
    expect(tries[ANGLES.length]).toBe(10 * ANGLES.length + 100);
    expect(tries.at(-1)).toBe(LOOKS * (10 * ANGLES.length + 100));
  });

  it(`are left alone after four tries, because every line across the same bars finds them again`, () => {
    vi.mocked(layOut).mockReturnValue(null);
    expect(triesIn(() => 0).at(-1)).toBe(LOOKS * 4);
  });

  it.each([
    [
      `twice where a symbol was laid out whose bars do not stand apart`,
      null,
      2
    ],
    [`five times where they do and say nothing`, `FFF`, 5]
  ])(
    `are gone into %s, because all of it is known from then on`,
    (_, bars, times) => {
      vi.mocked(layOut).mockReturnValue({} as Layout);
      vi.mocked(readBars).mockReturnValue(bars);
      // As long as all of the places together.
      const end = 1e6;
      vi.mocked(cornersOf).mockReturnValue([
        { x: -end, y: -1 },
        { x: end, y: -1 },
        { x: end, y: 1 },
        { x: -end, y: 1 }
      ]);
      expect(triesIn((i) => 100 * i).at(-1)).toBe(LOOKS * times);
    }
  );
});
