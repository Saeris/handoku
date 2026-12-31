/**
 * From a bullseye to a decoded symbol.
 *
 * The rings say how the symbol lies but not which way it is turned, so the marks round them are looked for at every turn. Rings and marks together then place one grid over the whole symbol, and its modules are read. If they do not read through that one, others are guessed at from a fixed list, and the more of them were tried in an image, the surer a repair has to be for one of them to be believed.
 */

import { brightness, project, type Corners } from "../datamatrix/grid.js";
import type { Transform } from "../qr/sample.js";
import type { Attempts } from "../patches.js";
import { shareWrong, type Leftovers } from "../readings.js";
import { placeOn, type Grid } from "../shapes.js";
import type { GrayImage } from "../types.js";
import {
  decodeModules,
  hasPrimary,
  type MaxiCodeDecodeResult
} from "./decode-matrix.js";
import {
  KNOWN,
  agreement,
  guessFar,
  guessNear,
  layFlat,
  sample,
  turn
} from "./grid.js";
import { OUTLINE } from "./layout.js";
import { fromCorner } from "./print.js";
import type { Rings } from "./rings.js";
import { lightOn, sharpen, softModules, type Blur } from "./soft-modules.js";

/** A symbol that was read, and where it is. */
export interface Reading {
  readonly payload: MaxiCodeDecodeResult;
  /** The outer corners, clockwise as seen in the image from the symbol's own top left. */
  readonly corners: Corners;
}

/** How dark the dark is and how light the light. */
interface Levels {
  readonly dark: number;
  readonly light: number;
}

/** Directions in which each ring is looked at. */
const AROUND = 24;
/** The least share of the differences between all those places that has to be between dark rings and light ones. */
const MIN_EXPLAINED = 0.35;
/** The least that the light rings have to be lighter than the dark ones, in grey levels. */
const MIN_CONTRAST = 4;

/** Average brightness of the dark rings and of the light ones between them, or `null` if there are none to be seen there. */
const levelsOf = (image: GrayImage, { grid, radii }: Rings): Levels | null => {
  const sums = [0, 0];
  const counts = [0, 0];
  let squares = 0;
  for (const [ring, radius] of radii.entries()) {
    for (let k = 0; k < AROUND; k++) {
      const angle = (2 * Math.PI * k) / AROUND;
      const at = project(
        grid,
        radius * Math.cos(angle),
        radius * Math.sin(angle)
      );
      const gray = brightness(image, at.x, at.y);
      sums[ring % 2] += gray;
      squares += gray * gray;
      counts[ring % 2]++;
    }
  }
  const count = counts[0] + counts[1];
  const dark = sums[0] / counts[0];
  const light = sums[1] / counts[1];
  const total = squares - (sums[0] + sums[1]) ** 2 / count;
  const between = ((counts[0] * counts[1]) / count) * (light - dark) ** 2;
  return light - dark >= MIN_CONTRAST && between >= MIN_EXPLAINED * total
    ? { dark, light }
    : null;
};

/** Ways to turn the grid that are tried: a step is less than a third of a module where the marks are. */
const TURNS = 240;
/** How well the marks have to agree, of 1: four of the 18 may be the wrong colour. A symbol that reads has 0.8 and more, while of the many turns some always reach 0.4 by chance. */
const MIN_AGREEMENT = 0.55;
/** How many ways to turn it are followed up, and how far behind the best one may be. */
const MAX_POSES = 4;
const MAX_BEHIND = 0.25;

/** The ways to turn the grid that put the marks where they are, the best first. */
const posesOf = (
  image: GrayImage,
  grid: Transform,
  { dark, light }: Levels
): Transform[] => {
  const poses: Array<{ turned: Transform; score: number }> = [];
  for (const isMirrored of [false, true]) {
    const turns = Array.from({ length: TURNS }, (_, i) => {
      const turned = turn(grid, (2 * Math.PI * i) / TURNS, isMirrored);
      return { turned, score: agreement(image, turned, dark, light) };
    });
    poses.push(
      ...turns.filter(
        ({ score }, i) =>
          score >= MIN_AGREEMENT &&
          score >= turns[(i + 1) % TURNS].score &&
          score > turns[(i + TURNS - 1) % TURNS].score
      )
    );
  }
  poses.sort((a, b) => b.score - a.score);
  return poses
    .slice(0, MAX_POSES)
    .filter(({ score }) => score >= poses[0].score - MAX_BEHIND)
    .map(({ turned }) => turned);
};

/** The modules whose colour is known, 1 for dark and 0 for light, and 2 for all others. */
const FIXED = KNOWN.map((colour) => Math.min(colour, 2));

