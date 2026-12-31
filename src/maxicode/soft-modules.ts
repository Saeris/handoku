/**
 * From grey levels per module to how sure we are that each is dark.
 *
 * The same two steps as in `qr/soft-modules.ts`, for hexagons: each module is judged against its surroundings, and then what its neighbours spill into it is taken out.
 */

import { solve } from "../datamatrix/sharpen.js";
import { EVERY, KNOWN, MODULES } from "./grid.js";
import { COLUMNS, placeOf } from "./layout.js";

/** Whether a module exists and has a colour of its own. */
const isModule = (module: number): boolean => KNOWN[module] !== 3;

/** The modules up to so far from one, itself first, and how far each is as a share of that. */
interface Window {
  readonly modules: Uint16Array;
  readonly distances: Float32Array;
}
const RADIUS = 3.2;
const windowOf = (module: number): Window => {
  const { x, y } = placeOf(module);
  const near = [...EVERY]
    .map((other) => {
      const place = placeOf(other);
      return { other, away: Math.hypot(place.x - x, place.y - y) / RADIUS };
    })
    .filter(({ away }) => away <= 1)
    .toSorted((a, b) => a.away - b.away);
  return {
    modules: Uint16Array.from(near, ({ other }) => other),
    distances: Float32Array.from(near, ({ away }) => away)
  };
};
const WINDOWS = Array.from(EVERY, windowOf);

const SPLIT_ROUNDS = 6;

/** What a grey level is worth at each module: `from` less `by` times the grey. */
export interface Light {
  readonly from: Float32Array;
  readonly by: Float32Array;
}

/** How the light falls on a symbol, going by what is dark and what is light round about each module. */
export const lightOn = (grays: Float32Array): Light => {
  const from = new Float32Array(MODULES);
  const by = new Float32Array(MODULES);
  const weights = new Float32Array(MODULES);
  for (const { modules, distances } of WINDOWS) {
    let dark = 255;
    let light = 0;
    let sum = 0;
    let squares = 0;
    for (const module of modules) {
      const gray = grays[module];
      dark = Math.min(dark, gray);
      light = Math.max(light, gray);
      sum += gray;
      squares += gray * gray;
    }
    // Two-means: move the threshold to midway between the averages it separates.
    const count = modules.length;
    let threshold = (dark + light) / 2;
    let darkCount = 0;
    for (let round = 0; round < SPLIT_ROUNDS; round++) {
      let darkSum = 0;
      darkCount = 0;
      for (const module of modules) {
        if (grays[module] < threshold) {
          darkSum += grays[module];
          darkCount++;
        }
      }
      if (darkCount > 0) dark = darkSum / darkCount;
      if (darkCount < count) light = (sum - darkSum) / (count - darkCount);
      const next = (dark + light) / 2;
      if (Math.abs(next - threshold) < 0.25) break;
      threshold = next;
    }

    const total = squares - (sum * sum) / count;
    const between =
      ((darkCount * (count - darkCount)) / count) * (light - dark) ** 2;
    // The share of the variance the split explains, discounted where there is hardly any contrast or one side is hardly there. The power makes one clean window outvote several muddled ones, which is what decides beside the edge of a shadow.
    const explained = (between / (total + 6 * count)) ** 8;
    const balance = Math.min(
      1,
      (Math.min(darkCount, count - darkCount) / count) * 5
    );
    const trust = explained * balance + 1e-4;
    const contrast = Math.max(2, (light - dark) / 2);
    for (let i = 0; i < count; i++) {
      const module = modules[i];
      const weight = trust * (1.1 - distances[i] ** 2);
      weights[module] += weight;
      from[module] += (weight * threshold) / contrast;
      by[module] += weight / contrast;
    }
  }
  for (const module of EVERY) {
    from[module] /= weights[module];
    by[module] /= weights[module];
  }
  return { from, by };
};

/** Judge every module by the light that falls on it: positive is dark, and 1 is as dark as its neighbourhood gets. */
export const softModules = (
  grays: Float32Array,
  { from, by }: Light
): Float32Array =>
  grays.map((gray, module) => from[module] - by[module] * gray);

