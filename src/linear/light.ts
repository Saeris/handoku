/**
 * A second opinion on a symbol that has been read by its widths, from the grey pixels the widths were counted in.
 *
 * A width is counted in whole pixels against a threshold, and the threshold follows the picture around it: next to paper, or digits that are mostly paper, it is higher than next to digits that are mostly ink. Where edges are soft every bar there comes out wider, by a pixel and more, and only there. The widths then spell another digit without anything in them looking wrong, and every row says the same. How dark a digit is on average does not depend on the threshold, so it can say that the widths are not to be believed.
 *
 * Nothing here says what a symbol holds instead. The answer is yes or no, and a no costs the reading.
 */

import { solve } from "../datamatrix/sharpen.js";
import type { ScanRow } from "./symbology.js";

/** Add an equation, its right side last, to a system for {@link solve}. */
const add = (
  system: readonly Float64Array[],
  terms: readonly number[],
  weight = 1
): void => {
  for (let a = 0; a < system.length; a++) {
    const row = system[a];
    const factor = weight * terms[a];
    for (let b = 0; b < row.length; b++) row[b] += factor * terms[b];
  }
};

const systemOf = (terms: number): Float64Array[] =>
  Array.from({ length: terms }, () => new Float64Array(terms + 1));

/** The light of one symbol. */
export interface Light {
  /** How dark a pixel of the line is, from 0 for the light of the symbol there to 1 for its dark. */
  readonly shade: (x: number) => number;
  /** How soft the edges are on average, as the pixels one takes that goes evenly from light to dark. */
  readonly softness: number;
}

/** What the greys of an edge are multiplied by, so that one that goes evenly from light to dark over some pixels comes to that many. Half of 2772, because every pixel is counted with the run before its own and with the run after. */
const EVEN = 1386;

/** How light and dark the symbol in the runs from `at` up to `end` is, or `null` if the row has no pixels. */
export const lightOf = (
  { edges, line }: ScanRow,
  at: number,
  end: number
): Light | null => {
  if (line === undefined) return null;
  const { data, offset, stride } = line;
  const pixel = (x: number): number => data[offset + x * stride];

  const start = edges[at];
  const span = edges[end] - start;
  // Light and dark each as a parabola along the symbol, because it is often lit from one side, or bent away from the light at its ends.
  const levels = [systemOf(3), systemOf(3)];
  let softness = 0;
  // The lightest or darkest value of the run before.
  let previous = 0;
  for (let run = at; run < end; run++) {
    const isBar = run % 2 === 1;
    const from = edges[run];
    const to = edges[run + 1];
    let value = pixel(from);
    for (let x = from + 1; x < to; x++) {
      const here = pixel(x);
      if (isBar ? here < value : here > value) value = here;
    }
    const along = ((from + to) / 2 - start) / span;
    add(levels[run % 2], [1, along, along ** 2, value]);

    if (run > at) {
      // How grey the two runs are, each pixel by how near it is to halfway between them. No single step decides it, so few shades or repeated pixels do not hide a soft edge, and a power this high leaves out the slight shading of a wide bar. Runs that are alike make it no number, which is not sharp.
      for (let x = edges[run - 1]; x < to; x++) {
        const share = (pixel(x) - previous) / (value - previous);
        const within = Math.max(0, Math.min(1, share));
        const grey = within * (1 - within);
        // Written out, because `**` is slow and this is done for every pixel.
        softness += grey * grey * grey * grey * grey;
      }
    }
    previous = value;
  }
  const [light, dark] = levels.map(solve);
  if (light === null || dark === null) return null;

  // Taken apart once, because this is asked for every pixel.
  const [bright, brightSlope, brightBend] = light;
  const [black, blackSlope, blackBend] = dark;
  return {
    softness: (EVEN * softness) / (end - at - 1),
    shade: (x) => {
      // Beside the symbol, as at its end.
      const along = Math.max(0, Math.min(1, (x + 0.5 - start) / span));
      const top = bright + (brightSlope + brightBend * along) * along;
      const bottom = black + (blackSlope + blackBend * along) * along;
      return (top - pixel(x)) / (top - bottom);
    }
  };
};

/** Pixels beside the symbol that are left out for blur, at the least. Twice as many after them are looked at as paper. */
const HALO = 2;

/** What the light of the paper becomes in a row that is evened out. Less than white, so that the paper beside a space that is darker than it is not cut off. */
const EVENED = 200;

/** How much darker clear space may be in one place than in another, as a share of the way from the light of the symbol beside it to its dark. */
const FAINT = 0.4;

/**
 * Whether the pixels from one place to another are paper, and not bars too faint to have crossed the threshold.
 *
 * A single thin bar in a blurred picture can be lighter than the threshold, and then the space on both sides of it passes for clear space, which makes a piece of a symbol look like all of one. It is compared with the paper around it and not with the spaces of the symbol, because where edges are soft those are a good deal darker than paper.
 */
export const isPaper = (
  { shade }: Light,
  from: number,
  to: number
): boolean => {
  let lightest = Infinity;
  let darkest = -Infinity;
  for (let x = Math.ceil(from); x < Math.floor(to); x++) {
    const here = shade(x);
    lightest = Math.min(lightest, here);
    darkest = Math.max(darkest, here);
  }
  return darkest - lightest <= FAINT;
};

/** How much lighter paper has to be in one place than in another, next to what {@link lightOf} takes it for, for the edge of a shadow to lie between them. A share of the way from light to dark. */
const SHADOW = 0.25;

/**
 * Whether the light along the symbol from `at` up to `end`, where a module is `unit` pixels, is not the smooth curve that {@link lightOf} takes it for.
 *
 * Only spaces that the blur leaves as light as paper are asked, and only how they differ from each other. A narrow one is darker by its blur alone, and to take that for a shadow would bear out widths that the blur got wrong.
 */
