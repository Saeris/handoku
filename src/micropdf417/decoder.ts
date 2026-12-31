/**
 * The MicroPDF417 decoder: pixels in, payload out.
 *
 * Every row of a symbol starts and ends with a pattern that says which row it is, and counts up by one from row to row. Those are found first. Two sets of them give the size of the symbol and where it is, and with that the rest can be read.
 */

import { downscale, invertGray } from "../binarize.js";
import { createEdges } from "../pdf417/edges.js";
import type { Buffers } from "../pdf417/rows.js";
import { createStrip } from "../pdf417/soft.js";
import type { DecodedSymbol, GrayImage, Point } from "../types.js";
import type { MicroPdf417DecodeResult } from "./decode-codewords.js";
import { findSides, type Direction } from "./finder.js";
import {
  candidatesIn,
  cornersOf,
  isAlike,
  layBent,
  layFlat,
  type Candidate,
  type Corners,
  type Layout
} from "./layout.js";
import { costOf, readThrough } from "./symbol.js";

/** Options for {@link createMicroPdf417Decoder}. */
export interface MicroPdf417DecoderOptions {
  /**
   * Which polarities to attempt.
   *
   * `both` by default. Naming one takes less time, and a symbol of the other then fails as silence.
   */
  polarity?: `both` | `dark-on-light` | `light-on-dark`;

  /**
   * Milliseconds to spend before giving up, or `0` for no limit.
   *
   * Defaults to 120ms. The decoder checks the time between steps, so it can overrun by the length of one step.
   */
  timeBudgetMs?: number;
}

/** What a successful decode yields: what the codewords say, and where the symbol is. */
export interface MicroPdf417Symbol
  extends MicroPdf417DecodeResult, Pick<DecodedSymbol, "cornerPoints"> {
  readonly format: `micro_pdf417`;
  /** From 4 to 44. */
  readonly rows: number;
  /** Codewords in each row, from 1 to 4. */
  readonly columns: number;
}

/** A `SymbolDecoder` whose symbols are known to be MicroPDF417. */
export interface MicroPdf417Decoder {
  decode(image: GrayImage): MicroPdf417Symbol | null;
}

const level = (slope: number): Direction => ({ isDown: false, slope });
const steep = (slope: number): Direction => ({ isDown: true, slope });
/** Along the rows and columns of pixels, and then a quarter and half of the way between the two. */
const SQUARE = [level(0), steep(0)];
const ASLANT = [
  level(0.414),
  level(-0.414),
  steep(0.414),
  steep(-0.414),
  level(1),
  level(-1)
];

/** What to take for a bar, in the order to try: what is clear, then what is grainy, and then what is blurred or faint. */
const PASSES = [
  { swing: 24, thickness: 1, strayed: 0.35 },
  { swing: 60, thickness: 3, strayed: 0.22 },
  { swing: 10, thickness: 3, strayed: 0.45 }
] as const;

/** Pixels in the first view of a large image. A symbol that fills a good part of twelve megapixels is found in one of them, in a fraction of the time. */
const FIRST_VIEW = 1_500_000;

/** Candidates to lay flat and read by edges after each search, and how many of the layouts that show best to read by looks as well. */
const MOST_LAID = 24;
const MOST_SOFT = 2;
/** How well the patterns have to show through a grid, up to 1, for it to be read through before the other candidates are laid. */
const CLEARLY = 0.8;
/** Symbols to lay over the shapes after each search, and by how many pairs of sides each. */
const MOST_BENT = 2;
const MOST_PAIRS = 3;

/** Candidates by the symbol that they are of. */
const groupsOf = (candidates: readonly Candidate[]): Candidate[][] => {
  const groups: Candidate[][] = [];
  for (const candidate of candidates) {
    const group = groups.find(([one]) => isAlike(one, candidate));
    if (group === undefined) groups.push([candidate]);
    else if (group.length < MOST_PAIRS) group.push(candidate);
  }
  return groups;
};

const byScore = (a: Layout, b: Layout): number => b.score - a.score;

/** What a symbol says, and where in the image it is. */
interface Reading {
  readonly payload: MicroPdf417DecodeResult;
  readonly layout: Layout;
  readonly corners: Corners;
}

/** Put the corners clockwise, from the one where the first row starts. A mirrored symbol has them the other way round. */
const clockwise = ([a, b, c, d]: Corners): Corners =>
  (b.x - a.x) * (d.y - a.y) - (b.y - a.y) * (d.x - a.x) < 0
    ? [a, d, c, b]
    : [a, b, c, d];

const scaleCorners = ([a, b, c, d]: Corners, by: number): Corners => {
  const scale = ({ x, y }: Point): Point => ({ x: x * by, y: y * by });
  return [scale(a), scale(b), scale(c), scale(d)];
};

/** What is counted over all views of an image. */
interface Count {
  laid: number;
}

