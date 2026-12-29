/**
 * The QR decoder: pixels in, payload out.
 *
 * It looks for a symbol the way it would be drawn. Finders are detected at several scales, and three that could belong to one symbol are posed on the grey image. The timing and format patterns, which need nothing but those poses, say whether they do. If so, a grid is laid over the symbol, flat to begin with and then over the shapes that paper takes, every module is read with a confidence, and Reed-Solomon works from those.
 *
 * The threshold is used only to propose finders. Everything it would have thrown away, such as a module washed out by glare or blurred into its neighbour, is still there when the modules are read, so one pass through this reads what used to take a ladder of retries with different filters.
 *
 * Most frames from a camera hold no symbol, and most symbols read at the first attempt. The order of work follows from both: cheap evidence is gathered before anything is built on it, and what only rescues hard symbols comes last, where a time budget can cut it off.
 */

import {
  binarize,
  binarizeLocalMean,
  downscale,
  enlarge,
  invertGray,
  invertMatrix
} from "../binarize.js";
import type {
  BitMatrix,
  GrayImage,
  Point,
  QrDecoder,
  QrSymbol
} from "../types.js";
import {
  detectFinders,
  searchFinders,
  type FinderCandidate,
  type FinderSearch
} from "./finders.js";
import {
  createLayers,
  ALIGNMENT_REACH,
  findersOf,
  laidThrough,
  outlineOn,
  poseOn,
  type Anchor
} from "./grid.js";
import {
  FINDER_CENTER,
  formatEvidence,
  moduleSize,
  rankSizes,
  refineFinder,
  roughTrio,
  seekAlignment,
  type CandidateTrio,
  type Pose,
  type SizeGuess,
  type Trio
} from "./pose.js";
import { Leftovers } from "../readings.js";
import type { Attempts } from "../patches.js";
import {
  apart,
  layShapes,
  outlineGrid,
  sampleGrid,
  type Grid,
  type Layer,
  type Settled
} from "../shapes.js";
import { decodeSoft, rankFormats, type RepairedBlocks } from "./soft-decode.js";
import { equalize, softModules, transpose } from "./soft-modules.js";
import { completePairs, rankTrios } from "./trios.js";

/** Options for {@link createQrDecoder}. */
export interface QrDecoderOptions {
  /**
   * Which polarities to attempt.
   *
   * `both` by default. `dark-on-light` is the conventional rendering and is marginally faster. Choose it only when you control every symbol the scanner will ever see, because a light-on-dark symbol then fails as silence.
   */
  polarity?: `both` | `dark-on-light` | `light-on-dark`;

  /**
   * Milliseconds to spend before giving up, or `0` for no limit.
   *
   * A frame that holds a readable symbol usually takes a fraction of the default, whatever this is set to. The budget is for the frames that hold none and for the ones that are hard to read, and in a camera loop the next frame is a better investment than more work on this one.
   *
   * Defaults to 120ms. The decoder checks the time between steps, so it can overrun by the length of one step: a few tens of milliseconds on a desktop for a frame of two megapixels. Set `0` when decoding a still image, where there is no next frame.
   */
  timeBudgetMs?: number;
}

/** A thresholded image to look for finders in, and the grey image it came from, both with the symbol dark. */
interface View {
  /** Pixels of the original image per pixel of this one. */
  readonly scale: number;
  readonly inverted: boolean;
  readonly image: GrayImage;
  readonly finders: FinderSearch;
}

/** Three finders judged to be one symbol, on the image that suits its module size. */
interface Sighting {
  readonly trio: Trio;
  readonly image: GrayImage;
  readonly scale: number;
  readonly sizes: readonly SizeGuess[];
}

/** A symbol that was there but would not read, kept for when nothing easier turns up. */
interface Retry {
  readonly sighting: Sighting;
  readonly guess: SizeGuess;
  /** Ways to lay it, one for each fourth corner it could have. */
  readonly layers: readonly Layer[];
  /** The grids it was read through. */
  readonly tried: Grid[];
  readonly repaired: RepairedBlocks;
  readonly evidence: number;
}

