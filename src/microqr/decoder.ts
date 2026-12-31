/**
 * The Micro QR decoder: pixels in, payload out.
 *
 * A symbol has one finder pattern, the one that QR has three of. They are found as QR's are, on a thresholded image and at several scales, and then everything is done on the grey image: a module the threshold would have lost is still there when it is read.
 */

import { squareOf } from "../aztec/finder.js";
import {
  binarize,
  binarizeLocalMean,
  downscale,
  enlarge,
  invertGray,
  invertMatrix
} from "../binarize.js";
import type { Corners } from "../datamatrix/grid.js";
import { searchFinders, type FinderCandidate } from "../qr/finders.js";
import type {
  BitMatrix,
  DecodedSymbol,
  GrayImage,
  MicroQrVersion,
  Point
} from "../types.js";
import { DEFAULT_VERSIONS, type MicroQrDecodeResult } from "./decode-matrix.js";
import { Leftovers } from "../readings.js";
import { readSymbol, type Reading } from "./symbol.js";

/** Options for {@link createMicroQrDecoder}. */
export interface MicroQrDecoderOptions {
  /**
   * Which polarities to attempt.
   *
   * `both` by default. Naming one takes less time, and a symbol of the other then fails as silence.
   */
  polarity?: `both` | `dark-on-light` | `light-on-dark`;

  /**
   * Which versions of symbol to accept: `["M2", "M3", "M4"]` by default.
   *
   * M1 is left out because there is next to nothing to it, up to five digits and two codewords to check them by. Ask for it if you print it.
   */
  versions?: readonly MicroQrVersion[];

  /**
   * Milliseconds to spend before giving up, or `0` for no limit.
   *
   * Defaults to 120ms. The decoder checks the time between steps, so it can overrun by the length of one step.
   */
  timeBudgetMs?: number;
}

/** What a successful decode yields: what the matrix says, and where it is. */
export interface MicroQrSymbol
  extends MicroQrDecodeResult, Pick<DecodedSymbol, "cornerPoints"> {
  readonly format: `micro_qr_code`;
}

/** A `SymbolDecoder` whose symbols are known to be Micro QR. */
export interface MicroQrDecoder {
  decode(image: GrayImage): MicroQrSymbol | null;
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
/** For symbols too faint for a threshold that ignores low contrast. */
const FAINT: readonly View[] = [1, 2, 4].map((scale) => [
  scale,
  binarizeLocalMean
]);
/** Pixels in the first view of a large image. A symbol that fills a good part of twelve megapixels is found in one of them, in a fraction of the time. */
const FIRST_VIEW = 1_500_000;
/** Pixels in the largest image to go over for faint symbols, and to enlarge. Each is one step that is not interrupted, and what is that small in an image that large is seldom a symbol. */
const MAX_FAINT = 2_500_000;
const MAX_ENLARGED = 1_000_000;
/** Pixels a module should span while its grid is fitted: fine enough to place, coarse enough that each pixel averages out grain. */
const MIN_MODULE_PIXELS = 3;
/** Changes of colour from the middle of a finder to the outside of its dark ring. */
const RING_END = 3;
/** How near, in modules, the middles of two finders have to be to count as the same, and how near every corner has to be once they are settled. */
const SAME = 0.5;
const SAME_SETTLED = 0.15;
/** Modules along the side of a finder that is settled. */
const SETTLED = 9;

/** Pixels in the largest image to try as a symbol that was cut out without any paper, and how far from square it may be. */
const MAX_CUT_OUT = 1_000_000;
const MAX_OBLONG = 1.25;
/** The paper to lay round one, as a share of its side: two modules of the smallest symbol. */
const PAPER = 2 / 11;

/** Modules from the middle of its finder to the edges of the image, where it would be 3.5 if the cut were perfect. */
const IN_CORNER = 6;

/** The image with a margin of one brightness round it. */
const surround = (
  { data, width, height }: GrayImage,
  margin: number,
  brightness: number
): GrayImage => {
  const across = width + 2 * margin;
  const down = height + 2 * margin;
  const padded = new Uint8ClampedArray(across * down).fill(brightness);
  for (let y = 0; y < height; y++) {
    padded.set(
      data.subarray(y * width, (y + 1) * width),
      (y + margin) * across + margin
    );
  }
  return { data: padded, width: across, height: down };
};

const scaleCorners = ([a, b, c, d]: Corners, by: number): Corners => {
  const scale = ({ x, y }: Point): Point => ({ x: x * by, y: y * by });
  return [scale(a), scale(b), scale(c), scale(d)];
};

/** The views in the order to try them. */
const viewsFor = ({ width, height }: GrayImage): readonly View[] => {
  const pixels = width * height;
  const isWithin =
    (most: number) =>
    ([scale]: View): boolean =>
      pixels / scale ** 2 <= most;
  const isQuick = isWithin(FIRST_VIEW);
  return [
    ...VIEWS.filter(isQuick),
    ...VIEWS.filter((view) => !isQuick(view)).toReversed(),
    ...FAINT.filter(isWithin(MAX_FAINT)),
    ...(pixels <= MAX_ENLARGED ? [ENLARGED] : [])
  ];
};

/**
 * Every finder that was gone into in a frame, one list for each polarity.
 *
 * The same one is found again at the next scale and with the next threshold. Reading it starts from the same pixels each time, so unless it settled somewhere else there is nothing new to learn, and an ordinary QR code used to take most of a second that way.
 */
class Settled {
  readonly #finders: Corners[] = [];