/** A module and the six round it, in the same order for all: those in the rows above and below are one number further on in odd rows. Those that are not there, or under the rings, are -1, and the margin is light and so is what is nearest round the rings. */
const NEIGHBOURS = 7;
const AROUND = Int16Array.from(
  [...EVERY].flatMap((module) => {
    const here = placeOf(module);
    const shift = Math.trunc(module / COLUMNS) % 2;
    return [
      0,
      -1,
      1,
      shift - COLUMNS - 1,
      shift - COLUMNS,
      shift + COLUMNS - 1,
      shift + COLUMNS
    ].map((step) => {
      const other = module + step;
      if (!(other >= 0 && other < MODULES) || !isModule(other)) return -1;
      const place = placeOf(other);
      return Math.hypot(place.x - here.x, place.y - here.y) < 1.1 ? other : -1;
    });
  })
);
/** Rounds of undoing blur: when it has to be made out first, and when it is known. */
const ROUNDS = 4;
const ROUNDS_KNOWN = 2;
/** Least share of a module's brightness that has to be its own for the fit to mean anything. */
const MIN_OWN = 0.15;

/** How dark every module is taken to be, with one more at the end for what is not there, which is light. */
type Decided = Float64Array;
const decide = (soft: Float32Array): Decided => {
  const decided = new Float64Array(MODULES + 1).fill(-1);
  for (const module of EVERY) {
    decided[module] =
      KNOWN[module] === 2
        ? Math.tanh(2.2 * soft[module])
        : 2 * KNOWN[module] - 1;
  }
  return decided;
};
/** How dark a module, by its number among {@link EVERY}, and each of those round it is taken to be. */
const gather = (decided: Decided, at: number, terms: Float64Array): void => {
  for (let k = 0; k < NEIGHBOURS; k++) {
    const other = AROUND[at * NEIGHBOURS + k];
    terms[k] = decided[other < 0 ? MODULES : other];
  }
};

/** How much of what a module seems is its own, how much comes from each of those round it, and what is added to all. */
export type Blur = Float64Array;

/** Make out the blur, or return `null` if there is no telling. */
const blurOf = (soft: Float32Array, decided: Decided): Blur | null => {
  const width = NEIGHBOURS + 2;
  const sums = new Float64Array((NEIGHBOURS + 1) * width);
  const terms = new Float64Array(width);
  terms[NEIGHBOURS] = 1;
  for (let i = 0; i < EVERY.length; i++) {
    const own = soft[EVERY[i]];
    // Glare and shadow are not blur.
    if (Math.abs(own) > 2.5) continue;
    gather(decided, i, terms);
    terms[NEIGHBOURS + 1] = own;
    // Half of it: the other half is the same.
    for (let a = 0; a <= NEIGHBOURS; a++) {
      const term = terms[a];
      for (let b = a; b < width; b++) sums[a * width + b] += term * terms[b];
    }
  }
  for (let a = 0; a <= NEIGHBOURS; a++) {
    for (let b = 0; b < a; b++) sums[a * width + b] = sums[b * width + a];
    if (a < NEIGHBOURS) sums[a * width + a] += 0.01 * EVERY.length;
  }
  const blur = solve(
    Array.from({ length: NEIGHBOURS + 1 }, (_, a) =>
      sums.slice(a * width, (a + 1) * width)
    )
  );
  return blur !== null && blur[0] >= MIN_OWN ? blur : null;
};

const without = (
  soft: Float32Array,
  decided: Decided,
  blur: Blur
): Float32Array => {
  const terms = new Float64Array(NEIGHBOURS);
  const own = new Float32Array(MODULES);
  for (let i = 0; i < EVERY.length; i++) {
    gather(decided, i, terms);
    let value = soft[EVERY[i]] - blur[NEIGHBOURS];
    for (let k = 1; k < NEIGHBOURS; k++) value -= blur[k] * terms[k];
    own[EVERY[i]] = value / blur[0];
  }
  return own;
};

/** Undo blur, given how dark each module seems. Returns that as it was where no blur can be made out, and the blur, to be handed in when the same symbol is looked at through another grid: it comes from the camera, and to make it out takes most of the time. */
export const sharpen = (
  soft: Float32Array,
  known: Blur | null = null
): readonly [sharpened: Float32Array, blur: Blur | null] => {
  let current = soft;
  let blur = known;
  const rounds = known === null ? ROUNDS : ROUNDS_KNOWN;
  for (let round = 0; round < rounds; round++) {
    const decided = decide(current);
    if (known === null) blur = blurOf(soft, decided);
    if (blur === null) break;
    current = without(soft, decided, blur);
  }
  return [current, blur];
};
