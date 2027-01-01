/**
 * The postal barcode decoder: pixels in, payload out.
 *
 * Nothing in these symbols is in how wide a bar is. They are read as a matrix of three rows, one of them dark all along: first a place is found where things stand at an even pitch, then the line and the three rows are found from all columns together, and then each cell is sampled like a module of a matrix code.
 */

import { downscale, enlarge } from "../binarize.js";
import type { BitMatrix, DecodedSymbol, GrayImage, Point } from "../types.js";
import {
  decodeBarsFor,
  type PostalDecodeResult,
  type PostalReadingOptions
} from "./decode-bars.js";
import { ANGLES, findStretches, type Stretch } from "./finder.js";
import { findInk, type Threshold } from "./ink.js";
import { cornersOf, layOut, NEARLY_EVERY, readBars } from "./layout.js";

/** Options for {@link createPostalDecoder}. */
export interface PostalDecoderOptions extends PostalReadingOptions {
  /**
   * Which polarities to attempt.
   *
   * `dark-on-light` by default, because that is how post offices print them. Looking for both takes about twice as long on an image without a symbol.
   */
  polarity?: `both` | `dark-on-light` | `light-on-dark`;

  /**
   * Milliseconds to spend before giving up, or `0` for no limit.
   *
   * Defaults to 120ms. The decoder checks the time between steps, so it can overrun by the length of one step.
   */
  timeBudgetMs?: number;
}

/** What a successful decode yields: what the bars say, and where the symbol is. */
export interface PostalSymbol
  extends
    Omit<PostalDecodeResult, "isTurned">,
    Pick<DecodedSymbol, "cornerPoints"> {}

/** A `SymbolDecoder` whose symbols are known to be postal ones. */
export interface PostalDecoder {
  decode(image: GrayImage): PostalSymbol | null;
}

/** Pixels in the first view of a large image. A symbol that fills a good part of twelve megapixels is found in one of them, in a fraction of the time. */
const FIRST_VIEW = 1_500_000;

/** Pixels of the image from one of the lines that are searched to the next. */
const SPACING = 4;

/** Places to go into for each direction before the next one is looked in, and how many of the others afterwards. */
const AT_ONCE = 10;
const AFTERWARDS = 100;
/** How often to go into one and the same place where nothing was made out. */
const MOST_TRIES = 4;

const byScore = (a: Stretch, b: Stretch): number => b.score - a.score;

/** A place that was gone into: a strip along a line. */
interface Place {
  readonly middle: Point;
  /** From there to its end. */
  readonly half: Point;
  /** How far to either side it goes. */
  readonly aside: number;
  tries: number;
}

const placeOf = ({ middle, step, first, last }: Stretch): Place => {
  const centre = (first + last) / 2;
  const half = (last - first) / 2;
  return {
    middle: {
      x: middle.x + centre * step.x,
      y: middle.y + centre * step.y
    },
    half: { x: half * step.x, y: half * step.y },
    aside: Math.hypot(step.x, step.y),
    tries: 1
  };
};

/** The place of a symbol that was laid out. */
const placeBetween = (
  [a, b, c, d]: readonly Point[],
  tries: number
): Place => ({
  middle: { x: (a.x + b.x + c.x + d.x) / 4, y: (a.y + b.y + c.y + d.y) / 4 },
  half: { x: (b.x + c.x - a.x - d.x) / 4, y: (b.y + c.y - a.y - d.y) / 4 },
  aside: Math.hypot(a.x - d.x, a.y - d.y) / 2,
  tries
});

const isOn = ({ middle, half, aside }: Place, { x, y }: Point): boolean => {
  const length = Math.hypot(half.x, half.y);
  const dx = x - middle.x;
  const dy = y - middle.y;
  return (
    Math.abs(dx * half.x + dy * half.y) <= length * length &&
    Math.abs(dx * half.y - dy * half.x) <= aside * length
  );
};

