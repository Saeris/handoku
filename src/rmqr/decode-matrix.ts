/**
 * Matrix to text, for rMQR.
 *
 * The counterpart of `qr/decode-matrix.ts`, and pure in the same way: given the modules of a symbol it produces what was encoded, with no pixels involved, which is what lets it be tested against encoders.
 */

import { certainty, repairBlock } from "../qr/reed-solomon.js";
import type { BitMatrix, RmqrPayload, RmqrVersion } from "../types.js";
import { readRmqrBitstream } from "./bitstream.js";
import {
  FIELD_MODULES,
  FORMATS,
  FORMAT_BITS,
  blocksOf,
  farFieldModules,
  formatOf,
  planOf,
  sequenceOf,
  type Blocks,
  type Field,
  type Format,
  type RmqrLevel,
  type Size
} from "./layout.js";

/** Certainty, in bits, that no block is accepted without at the first try: a random one would pass once in 260,000. Each further try is another chance for that, so with every doubling of them it takes a bit more. */
const MIN_CERTAINTY = 18;
/** How often one reading of the modules tries to repair a block, at most. */
const TRIES = 3;

/** How sure a module has to be of its colour, where 1 is as dark or as light as its neighbourhood gets, not to be passed on as doubtful. */
const DOUBTFUL = 0.3;

/** What a successful matrix decode yields. */
export interface RmqrDecodeResult extends RmqrPayload {
  readonly version: RmqrVersion;
  readonly rows: number;
  readonly columns: number;
  readonly errorCorrectionLevel: RmqrLevel;
  /** The ISO/IEC 15424 symbology identifier: `]Q1`, or `]Q3` and `]Q5` for FNC1 in first and second position, each one higher with an ECI. */
  readonly symbologyIdentifier: string;
}

/** The most modules of one format field that may have the wrong colour. Any two formats differ in at least 8, so no more than one is this close. */
const MAX_FIELD_ERRORS = 3;

/** How many modules of a field have the wrong colour for a format. `field` is how dark each is, lowest bit first: positive for dark. */
const errorsIn = (
  field: ArrayLike<number>,
  index: number,
  which: Field
): number => {
  const sequence = sequenceOf(index, which);
  let errors = 0;
  for (let bit = 0; bit < FORMAT_BITS; bit++) {
    if (field[bit] > 0 !== (((sequence >> bit) & 1) === 1)) errors++;
  }
  return errors;
};

/** What the field beside the finder says, or `null` if it is not close to any format. */
export const readNearField = (field: ArrayLike<number>): Format | null => {
  for (let index = 0; index < FORMATS; index++) {
    if (errorsIn(field, index, 0) <= MAX_FIELD_ERRORS) return formatOf(index);
  }
  return null;
};

/** The modules of a symbol at these places. */
export const pick = (
  soft: Float32Array,
  columns: number,
  places: ReadonlyArray<readonly [x: number, y: number]>
): number[] => places.map(([x, y]) => soft[y * columns + x]);

/**
 * The format of an upright symbol whose size is known, by both of its fields. `null` if neither can be read, or if they say different things and neither is the likelier.
 *
 * With the size known there are two formats left, one for each level. They differ in at least 16 modules of the two fields together, so it takes 8 wrong ones to make one of them pass for the other.
 */
export const readFormat = (soft: Float32Array, size: Size): Format | null => {
  const near = pick(soft, size.columns, FIELD_MODULES);
  const far = pick(soft, size.columns, farFieldModules(size));
  let best: Format | null = null;
  let least = Infinity;
  for (let index = 0; index < FORMATS; index++) {
    const format = formatOf(index);
    if (format.size.version !== size.version) continue;
    const errors = [errorsIn(near, index, 0), errorsIn(far, index, 1)];
    const sum = errors[0] + errors[1];
    if (sum === least) best = null;
    if (sum >= least) continue;
    least = sum;
    best = Math.min(...errors) <= MAX_FIELD_ERRORS ? format : null;
  }
  return best;
};

/** The codewords of each block, by their place in the order they are read: one of each block in turn, first of the data and then of the checks. */
const shareOut = ({ data, checks }: Blocks): number[][] => {
  const blocks = data.map((): number[] => []);
  let next = 0;
  const longest = Math.max(...data);
  for (let i = 0; i < longest + checks; i++) {
    for (const [block, places] of blocks.entries()) {
      // The shorter blocks sit out the last round of the data.
      if (i < longest && i >= data[block]) continue;
      places.push(next++);
    }
  }
  return blocks;
};

/** Whether codewords would be a sound symbol of this format as they are. */
const isSound = (words: Uint8Array, format: Format): boolean => {
  const blocks = blocksOf(format);
  return shareOut(blocks).every((places) => {
    const block = Uint8Array.from(places, (place) => words[place]);
    // With all of the checks held back, nothing that would have to be repaired gets through.
    return repairBlock(block, blocks.checks, [], blocks.checks) === 0;
  });
};

/** What the data codewords say, which are read one block after the other. */
const readData = (words: Uint8Array, format: Format): RmqrPayload | null => {
  const { data } = blocksOf(format);
  const bits: number[] = [];
  for (const [block, places] of shareOut(blocksOf(format)).entries()) {
    for (const place of places.slice(0, data[block])) {
      for (let bit = 7; bit >= 0; bit--) bits.push((words[place] >> bit) & 1);
    }
  }
  return readRmqrBitstream(Uint8Array.from(bits), format);
};

