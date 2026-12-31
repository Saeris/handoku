/**
 * The Data Matrix decoder: pixels in, payload out.
 *
 * A QR symbol has three finders that look like little else. A Data Matrix has two solid edges that meet, which much of the world has as well, and opposite them two edges that alternate. So the solid ones are only a reason to look, and the alternating ones decide: they give the size, they place the far corner, and unless all four read as printed the grid is never decoded. That check is evidence the error correction does not have, and the smallest symbols need it, because about one random 10x10 in a million corrects to something.
 *
 * The threshold is used only to propose the solid edges. Everything after that works on the grey image, so a module the threshold would have lost is still there when it is read.
 */

import {
  binarize,
  binarizeLocalMean,
  downscale,
  enlarge,
  invertGray,
  invertMatrix
} from "../binarize.js";
import type { BitMatrix, DecodedSymbol, GrayImage, Point } from "../types.js";
import { findShapes } from "./contours.js";
import type { DataMatrixDecodeResult } from "./decode-matrix.js";
import { findLegs, type Legs } from "./finder.js";
import { SYMBOL_SIZES, type DataMatrixSize } from "./sizes.js";
import { Leftovers } from "../readings.js";
import { readSymbol, type Reading } from "./symbol.js";

/** Options for {@link createDataMatrixDecoder}. */
export interface DataMatrixDecoderOptions {
  /**
   * Which polarities to attempt.
   *
   * `both` by default, because marks made directly on metal and dark plastic are as often light on dark. Naming one takes less time, and a symbol of the other then fails as silence.
   */
  polarity?: `both` | `dark-on-light` | `light-on-dark`;

  /**
   * Which sizes to accept, by rows and columns: `["10x10", "8x18"]`. All of them by default.
   *
   * If you know what is printed, say so: fewer sizes are fewer ways for something else to be read as a symbol. The smallest have the least error correction to vouch for them. To leave out only those, filter `DATA_MATRIX_SIZES`.
   */
  sizes?: readonly DataMatrixSize[];

  /**
   * Milliseconds to spend before giving up, or `0` for no limit.
   *
   * Defaults to 120ms. The decoder checks the time between steps, so it can overrun by the length of one step. On a desktop that is mostly under 2ms and at worst a few tens for a frame of two megapixels, and up to about 95ms for a photograph of twelve. For a still image, where there is no next frame, set a second or two. Set `0` only if you know there is a symbol, because an image without one can then take many seconds.
   */
  timeBudgetMs?: number;
}

/** What a successful decode yields: what the matrix says, and where it is. */
export interface DataMatrixSymbol
  extends DataMatrixDecodeResult, Pick<DecodedSymbol, "cornerPoints"> {
  readonly format: `data_matrix`;
}

/** A `SymbolDecoder` whose symbols are known to be Data Matrix. */
export interface DataMatrixDecoder {
  decode(image: GrayImage): DataMatrixSymbol | null;
}

/** A scale to search at, and how to threshold it. */
type View = readonly [
  scale: number,
  threshold: (image: GrayImage) => BitMatrix
];

/** The views that find nearly everything, the most detailed first. */
const VIEWS: readonly View[] = [1, 2, 4, 8].map((scale) => [scale, binarize]);
/** For modules under two pixels. */
const ENLARGED: View = [0.5, binarize];
/** For regions too faint for a threshold that ignores low contrast. */
const FAINT: readonly View[] = [1, 2, 4, 8].map((scale) => [
  scale,
  binarizeLocalMean
]);
/** Pixels in the first view of a large image. A symbol that fills a good part of twelve megapixels is found in one of them, in a fraction of the time. */
const FIRST_VIEW = 1_500_000;
/** The largest image to enlarge, in pixels. Four times a large one is a lot of memory to spend on symbols too small to have been meant. */
const MAX_ENLARGED = 4_000_000;
/** Shortest side worth searching at a reduced scale. */
const MIN_SIDE = 60;
/** Shortest leg to look at, in pixels of the view. The smallest symbol is 8 modules along its shorter side. */
const MIN_LEG = 12;
/** Pixels a module should span while its grid is fitted: fine enough to place, coarse enough that each pixel averages out grain. */
const MIN_MODULE_PIXELS = 3;
/** How near, in modules, two pairs of legs have to be to count as the same. */
const SAME = 0.6;

const scalePoint = ({ x, y }: Point, by: number): Point => ({
  x: x * by,
  y: y * by
});

const scaleLegs = (
  { corner, first, second, module }: Legs,
  by: number
): Legs => ({
  corner: scalePoint(corner, by),
  first: scalePoint(first, by),
  second: scalePoint(second, by),
  module: module * by
});

