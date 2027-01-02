/**
 * The EAN/UPC family, from a row of widths.
 *
 * One symbology wearing four names: UPC-A is an EAN-13 whose first digit is zero, UPC-E is a compressed EAN-13, and EAN-8 is the same encoding at a shorter length.
 *
 * A 1D symbol is a run-length sequence, so this is the whole decode: match the widths against the encoding tables. There is no geometry to solve — no finders, no perspective, no sampling grid — which is why this is a fraction of the size of the QR pipeline.
 */

import type { BarcodeFormat } from "../../types.js";
import {
  G_CODES,
  L_CODES,
  PARITY_PATTERNS,
  R_CODES,
  UPC_E_PARITY,
  expandUpcE,
  isValid
} from "../patterns.js";
import {
  evened,
  isInked,
  isPaper,
  isShadowed,
  lightOf,
  type Stretch
} from "../light.js";
import { isApart } from "../quiet-zone.js";
import type { ScanRow, Symbology } from "../symbology.js";

/**
 * The fewest runs any symbol in this family can occupy.
 *
 * A UPC-E: a three-run start guard, six digits of four runs each, and a six-run end guard. An EAN-8 needs 43 and an EAN-13 59, but those are checked as they are attempted.
 */
export const EAN_UPC_RUNS = 3 + 6 * 4 + 6;

/** A decoded symbol of the family, before it is named. */
export interface LinearMatch {
  /** Every digit, check digit included. */
  readonly digits: readonly number[];
  /** Pixel bounds of the symbol along the row. */
  readonly start: number;
  readonly end: number;
  /** How well the runs matched, for choosing between rows. */
  readonly error: number;
  /**
   * Whether this came from a UPC-E.
   *
   * `digits` is the expanded twelve either way, so the shape alone cannot say which symbol was on the package — and a caller may reasonably care, since a UPC-E is what fits where a UPC-A does not.
   */
  readonly compressed: boolean;
}

/** A symbol thinner than this per module cannot be read: its widths would be noise rather than measurement. */
const THINNEST_MODULE = 0.9;

/**
 * How badly a stretch of runs matches a guard, whose elements are all one module.
 *
 * Scale-invariant: the widths are compared with their own average, so a barcode occupying 80 pixels and the same barcode occupying 800 score identically. That is what lets one threshold work at any distance. `Infinity` is a mismatch.
 */
const guardError = (
  widths: Int32Array,
  at: number,
  length: number,
  tolerance: number
): number => {
  let total = 0;
  for (let i = at; i < at + length; i++) total += widths[i];
  const unit = total / length;
  if (unit < THINNEST_MODULE) return Infinity;

  let error = 0;
  for (let i = at; i < at + length; i++) {
    const difference = Math.abs(widths[i] - unit);
    if (difference > unit * tolerance) return Infinity;
    error += difference;
  }
  return error / total;
};

/** Collapse a digit's seven modules into the four run lengths a scanline measures. */
const runsOf = (code: readonly number[]): number[] => {
  const widths = [1];
  for (let i = 1; i < code.length; i++) {
    if (code[i] === code[i - 1]) widths[widths.length - 1]++;
    else widths.push(1);
  }
  return widths;
};

/** Which alphabets a digit may be in, as the first and last table to try. */
type Alphabets = readonly [from: number, to: number];
const LEFT_THIRTEEN: Alphabets = [0, 2];
const LEFT_EIGHT: Alphabets = [0, 1];
const RIGHT: Alphabets = [2, 3];

/**
 * Clear space required beside a symbol, in modules.
 *
 * The specification asks for between seven and eleven. This asks for less, because packaging does, but not for nothing, because clear space is what tells a symbol from a piece of a longer one. Inside a barcode or a QR code the run beside any three narrow ones is usually one or two modules.
 *
 * Measured over the black-box sets and the QR photographs, with nothing required: 11 false EAN-13s, 10 false EAN-8s and 17 misreads, most of them an EAN-8 read out of the middle of a UPC-A. With these: none, none and one. A full-length symbol has more to say for itself, so it needs less room; at 3 modules it starts to cost real reads, and at 2 the first QR code gets through.
 */
