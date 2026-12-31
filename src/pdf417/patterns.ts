/**
 * What a codeword looks like: four bars and four spaces, 17 modules in all, that start with a bar.
 *
 * Each of the 929 values has three such patterns, and the row decides which is used: rows take turns through three clusters. So a pattern gives away which rows it can be from, and a line that strays into the row above or below shows it.
 *
 * The tables are 2,787 patterns and have an order to them. Take every pattern of a cluster, sort them by the distances between edges of the same kind (from the start of one bar to the start of the next, and from the end of one to the end of the next), and the ones in use come out in the order of their values. So all that has to be kept is which are in use, one bit each. The order was found by looking at the tables of the two encoders the tests use, which agree with each other, and a test compares every pattern made here with what one of them draws.
 */

import { CODEWORDS } from "./field.js";

/** Modules to a codeword. */
export const MODULES = 17;
/** Bars and spaces to a codeword. */
export const ELEMENTS = 8;
/** How many sets of patterns there are. Rows go through them in turn. */
export const CLUSTERS = 3;

/** Which patterns of each cluster are in use, in the order given above, five to a digit of base 32. */
const IN_USE = [
  `vt6jvk1vof2vuvbvu7uffvqnvlunvvfvavvl8la1vv8fukvlrvvsvalqq87qqsgfdjvvuuqptb9ulsnnfvvumndjrfbvvtbraa5aia007rtbvqvfvvndctm8v6ujrfvuv7bmlun4qf68usrbtvvsrrvlirdbrenvtnvedulakl4k000jftvvvtuv7bmltnfvvmltuppdmltnfvtrvn6vusstpvvuvtnutrqlalag0jalfjvllbvftenfmtdrvenutvnetuvvvo`,
  `vvvvvvvvvvuvtvvvvvvvvvvfvvvvvvvvvvvvvvvvvrufvvvvvvvvtvvvrudtvqnnvauvtbrffvvtnvdvrfurvvvfuvnvfvvvvvpvvvvvvvvvvtnvdvrfurvvvuvvlvtnvdvrfvvvvvvvvvvvvvvvvvvrvftvnvvvvvvvvvvvvvvvtvvvvvvvvvvvvvvv7svvvvvvuvvg`,
  `vvjvuvvvvvnvtvvvvvvvvvvvvrvvvnvvvvvvvvtbrvtvvvvvvvdvvvvvuvvvvvvvvvvvvtnvvvvvvtbrvdvvvvrfvvvuvvvvvvfvvvfvvvrnvvvvvauvrfvvvvdvvvvrvvvv7vvvvvfvvvtnvvvvlfftnvvvdvvvrvv3vvvvvtvvvffvvtvmvvvvvvvvvvnvvvvvvvo`
];

/** Everything about the patterns that reading them takes. */
export interface Patterns {
  /** The modules of each, first module highest, by `cluster * CODEWORDS + value`. */
  readonly modules: Uint32Array;
  /** Where the seven edges inside each are, in modules from its start, in the same order. */
  readonly edges: Uint8Array;
  /** The other way round: which pattern has these modules, or -1 if none has. The first module is always dark and the last always light, so they are left out of the index. */
  readonly lookup: Int16Array;
}

/** Every pattern of the three clusters, in use or not, in the order of the tables. As one number each, which sorts by itself: the cluster, then the distances, then the modules. */
const candidates = (): Float64Array => {
  const found: number[] = [];
  /** Add an element to a pattern that has `count` of them so far, the last one `previous` wide. */
  const extend = (
    count: number,
    left: number,
    bits: number,
    key: number,
    first: number,
    previous: number,
    balance: number
  ): void => {
    if (count === ELEMENTS) {
      const cluster = (balance + 9) % 9;
      if (left > 0 || cluster % 3 !== 0) return;
      found.push(
        ((cluster * 13 ** 6 + key) * 13 + first) * 2 ** MODULES + bits
      );
      return;
    }
    const isBar = count % 2 === 0;
    const sign = isBar ? 1 - (count % 4) : 0;
    // The elements still to come need a module each.
    const most = Math.min(6, left - (ELEMENTS - 1 - count));
    for (let width = 1; width <= most; width++) {
      extend(
        count + 1,
        left - width,
        (bits << width) | (isBar ? 2 ** width - 1 : 0),
        count < 2 ? 0 : key * 13 + previous + width,
        count === 0 ? width : first,
        width,
        balance + sign * width
      );
    }
  };
  extend(0, MODULES, 0, 0, 0, 0, 0);
  return Float64Array.from(found).toSorted();
};

const build = (): Patterns => {
  const modules = new Uint32Array(CLUSTERS * CODEWORDS);
  const edges = new Uint8Array(modules.length * (ELEMENTS - 1));
  const lookup = new Int16Array(2 ** (MODULES - 2)).fill(-1);
  let index = 0;
  let cluster = -1;
  let candidate = 0;
  for (const sorted of candidates()) {
    const bits = sorted % 2 ** MODULES;
    const own = Math.trunc(sorted / (3 * 13 ** 7 * 2 ** MODULES));
    if (own !== cluster) {
      cluster = own;
      candidate = 0;
    }
    const digit = Number.parseInt(
      IN_USE[cluster][Math.trunc(candidate / 5)] ?? `0`,
      32
    );
    const isInUse = (digit >> (4 - (candidate % 5))) & 1;
    candidate++;
    if (isInUse === 0) continue;

    modules[index] = bits;
    lookup[(bits >> 1) & (lookup.length - 1)] = index;
    let edge = index * (ELEMENTS - 1);
    for (let at = 1; at < MODULES; at++) {
      const pair = (bits >> (MODULES - 1 - at)) & 3;
      if (pair === 1 || pair === 2) edges[edge++] = at;
    }
    index++;
  }
  return { modules, edges, lookup };
};

let built: Patterns | undefined;

/** The tables, made the first time they are asked for: a few milliseconds that a caller who never sees a PDF417 symbol does not spend. */
export const patterns = (): Patterns => {
  built ??= build();
  return built;
};

/** The bars and spaces that every row starts with, beginning with a bar. */
export const START: readonly number[] = [8, 1, 1, 1, 1, 1, 1, 3];
/** And the ones it ends with. The last bar makes it a module longer than anything else. */
export const STOP: readonly number[] = [7, 1, 1, 3, 1, 1, 1, 2, 1];
/** Modules in that one. */
export const STOP_MODULES = MODULES + 1;
