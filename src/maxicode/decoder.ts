/**
 * The MaxiCode decoder: pixels in, payload out.
 *
 * A symbol has three round rings in its middle, which look like little else and lie in the image as the whole symbol does. So they are looked for first, and what has none costs little.
 *
 * The threshold is used only to propose bullseyes and to follow their rings. Everything after that works on the grey image, so a module the threshold would have lost is still there when it is read.
 */

import {
  binarize,
  binarizeNarrow,
  downscale,
  enlarge,
  invertGray,
  invertMatrix
} from "../binarize.js";
import type { Transform } from "../qr/sample.js";
import { Leftovers } from "../readings.js";
import type { BitMatrix, DecodedSymbol, GrayImage } from "../types.js";
import type { MaxiCodeDecodeResult } from "./decode-matrix.js";
import { countOf, findBullseyes } from "./finder.js";
import { followRings } from "./rings.js";
import { Guesses, readSymbol, type Reading } from "./symbol.js";

/** Options for {@link createMaxiCodeDecoder}. */
export interface MaxiCodeDecoderOptions {
  /**
   * Which polarities to attempt.
   *
   * `dark-on-light` by default, where the other decoders look for both: descriptions of MaxiCode show it that way round, we know of no real symbol that is not, and looking for both nearly doubles what an image without a symbol costs. A symbol of the other polarity then fails as silence.
   */
  polarity?: `both` | `dark-on-light` | `light-on-dark`;

  /**
   * Milliseconds to spend before giving up, or `0` for no limit.
   *
   * Defaults to 120ms. The decoder checks the time between steps, so it can overrun by the length of one step.
   */
  timeBudgetMs?: number;
}

/** What a successful decode yields: what the matrix says, and where it is. */
export interface MaxiCodeSymbol
  extends MaxiCodeDecodeResult, Pick<DecodedSymbol, "cornerPoints"> {
  readonly format: `maxi_code`;
}

/** A `SymbolDecoder` whose symbols are known to be MaxiCode. */
export interface MaxiCodeDecoder {
  decode(image: GrayImage): MaxiCodeSymbol | null;
}

/** A scale to search at, how to threshold it, and whether to look for bullseyes that something is over a part of. */
type View = readonly [
  scale: number,
  threshold: (image: GrayImage) => BitMatrix,
  mayBeDamaged: boolean
];

/** The views that find nearly everything, the most detailed first. */
const VIEWS: readonly View[] = [1, 2, 4, 8].map((scale) => [
  scale,
  binarize,
  false
]);
/** For modules under two pixels. */
const ENLARGED: View = [0.5, binarize, false];

/** For blurred and faint symbols. */
const BLURRED: readonly View[] = [1, 2, 4, 8].map((scale) => [
  scale,
  binarizeNarrow,
  false
]);
/** Pixels in the first view of a large image. A symbol that fills a good part of twelve megapixels is found in one of them, in a fraction of the time. */
const FIRST_VIEW = 1_500_000;
/** Pixels in the largest image to go over for blur, and to enlarge. Each is one step that is not interrupted, and what is that small in an image that large is seldom a symbol. */
const MAX_BLURRED = 2_500_000;
const MAX_ENLARGED = 1_000_000;
/** Pixels a module should span while its grid is fitted: fine enough to place, coarse enough that each pixel averages out grain. */
const MIN_MODULE_PIXELS = 3;
/** The views in the order to try them. */
const viewsFor = ({ width, height }: GrayImage): readonly View[] => {
  const pixels = width * height;
  const isWithin =
    (most: number) =>
    ([scale]: View): boolean =>
      pixels / scale ** 2 <= most;
  const isQuick = isWithin(FIRST_VIEW);
  const sharp = [
    ...VIEWS.filter(isQuick),
    ...VIEWS.filter((view) => !isQuick(view)).toReversed()
  ];
  return [
    ...sharp,
    ...sharp.map(([scale, threshold]): View => [scale, threshold, true]),
    ...BLURRED.filter(isWithin(MAX_BLURRED)),
    ...(pixels <= MAX_ENLARGED ? [ENLARGED] : [])
  ];
};

/** How near the middles of two bullseyes have to be to count as the same, in modules, and how near in size. */
const SAME_PLACE = 0.4;
const SAME_SIZE = 0.08;