const QUIET_LONG = 2.5;
const QUIET_SHORT = 5;

/**
 * How much wider or narrower than its neighbour a digit may be, as a share, with a pixel either way for rounding.
 *
 * Every digit is seven modules, so neighbours are as wide as each other but for the angle the picture was taken at. Four runs of some other symbology add up to whatever they add up to. Nothing else here looks at the size of a digit, and without this a whole Code 128, ITF or Codabar passed for an EAN-13 about once in seven thousand, and a DataBar for a UPC-E once in five hundred.
 *
 * It costs 3 photographs in 894. At 0.15 it costs 5, and more below that.
 */
const UNEVENNESS = 0.2;

/** The first run of a digit, in a symbol starting at `at` with `perSide` digits before its centre guard. */
const digitAt = (at: number, i: number, perSide: number): number =>
  at + 3 + i * 4 + (i < perSide ? 0 : 5);

/** Whether the digits are as wide as each other, `perSide` of them before the centre guard, if there is one, and the rest after it. */
const isEven = (
  { edges }: ScanRow,
  at: number,
  perSide: number,
  digits: number
): boolean => {
  let previous = 0;
  for (let i = 0; i < digits; i++) {
    const start = digitAt(at, i, perSide);
    const width = edges[start + 4] - edges[start];
    if (i > 0 && Math.abs(width - previous) > previous * UNEVENNESS + 1) {
      return false;
    }
    previous = width;
  }
  return true;
};

/** L, G then R, each ten digits of four runs. */
const DIGITS = /* @__PURE__ */ Uint8Array.from(
  /* @__PURE__ */ [L_CODES, G_CODES, R_CODES].flatMap((table) =>
    table.flatMap(runsOf)
  )
);

/** The digit just read, as its place in {@link DIGITS}, and how well it fitted. Reused, because this is the innermost call of the sweep. */
const found = { entry: 0, error: 0 };

/**
 * Identify one digit from four consecutive runs.
 *
 * Every EAN digit is four runs — two dark, two light — totalling seven modules, whichever alphabet it is in. Which alphabet matched is part of the answer, because for EAN-13 that is the only place the first digit exists.
 *
 * This is a first opinion, quick to refuse. {@link settle} has the last word, once there is a whole symbol to measure against.
 */
const readDigit = (
  { widths, count }: ScanRow,
  at: number,
  [from, to]: Alphabets,
  tolerance: number
): boolean => {
  if (at + 4 > count) return false;

  const a = widths[at];
  const b = widths[at + 1];
  const c = widths[at + 2];
  const d = widths[at + 3];
  const total = a + b + c + d;
  const unit = total / 7;
  if (unit < THINNEST_MODULE) return false;
  const limit = unit * tolerance;

  let best = Infinity;
  for (let entry = from * 10; entry < to * 10; entry++) {
    const pattern = entry * 4;
    const first = Math.abs(a - DIGITS[pattern] * unit);
    if (first > limit) continue;
    const second = Math.abs(b - DIGITS[pattern + 1] * unit);
    if (second > limit) continue;
    const third = Math.abs(c - DIGITS[pattern + 2] * unit);
    if (third > limit) continue;
    const fourth = Math.abs(d - DIGITS[pattern + 3] * unit);
    if (fourth > limit) continue;

    const error = (first + second + third + fourth) / total;
    if (error >= best) continue;
    best = error;
    found.entry = entry;
    found.error = error;
  }

  return best !== Infinity;
};

/**
 * The thinnest module a whole symbol may have, in pixels.
 *
 * An edge is somewhere in the pixel it was found in, so the distance between two can be a pixel out. Below this that is most of the module that tells one digit from the next, and no comparison helps: drawn at one to one and a half pixels, one symbol in two thousand used to come back as another number. A photograph of a sandwich label at 1.2 did too, on seven rows that were alike to the pixel, so asking for more rows is no answer.
 */
const RESOLVABLE = 1.5;

/**
 * The least clear space, in pixels, that any symbol {@link RESOLVABLE} lets through can need beside it: an EAN-13 with 84 of its 95 modules in digits.
 *
 * It refuses nothing that would not be refused at the end. It is asked first because it turns away nearly every place a symbol might start before anything is measured.
 */
