/**
 * The Aztec decoder: pixels in, payload out.
 *
 * A symbol has its finder in the middle, a bullseye of square rings that looks like little else, and round that a short message of its own that says how large the symbol is. Both are found and read before anything else is looked at, so what is not a symbol costs little.
 *
 * The threshold is used only to propose bullseyes. Everything after that works on the grey image, so a module the threshold would have lost is still there when it is read.
 */

import {
  binarize,
  blur,
  downscale,
  enlarge,
  invertGray,
  invertMatrix
} from "../binarize.js";
import type { Corners } from "../datamatrix/grid.js";
import type {
  AztecKind,
  BitMatrix,
  DecodedSymbol,
  GrayImage,
  Point
} from "../types.js";
import type { AztecDecodeResult } from "./decode-matrix.js";
import { countOf, findBullseyes, squareOf } from "./finder.js";
import { Leftovers } from "../readings.js";
import { readSymbol, type Reading } from "./symbol.js";

/** Options for {@link createAztecDecoder}. */
export interface AztecDecoderOptions {
  /**
   * Which polarities to attempt.
   *
   * `both` by default, because the standard allows light on dark. Naming one takes less time, and a symbol of the other then fails as silence.
   */
  polarity?: `both` | `dark-on-light` | `light-on-dark`;

  /**
   * Which kinds of symbol to accept: `["compact", "full"]` by default.
   *
   * Runes are left out because there is next to nothing to them, 28 modules that hold a number up to 255. Ask for them if you print them.
   */
  kinds?: readonly AztecKind[];

  /**
   * Milliseconds to spend before giving up, or `0` for no limit.
   *
   * Defaults to 120ms. The decoder checks the time between steps, so it can overrun by the length of one step.
   */
  timeBudgetMs?: number;
}

/** What a successful decode yields: what the matrix says, and where it is. */
export interface AztecSymbol
  extends AztecDecodeResult, Pick<DecodedSymbol, "cornerPoints"> {
  readonly format: `aztec`;
}

/** A `SymbolDecoder` whose symbols are known to be Aztec. */
export interface AztecDecoder {
  decode(image: GrayImage): AztecSymbol | null;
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

/** Half the side of the square that a pixel is compared with in a blurred image. */
const NARROW = 3;

/**
 * Threshold each pixel against the average of the few round it.
 *
 * Blur of half a module leaves a third of the contrast between the rings of a bullseye and all of that between the bullseye and its surroundings, so against an average over several modules the rings come out as one blot. An average over about two keeps them apart, and does as well where there is little contrast to begin with. In everything larger it leaves only the outlines, which is why there is one of these to each scale.
 */
const binarizeNarrow = (image: GrayImage): BitMatrix => {
  const { data, width, height } = image;
  const average = blur(image, NARROW).data;
  const bits = new Uint8Array(data.length);
  for (let i = 0; i < bits.length; i++) {
    bits[i] = data[i] < average[i] ? 1 : 0;
  }
  return { bits, width, height };
};
/** For blurred and faint symbols. */
const BLURRED: readonly View[] = [1, 2, 4, 8].map((scale) => [
  scale,
  binarizeNarrow
]);
/** Pixels in the first view of a large image. A symbol that fills a good part of twelve megapixels is found in one of them, in a fraction of the time. */
const FIRST_VIEW = 1_500_000;
/** Pixels in the largest image to go over for blur, and to enlarge. Each is one step that is not interrupted, and what is that small in an image that large is seldom a symbol. */
const MAX_BLURRED = 2_500_000;
const MAX_ENLARGED = 1_000_000;
/** Pixels a module should span while its grid is fitted: fine enough to place, coarse enough that each pixel averages out grain. */
const MIN_MODULE_PIXELS = 3;
/** How near, in modules, the corners of two bullseyes have to be to count as the same. */
const SAME = 0.5;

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
    ...BLURRED.filter(isWithin(MAX_BLURRED)),
    ...(pixels <= MAX_ENLARGED ? [ENLARGED] : [])
  ];
};