/** Repair one block, which has been tried so often `before`. `null` if that cannot be done, or not so that it can be vouched for. */
const repair = (
  words: Uint8Array,
  trust: Float32Array,
  checks: number,
  before: number
): Uint8Array | null => {
  const doubtful = Array.from(words.keys())
    .filter((i) => trust[i] < DOUBTFUL)
    .toSorted((a, b) => trust[a] - trust[b])
    .slice(0, checks);
  // Without the erasures first. They are guesses, and a block that can do without them has more left to vouch for it.
  const half = doubtful.slice(0, doubtful.length >> 1);
  const guesses = [[], half, doubtful].filter(
    ({ length }, i, all) => i === 0 || length > all[i - 1].length
  );
  for (const [i, erasures] of guesses.entries()) {
    const block = words.slice();
    const errors = repairBlock(block, checks, erasures);
    if (errors < 0) continue;
    const bits = certainty(words.length, checks, erasures.length, errors);
    if (bits >= MIN_CERTAINTY + Math.log2(before + i + 1)) return block;
  }
  return null;
};

/** The digit of the symbology identifier. */
const variantOf = ({ fnc1, segments }: RmqrPayload): number =>
  2 * (fnc1?.position ?? 0) +
  (segments.some(({ eci }) => eci !== undefined) ? 2 : 1);

/**
 * Read the data of an upright symbol whose format is known.
 *
 * `soft` is how dark each module is: positive for dark, and near zero for one that could be either. `readings` is how often the same symbol has been sampled and come to nothing.
 */
export const decodeData = (
  soft: Float32Array,
  format: Format,
  readings = 0
): RmqrDecodeResult | null => {
  const { size, level, index } = format;
  const { data: modules, flipped } = planOf(size);
  const words = new Uint8Array(modules.length >> 3);
  const trust = new Float32Array(words.length).fill(Infinity);
  // Up to seven modules at the end are left over.
  for (let i = 0; i < words.length * 8; i++) {
    const value = soft[modules[i]];
    if (value > 0 !== (flipped[i] === 1)) words[i >> 3] |= 0x80 >> (i % 8);
    trust[i >> 3] = Math.min(trust[i >> 3], Math.abs(value));
  }

  const blocks = blocksOf(format);
  for (const places of shareOut(blocks)) {
    const repaired = repair(
      Uint8Array.from(places, (place) => words[place]),
      Float32Array.from(places, (place) => trust[place]),
      blocks.checks,
      TRIES * readings
    );
    if (repaired === null) return null;
    for (const [i, place] of places.entries()) words[place] = repaired[i];
  }

  // In 11 of the 32 sizes the checks of level M are among those of level H. A sound symbol of level H passes for one of level M there, whose last data are really checks.
  if (level === `M` && isSound(words, formatOf(index + FORMATS / 2))) {
    return null;
  }
  const payload = readData(words, format);
  return (
    payload && {
      ...payload,
      version: size.version,
      rows: size.rows,
      columns: size.columns,
      errorCorrectionLevel: level,
      symbologyIdentifier: `]Q${variantOf(payload)}`
    }
  );
};

/** The most of the modules with a fixed colour that may have the other one. In random modules half of them do. */
const MAX_WRONG_KNOWN = 0.25;

/** The share of the modules whose colour the size decides that have the other one. */
export const shareWrong = (soft: Float32Array, known: Uint8Array): number => {
  let wrong = 0;
  let count = 0;
  for (const [i, colour] of known.entries()) {
    if (colour === 2) continue;
    count++;
    if (soft[i] > 0 !== (colour === 1)) wrong++;
  }
  return wrong / count;
};

/** Every size, by its rows and columns. */
const sizeOf = (rows: number, columns: number): Size | undefined =>
  Array.from({ length: FORMATS / 2 }, (_, index) => formatOf(index).size).find(
    (size) => size.rows === rows && size.columns === columns
  );

/**
 * Decode the modules of a symbol into what it says.
 *
 * `matrix` is the whole symbol without a quiet zone, whichever way it is turned and also in a mirror: the corner that has the finder says which way that is.
 *
 * `unreliable` marks modules the imaging layer could not read confidently, as a mask the same shape as `matrix` where 1 marks "do not trust this". Knowing where the damage is lets a symbol repair up to twice as much of it, short of the check codewords that are kept to vouch for the result.
 *
 * Returns `null` for anything unreadable.
 */
export const decodeRmqr = (
  { bits, width, height }: BitMatrix,
  unreliable?: Uint8Array
): RmqrDecodeResult | null => {
  const size = sizeOf(Math.min(width, height), Math.max(width, height));
  if (size === undefined) return null;
  const { rows, columns } = size;
  const isUpright = width === columns;
  const { known } = planOf(size);

  // Of a strip, the finder can only be at one of the four corners.
  const [best] = [0, 1, 2, 3]
    .map((corner) => {
      const soft = Float32Array.from({ length: rows * columns }, (_, i) => {
        const x = i % columns;
        const y = Math.trunc(i / columns);
        const along = corner % 2 === 0 ? x : columns - 1 - x;
        const down = corner < 2 ? y : rows - 1 - y;
        const from = isUpright ? down * width + along : along * width + down;
        return (
          (bits[from] === 1 ? 1 : -1) * (unreliable?.[from] === 1 ? 0.1 : 1)
        );
      });
      return { soft, wrong: shareWrong(soft, known) };
    })
    .toSorted((a, b) => a.wrong - b.wrong);
  if (best.wrong > MAX_WRONG_KNOWN) return null;

  const format = readFormat(best.soft, size);
  return format && decodeData(best.soft, format);
};