const LEAST_CLEAR = (QUIET_LONG * RESOLVABLE * 84) / 95;

/**
 * How much better the digits read have to fit than the next number that could be meant, in squared pixels.
 *
 * A check digit catches any one digit being wrong, so a wrong number that passes is wrong in two places at least. The two digits with the closest runners-up therefore say how far away the nearest one is, and a single digit in doubt is no reason to refuse. In pixels and not in modules, because what it guards against is edges rounded to them.
 *
 * In 20 million symbols at about 1.6 pixels per module, the worst there is above {@link RESOLVABLE}, 4 let 37 wrong numbers through, 5 let 12 and this 3. At 7 there are none, and 17 more photographs of EAN and UPC are lost.
 */
const MARGIN = 6;

/**
 * How far the digits, and the bars and spaces of the guards, may be from what they are read as: a share of a module squared, and squared pixels for the rounding.
 *
 * Any four runs are nearest to some digit, and in a long Code 128 there are enough of them for one in ten thousand to pass every other test. But they are not near. With the spread of the ink taken off, a real digit is out by 0.06 on average and half of the foreign ones by 0.9. Both limits are needed: the guards are where a foreign symbol fits worst and a blurred one best.
 *
 * This is what lets the tolerance on a single run be wide, which is worth 8 photographs of ArTe-Lab.
 */
const DIGIT_MISFIT = { modules: 0.3, pixels: 1 };
const GUARD_MISFIT = { modules: 0.2, pixels: 0.3 };

/** Whether a digit has a twin: 1 and 7, and 2 and 8, have their edges in the same places but for how thick the bars are. */
const hasTwin = (entry: number): boolean => [1, 2, 7, 8].includes(entry % 10);

/**
 * Read the digits again as one symbol, correcting `entries`, and say whether they fit and can be told from any other number.
 *
 * Ink that spreads widens every bar in a symbol alike, and a threshold set too high or low does the same. One digit cannot show it, being only two bars, but the guards and the digits without a twin have bars of known width, and between them enough to measure it. With it taken off, a 1 and a 7 are as far apart as any two digits, where run by run they are what gets confused first.
 *
 * What is compared is every run and the distance between edges of the same kind, a bar and its space together, which is what the reference algorithm in ISO/IEC 15420 goes by because spread cancels in it.
 */
