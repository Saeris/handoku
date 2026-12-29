/**
 * The ways to read the modules under a grid.
 *
 * Which of them reads a symbol depends on what is wrong with it, and nothing tells beforehand. Each decides anew what is dark and what is light, and error correction says whether it did well.
 */

import { Attempts } from "./patches.js";

/** What is done with grey levels, in the order it is done. */
export interface Steps<T> {
  /** Judge how dark each module is against its surroundings. */
  readonly judge: (grays: Float32Array) => Float32Array;
  /** Take blur out of that. */
  readonly sharpen: (soft: Float32Array) => Float32Array;
  /** Decode the result. */
  readonly decode: (soft: Float32Array) => T | null;
  /** Put aside what would not read. */
  readonly leave: (soft: Float32Array) => void;
}

/** Read modules as they look and with blur taken out. */
export const readEachWay = <T>(
  grays: Float32Array,
  { judge, sharpen, decode, leave }: Steps<T>,
  expired: () => boolean
): T | null => {
  const plain = judge(grays);
  for (const isSharpened of [false, true]) {
    if (isSharpened && expired()) return null;
    const soft = isSharpened ? sharpen(plain) : plain;
    const result = decode(soft);
    if (result !== null) return result;
    leave(soft);
  }
  return null;
};

/** The share of the modules whose colour is known, 1 for dark, 0 for light and 2 for one that is not, that have the other one. */
export const shareWrong = (soft: Float32Array, known: Uint8Array): number => {
  let wrong = 0;
  let count = 0;
  for (let i = 0; i < known.length; i++) {
    if (known[i] === 2) continue;
    count++;
    if (soft[i] > 0 !== (known[i] === 1)) wrong++;
  }
  return wrong / count;
};

/** Readings that are kept at a time. */
const MOST_KEPT = 16;

/** Decode modules as if something lay over the symbol. */
type Retry<T> = (attempts: Attempts, expired: () => boolean) => T | null;

/** Read a symbol as one that is not flat. What comes to nothing is left in `leftovers`. */
type Bend<T> = (leftovers: Leftovers<T>, expired: () => boolean) => T | null;

/**
 * Readings of one image that came to nothing.
 *
 * Taking something to lie over a symbol takes the longest of all that can be tried, and leaves the least to vouch for the result. So it waits until the cheaper ways to read the same symbol have been gone through, and then the readings that look most like a symbol are tried first. Taking a symbol for one that is not flat waits too, until everything else that was found with it has had its turn lying flat, because most of what will not read is no symbol at all.
 */
export class Leftovers<T> {
  readonly #attempts: Attempts;
  #kept: Array<readonly [wrong: number, retry: Retry<T>]> = [];
  #bends: Array<Bend<T>> = [];

  constructor(attempts = new Attempts()) {
    this.#attempts = attempts;
  }

  /** Keep one, given the share that is wrong of what is known of it. */
  leave(wrong: number, retry: Retry<T>): void {
    this.#kept.push([wrong, retry]);
    if (this.#kept.length <= MOST_KEPT) return;
    this.#kept.sort(([a], [b]) => a - b);
    this.#kept.pop();
  }

  /** Try what was kept so far, and no more than `most` of it. */
  retry(expired: () => boolean, most = Infinity): T | null {
    const { tried } = this.#attempts;
    const enough = tried.size + most;
    this.#kept.sort(([a], [b]) => a - b);
    while (
      this.#kept.length > 0 &&
      tried.size < enough &&
      this.#attempts.left > 0 &&
      !expired()
    ) {
      const next = this.#kept.shift();
      if (next === undefined) return null;
      const result = next[1](this.#attempts, expired);
      if (result !== null) return result;
    }
    return null;
  }

  /** Keep a symbol to read as one that is not flat. */
  bend(read: Bend<T>): void {
    this.#bends.push(read);
  }

  /** Read the symbols that were kept for that, in the order they came. */
  readBent(expired: () => boolean): T | null {
    while (this.#bends.length > 0 && !expired()) {
      const result = this.#bends.shift()?.(this, expired) ?? null;
      if (result !== null) return result;
    }
    return null;
  }

  /** The readings of one symbol, which `read` may keep more of, and what is made of them for the caller. What is left of them stays for later. */
  ofOne<Part>(
    read: (leftovers: Leftovers<Part>) => Part | null,
    finish: (part: Part) => T
  ): T | null {
    const some = new Leftovers<Part>(this.#attempts);
    const part = read(some);
    if (part !== null) return finish(part);
    for (const bend of some.#bends) {
      this.bend((leftovers, isLate) =>
        leftovers.ofOne(
          (again) => bend(again, isLate) ?? again.retry(isLate, 1),
          finish
        )
      );
    }
    for (const [wrong, retry] of some.#kept) {
      this.leave(wrong, (...means) => {
        const found = retry(...means);
        return found && finish(found);
      });
    }
    return null;
  }
}
