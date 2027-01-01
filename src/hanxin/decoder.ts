/**
 * The Han Xin decoder: pixels in, payload out.
 *
 * A symbol has a pattern at each corner. They are found as a QR code's are, on a thresholded image and at several scales, and those that point the right way are taken together. Where exactly they and the lines between them are is measured on the grey image, and the modules are read from the thresholded one.
 */

import {
  binarize,
  downscale,
  enlarge,
  invertGray,
  invertMatrix
} from "../binarize.js";
import type { Corners } from "../datamatrix/grid.js";
import { Leftovers } from "../readings.js";
import type { BitMatrix, DecodedSymbol, GrayImage, Point } from "../types.js";
import type { UndeclaredCharset } from "./bitstream.js";
import type { HanXinDecodeResult } from "./decode-matrix.js";
import { searchCorners } from "./finders.js";
import type { Finders } from "./grid.js";
import { groupCorners, type Group } from "./groups.js";
import {
  readSymbol,
  type Picture,
  type Reading,
  type Frame
} from "./symbol.js";

/** Options for {@link createHanXinDecoder}. */
export interface HanXinDecoderOptions {
  /**
   * Which polarities to attempt.
   *
   * `both` by default. Naming one takes less time, and a symbol of the other then fails as silence.
   */
  polarity?: `both` | `dark-on-light` | `light-on-dark`;

  /**
   * The character set of bytes that declare none.
   *
   * Without it they are taken for UTF-8 if they are valid UTF-8, or else for GB 18030, or else for ISO-8859-1. Short text can be valid in more than one of them, and then this is the only way to have it right: `gb18030` for symbols that say `10元`, `iso-8859-1` for those that say `Größe`. It changes nothing where a character set is declared, or where some of the text is packed as Chinese.
   */
  undeclaredCharset?: UndeclaredCharset;

  /**
   * Milliseconds to spend before giving up, or `0` for no limit.
   *
   * Defaults to 120ms. The decoder checks the time between steps, so it can overrun by the length of one step.
   */
  timeBudgetMs?: number;
}

/** What a successful decode yields: what the matrix says, and where it is. */
export interface HanXinSymbol
  extends HanXinDecodeResult, Pick<DecodedSymbol, "cornerPoints"> {
  readonly format: `han_xin`;
}

/** A `SymbolDecoder` whose symbols are known to be Han Xin. */
export interface HanXinDecoder {
  decode(image: GrayImage): HanXinSymbol | null;
}

/** The scales to search at, the most detailed first. */
const SCALES = [1, 2, 4, 8] as const;
/** Twice the size, to read small modules in. */
const ENLARGED = 0.5;
/** Pixels in the first view of a large image. A symbol that fills a good part of twelve megapixels is found in one of them, in a fraction of the time. */
const FIRST_VIEW = 1_500_000;
/** Pixels in the largest image to enlarge. It is one step that is not interrupted. */
const MAX_ENLARGED = 1_000_000;
/** Pixels a module should span while its grid is fitted and it is read. */
const MIN_MODULE_PIXELS = 4;
/** How near, in modules, corner patterns have to be to count as the same ones. */
const SAME = 0.15;

/** The scales in the order to try them. */
const scalesFor = ({ width, height }: GrayImage): readonly number[] => {
  const pixels = width * height;
  const isQuick = (scale: number): boolean => pixels / scale ** 2 <= FIRST_VIEW;
  return [
    ...SCALES.filter(isQuick),
    ...SCALES.filter((scale) => !isQuick(scale)).toReversed()
  ];
};

const scaleCorners = ([a, b, c, d]: Corners, by: number): Corners => {
  const scale = ({ x, y }: Point): Point => ({ x: x * by, y: y * by });
  return [scale(a), scale(b), scale(c), scale(d)];
};

/** Black and white, as an image to look at modules in. */
const drawn = ({ bits, width, height }: BitMatrix): GrayImage => {
  const data = new Uint8ClampedArray(bits.length);
  for (let i = 0; i < bits.length; i++) data[i] = bits[i] === 1 ? 0 : 255;
  return { data, width, height };
};

/**
 * The corner patterns of every symbol that was gone into in a frame.
 *
 * The same ones are found again at the next scale, and unless they came to lie somewhere else there is nothing new to learn.
 */
class Settled {
  readonly #symbols: Array<ReadonlyArray<Point | null>> = [];