/** How many ways for a symbol to lie are guessed at in one image, whoever waits for it. A symbol that does not read takes 370 of them, and a sheet of what only looks like symbols would take tens of thousands. */
const MOST_GUESSES = 5000;

/** Counts the ways that a symbol was guessed to lie in one image. */
export class Guesses {
  #tried = 0;

  /** Whether there are to be no more. What takes no guess is still read. */
  get areSpent(): boolean {
    return this.#tried >= MOST_GUESSES;
  }

  /** Add one, and say what a repair has to leave over for it, in bits: as many as it takes to tell all of them so far apart. */
  next(): number {
    this.#tried++;
    return Math.log2(1 + this.#tried);
  }
}

/** Where the outer corners are. */
const cornersOf = (grid: Grid): Corners => {
  const [a, b, c, d] = OUTLINE.map((corner) => {
    const { x, y } = fromCorner(corner);
    return placeOn(grid, x, y);
  });
  // In a mirror, clockwise in the image is the other way about the symbol.
  const isMirrored = (b.x - a.x) * (d.y - a.y) < (b.y - a.y) * (d.x - a.x);
  return isMirrored ? [a, d, c, b] : [a, b, c, d];
};

/** Read the symbol round a bullseye, or return `null` if it is not one or is past reading. What comes to nothing is left in `leftovers`. */
export const readSymbol = (
  image: GrayImage,
  rings: Rings,
  guesses: Guesses,
  leftovers: Leftovers<Reading>,
  expired: () => boolean
): Reading | null => {
  const levels = levelsOf(image, rings);
  if (levels === null) return null;
  const contrast = levels.light - levels.dark;

  for (const [rank, grid] of posesOf(image, rings.grid, levels).entries()) {
    // Any way to turn it but the first is a guess.
    if (expired() || (rank > 0 && guesses.areSpent)) return null;
    const flat = layFlat(image, { ...rings, grid }, contrast);
    if (flat === null) continue;
    if (expired()) return null;
    // The light and the blur are the same whichever grid it is looked at through, and in the middle the grids are nearly the same too.
    const light = lightOn(sample(image, flat.settled));
    let blur: Blur | null = null;

    /** Whether a primary message was read. Without one there is no symbol, or one that will not read further out either, and going on is what takes the time. */
    let isPromising = false as boolean;
    const decode = (
      soft: Float32Array,
      laid: Grid,
      cost: number,
      kept: Leftovers<Reading>,
      isLate: () => boolean
    ): Reading | null => {
      const bits = Uint8Array.from(soft, (value) => (value > 0 ? 1 : 0));
      const attempt = (
        late: () => boolean,
        attempts?: Attempts
      ): Reading | null => {
        const payload = decodeModules(bits, { cost, attempts }, late);
        return payload && { payload, corners: cornersOf(laid) };
      };
      const reading = attempt(isLate);
      if (reading !== null || !hasPrimary(bits, cost, isLate)) return reading;
      isPromising = true;
      kept.leave(shareWrong(soft, FIXED), (attempts, late) =>
        attempt(late, attempts)
      );
      return null;
    };
    /** Read a guess once, with the blur taken out, because that hardly ever harms what has none. */
    const readGuess = (
      laid: Grid,
      kept: Leftovers<Reading>,
      isLate: () => boolean
    ): Reading | null => {
      const soft = softModules(sample(image, laid), light);
      const [sharpened] = sharpen(soft, blur);
      return decode(sharpened, laid, guesses.next(), kept, isLate);
    };

    // The marks have been looked for all the way round, and only the way to turn it that they fit the best is no guess.
    const cost = rank === 0 ? 0 : guesses.next();
    const plain = softModules(sample(image, flat.settled), light);
    const asIs = decode(plain, flat.settled, cost, leftovers, expired);
    if (asIs !== null) return asIs;
    if (expired()) return null;
    const [sharpened, found] = sharpen(plain);
    blur = found;
    if (expired()) return null;
    const reading = decode(sharpened, flat.settled, cost, leftovers, expired);
    if (reading !== null) return reading;

    for (const guess of guessNear(image, flat)) {
      if (expired()) return null;
      if (guesses.areSpent) break;
      const near = readGuess(guess, leftovers, expired);
      if (near !== null) return near;
      // Any other way to turn it is hardly ever the right one, and then there is nothing to be had by leaning it.
      if (rank > 0 && !isPromising) break;
    }
    if (!isPromising) continue;
    leftovers.bend((kept, isLate) => {
      const isOver = (): boolean => guesses.areSpent || isLate();
      for (const guess of guessFar(image, flat, contrast, isOver)) {
        if (isOver()) return null;
        const far = readGuess(guess, kept, isLate);
        if (far !== null) return far;
      }
      return null;
    });
  }
  return null;
};