/** What one attempt at reading a grid came to. */
interface Reading {
  readonly symbol: QrSymbol | null;
  /** The best format agreement seen, which says how nearly it read. */
  readonly format: number;
}

/** Scales to search, in the order most likely to pay. Half size comes first: it costs a quarter as much and averages away the grain that hides finders at full size. */
const SCALES = [2, 1, 4, 8] as const;
/** Shortest side worth searching at a reduced scale. */
const MIN_SIDE = 100;

/** Trios to pose on each view. */
const MAX_TRIOS = 12;
/** Correlation below which a finder's place holds something else. */
const MIN_POSE = 0.45;
/** Format and timing evidence needed before a grid is laid. Of the trios found in 1,839 photographs without a QR symbol, 9 in 10 fall below this, and no symbol that reads does. */
const MIN_EVIDENCE = 0.55;

/** Agreement at which a failed reading is worth working on. */
const PROMISING = { format: 0.4, timing: 0.35 } as const;
/** Agreement at which it is worth coming back to. */
const PRESENT = { format: 0.55, timing: 0.4 } as const;
/** Symbols to come back to. The same one is often seen at several scales, and each is a fresh chance. */
const MAX_RETRIES = 4;
/** Bent grids to read a symbol through when it is first seen, and when it is come back to. */
const FIRST_BENT = 4;
const MORE_BENT = 16;
/** How well what is printed on every symbol has to show through a bent grid for it to be read. It is over 0.5 for every photograph that reads this way. */
const MIN_SHOWN = 0.4;
/** Flat grids that are nowhere farther apart than this, in modules, read the same. */
const SAME = 0.1;

/** Pixels a module should span while its grid is fitted: fine enough to place, coarse enough that each pixel averages out grain. */
const MIN_MODULE_PIXELS = 3.2;

/** Fit all three finders, or `null` as soon as one is not there. */
const poseTrio = (image: GrayImage, rough: Trio): Trio | null => {
  const topLeft = refineFinder(image, rough.topLeft);
  if (topLeft.score < MIN_POSE) return null;
  const topRight = refineFinder(image, rough.topRight);
  if (topRight.score < MIN_POSE) return null;
  const bottomLeft = refineFinder(image, rough.bottomLeft);
  return bottomLeft.score < MIN_POSE ? null : { topLeft, topRight, bottomLeft };
};

/** Carry a trio over to an image `scale` times the size. */
const moveTrio = (
  { topLeft, topRight, bottomLeft }: Trio,
  scale: number,
  fit: (pose: Pose) => Pose
): Trio => {
  const move = (pose: Pose): Pose =>
    fit({
      x: (pose.x + 0.5) * scale - 0.5,
      y: (pose.y + 0.5) * scale - 0.5,
      ux: pose.ux * scale,
      uy: pose.uy * scale,
      vx: pose.vx * scale,
      vy: pose.vy * scale,
      score: pose.score
    });
  return {
    topLeft: move(topLeft),
    topRight: move(topRight),
    bottomLeft: move(bottomLeft)
  };
};

/**
 * Places the alignment pattern nearest the fourth corner could be.
 *
 * Nothing else pins that corner, so it is looked for twice: where the finders' own axes put it, which is right for a bent label, and where a flat symbol in perspective would have it.
 */
const farAnchors = (image: GrayImage, trio: Trio, size: number): Anchor[] => {
  if (size === 21) return [];
  const { topLeft, topRight, bottomLeft } = trio;
  const place = size - 6.5;
  const reach = Math.min(8, 3 + size / 20);
  const axes = {
    ux: bottomLeft.ux,
    uy: bottomLeft.uy,
    vx: topRight.vx,
    vy: topRight.vy
  };
  const bent = {
    ...axes,
    x: topRight.x + bottomLeft.x - topLeft.x - 3 * (axes.ux + axes.vx),
    y: topRight.y + bottomLeft.y - topLeft.y - 3 * (axes.uy + axes.vy)
  };
  const flat = laidThrough(findersOf(trio, size), size, null);

  const found = [bent, ...(flat === null ? [] : [poseOn(flat, place, place)])]
    .flatMap((expected) => seekAlignment(image, expected, reach))
    .toSorted((a, b) => b.score - a.score);
  const distinct: Pose[] = [];
  for (const pose of found) {
    const repeated = distinct.some(
      (other) =>
        Math.hypot(other.x - pose.x, other.y - pose.y) <
        0.7 * Math.hypot(pose.ux, pose.uy)
    );
    if (!repeated) distinct.push(pose);
  }
  return distinct.slice(0, 3).map((pose) => ({
    pose,
    column: place,
    row: place,
    reach: ALIGNMENT_REACH
  }));
};