const settle = (
  { widths, edges }: ScanRow,
  at: number,
  perSide: number,
  entries: number[]
): boolean => {
  const unitOf = (start: number): number =>
    (edges[start + 4] - edges[start]) / 7;

  const last = digitAt(at, entries.length - 1, perSide);
  const centred = perSide < entries.length;
  /** Each guard: its first run, how many, and the module of the digit beside it. */
  const guards = [
    [at, 3, unitOf(at + 3)],
    [last + 4, centred ? 3 : 6, unitOf(last)]
  ];
  if (centred) {
    const centre = at + 3 + perSide * 4;
    guards.push([centre, 5, unitOf(centre + 5)]);
  }

  // How much wider than drawn a bar is, over every bar whose width is known.
  let growth = 0;
  let bars = 0;
  for (const [from, length, unit] of guards) {
    for (let run = from + 1 - (from % 2); run < from + length; run += 2) {
      growth += widths[run] - unit;
      bars++;
    }
  }
  let units = 0;
  for (const [i, entry] of entries.entries()) {
    const start = digitAt(at, i, perSide);
    const unit = unitOf(start);
    units += unit;
    if (hasTwin(entry)) continue;
    // A bar comes second in the left half and first in the right.
    const dark = start % 2 === 1 ? 0 : 1;
    const modules = DIGITS[entry * 4 + dark] + DIGITS[entry * 4 + dark + 2];
    growth += widths[start + dark] + widths[start + dark + 2] - modules * unit;
    bars += 2;
  }
  if (units < RESOLVABLE * entries.length) return false;
  growth /= bars;

  let misfits = 0;
  let closest = Infinity;
  let next = Infinity;
  for (let i = 0; i < entries.length; i++) {
    const start = digitAt(at, i, perSide);
    const unit = unitOf(start);
    const spread = start % 2 === 1 ? growth : -growth;
    const [from, to] =
      i >= perSide ? RIGHT : perSide === 4 ? LEFT_EIGHT : LEFT_THIRTEEN;

    let best = Infinity;
    let second = Infinity;
    for (let other = from * 10; other < to * 10; other++) {
      const pattern = other * 4;
      const a = widths[start] - spread - DIGITS[pattern] * unit;
      const b = widths[start + 1] + spread - DIGITS[pattern + 1] * unit;
      const c = widths[start + 2] - spread - DIGITS[pattern + 2] * unit;
      const d = widths[start + 3] + spread - DIGITS[pattern + 3] * unit;
      const misfit =
        a * a + b * b + c * c + d * d + (a + b) ** 2 + (b + c) ** 2;
      if (misfit < best) {
        second = best;
        best = misfit;
        entries[i] = other;
      } else if (misfit < second) second = misfit;
    }

    misfits += best / unit ** 2;
    const lead = second - best;
    if (lead < closest) {
      next = closest;
      closest = lead;
    } else if (lead < next) next = lead;
  }
  if (closest + next < MARGIN) return false;

  let strain = 0;
  let runs = 0;
  for (const [from, length, unit] of guards) {
    for (let run = from; run < from + length; run++) {
      const spread = run % 2 === 1 ? growth : -growth;
      strain += ((widths[run] - spread) / unit - 1) ** 2;
      runs++;
    }
  }

  const pixel = (entries.length / units) ** 2;
  return (
    misfits / entries.length <=
      DIGIT_MISFIT.modules + DIGIT_MISFIT.pixels * pixel &&
    strain / runs <= GUARD_MISFIT.modules + GUARD_MISFIT.pixels * pixel
  );
};

/** How far the ink in a digit may be from what the digit holds, in modules. */
const INK_MISFIT = 1;

/** The same for a bar and the space beside it, where less can go wrong unseen. */
const PAIR_MISFIT = 0.6;

/** What is left of both where a shadow was taken out first, because the light is known less well then. With all of it 4 of 238,800 drawings came back as another number, each of them out by more than nine tenths of what is allowed. */
const SHADED = 0.75;

/** Pixels an edge can be out by however sharp it is, because it is found at a whole one. Added to how soft the edges are, so that a small symbol has to be sharper than a large one. */
const ROUNDED = 0.5;

/** How far an edge may spread, in modules, before it matters where the threshold is. */
const SHARP = 0.55;

/** How far it may spread before a threshold can put a single edge a whole module out. */
const NEARLY_SHARP = 0.66;

/** Modules beside a bar that its own blur may darken. */
const BLURRED = 1.5;

/** A reading, and where in the row it came from. */
interface Reading {
  readonly match: LinearMatch;
  /** The first run of the symbol and one past its last. */
  readonly at: number;
  readonly end: number;
  readonly entries: readonly number[];
}

/**
 * Whether the light agrees with what the widths said.
 *
 * It is asked last, about the one reading a row has come to, and all it can do is refuse that. What the refusal means for other rows is for the sweep to say.
 */