/** Bullseyes that have been tried. */
class Tried {
  /** The middle of each, and then its corners. Numbers and not objects, because there can be thousands. */
  readonly #seen: number[] = [];

  /** Whether one with these corners has been, adding it if not. The corners may start anywhere. */
  has(corners: Corners, module: number): boolean {
    const seen = this.#seen;
    const isNear = (at: number, { x, y }: Point): boolean =>
      Math.abs(x - seen[at]) < SAME * module &&
      Math.abs(y - seen[at + 1]) < SAME * module;
    const middle = { x: 0, y: 0 };
    for (const { x, y } of corners) {
      middle.x += x / 4;
      middle.y += y / 4;
    }
    for (let at = 0; at < seen.length; at += 10) {
      if (!isNear(at, middle)) continue;
      const first = corners.findIndex((corner) => isNear(at + 2, corner));
      if (first < 0) continue;
      const isSame = corners.every((_, i) =>
        isNear(at + 2 + 2 * i, corners[(first + i) % 4])
      );
      if (isSame) return true;
    }
    seen.push(middle.x, middle.y);
    for (const { x, y } of corners) seen.push(x, y);
    return false;
  }
}

/** Work on one frame, sharing the images derived from it. Nothing outlives the frame, so a caller can reuse its buffer. */
const readFrame = (
  original: GrayImage,
  polarities: readonly boolean[],
  kinds: readonly AztecKind[],
  expired: () => boolean
): AztecSymbol | null => {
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

  const leftovers = new Leftovers<AztecSymbol>();
  /** The same bullseyes turn up at several scales. */
  const tried = new Map(
    polarities.map((inverted) => [inverted, new Tried()] as const)
  );

  for (const [scale, threshold] of viewsFor(original)) {
    if (expired()) return null;
    const gray = imageAt(scale, false);
    if (expired()) return null;
    const upright = threshold(gray);

    for (const [inverted, before] of tried) {
      if (expired()) return null;
      const matrix = inverted ? invertMatrix(upright) : upright;
      const found = findBullseyes(matrix, scale >= 1, expired);
      // The clearest first, which are the ones with the largest modules.
      const order = Uint32Array.from({ length: countOf(found) }, (_, i) => i);
      order.sort((a, b) => found[3 * b + 2] - found[3 * a + 2]);

      for (const at of order) {
        if (expired()) return null;
        const inView = found[3 * at + 2];
        const outline = squareOf(
          matrix,
          { x: found[3 * at], y: found[3 * at + 1] },
          inView
        );
        if (outline === null) continue;
        const square = scaleCorners(outline, scale);
        const module = inView * scale;
        if (before.has(square, module)) continue;

        let working = 1;
        while (module / (working * 2) >= MIN_MODULE_PIXELS) working *= 2;
        if (inverted) {
          // Making the copy to work on is a step of its own, and turning it over is another.
          imageAt(working, false);
          if (expired()) return null;
        }
        const symbol = leftovers.ofOne(
          (some) =>
            readSymbol(
              imageAt(working, inverted),
              scaleCorners(square, 1 / working),
              kinds,
              some,
              expired
            ) ?? some.retry(expired, 1),
          ({ payload, corners }: Reading): AztecSymbol => ({
            ...payload,
            format: `aztec`,
            cornerPoints: scaleCorners(corners, working)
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
  Record<NonNullable<AztecDecoderOptions["polarity"]>, readonly boolean[]>
> = {
  both: [false, true],
  "dark-on-light": [false],
  "light-on-dark": [true]
};

/** Create a decoder. It keeps nothing between frames, so one can be shared and reused freely. */
export const createAztecDecoder = ({
  polarity = `both`,
  kinds = [`compact`, `full`],
  timeBudgetMs = 120
}: AztecDecoderOptions = {}): AztecDecoder => ({
  decode: (image) => {
    const deadline =
      timeBudgetMs > 0 ? performance.now() + timeBudgetMs : Infinity;
    return readFrame(
      image,
      POLARITIES[polarity],
      kinds,
      () => performance.now() >= deadline
    );
  }
});