/** Read a symbol through one grid, as it looks and with the blur taken out. */
const readGrid = (
  { image, scale, trio }: Sighting,
  { size, timing }: SizeGuess,
  settled: Settled,
  layers: readonly Layer[],
  repaired: RepairedBlocks,
  isFirst: boolean,
  leftovers: Leftovers<QrSymbol>,
  expired: () => boolean
): Reading => {
  let best = -1;
  let format = -1;
  const attempt = (soft: Float32Array): QrSymbol | null => {
    const turned = transpose(soft, size);
    const upright = rankFormats(soft, size)[0].score;
    const mirrored = rankFormats(turned, size)[0].score;
    const isMirrored = mirrored > upright + 0.1;
    format = isMirrored ? mirrored : upright;
    best = Math.max(best, format);
    const read = (
      isLate: () => boolean,
      attempts?: Attempts
    ): QrSymbol | null => {
      const reading = decodeSoft(
        isMirrored ? turned : soft,
        size,
        repaired,
        isLate,
        attempts
      );
      if (reading === null) return null;

      return {
        ...reading,
        format: `qr_code`,
        cornerPoints: outlineOn(
          image,
          trio,
          outlineGrid(layers, settled, isLate)
        ).map(({ x, y }): Point => ({
          x: x * scale,
          y: y * scale
        }))
      };
    };
    const found = read(expired);
    if (found === null) {
      leftovers.leave(1 - format, (attempts, isLate) => read(isLate, attempts));
    }
    return found;
  };

  const plain = softModules(sampleGrid(image, settled.grid), size);
  let symbol = attempt(plain);
  if (
    symbol === null &&
    format > PROMISING.format &&
    timing > PROMISING.timing &&
    !expired()
  ) {
    // Something that lies over a symbol leaves the first grid as good as any other, and trying more of them takes longer than this.
    symbol = isFirst ? leftovers.retry(expired, 1) : null;
    if (symbol === null && !expired()) {
      const soft = equalize(plain, size, expired);
      if (!expired()) symbol = attempt(soft);
    }
  }
  return { symbol, format: best };
};

/** Read a symbol through the grids that bend, up to so many. */
const readBent = (
  { sighting, guess, layers, tried, repaired }: Omit<Retry, "evidence">,
  most: number,
  leftovers: Leftovers<QrSymbol>,
  expired: () => boolean
): QrSymbol | null => {
  const bent = layShapes(layers, tried, expired);
  for (const settled of bent.slice(0, most)) {
    if (expired() || settled.score < MIN_SHOWN) return null;
    tried.push(settled.grid);
    const { symbol } = readGrid(
      sighting,
      guess,
      settled,
      layers,
      repaired,
      false,
      leftovers,
      expired
    );
    if (symbol !== null) return symbol;
  }
  return null;
};