const isBorneOut = (row: ScanRow, reading: Reading): boolean => {
  const { at, end, entries, match } = reading;
  const light = lightOf(row, at, end);
  // A row of bits never had any.
  if (light === null) return true;

  const unit =
    (match.end - match.start) /
    (match.compressed ? 51 : 11 + entries.length * 7);
  if (match.compressed) {
    // The left half of a blurred EAN-13 is easily taken for one of these. It begins where the EAN-13 does, so only its end has a bar beside it.
    const [near, far] = [unit * BLURRED, unit * QUIET_SHORT];
    if (!isPaper(light, match.end + near, match.end + far)) return false;
  }

  const spread = (light.softness + ROUNDED) / unit;
  if (spread < SHARP) return true;

  /** As the light is, and if that does not bear it out, without the shadows in it. */
  const holds = (stretches: readonly Stretch[]): boolean => {
    if (isInked(row, light, at, end, unit, stretches)) return true;
    // Not for a UPC-E. It is short, and its check digit is only in the parity of the others, so wrong ones came through.
    if (match.compressed || !isShadowed(row, light, at, end, unit)) {
      return false;
    }
    const even = evened(row, at, end, unit);
    const evenly = lightOf(even, at, end);
    const closer = stretches.map((stretch) => ({
      ...stretch,
      limit: stretch.limit * SHADED
    }));
    return evenly !== null && isInked(even, evenly, at, end, unit, closer);
  };

  const perSide = entries.length === 8 ? 4 : 6;
  const last = digitAt(at, entries.length - 1, perSide);
  const digits = entries.map((entry, i): Stretch => {
    const from = digitAt(at, i, perSide);
    // A bar comes second in the left half and first in the right.
    const bar = entry * 4 + (from % 2 === 1 ? 0 : 1);
    const dark = DIGITS[bar] + DIGITS[bar + 2];
    const sure = !hasTwin(entry);
    return { from, runs: 4, modules: 7, dark, sure, limit: INK_MISFIT };
  });
  // The guards, as each bar with the space on either side of it: one module and one.
  const guards = [
    [at, 2],
    [last + 4, end - last - 5]
  ];
  if (entries.length > perSide) guards.push([at + 3 + perSide * 4, 4]);
  const pairs = guards.flatMap(([from, count]) =>
    Array.from({ length: count }, (_, i): Stretch => ({
      from: from + i,
      runs: 2,
      modules: 2,
      dark: 1,
      sure: true,
      limit: INK_MISFIT
    }))
  );
  if (spread < NEARLY_SHARP) {
    return holds([...digits, ...pairs]);
  }

  // One edge that is a module out leaves the ink of a digit as it was, or nearly, but not that of the bar it belongs to.
  const inside = entries.flatMap((entry, i) =>
    [0, 1, 2].map((run): Stretch => {
      const from = digitAt(at, i, perSide) + run;
      const first = DIGITS[entry * 4 + run];
      const second = DIGITS[entry * 4 + run + 1];
      return {
        from,
        runs: 2,
        modules: first + second,
        dark: from % 2 === 1 ? first : second,
        sure: false,
        limit: PAIR_MISFIT
      };
    })
  );
  return holds([...digits, ...pairs, ...inside]);
};

/** Which alphabet each digit of the left half was in, 1 for G. */
const paritiesOf = (entries: readonly number[], count: number): number[] =>
  entries.slice(0, count).map((entry) => Math.floor(entry / 10));

const sameParity = (a: readonly number[], b: readonly number[]): boolean =>
  a.every((bit, index) => bit === b[index]);

/**
 * Decode a UPC-E starting at a given run.
 *
 * The compressed form, used where a full UPC-A will not fit — a bottle neck, a small carton. It is a complete GTIN-12 with its runs of zeros squeezed out, so what comes back is the twelve digits it stands for rather than the six that are printed, which is what a product database is keyed by.
 *
 * Structurally it is not a short EAN: no centre guard, all six digits in the left half using L and G, and a six-module end guard. The parity of those digits encodes the CHECK digit, the inverse of EAN-13 where parity encodes the first.
 */
const readUpcE = (
  row: ScanRow,
  at: number,
  startError: number,
  tolerance: number
): Reading | null => {
  const entries: number[] = [];
  let error = startError;
  let cursor = at + 3;

  for (let i = 0; i < 6; i++) {
    if (!readDigit(row, cursor, LEFT_THIRTEEN, tolerance)) return null;
    entries.push(found.entry);
    error += found.error;
    cursor += 4;
  }

  // Six modules of guard against the three that end an EAN. That difference is most of what tells the two apart, so it is checked rather than assumed.
  if (cursor + 6 > row.count) return null;
  const endError = guardError(row.widths, cursor, 6, tolerance);
  if (endError === Infinity) return null;
  error += endError;
  if (!settle(row, at, 6, entries)) return null;
  const digits = entries.map((entry) => entry % 10);
  const parities = paritiesOf(entries, 6);

  // The parity pattern names the check digit. Number system 1 uses the complement of system 0's table, so a pattern matching neither is not a UPC-E — which is the guard that stops ordinary artwork becoming one.
  const inverted = parities.map((bit) => 1 - bit);
  for (const [system, wanted] of [parities, inverted].entries()) {
    const check = UPC_E_PARITY.findIndex((parity) =>
      sameParity(parity, wanted)
    );
    if (check === -1) continue;

    // Two things must agree: the check digit the parity claimed, and the one the expanded digits compute to. A coincidence rarely satisfies both.
    const full = expandUpcE(digits, system);
    if (full === null || full.at(-1) !== check) continue;
    const quiet = ((row.edges[cursor + 6] - row.edges[at]) / 51) * QUIET_SHORT;
    if (!isApart(row, at, cursor + 6, quiet)) return null;
    if (!isEven(row, at, 6, 6)) return null;

    return {
      match: {
        digits: full,
        start: row.edges[at],
        end: row.edges[cursor + 6],
        error: error / 8,
        compressed: true
      },
      at,
      end: cursor + 6,
      entries
    };
  }

  return null;
};