const areSame = (a: Legs, b: Legs): boolean =>
  [
    [a.corner, b.corner],
    [a.first, b.first],
    [a.second, b.second]
  ].every(([p, q]) => Math.hypot(p.x - q.x, p.y - q.y) < SAME * a.module);

/** The views in the order to try them. */
const viewsFor = ({ width, height }: GrayImage): readonly View[] => {
  const pixels = width * height;
  const isQuick = ([scale]: View): boolean => pixels / scale ** 2 <= FIRST_VIEW;
  return [
    ...VIEWS.filter(isQuick),
    ...VIEWS.filter((view) => !isQuick(view)).toReversed(),
    ...(pixels <= MAX_ENLARGED ? [ENLARGED] : []),
    ...FAINT
  ];
};

/** Work on one frame, sharing the images derived from it. Nothing outlives the frame, so a caller can reuse its buffer. */
const readFrame = (
  original: GrayImage,
  polarities: readonly boolean[],
  sizes: typeof SYMBOL_SIZES,
  expired: () => boolean
): DataMatrixSymbol | null => {
  const shortest = Math.min(original.width, original.height);
  const grays = new Map<number, GrayImage>([[1, original]]);
  const inverses = new Map<number, GrayImage>();

  const imageAt = (scale: number, inverted: boolean): GrayImage => {
    const cache = inverted ? inverses : grays;
    const cached = cache.get(scale);
    if (cached !== undefined) return cached;
    const made = inverted
      ? invertGray(imageAt(scale, false))
      : scale < 1
        ? enlarge(original, 1 / scale)
        : downscale(imageAt(scale / 2, false), 2);
    cache.set(scale, made);
    return made;
  };

  const leftovers = new Leftovers<DataMatrixSymbol>();
  /** Legs already looked at, in pixels of the original. The same ones turn up at several scales. */
  const tried = new Map(polarities.map((inverted) => [inverted, [] as Legs[]]));

  for (const [scale, threshold] of viewsFor(original)) {
    if (scale > 1 && shortest / scale < MIN_SIDE) continue;
    if (expired()) return null;
    const gray = imageAt(scale, false);
    if (expired()) return null;
    const upright = threshold(gray);

    for (const [inverted, before] of tried) {
      if (expired()) return null;
      const matrix = inverted ? invertMatrix(upright) : upright;
      const found: Legs[] = [];
      for (const shape of findShapes(matrix, MIN_LEG, expired)) {
        if (expired()) return null;
        found.push(...findLegs(matrix, shape, MIN_LEG, expired));
      }
      // The clearest first, which are the ones with the largest modules.
      found.sort((a, b) => b.module - a.module);

      for (const inView of found) {
        if (expired()) return null;
        const legs = scaleLegs(inView, scale);
        if (before.some((other) => areSame(legs, other))) continue;
        before.push(legs);

        let working = 1;
        while (legs.module / (working * 2) >= MIN_MODULE_PIXELS) working *= 2;
        const symbol = leftovers.ofOne(
          (some) =>
            readSymbol(
              imageAt(working, inverted),
              scaleLegs(legs, 1 / working),
              sizes,
              some,
              expired
            ) ?? some.retry(expired, 1),
          ({ payload, corners }: Reading): DataMatrixSymbol => ({
            ...payload,
            format: `data_matrix`,
            cornerPoints: corners.map((corner) => scalePoint(corner, working))
          })
        );
        if (symbol !== null) return symbol;
      }
      const bent = leftovers.readBent(expired);
      if (bent !== null) return bent;
    }
  }
  return leftovers.retry(expired);
};

const POLARITIES: Readonly<
  Record<NonNullable<DataMatrixDecoderOptions["polarity"]>, readonly boolean[]>
> = {
  both: [false, true],
  "dark-on-light": [false],
  "light-on-dark": [true]
};

/** Create a decoder. It keeps nothing between frames, so one can be shared and reused freely. */
export const createDataMatrixDecoder = ({
  polarity = `both`,
  sizes,
  timeBudgetMs = 120
}: DataMatrixDecoderOptions = {}): DataMatrixDecoder => {
  const accepted = SYMBOL_SIZES.filter(
    ({ rows, columns }) => sizes?.includes(`${rows}x${columns}`) ?? true
  );
  return {
    decode: (image) => {
      const deadline =
        timeBudgetMs > 0 ? performance.now() + timeBudgetMs : Infinity;
      return readFrame(
        image,
        POLARITIES[polarity],
        accepted,
        () => performance.now() >= deadline
      );
    }
  };
};