/** Read a symbol at each size and fourth corner it could have. */
const readSighting = (
  sighting: Sighting,
  retries: Retry[],
  leftovers: Leftovers<QrSymbol>,
  expired: () => boolean
): QrSymbol | null => {
  const { image, trio, sizes } = sighting;
  for (const guess of sizes) {
    const repaired: RepairedBlocks = new Map();
    const tried: Grid[] = [];
    if (expired()) return null;
    const corners = farAnchors(image, trio, guess.size);
    const layers = createLayers(image, trio, guess.size, corners, expired);
    let format = -1;
    for (const lay of layers) {
      if (expired()) return null;
      const settled = lay(null);
      if (settled === null) continue;
      const { grid } = settled;
      if (tried.some((other) => apart(other, grid) < SAME)) continue;
      tried.push(grid);
      const reading = readGrid(
        sighting,
        guess,
        settled,
        layers,
        repaired,
        tried.length === 1,
        leftovers,
        expired
      );
      if (reading.symbol !== null) return reading.symbol;
      format = Math.max(format, reading.format);
    }
    // How the flat grids read says nothing about a symbol that is not flat, so only the timing pattern is asked.
    if (guess.timing <= PROMISING.timing) continue;
    const seen = { sighting, guess, layers, tried, repaired };
    const symbol = readBent(seen, FIRST_BENT, leftovers, expired);
    if (symbol !== null) return symbol;
    if (format > PRESENT.format && guess.timing > PRESENT.timing) {
      retries.push({ ...seen, evidence: format + guess.timing });
    }
  }
  return null;
};

/** Distances to move the fourth corner by, in modules. */
const CORNER_SHIFTS = [1.2, 2.4] as const;
/** The largest symbol to do that for. Bigger ones have alignment patterns throughout, so their corner is known, and each attempt costs more. */
const MAX_SHIFTED = 41;

/** Work through the other grids for a symbol that is known to be there. */
const retryReading = (
  retry: Retry,
  leftovers: Leftovers<QrSymbol>,
  expired: () => boolean
): QrSymbol | null => {
  const symbol = readBent(retry, MORE_BENT, leftovers, expired);
  const { sighting, guess, tried, repaired } = retry;
  const { size } = guess;
  if (symbol !== null || size > MAX_SHIFTED) return symbol;

  // Version 1 has no alignment pattern, and its fourth corner can lie modules away from where the other three say.
  const place = size - FINDER_CENTER;
  const pose = poseOn(tried[0], place, place);
  for (const distance of CORNER_SHIFTS) {
    for (let direction = 0; direction < 8; direction++) {
      if (expired()) return null;
      const angle = (direction * Math.PI) / 4;
      const dx = distance * Math.cos(angle);
      const dy = distance * Math.sin(angle);
      const corner = {
        pose: {
          ...pose,
          x: pose.x + dx * pose.ux + dy * pose.vx,
          y: pose.y + dx * pose.uy + dy * pose.vy,
          score: 0
        },
        column: place,
        row: place,
        reach: ALIGNMENT_REACH
      };
      const [lay] = createLayers(
        sighting.image,
        sighting.trio,
        size,
        [corner],
        expired
      );
      const settled = lay(null);
      if (settled === null) continue;
      const shifted = readGrid(
        sighting,
        guess,
        settled,
        retry.layers,
        repaired,
        false,
        leftovers,
        expired
      ).symbol;
      if (shifted !== null) return shifted;
    }
  }
  return null;
};

/** How finder-like a place has to be to count as one in sight. Texture and other barcodes seldom reach this, and a clean finder scores about 15. */
const CLEAR_FINDER = 9;
/** One is not enough, because most photographs of anything printed hold one. */
const FINDERS_IN_SIGHT = 2;

/** What a search saw of a frame, whether or not anything was read from it. */
interface Sightings {
  /** Clear finders at each scale, over the polarities searched. */
  readonly clear: Map<number, number>;
  /** The first scale looked at, and the polarities there has not been time for. */
  first: {
    readonly scale: number;
    readonly upright: BitMatrix;
    readonly left: Set<boolean>;
  } | null;
}

const countClear = (
  { clear }: Sightings,
  scale: number,
  candidates: readonly FinderCandidate[]
): void => {
  const found = candidates.filter(({ quality }) => quality >= CLEAR_FINDER);
  clear.set(scale, (clear.get(scale) ?? 0) + found.length);
};

/**
 * Whether a frame that would not read had a symbol in sight.
 *
 * The search has already looked for finders, so this only has to look where it ran out of time to, which it does for as long as `expired` allows. A frame too slow to look at counts as empty.
 */