/**
 * Decode an EAN-13, UPC-A or EAN-8 starting at a given run.
 *
 * Both lengths are attempted from the same position because they are distinguished by what decodes, not by anything visible up front: an EAN-8 is not a truncated EAN-13, it is a shorter symbol with its own centre guard position. Trying both costs one pass and removes a guess.
 */
const readFrom = (
  row: ScanRow,
  at: number,
  tolerance: number,
  compressed: boolean
): Reading | null => {
  const { widths, count, edges } = row;
  if (widths[at - 1] < LEAST_CLEAR) return null;
  const startError = guardError(widths, at, 3, tolerance);
  if (startError === Infinity) return null;

  for (const perSide of [6, 4]) {
    const entries: number[] = [];
    let error = startError;
    let cursor = at + 3;

    // Left half: L or G on a 13, L only on an 8.
    const left = perSide === 6 ? LEFT_THIRTEEN : LEFT_EIGHT;
    while (
      entries.length < perSide &&
      readDigit(row, cursor, left, tolerance)
    ) {
      entries.push(found.entry);
      error += found.error;
      cursor += 4;
    }
    if (entries.length < perSide) continue;

    // Centre guard: five runs of one module, light-dark-light-dark-light.
    if (cursor + 5 > count) continue;
    const centreError = guardError(widths, cursor, 5, tolerance);
    if (centreError === Infinity) continue;
    error += centreError;
    cursor += 5;

    // Right half is always R.
    while (
      entries.length < perSide * 2 &&
      readDigit(row, cursor, RIGHT, tolerance)
    ) {
      entries.push(found.entry);
      error += found.error;
      cursor += 4;
    }
    if (entries.length < perSide * 2) continue;

    // End guard, which also proves the symbol ended where it should rather than the scan having drifted into neighbouring artwork.
    if (cursor + 3 > count) continue;
    if (guardError(widths, cursor, 3, tolerance) === Infinity) continue;

    if (!settle(row, at, perSide, entries)) continue;
    const digits = entries.map((entry) => entry % 10);

    if (perSide === 6) {
      const parities = paritiesOf(entries, 6);
      // The thirteenth digit is not drawn: it is which parity pattern the left half used. A pattern that matches none is not an EAN-13.
      const first = PARITY_PATTERNS.findIndex((parity) =>
        sameParity(parity, parities)
      );
      if (first === -1) continue;
      digits.unshift(first);
    }

    // The check digit is the whole verification. There is no error correction in this family, so a symbol either reads consistently or is discarded — returning a plausible-looking wrong number would be far worse than returning nothing.
    if (!isValid(digits)) continue;

    const unit = (edges[cursor + 3] - edges[at]) / (11 + perSide * 14);
    const quiet = unit * (perSide === 6 ? QUIET_LONG : QUIET_SHORT);
    if (!isApart(row, at, cursor + 3, quiet)) continue;
    if (!isEven(row, at, perSide, perSide * 2)) continue;

    return {
      match: {
        digits,
        start: edges[at],
        end: edges[cursor + 3],
        error: error / digits.length,
        compressed: false
      },
      at,
      end: cursor + 3,
      entries
    };
  }

  // UPC-E last, and the order is load-bearing.
  //
  // A UPC-E occupies 33 runs against an EAN-13's 59, so its pattern fits INSIDE the left half of a real EAN-13 — tried first, it matched there and returned before the correct interpretation was ever attempted. Measured on the corpus that produced 64 confidently wrong readings where there had been none. Trying the longest interpretation first means a full symbol is never pre-empted by a shorter one hiding within it.
  return compressed ? readUpcE(row, at, startError, tolerance) : null;
};