/** Look for a symbol in one view of a frame. */
const readView = (
  image: GrayImage,
  isWanted: (isInverted: boolean) => boolean,
  count: Count,
  expired: () => boolean
): Reading | null => {
  let negative: GrayImage | undefined;
  /** Grids are settled on dark bars. */
  const darkOf = ({ isInverted }: Pick<Candidate, "isInverted">): GrayImage => {
    if (!isInverted) return image;
    negative ??= invertGray(image);
    return negative;
  };
  let buffers: Buffers | undefined;
  /** Made once there is something to read, because for an image of twelve million pixels by one they take two seconds to make. */
  const buffersOf = (): Buffers => {
    const size = 2 * Math.max(image.width, image.height);
    buffers ??= {
      profile: { length: 0, first: 0, values: new Float32Array(size) },
      edges: createEdges(size),
      strip: createStrip(2 * size),
      match: { pattern: 0, weight: 0 }
    };
    return buffers;
  };
  /** What the search has come up with so far. */
  const all: Candidate[] = [];
  const read = (layout: Layout, isByLooks: boolean): Reading | null => {
    count.laid++;
    // Only the first grid is what the patterns say if they leave no doubt. Any after that is one more chance to be wrong.
    const isGuess = layout.isGuess || count.laid > 1;
    const cost = isGuess ? costOf(count.laid) : 0;
    const payload = readThrough(
      image,
      layout,
      isByLooks,
      cost,
      buffersOf(),
      expired
    );
    if (payload === null) return null;
    const corners = cornersOf(darkOf(layout), layout, all, expired);
    return { payload, layout, corners };
  };
  /** `layouts` have to be in the order to try. */
  const readAny = (
    layouts: readonly Layout[],
    isByLooks: boolean
  ): Reading | null => {
    for (const layout of layouts) {
      const reading = read(layout, isByLooks);
      if (reading !== null) return reading;
    }
    return null;
  };

  for (const pass of PASSES) {
    all.length = 0;
    const clear: Layout[] = [];
    const unclear: Layout[] = [];
    for (const directions of [SQUARE, ASLANT]) {
      const search = { ...pass, directions };
      const sides = findSides(image, search, isWanted, expired);
      if (sides === null) return null;
      const candidates = candidatesIn(sides);
      all.push(...candidates);
      for (const candidate of candidates.slice(0, MOST_LAID)) {
        if (expired()) return null;
        const layout = layFlat(darkOf(candidate), candidate);
        if (layout === null) continue;
        // One that leaves no doubt need not wait for the rest. Of the others, one that is not quite right can read as well and then has its corners wrong, so the best has to come first.
        if (layout.score < CLEARLY) unclear.push(layout);
        else {
          const reading = read(layout, false);
          if (reading !== null) return reading;
          clear.push(layout);
        }
      }
    }
    unclear.sort(byScore);
    const flat =
      readAny(unclear, false) ??
      readAny([...clear, ...unclear].slice(0, MOST_SOFT), true);
    if (flat !== null) return flat;
    // Bent shapes take longer than all that is flat.
    for (const same of groupsOf(all).slice(0, MOST_BENT)) {
      const bent: Layout[] = [];
      for (const candidate of same) {
        const layout = layBent(darkOf(candidate), candidate, expired);
        if (layout === null) continue;
        const reading = read(layout, false);
        if (reading !== null) return reading;
        bent.push(layout);
      }
      const reading = readAny(bent.toSorted(byScore).slice(0, 1), true);
      if (reading !== null) return reading;
    }
  }
  return null;
};

/** Work on one frame. Nothing outlives it, so a caller can reuse its buffer. */
const readFrame = (
  original: GrayImage,
  isWanted: (isInverted: boolean) => boolean,
  expired: () => boolean
): MicroPdf417Symbol | null => {
  // The smallest first, and the image itself last.
  const views = [original];
  while (views[0].width * views[0].height > FIRST_VIEW) {
    if (expired()) return null;
    views.unshift(downscale(views[0], 2));
  }
  const count: Count = { laid: 0 };
  for (const [i, view] of views.entries()) {
    const reading = readView(view, isWanted, count, expired);
    if (reading === null) continue;
    const { payload, layout, corners } = reading;
    const { rows, columns } = layout.plan.size;
    return {
      ...payload,
      format: `micro_pdf417`,
      rows,
      columns,
      cornerPoints: scaleCorners(
        clockwise(corners),
        2 ** (views.length - 1 - i)
      )
    };
  }
  return null;
};

/** Create a decoder. It keeps nothing between frames, so one can be shared and reused freely. */
export const createMicroPdf417Decoder = ({
  polarity = `both`,
  timeBudgetMs = 120
}: MicroPdf417DecoderOptions = {}): MicroPdf417Decoder => ({
  decode: (image) => {
    const deadline =
      timeBudgetMs > 0 ? performance.now() + timeBudgetMs : Infinity;
    return readFrame(
      image,
      (isInverted) =>
        polarity === `both` || isInverted === (polarity === `light-on-dark`),
      () => performance.now() >= deadline
    );
  }
});
