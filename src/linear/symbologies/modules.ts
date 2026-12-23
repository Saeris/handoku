/**
 * Characters made of whole modules: Code 128 and Code 93.
 *
 * Each character is six runs adding up to a fixed number of modules, so a run is one, two, three or four of them and the character is which. Ink spreads: a printed bar comes out wider than it was drawn and the space beside it narrower by the same amount, so measuring runs one at a time misreads exactly the codes that are printed badly. The specifications' own reference algorithm measures from one edge to the next edge of the SAME kind instead — a bar and its space together — where the spread cancels. That is the first attempt here.
 *
 * The second is the plain comparison, which survives a different fault: a single edge in the wrong place, which spoils two of the edge-to-edge measurements but only two of the six runs.
 */

import type { ScanRow } from "../symbology.js";

const RUNS = 6;

/** A character set, prepared for lookup. */
export interface ModuleTable {
  /** Modules in one character. */
  readonly modules: number;
  /** Six run lengths per character, end to end. */
  readonly widths: Uint8Array;
  /** Edge-to-edge key to character index, 255 where there is none. */
  readonly byEdges: Uint8Array;
}

/** Four edge-to-edge sums name a character, and each fits in three bits: the smallest is 2. */
const keyOf = (a: number, b: number, c: number, d: number): number =>
  ((((a - 2) << 3) | (b - 2)) << 6) | ((c - 2) << 3) | (d - 2);

/** Build a table from the specification's widths, one word per character. */
export const moduleTable = (modules: number, patterns: string): ModuleTable => {
  const widths = Uint8Array.from(patterns.replaceAll(/\s/g, ``), Number);
  const byEdges = new Uint8Array(1 << 12).fill(255);
  for (let i = 0; i < widths.length; i += RUNS) {
    const pair = (at: number): number => widths[i + at] + widths[i + at + 1];
    byEdges[keyOf(pair(0), pair(1), pair(2), pair(3))] = i / RUNS;
  }
  return { modules, widths, byEdges };
};

/** The six runs starting here, end to end, in pixels. */
export const characterWidth = ({ edges }: ScanRow, at: number): number =>
  edges[at + RUNS] - edges[at];

/** The character just read. Reused, because this is the innermost call of the sweep. */
export const found = { character: 0, error: 0 };

/** How far the runs are from one character's widths, as a share of the whole, or `Infinity` past what is tolerable. */
const distance = (
  { widths }: ScanRow,
  at: number,
  table: ModuleTable,
  character: number,
  unit: number,
  tolerance: number
): number => {
  let error = 0;
  for (let i = 0; i < RUNS; i++) {
    const difference = Math.abs(
      widths[at + i] - table.widths[character * RUNS + i] * unit
    );
    if (difference > tolerance * unit) return Infinity;
    error += difference;
  }
  return error / (unit * table.modules);
};

/** Read the character in the six runs from `at`, into {@link found}. */
export const readCharacter = (
  row: ScanRow,
  at: number,
  table: ModuleTable
): boolean => {
  if (at + RUNS > row.count) return false;
  const { widths } = row;
  const { modules } = table;
  const unit = characterWidth(row, at) / modules;
  // Under a pixel per module the widths are noise rather than measurement.
  if (unit < 0.9) return false;

  const a = Math.round((widths[at] + widths[at + 1]) / unit);
  const b = Math.round((widths[at + 1] + widths[at + 2]) / unit);
  const c = Math.round((widths[at + 2] + widths[at + 3]) / unit);
  const d = Math.round((widths[at + 3] + widths[at + 4]) / unit);
  if (
    a >= 2 &&
    b >= 2 &&
    c >= 2 &&
    d >= 2 &&
    a <= 9 &&
    b <= 9 &&
    c <= 9 &&
    d <= 9
  ) {
    const character = table.byEdges[keyOf(a, b, c, d)];
    if (character !== 255) {
      const start = character * RUNS;
      // The specification's self-check: the bars alone must add up to about what this character's bars do. Edge-to-edge sums cannot see a fault that moves both edges of a bar the same way, and this can.
      const bars = widths[at] + widths[at + 2] + widths[at + 4];
      const expected =
        table.widths[start] + table.widths[start + 2] + table.widths[start + 4];
      if (Math.abs(bars / unit - expected) <= 1.75) {
        found.character = character;
        found.error = distance(row, at, table, character, unit, Infinity);
        return true;
      }
    }
  }

  let best = 0.25;
  let match = -1;
  for (let i = 0; i < table.widths.length / RUNS; i++) {
    const error = distance(row, at, table, i, unit, 0.7);
    if (error < best) {
      best = error;
      match = i;
    }
  }
  found.character = match;
  found.error = best;
  return match !== -1;
};

/**
 * How much better the characters read have to fit than the next symbol that could be meant, in squared pixels.
 *
 * As for a product code, and in pixels for the same reason. In 16 million symbols between 1 and 1.8 pixels per module, 8 let one wrong Code 128 through, at 9.3. At 12, two photographs of 71 are lost, and at this none.
 */
const MARGIN = 10;

/**
 * Read the characters again as one symbol, correcting `codes`, and say whether they can be told from any other text.
 *
 * Character by character, whichever rounds into place first is taken, and under two pixels per module that is often the neighbour of the right one. Over the whole symbol the spread of the ink can be measured, since what the bars of each character add up to is known. With it taken off, every character is compared by its runs and by the distance between edges of the same kind.
 *
 * `codes` starts with the start and ends with the stop, which are not in question. The others are characters below `data`. `wrong` is how many have to be wrong together before the check characters pass by chance: that many closest runners-up say how far away the nearest other text is.
 */
export const settle = (
  { widths, edges }: ScanRow,
  at: number,
  codes: number[],
  table: ModuleTable,
  data: number,
  wrong: number
): boolean => {
  const unitOf = (start: number): number =>
    (edges[start + RUNS] - edges[start]) / table.modules;

  // How much wider than drawn a bar is.
  let growth = 0;
  for (const [i, code] of codes.entries()) {
    const start = at + i * RUNS;
    const unit = unitOf(start);
    for (let run = 0; run < RUNS; run += 2) {
      growth += widths[start + run] - table.widths[code * RUNS + run] * unit;
    }
  }
  growth /= (codes.length * RUNS) / 2;

  const leads: number[] = [];
  for (let i = 1; i < codes.length - 1; i++) {
    const start = at + i * RUNS;
    const unit = unitOf(start);
    let best = Infinity;
    let second = Infinity;
    for (let code = 0; code < data; code++) {
      let misfit = 0;
      let previous = 0;
      for (let run = 0; run < RUNS; run++) {
        const spread = run % 2 === 0 ? growth : -growth;
        const off =
          widths[start + run] - spread - table.widths[code * RUNS + run] * unit;
        misfit += off ** 2;
        if (run > 0) misfit += (off + previous) ** 2;
        previous = off;
      }
      if (misfit < best) {
        second = best;
        best = misfit;
        codes[i] = code;
      } else if (misfit < second) second = misfit;
    }
    leads.push(second - best);
  }

  const doubt = leads
    .toSorted((a, b) => a - b)
    .slice(0, wrong)
    .reduce((sum, lead) => sum + lead, 0);
  return doubt >= MARGIN;
};
