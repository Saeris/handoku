/**
 * Settling on codewords when they were read more than once and not always alike.
 */

import { unreadOf } from "../patches.js";
import {
  checksOf,
  decodeCodewords,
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

  /** The likeliest value, or -1 if there is none. */
  best(cell: number): number {
    const from = cell * KEPT;
    let value = -1;
    let most = 0;
    for (let i = from; i < from + KEPT; i++) {
      if (this.#weights[i] > most) {
        most = this.#weights[i];
        value = this.#values[i];
      }
    }
    return value;
  }

  /** How many codewords nothing was read of, from one up to another. */
  unread(from: number, to: number): number {
    let unread = 0;
    for (let cell = from; cell < to; cell++) {
      if (this.best(cell) < 0) unread++;
    }
    return unread;
  }
}

/** Decode what was voted for, leaving out what was never read. What lies over a codeword mostly keeps it from being read at all, so there is no more to be guessed here. */
export const decodeVotes = (
  votes: Votes,
  count: number,
  level: number,
  expired: () => boolean,
  cost = 0
): Pdf417DecodeResult | null => {
  // More than error correction could do without. For the largest symbols it takes long to find that out.
  if (votes.unread(0, count) > checksOf(level) - 2) return null;
  const read = Int16Array.from({ length: count }, (_, cell) =>
    votes.best(cell)
  );
  const codewords = read.map((value) => Math.max(0, value));
  for (const cell of unreadOf(read)) codewords[cell] = -1;
  return expired() ? null : decodeCodewords(codewords, level, expired, cost);
};