export const isShadowed = (
  { edges }: ScanRow,
  { shade, softness }: Light,
  at: number,
  end: number,
  unit: number
): boolean => {
  let least = Infinity;
  let most = -Infinity;
  for (let run = at - 1; run <= end; run += 2) {
    const from = Math.max(edges[run], edges[at] - 3 * unit);
    const to = Math.min(edges[run + 1], edges[end] + 3 * unit);
    if (to - from < unit + 1.5 * softness) continue;
    let lightest = Infinity;
    for (let x = Math.ceil(from); x < to; x++) {
      lightest = Math.min(lightest, shade(x));
    }
    least = Math.min(least, lightest);
    most = Math.max(most, lightest);
  }
  return most - least >= SHADOW;
};

/**
 * The row with the light along it evened out, going by how light the spaces of the symbol from `at` up to `end` get, where a module is `unit` pixels.
 *
 * {@link lightOf} takes the light for a smooth curve, and the edge of a shadow is not one. Ink gives back the same share of whatever light falls on it, so dividing by the light of the paper there takes a shadow out. It does not take out a reflection, which is added to paper and ink alike.
 */
export const evened = (
  row: ScanRow,
  at: number,
  end: number,
  unit: number
): ScanRow => {
  const { count, edges, line } = row;
  if (line === undefined) return row;
  const { data, offset, stride } = line;

  // Of the paper beside the symbol, as much as is weighed with it.
  const reach = Math.ceil(3 * Math.max(HALO, unit / 2));
  const places: number[] = [];
  const levels: number[] = [];
  for (let run = at - 1; run <= end; run += 2) {
    const from = Math.max(edges[run], edges[at] - reach);
    const to = Math.min(edges[run + 1], edges[end] + reach);
    let level = 1;
    for (let x = from; x < to; x++) {
      level = Math.max(level, data[offset + x * stride]);
    }
    places.push((from + to) / 2);
    levels.push(level);
  }

  const even = new Uint8ClampedArray(edges[count]);
  let next = 1;
  for (let x = 0; x < even.length; x++) {
    while (next < places.length - 1 && places[next] < x + 0.5) next++;
    const [from, to] = [places[next - 1], places[next]];
    const along = Math.max(0, Math.min(1, (x + 0.5 - from) / (to - from)));
    const level = levels[next - 1] + (levels[next] - levels[next - 1]) * along;
    even[x] = (EVENED * data[offset + x * stride]) / level;
  }
  return { ...row, line: { data: even, offset: 0, stride: 1 } };
};

/** What the widths say of the runs from one edge to a later one of the same kind. */
export interface Stretch {
  readonly from: number;
  readonly runs: number;
  /** Modules in all. */
  readonly modules: number;
  /** How many of them are dark. */
  readonly dark: number;
  /** Whether that is beyond doubt, so that the others can be measured by it. */
  readonly sure: boolean;
  /** How far the ink in it may be from that, in modules. */
  readonly limit: number;
}

/**
 * Whether every stretch holds as much ink as the widths say, as nearly as it has to.
 *
 * What a stretch gives off is the same however it is blurred and wherever the pixels fall, because what leaves over one edge comes in over the other, and a threshold that is off moves both ends of it alike. The stretches that are sure, and the paper beside the symbol from `at` up to `end`, where a module is `unit` pixels, say how bright paper is, how dark ink is, and how much every bar has gained.
 */
export const isInked = (
  { edges, widths }: ScanRow,
  { shade }: Light,
  at: number,
  end: number,
  unit: number,
  stretches: readonly Stretch[]
): boolean => {
  /** How dark the pixels from one edge to another are on average. */
  const meanOf = (from: number, to: number): number => {
    let sum = 0;
    for (let x = from; x < to; x++) sum += shade(x);
    return sum / (to - from);
  };

  const start = edges[at];
  const stop = edges[end];
  // What is not ink, how that changes along the symbol, what a dark module is, and what a bar gains.
  const system = systemOf(4);
  const measured = stretches.map(({ from, runs, modules }) => {
    const [left, right] = [edges[from], edges[from + runs]];
    return {
      along: ((left + right) / 2 - start) / (stop - start) - 0.5,
      // Every second run is a bar.
      gained: runs / 2 / modules,
      mean: meanOf(left, right)
    };
  });
  for (const [i, { dark, modules, sure }] of stretches.entries()) {
    const { along, gained, mean } = measured[i];
    if (sure) add(system, [1, along, dark / modules, gained, mean], modules);
  }
  // An edge that is a module wide reaches half of one into the paper.
  const halo = Math.max(HALO, Math.ceil(unit / 2));
  const before = Math.min(3 * halo, widths[at - 1]);
  if (before > halo) {
    add(system, [1, -0.5, 0, 0, meanOf(start - before, start - halo)], 3);
  }
  const after = Math.min(3 * halo, widths[end]);
  if (after > halo) {
    add(system, [1, 0.5, 0, 0, meanOf(stop + halo, stop + after)], 3);
  }
  // Where all that is sure is alike, what a module is and what a bar gains cannot be told apart, and then nothing is gained. Enough to say so and too little to matter otherwise.
  add(system, [0, 0, 0, 1, 0], 0.3);

  const answer = solve(system);
  if (answer === null || answer[2] <= 0) return false;
  const [offset, slope, module, gain] = answer;
  return stretches.every(({ dark, modules, limit }, i) => {
    const { along, gained, mean } = measured[i];
    const ink = (mean - offset - slope * along - gain * gained) / module;
    return Math.abs(ink * modules - dark) <= limit;
  });
};