  /** Whether this one was here before. If not, it has been now. */
  isKnown(finder: Corners): boolean {
    const [a, b] = finder;
    const near = (SAME_SETTLED * Math.hypot(b.x - a.x, b.y - a.y)) / SETTLED;
    // The first corner is whichever was furthest from the middle, so the same four may start with any of them.
    const isSame = this.#finders.some((other) =>
      finder.every(({ x, y }) =>
        other.some((corner) => Math.hypot(corner.x - x, corner.y - y) < near)
      )
    );
    if (!isSame) this.#finders.push(finder);
    return isSame;
  }
}

/** Work on one frame, sharing the images derived from it. `margin` is how much paper was laid round the image, which places are given without. Nothing outlives the frame, so a caller can reuse its buffer. */
const readFrame = (
  original: GrayImage,
  polarities: readonly boolean[],
  versions: readonly MicroQrVersion[],
  expired: () => boolean,
  margin = 0
): MicroQrSymbol | null => {
  const grays = new Map<number, GrayImage>([[1, original]]);
  const inverses = new Map<number, GrayImage>();
  const leftovers = new Leftovers<MicroQrSymbol>();
  const settled = new Map(polarities.map((key) => [key, new Settled()]));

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

  const readFinder = (
    { x, y, module, matrix }: FinderCandidate,
    scale: number,
    inverted: boolean
  ): MicroQrSymbol | null => {
    const outline = squareOf(matrix, { x, y }, module, RING_END);
    if (outline === null) return null;
    let working = 1;
    while ((module * scale) / (working * 2) >= MIN_MODULE_PIXELS) working *= 2;
    if (inverted) {
      // Making the copy to work on is a step of its own, and turning it over is another.
      imageAt(working, false);
      if (expired()) return null;
    }
    return leftovers.ofOne(
      (some) =>
        readSymbol(
          imageAt(working, inverted),
          scaleCorners(outline, scale / working),
          versions,
          (finder) =>
            settled.get(inverted)?.isKnown(scaleCorners(finder, working)) ??
            false,
          some,
          expired
        ) ?? some.retry(expired, 1),
      ({ payload, corners }: Reading): MicroQrSymbol => ({
        ...payload,
        format: `micro_qr_code`,
        cornerPoints: scaleCorners(corners, working).map((corner) => ({
          x: corner.x - margin,
          y: corner.y - margin
        }))
      })
    );
  };

  /** Whether a finder is where it has to be in a symbol that was cut out. */
  const isInCorner = (
    { x, y, module }: FinderCandidate,
    scale: number
  ): boolean => {
    const furthest = margin + IN_CORNER * module * scale;
    return [
      [x, original.width],
      [y, original.height]
    ].every(
      ([at, side]) => Math.min(at * scale, side - at * scale) <= furthest
    );
  };

  for (const [scale, threshold] of viewsFor(original)) {
    if (expired()) return null;
    const gray = imageAt(scale, false);
    if (expired()) return null;
    const upright = threshold(gray);

    for (const inverted of polarities) {
      if (expired()) return null;
      const matrix = inverted ? invertMatrix(upright) : upright;
      const search = searchFinders(matrix, expired);
      const tried: FinderCandidate[] = [];
      for (const some of [() => search.clearest, search.all]) {
        for (const candidate of some()) {
          if (expired()) return null;
          const isTried = tried.some(
            ({ x, y }) =>
              Math.hypot(x - candidate.x, y - candidate.y) <
              SAME * candidate.module
          );
          if (isTried) continue;
          tried.push(candidate);
          if (margin > 0 && !isInCorner(candidate, scale)) continue;
          const symbol = readFinder(candidate, scale, inverted);
          if (symbol !== null) return symbol;
        }
      }
      const bent = leftovers.readBent(expired);
      if (bent !== null) return bent;
    }
  }
  return leftovers.retry(expired);
};

const POLARITIES: Readonly<
  Record<NonNullable<MicroQrDecoderOptions["polarity"]>, readonly boolean[]>
> = {
  both: [false, true],
  "dark-on-light": [false],
  "light-on-dark": [true]
};

/** Read an image that is a symbol from edge to edge, by laying paper round it. A finder has no outline where the image ends. */
const readCutOut = (
  original: GrayImage,
  polarities: readonly boolean[],
  versions: readonly MicroQrVersion[],
  expired: () => boolean
): MicroQrSymbol | null => {
  const { width, height } = original;
  const longer = Math.max(width, height);
  if (longer > MAX_OBLONG * Math.min(width, height)) return null;
  if (width * height > MAX_CUT_OUT) return null;
  const margin = Math.ceil(PAPER * longer);
  for (const inverted of polarities) {
    if (expired()) return null;
    const symbol = readFrame(
      surround(original, margin, inverted ? 0 : 255),
      [inverted],
      versions,
      expired,
      margin
    );
    if (symbol !== null) return symbol;
  }
  return null;
};

/** Create a decoder. It keeps nothing between frames, so one can be shared and reused freely. */
export const createMicroQrDecoder = ({
  polarity = `both`,
  versions = DEFAULT_VERSIONS,
  timeBudgetMs = 120
}: MicroQrDecoderOptions = {}): MicroQrDecoder => ({
  decode: (image) => {
    const deadline =
      timeBudgetMs > 0 ? performance.now() + timeBudgetMs : Infinity;
    const expired = (): boolean => performance.now() >= deadline;
    const polarities = POLARITIES[polarity];
    return (
      readFrame(image, polarities, versions, expired) ??
      readCutOut(image, polarities, versions, expired)
    );
  }
});