const showsSymbol = (seen: Sightings, expired: () => boolean): boolean => {
  const inSight = (): boolean =>
    [...seen.clear.values()].some((found) => found >= FINDERS_IN_SIGHT);
  if (seen.first !== null) {
    const { scale, upright, left } = seen.first;
    for (const inverted of left) {
      if (inSight() || expired()) break;
      const matrix = inverted ? invertMatrix(upright) : upright;
      countClear(seen, scale, detectFinders(matrix, expired));
    }
  }
  return inSight();
};

/** Work on one frame, sharing the images derived from it. Nothing outlives the frame, so a caller can reuse its buffer. */
const readFrame = (
  original: GrayImage,
  polarities: readonly boolean[],
  seen: Sightings,
  expired: () => boolean
): QrSymbol | null => {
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

  /** The views of one scale, made as they are asked for so that time running out stops the next one. */
  function* viewsAt(
    scale: number,
    threshold: (image: GrayImage) => BitMatrix
  ): Generator<View> {
    const gray = imageAt(scale, false);
    if (expired()) return;
    const upright = threshold(gray);
    seen.first ??= { scale, upright, left: new Set(polarities) };
    for (const inverted of polarities) {
      if (expired()) return;
      const image = imageAt(scale, inverted);
      const matrix = inverted ? invertMatrix(upright) : upright;
      const finders = searchFinders(matrix, expired);
      yield { scale, inverted, image, finders };
    }
  }

  /** The scale to fit a grid at, given a module's size in original pixels. */
  const workingScale = (module: number): number => {
    let scale = 1;
    while (
      module / (scale * 2) >= MIN_MODULE_PIXELS &&
      shortest / (scale * 2) > 60
    ) {
      scale *= 2;
    }
    return scale;
  };

  const retries: Retry[] = [];
  const leftovers = new Leftovers<QrSymbol>();

  /** Weigh what the poses alone can show, and read the symbol if it holds up. */
  const consider = (
    trio: Trio,
    image: GrayImage,
    scale: number
  ): QrSymbol | null => {
    const sizes = rankSizes(image, trio).slice(0, 2);
    if (sizes.length === 0) return null;
    const evidence =
      formatEvidence(image, trio) + 0.5 * Math.max(0, sizes[0].timing);
    if (evidence < MIN_EVIDENCE) return null;
    return (
      readSighting(
        { trio, image, scale, sizes },
        retries,
        leftovers,
        expired
      ) ?? leftovers.retry(expired, 2)
    );
  };

  /** Try the likeliest trios of some candidates, apart from those already in `tried`. */
  const fromTrios = (
    { scale, inverted, image }: View,
    candidates: readonly FinderCandidate[],
    tried: CandidateTrio[]
  ): QrSymbol | null => {
    const trios = rankTrios(image, candidates, expired).slice(0, MAX_TRIOS);
    for (const trio of trios) {
      if (expired()) return null;
      if (tried.some((other) => other.every((one, i) => one === trio[i]))) {
        continue;
      }
      tried.push(trio);
      const module = (trio[0].module + trio[1].module + trio[2].module) / 3;
      const working = workingScale(module * scale);
      const workImage = imageAt(working, inverted);
      const rough = roughTrio(trio, scale / working);
      const posed = poseTrio(workImage, rough);
      if (posed === null) continue;
      const symbol = consider(posed, workImage, working);
      if (symbol !== null) return symbol;
    }
    return null;
  };

  /** Try the finders that stand out, and then all there are. */
  const fromFinders = (view: View): QrSymbol | null => {
    const tried: CandidateTrio[] = [];
    return (
      fromTrios(view, view.finders.clearest, tried) ??
      fromTrios(view, view.finders.all(), tried)
    );
  };

  const fromPairs = ({
    scale,
    inverted,
    image,
    finders
  }: View): QrSymbol | null => {
    const trios = completePairs(image, finders.all(), expired);
    for (const trio of trios.slice(0, MAX_TRIOS)) {
      if (expired()) return null;
      const working = workingScale(moduleSize(trio.topLeft) * scale);
      const workImage = imageAt(working, inverted);
      const posed =
        working === scale
          ? trio
          : moveTrio(trio, scale / working, (pose) =>
              refineFinder(workImage, pose)
            );
      const symbol = consider(posed, workImage, working);
      if (symbol !== null) return symbol;
    }
    return null;
  };

  const comeBack = (): QrSymbol | null => {
    const pending = retries.splice(0);
    pending.sort((a, b) => b.evidence - a.evidence);
    for (const retry of pending.slice(0, MAX_RETRIES)) {
      if (expired()) return null;
      const symbol = retryReading(retry, leftovers, expired);
      if (symbol !== null) return symbol;
    }
    return null;
  };

  const views: View[] = [];
  for (const scale of SCALES) {
    if (scale > 1 && shortest / scale < MIN_SIDE) continue;
    if (expired()) return null;
    for (const view of viewsAt(scale, binarize)) {
      views.push(view);
      // A search that was cut short found nothing whatever was there, so it does not count as having looked.
      if (!expired()) {
        countClear(seen, scale, view.finders.clearest);
        if (seen.first?.scale === scale) seen.first.left.delete(view.inverted);
      }
      const symbol = fromFinders(view);
      if (symbol !== null) return symbol;
    }
  }
  // Not one finder at any scale: a wall, a floor, a hand over the lens.
  if (views.every(({ finders }) => finders.all().length === 0)) return null;

  for (const view of views) {
    if (expired()) return null;
    const symbol = fromPairs(view);
    if (symbol !== null) return symbol;
  }
  const again = comeBack();
  if (again !== null) return again;

  // Modules under two pixels, which the threshold cannot separate until there are more pixels to put it in, and then regions too faint for a threshold that ignores low contrast.
  const lastResorts: ReadonlyArray<
    readonly [number, (image: GrayImage) => BitMatrix]
  > = [
    [0.5, binarize],
    [2, binarizeLocalMean],
    [1, binarizeLocalMean],
    [4, binarizeLocalMean]
  ];
  for (const [scale, threshold] of lastResorts) {
    if (scale > 1 && shortest / scale < MIN_SIDE) continue;
    if (expired()) return null;
    for (const view of viewsAt(scale, threshold)) {
      const symbol = fromFinders(view) ?? fromPairs(view);
      if (symbol !== null) return symbol;
    }
  }
  return comeBack() ?? leftovers.retry(expired);
};