  /** Whether these were here before. If not, they have been now. */
  isKnown(finders: Finders, scale: number): boolean {
    const near = finders.map((finder) =>
      finder === null ? 0 : SAME * scale * Math.hypot(finder.ux, finder.uy)
    );
    const places = finders.map(
      (finder) =>
        finder && {
          x: (finder.x + 0.5) * scale,
          y: (finder.y + 0.5) * scale
        }
    );
    const isSame = this.#symbols.some((other) =>
      places.every((place, i) => {
        const before = other[i];
        if (place === null || before === null) return place === before;
        return Math.hypot(before.x - place.x, before.y - place.y) < near[i];
      })
    );
    if (!isSame) this.#symbols.push(places);
    return isSame;
  }
}

/** Modules at a group's corners, in pixels: those at the smallest. */
const moduleOf = ({ corners }: Group): number =>
  Math.min(
    ...corners.flatMap((corner) =>
      (corner?.sides ?? []).map(({ module }) => module)
    )
  );

/** Work on one frame, sharing the images derived from it. Nothing outlives the frame, so a caller can reuse its buffer. */
const readFrame = (
  original: GrayImage,
  polarities: readonly boolean[],
  undeclaredCharset: UndeclaredCharset | undefined,
  expired: () => boolean
): HanXinSymbol | null => {
  const grays = new Map<number, GrayImage>([[1, original]]);
  const inverses = new Map<number, GrayImage>();
  const thresholds = new Map<number, BitMatrix>();
  const pictures = new Map<string, Picture>();
  const leftovers = new Leftovers<HanXinSymbol>();
  const settled = new Map(polarities.map((key) => [key, new Settled()]));
  const frame: Frame = { readings: 0, undeclaredCharset };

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
  const thresholdAt = (scale: number): BitMatrix => {
    const made = thresholds.get(scale) ?? binarize(imageAt(scale, false));
    thresholds.set(scale, made);
    return made;
  };
  /** `null` if the time is over before all of it is made. */
  const pictureAt = (scale: number, inverted: boolean): Picture | null => {
    const name = `${scale} ${inverted}`;
    const cached = pictures.get(name);
    if (cached !== undefined) return cached;
    imageAt(scale, false);
    if (expired()) return null;
    const upright = thresholdAt(scale);
    if (expired()) return null;
    const matrix = inverted ? invertMatrix(upright) : upright;
    const thresholded = drawn(matrix);
    if (expired()) return null;
    const made = { gray: imageAt(scale, inverted), thresholded };
    pictures.set(name, made);
    return made;
  };

  const readGroup = (
    group: Group,
    scale: number,
    inverted: boolean
  ): HanXinSymbol | null => {
    const module = moduleOf(group) * scale;
    let working = 1;
    while (module / (working * 2) >= MIN_MODULE_PIXELS) working *= 2;
    const { width, height } = original;
    if (module < MIN_MODULE_PIXELS && width * height <= MAX_ENLARGED) {
      working = ENLARGED;
    }
    const picture = pictureAt(working, inverted);
    if (picture === null) return null;
    return leftovers.ofOne(
      (some) =>
        readSymbol(
          picture,
          group,
          scale / working,
          (finders) =>
            settled.get(inverted)?.isKnown(finders, working) ?? false,
          frame,
          some,
          expired
        ),
      ({ payload, corners }: Reading): HanXinSymbol => ({
        ...payload,
        format: `han_xin`,
        cornerPoints: scaleCorners(corners, working)
      })
    );
  };

  for (const scale of scalesFor(original)) {
    if (expired()) return null;
    imageAt(scale, false);
    if (expired()) return null;
    const upright = thresholdAt(scale);
    for (const inverted of polarities) {
      if (expired()) return null;
      const matrix = inverted ? invertMatrix(upright) : upright;
      for (const group of groupCorners(searchCorners(matrix, expired))) {
        if (expired()) return null;
        const symbol = readGroup(group, scale, inverted);
        if (symbol !== null) return symbol;
      }
      const bent = leftovers.readBent(expired);
      if (bent !== null) return bent;
    }
  }
  return null;
};

const POLARITIES: Readonly<
  Record<NonNullable<HanXinDecoderOptions["polarity"]>, readonly boolean[]>
> = {
  both: [false, true],
  "dark-on-light": [false],
  "light-on-dark": [true]
};

/** Create a decoder. It keeps nothing between frames, so one can be shared and reused freely. */
export const createHanXinDecoder = ({
  polarity = `both`,
  undeclaredCharset,
  timeBudgetMs = 120
}: HanXinDecoderOptions = {}): HanXinDecoder => ({
  decode: (image) => {
    const deadline =
      timeBudgetMs > 0 ? performance.now() + timeBudgetMs : Infinity;
    const expired = (): boolean => performance.now() >= deadline;
    return readFrame(image, POLARITIES[polarity], undeclaredCharset, expired);
  }
});