/** What the widths of a row say, marked if its light contradicts them. */
export interface RowReading extends LinearMatch {
  readonly refused?: boolean;
}

/**
 * The best-matching symbol of the family anywhere along a row, left to right.
 *
 * Every dark run is tried as a possible start guard. That sounds expensive and is not: a mismatch is rejected within a few runs, and a row through ordinary packaging has only tens of runs in it.
 *
 * The light is asked about that one and no other. If it is refused the next best is not tried, because what is left is mostly a weaker reading of the same bars, or of a piece of them. It can also be another symbol beside this one, which the row then says nothing of.
 *
 * `compressed` says whether to try UPC-E as well. Reading them only to throw them away is not harmless: a fragment that passed for a UPC-E used to outvote the EAN-13 it was part of, which cost 6 of the ArTe-Lab photographs and caused the one misread there.
 */
export const readEanUpc = (
  row: ScanRow,
  { tolerance = 1, compressed = true } = {}
): RowReading | null => {
  let best: Reading | null = null;
  for (let at = 1; at + EAN_UPC_RUNS <= row.count; at += 2) {
    const reading = readFrom(row, at, tolerance, compressed);
    if (
      reading !== null &&
      (best === null || reading.match.error < best.match.error)
    ) {
      best = reading;
    }
  }
  if (best === null) return null;
  return isBorneOut(row, best) ? best.match : { ...best.match, refused: true };
};

/**
 * Name the symbology from what was decoded.
 *
 * The distinction is in the digits, not the bars — a UPC-A *is* an EAN-13 whose first digit is zero — so this is a matter of reporting the shape the caller will match on rather than of recognising anything further.
 */
const formatOf = ({ digits, compressed }: LinearMatch): BarcodeFormat =>
  compressed
    ? `upc_e`
    : digits.length === 8
      ? `ean_8`
      : digits[0] === 0
        ? `upc_a`
        : `ean_13`;

/** The names this symbology answers to. */
export type EanUpcFormat = `ean_13` | `ean_8` | `upc_a` | `upc_e`;

/** Options for {@link eanUpc}. */
export interface EanUpcOptions {
  /** Which of the four to report. Everything but `upc_e` by default. */
  formats?: readonly EanUpcFormat[];
}

/** Read product barcodes: EAN-13, EAN-8, UPC-A and, when asked, UPC-E. */
export const eanUpc = ({
  formats = [`ean_13`, `ean_8`, `upc_a`]
}: EanUpcOptions = {}): Symbology => {
  const wanted = new Set<BarcodeFormat>(formats);
  const compressed = wanted.has(`upc_e`);

  return {
    minimumRuns: EAN_UPC_RUNS,
    read: (row) => {
      const match = readEanUpc(row, { compressed });
      if (match === null) return null;

      const format = formatOf(match);
      const text = match.digits.join(``);
      return {
        // UPC-A is reported as twelve digits rather than thirteen with a leading zero, because that is what is printed on the package and what a product database is keyed by. The information is identical; the spelling is not, and a lookup that misses because of a leading zero is a bad way to discover the difference.
        value: format === `upc_a` ? text.slice(1) : text,
        format,
        start: match.start,
        end: match.end,
        error: match.error,
        // EAN-8 and UPC-E are both held to a higher bar than a full EAN-13, because both are weaker claims: eight digits against thirteen, and six plus a parity pattern. Fewer runs to match with the same one-in-ten check digit is what ordinary dense artwork satisfies.
        caution: format === `ean_8` || format === `upc_e` ? 2 : 1,
        wanted: wanted.has(format),
        refused: match.refused
      };
    }
  };
};