/** Look for a symbol in one view, along lines that are so many pixels apart. */
const readView = (
  image: BitMatrix,
  spacing: number,
  options: PostalReadingOptions,
  expired: () => boolean
): PostalSymbol | null => {
  const places: Place[] = [];

  const readAt = (stretch: Stretch): PostalSymbol | null => {
    const layout = layOut(image, stretch, expired);
    if (layout === null) return null;
    const corners = cornersOf(layout);
    const bars = readBars(image, layout);
    // Now that it is known where they are, bars that stand apart get as many tries again, from elsewhere on them. Anything else gets one more.
    places.push(placeBetween(corners, bars === null ? MOST_TRIES - 1 : 0));
    if (bars === null) return null;
    // Spots on two neighbouring characters of Japan Post can make two others with the same check character, which is all that it has.
    const result = decodeBarsFor(
      (format) =>
        format === `japan_post`
          ? (readBars(image, layout, NEARLY_EVERY) ?? ``)
          : bars,
      options
    );
    if (result === null) return null;
    const { isTurned, ...payload } = result;
    const [a, b, c, d] = corners;
    return { ...payload, cornerPoints: isTurned ? [c, d, a, b] : corners };
  };

  /** Go into the best of some stretches, and leave the others over. */
  const readBest = (
    stretches: readonly Stretch[],
    most: number,
    others: Stretch[]
  ): PostalSymbol | null => {
    let left = most;
    for (const stretch of stretches.toSorted(byScore)) {
      if (expired()) return null;
      if (left === 0) {
        others.push(stretch);
        continue;
      }
      const place = placeOf(stretch);
      const known = places.filter((other) => isOn(other, place.middle));
      if (known.some(({ tries }) => tries >= MOST_TRIES)) continue;
      if (known.length === 0) places.push(place);
      for (const other of known) other.tries++;
      left--;
      const symbol = readAt(stretch);
      if (symbol !== null) return symbol;
    }
    return null;
  };

  const others: Stretch[] = [];
  for (const angle of ANGLES) {
    if (expired()) return null;
    const stretches = findStretches(image, angle, spacing, expired);
    const symbol = readBest(stretches, AT_ONCE, others);
    if (symbol !== null) return symbol;
  }
  return readBest(others, AFTERWARDS, []);
};

/** One look at an image: at which size, as a power of two, and with which threshold. */
interface Pass {
  readonly scale: number;
  readonly threshold: Threshold;
}

/** What to try on an image of ordinary size, in this order. Twice as large, bars of a pixel and a half can be told apart. */
const PASSES: readonly Pass[] = [
  { scale: 0, threshold: { around: 5, darker: 8 } },
  { scale: -1, threshold: { around: 5, darker: 8 } },
  { scale: 1, threshold: { around: 8, darker: 4 } },
  { scale: 0, threshold: { around: 11, darker: 12 } },
  { scale: 1, threshold: { around: 5, darker: 8 } }
];

/** The looks at an image of some size. A large one is made smaller first, and then looked at with two of the thresholds at each size up to its own. */
const passesFor = ({ width, height }: GrayImage): readonly Pass[] => {
  let scale = 0;
  while (width * height * 4 ** scale > FIRST_VIEW) scale--;
  if (scale === 0) return PASSES;
  const scales = Array.from({ length: 1 - scale }, (_, i) => scale + i);
  return [PASSES[0], PASSES[3]].flatMap(({ threshold }) =>
    scales.map((each) => ({ scale: each, threshold }))
  );
};

/** Create a decoder. It keeps nothing between frames, so one can be shared and reused freely. */
export const createPostalDecoder = ({
  polarity = `dark-on-light`,
  timeBudgetMs = 120,
  ...options
}: PostalDecoderOptions = {}): PostalDecoder => ({
  decode: (image) => {
    const deadline =
      timeBudgetMs > 0 ? performance.now() + timeBudgetMs : Infinity;
    const expired = (): boolean => performance.now() >= deadline;
    const views = new Map([[0, image]]);
    const viewAt = (scale: number): GrayImage => {
      const known = views.get(scale);
      if (known !== undefined) return known;
      const view =
        scale > 0
          ? enlarge(image, 2 ** scale)
          : downscale(viewAt(scale + 1), 2);
      views.set(scale, view);
      return view;
    };

    for (const { scale, threshold } of passesFor(image)) {
      for (const invert of [false, true]) {
        if (polarity !== `both` && invert !== (polarity === `light-on-dark`)) {
          continue;
        }
        if (expired()) return null;
        const ink = findInk(viewAt(scale), threshold, invert, expired);
        const spacing = SPACING * 2 ** Math.max(0, scale);
        const symbol = ink && readView(ink, spacing, options, expired);
        if (symbol === null) continue;
        return {
          ...symbol,
          cornerPoints: symbol.cornerPoints.map(({ x, y }) => ({
            x: x / 2 ** scale,
            y: y / 2 ** scale
          }))
        };
      }
    }
    return null;
  }
});