/** A grid for an image that is so many times as large. */
const scaleGrid = (grid: Transform, by: number): Transform => ({
  ...grid,
  a11: grid.a11 * by,
  a12: grid.a12 * by,
  a21: grid.a21 * by,
  a22: grid.a22 * by,
  a31: grid.a31 * by,
  a32: grid.a32 * by
});

/** Bullseyes that have been tried. */
class Tried {
  /** The middle of each and how it lies there. Numbers and not objects, because there can be thousands. */
  readonly #seen: number[] = [];

  /** Whether one like this has been, adding it if not. */
  has(grid: Transform, module: number): boolean {
    const own = [
      grid.a31,
      grid.a32,
      // The same whichever way it is turned.
      Math.hypot(grid.a11, grid.a21),
      Math.hypot(grid.a12, grid.a22)
    ];
    const seen = this.#seen;
    for (let at = 0; at < seen.length; at += own.length) {
      const isSame = own.every(
        (value, i) =>
          Math.abs(value - seen[at + i]) <
          (i < 2 ? SAME_PLACE : SAME_SIZE) * module
      );
      if (isSame) return true;
    }
    seen.push(...own);
    return false;
  }
}

/** Work on one frame, sharing the images derived from it. Nothing outlives the frame, so a caller can reuse its buffer. */
const readFrame = (
  original: GrayImage,
  polarities: readonly boolean[],
  expired: () => boolean
): MaxiCodeSymbol | null => {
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

  const leftovers = new Leftovers<MaxiCodeSymbol>();
  const guesses = new Guesses();
  /** The same bullseyes turn up at several scales. */
  const tried = new Map(
    polarities.map((inverted) => [inverted, new Tried()] as const)
  );

  /** Those that are gone over twice. */
  const thresholded = new Map<number, BitMatrix>();

  for (const [scale, threshold, mayBeDamaged] of viewsFor(original)) {
    if (expired()) return null;
    const gray = imageAt(scale, false);
    if (expired()) return null;
    const known = mayBeDamaged ? thresholded.get(scale) : undefined;
    const upright = known ?? threshold(gray);
    if (threshold === binarize) thresholded.set(scale, upright);

    for (const [inverted, before] of tried) {
      if (expired()) return null;
      const matrix = inverted ? invertMatrix(upright) : upright;
      const found = findBullseyes(matrix, mayBeDamaged, expired);
      // The clearest first, which are the ones with the largest modules.
      const order = Uint32Array.from({ length: countOf(found) }, (_, i) => i);
      order.sort((a, b) => found[3 * b + 2] - found[3 * a + 2]);

      for (const at of order) {
        if (expired()) return null;
        const inView = found[3 * at + 2];
        const rings = followRings(
          matrix,
          { x: found[3 * at], y: found[3 * at + 1] },
          inView
        );
        if (rings === null) continue;
        const module = inView * scale;
        const grid = scaleGrid(rings.grid, scale);
        if (before.has(grid, module)) continue;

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
              { ...rings, grid: scaleGrid(grid, 1 / working) },
              guesses,
              some,
              expired
            ) ?? some.retry(expired, 1),
          ({ payload, corners }: Reading): MaxiCodeSymbol => ({
            ...payload,
            format: `maxi_code`,
            cornerPoints: corners.map(({ x, y }) => ({
              x: x * working,
              y: y * working
            }))
          })
        );
        if (symbol !== null) return symbol;
        // Its primary message was sound, so there is a symbol here, and it goes before what is still to be looked at.
        const bent = leftovers.readBent(expired);
        if (bent !== null) return bent;
      }
    }
  }
  return leftovers.retry(expired);
};

const POLARITIES: Readonly<
  Record<NonNullable<MaxiCodeDecoderOptions["polarity"]>, readonly boolean[]>
> = {
  both: [false, true],
  "dark-on-light": [false],
  "light-on-dark": [true]
};

/** Create a decoder. It keeps nothing between frames, so one can be shared and reused freely. */
export const createMaxiCodeDecoder = ({
  polarity = `dark-on-light`,
  timeBudgetMs = 120
}: MaxiCodeDecoderOptions = {}): MaxiCodeDecoder => ({
  decode: (image) => {
    const deadline =
      timeBudgetMs > 0 ? performance.now() + timeBudgetMs : Infinity;
    return readFrame(
      image,
      POLARITIES[polarity],
      () => performance.now() >= deadline
    );
  }
});
