/**
 * Settling on codewords when they were read more than once and not always alike.
 */

import {
  checksOf,
  decodePdf417,
  type Pdf417DecodeResult
} from "./decode-codewords.js";

/** Values that are kept for each codeword. A fifth takes the place of the least likely. */
const KEPT = 4;

/** What was read of each codeword, by how sure it was. */
export class Votes {
  readonly #values: Int16Array;
  readonly #weights: Float32Array;

  constructor(cells: number) {
    this.#values = new Int16Array(cells * KEPT).fill(-1);
    this.#weights = new Float32Array(cells * KEPT);
  }

  add(cell: number, value: number, weight: number): void {
    const from = cell * KEPT;
    let least = from;
    for (let i = from; i < from + KEPT; i++) {
      if (this.#values[i] === value) {
        this.#weights[i] += weight;
        return;
      }
      if (this.#weights[i] < this.#weights[least]) least = i;
    }
    if (weight > this.#weights[least]) {
      this.#values[least] = value;
      this.#weights[least] = weight;
    }
  }

  /** Count the votes of another reading as well. */
  merge(other: Votes): void {
    for (const [i, value] of other.#values.entries()) {
      if (value >= 0) this.add(Math.trunc(i / KEPT), value, other.#weights[i]);
    }
  }

  /** The likeliest value, or -1 if there is none, and by how much. */
  best(cell: number): readonly [value: number, lead: number] {
    const from = cell * KEPT;
    let value = -1;
    let most = 0;
    let next = 0;
    for (let i = from; i < from + KEPT; i++) {
      const weight = this.#weights[i];
      if (weight > most) {
        next = most;
        most = weight;
        value = this.#values[i];
      } else if (weight > next) {
        next = weight;
      }
    }
    return [value, most - next];
  }
}

/** Shares of the check codewords to spend on leaving out what is least sure, in the order they are tried. An error costs two and a gap one, so that pays if at least half of what is left out was wrong. */
const SHARES = [0, 0.25, 0.5, 0.75, 1];

/** Decode what was voted for, leaving out more and more of what is least sure. */
export const decodeVotes = (
  votes: Votes,
  count: number,
  level: number,
  expired: () => boolean
): Pdf417DecodeResult | null => {
  const codewords = new Int16Array(count);
  const leads: Array<readonly [cell: number, lead: number]> = [];
  for (let cell = 0; cell < count; cell++) {
    const [value, lead] = votes.best(cell);
    codewords[cell] = value;
    if (value >= 0) leads.push([cell, lead]);
  }
  // Two are kept to vouch for the result.
  const spare = checksOf(level) - 2 - (count - leads.length);
  if (spare < 0) return null;
  leads.sort((a, b) => a[1] - b[1]);

  let erased = -1;
  for (const share of SHARES) {
    const goal = Math.trunc(spare * share);
    if (goal === erased) continue;
    if (expired()) return null;
    for (erased = Math.max(0, erased); erased < goal; erased++) {
      codewords[leads[erased][0]] = -1;
    }
    const result = decodePdf417(codewords, level, expired);
    if (result !== null) return result;
  }
  return null;
};