const POLARITIES: Readonly<
  Record<NonNullable<QrDecoderOptions["polarity"]>, readonly boolean[]>
> = {
  both: [false, true],
  "dark-on-light": [false],
  "light-on-dark": [true]
};

/** What a frame came to, for a caller that decides how much time to give the next. */
export interface FrameReading {
  readonly symbol: QrSymbol | null;
  /**
   * Whether a symbol seems to be in view, read or not. Looking takes up to half the budget again, and only when the budget ran out before the finders had been looked for.
   *
   * Of the corpus images that more time rescues (unread at 40ms, read at 500ms) this sees 86%. It also says yes to 52% of photographs of other barcodes, where counting any candidate at all would say yes to 99%.
   */
  readonly showsSymbol: () => boolean;
}

/** A clock that runs out after `budget` milliseconds, or never for 0. */
const within = (budget: number): (() => boolean) => {
  const deadline = budget > 0 ? performance.now() + budget : Infinity;
  return () => performance.now() >= deadline;
};

/** Create a decoder that also says whether there was anything to read. It keeps nothing between frames. */
export const createFrameReader =
  ({ polarity = `both`, timeBudgetMs = 120 }: QrDecoderOptions = {}): ((
    image: GrayImage
  ) => FrameReading) =>
  (image) => {
    const seen: Sightings = { clear: new Map(), first: null };
    const symbol = readFrame(
      image,
      POLARITIES[polarity],
      seen,
      within(timeBudgetMs)
    );
    return {
      symbol,
      showsSymbol: () =>
        symbol !== null || showsSymbol(seen, within(timeBudgetMs / 2))
    };
  };

/** Create a decoder. It keeps nothing between frames, so one can be shared and reused freely. */
export const createQrDecoder = (options: QrDecoderOptions = {}): QrDecoder => {
  const read = createFrameReader(options);
  return {
    decode: (image: GrayImage): QrSymbol | null => read(image).symbol
  };
};
