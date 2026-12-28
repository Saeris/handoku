/**
 * Matrix to text, for Micro QR.
 *
 * The counterpart of `qr/decode-matrix.ts`, and pure in the same way: given the modules of a symbol it produces what was encoded, with no pixels involved, which is what lets it be tested against encoders.
 */

import { QR_FIELD } from "../qr/galois.js";
import { shouldFlip } from "../qr/mask.js";
import { certainty, repairBlock } from "../qr/reed-solomon.js";
import type { BitMatrix, MicroQrPayload, MicroQrVersion } from "../types.js";
import { readMicroBitstream } from "./bitstream.js";
import {
  FORMATS,
  FORMAT_BITS,
  FORMAT_MODULES,
  QR_MASKS,
  dataModules,
  formatOf,
  knownModules,
  sequenceOf,
  stricterThan,
  type Format,
  type MicroQrLevel,
  type Shape
} from "./layout.js";

/** The versions that are read unless others are asked for. */
export const DEFAULT_VERSIONS: readonly MicroQrVersion[] = [`M2`, `M3`, `M4`];

/**
 * Certainty, in bits, that no block is accepted without: a random one would pass once in 260,000 tries.
 *
 * M1 has 16 at best, which is why it has to be asked for.
 */
const MIN_CERTAINTY = 18;

/** How sure a module has to be of its colour, where 1 is as dark or as light as its neighbourhood gets, not to be passed on as doubtful. */
const DOUBTFUL = 0.3;

/** What some encoders in use take an unused half codeword to be when they work out the check codewords, though they print it as zeros. It then comes out of a repair as this. */
const ODD_PADDING = 0xff;

/** What a successful matrix decode yields. */
export interface MicroQrDecodeResult extends MicroQrPayload {
  readonly version: MicroQrVersion;
  /** Modules along a side. */
  readonly size: number;
  /** Absent in M1, which can tell that it was damaged but not repair it. */
  readonly errorCorrectionLevel?: MicroQrLevel;
  /** Which of the four mask patterns was applied to the data modules. */
  readonly mask: number;
  /** The ISO/IEC 15424 symbology identifier, which is always `]Q1`. */
  readonly symbologyIdentifier: string;
}

/** A format that a field may have been meant as. */
export interface FormatGuess extends Format {
  /** Its number among the 32. */
  readonly index: number;
  /** How many of its modules have the wrong colour for that. */
  readonly errors: number;
  /** Whether the symbol is a mirror image, in which case the field is read backwards. */
  readonly isMirrored: boolean;
}

/** The most modules of the format field that may have the wrong colour. Any two formats read the same way round differ in at least 7, so no more than one is this close each way. A format and the mirror image of another may differ in as few as 3, so a field can be close to one each way, and which it is has to come out of the data. An M1 has next to nothing else to vouch for it, so there none may. */
const maxErrorsFor = (version: MicroQrVersion): number =>
  version === `M1` ? 0 : 3;

/** What the format field may say, read forwards and backwards, the closest first. `field` is how dark each module of it is: positive for dark. */
export const readFormats = (
  field: ArrayLike<number>,
  versions: readonly MicroQrVersion[]
): FormatGuess[] => {
  const guesses: FormatGuess[] = [];
  for (const isMirrored of [false, true]) {
    for (let index = 0; index < FORMATS; index++) {
      const format = formatOf(index);
      if (!versions.includes(format.shape.version)) continue;
      const sequence = sequenceOf(index);
      let errors = 0;
      for (let i = 0; i < FORMAT_BITS; i++) {
        const bit = isMirrored ? i : FORMAT_BITS - 1 - i;
        if (field[i] > 0 !== (((sequence >> bit) & 1) === 1)) errors++;
      }
      if (errors <= maxErrorsFor(format.shape.version)) {
        guesses.push({ ...format, index, errors, isMirrored });
      }
    }
  }
  return guesses.toSorted((a, b) => a.errors - b.errors);
};

/** Whether a block is also zero at the roots after its own, up to those of a longer run. */
const hasMoreChecks = (
  block: Uint8Array,
  checks: number,
  most: number
): boolean => {
  for (let root = checks; root < most; root++) {
    let value = 0;
    for (const word of block) {
      value = QR_FIELD.add(QR_FIELD.shift(value, root), word);
    }
    if (value !== 0) return false;
  }
  return true;
};

/** What the data codewords of a repaired block say. */
const readData = (
  block: Uint8Array,
  { number, data }: Shape
): MicroQrPayload | null => {
  const half = number % 2 === 1 ? 4 : 0;
  const bits = Uint8Array.from(
    { length: data * 8 - half },
    (_, i) => (block[i >> 3] >> (7 - (i % 8))) & 1
  );
  return readMicroBitstream(bits, number);
};

/**
 * Read the data of an upright symbol whose format is known.
 *
 * `soft` is how dark each module is: positive for dark, and near zero for one that could be either.
 */
export const decodeData = (
  soft: Float32Array,
  { shape, mask }: Format
): MicroQrDecodeResult | null => {
  const { version, number, size, level, data, checks, reserved } = shape;
  const length = data + checks;
  const words = new Uint8Array(length);
  const trust = new Float32Array(length).fill(Infinity);
  const half = number % 2 === 1 ? data - 1 : -1;
  let word = 0;
  let bit = 7;
  for (const module of dataModules(size)) {
    const value = soft[module];
    const isDark = value > 0;
    const isSet =
      isDark !==
      shouldFlip(QR_MASKS[mask], module % size, Math.trunc(module / size));
    if (isSet) words[word] |= 1 << bit;
    trust[word] = Math.min(trust[word], Math.abs(value));
    // The half codeword is the first four bits of a whole one.
    if (bit === (word === half ? 4 : 0)) {
      word++;
      bit = 7;
    } else {
      bit--;
    }
  }

  const doubtful = Array.from(words.keys())
    .filter((i) => trust[i] < DOUBTFUL)
    .toSorted((a, b) => trust[a] - trust[b])
    .slice(0, checks - reserved);
  // Without the erasures first. They are guesses, and a block that can do without them has more left to vouch for it.
  for (const erasures of doubtful.length === 0 ? [[]] : [[], doubtful]) {
    const block = words.slice();
    const errors = repairBlock(block, checks, erasures, reserved);
    if (errors < 0) continue;
    const bits = certainty(length, checks, erasures.length, errors);
    if (bits < MIN_CERTAINTY && version !== `M1`) continue;
    const isOdd = half >= 0 && block[half] === ODD_PADDING;
    if (half >= 0 && !isOdd && (block[half] & 0xf) !== 0) continue;

    // The block itself stays as it was repaired, or it would no longer satisfy the check codewords of a higher level.
    const payload = readData(isOdd ? block.with(half, 0) : block, shape);
    if (payload === null) continue;
    let stricter = stricterThan(shape);
    while (stricter && hasMoreChecks(block, checks, stricter.checks)) {
      const other = readData(block, stricter)?.value;
      // M2-M has only one check codeword more than M2-L, so one in 256 sound M2-L symbols satisfies it by chance. In one that is longer than M2-M has room for, the reading as M2-M then breaks off in the middle of a segment, which that of a real M2-M never does.
      const isChance = other === undefined && stricter.checks - checks === 1;
      if (!isChance && other !== payload.value) return null;
      stricter = stricterThan(stricter);
    }
    return {
      ...payload,
      version,
      size,
      ...(level === undefined ? {} : { errorCorrectionLevel: level }),
      mask,
      symbologyIdentifier: `]Q1`
    };
  }
  return null;
};

/** The most of the finder, its separator and the timing patterns that may have the wrong colour. In random modules half of them do. */
const MAX_WRONG_KNOWN = 0.25;

/** Turn the modules of a symbol by so many quarter turns. */
export const turn = (
  modules: Float32Array,
  size: number,
  quarters: number
): Float32Array => {
  const turned = modules.slice();
  const last = size - 1;
  for (let i = 0; i < turned.length; i++) {
    const x = i % size;
    const y = Math.trunc(i / size);
    const [fx, fy] = [
      [x, y],
      [last - y, x],
      [last - x, last - y],
      [y, last - x]
    ][quarters];
    turned[i] = modules[fy * size + fx];
  }
  return turned;
};

/** Swap a symbol's axes, which is what a mirror does to one that is the right way up. */
export const flip = (soft: Float32Array, size: number): Float32Array =>
  soft.map((_, i) => soft[(i % size) * size + Math.trunc(i / size)]);

/** The format field of an upright symbol, or of the corner of one. */
export const fieldOf = (soft: Float32Array, side: number): number[] =>
  FORMAT_MODULES.map(([x, y]) => soft[y * side + x]);

/**
 * Decode the modules of a symbol into what it says.
 *
 * `matrix` is the whole symbol without a quiet zone, either way round and any way up: the corner that has the finder says which.
 *
 * `unreliable` marks modules the imaging layer could not read confidently, as a mask the same shape as `matrix` where 1 marks "do not trust this". Knowing where the damage is lets a symbol repair up to twice as much of it, short of the check codewords that are kept to vouch for the result.
 *
 * `versions` are the ones to accept, as for `createMicroQrDecoder`. M1 has to be asked for here too.
 *
 * Returns `null` for anything unreadable.
 */
export const decodeMicroQr = (
  { bits, width: size, height }: BitMatrix,
  unreliable?: Uint8Array,
  versions: readonly MicroQrVersion[] = DEFAULT_VERSIONS
): MicroQrDecodeResult | null => {
  if (size !== height || size < 11 || size > 17 || size % 2 === 0) return null;

  const seen = Float32Array.from(
    bits,
    (bit, i) => (bit === 1 ? 1 : -1) * (unreliable?.[i] === 1 ? 0.1 : 1)
  );
  const known = knownModules(size);
  const wrongIn = (modules: Float32Array): number => {
    let wrong = 0;
    let count = 0;
    for (const [i, colour] of known.entries()) {
      if (colour === 2) continue;
      count++;
      if (modules[i] > 0 !== (colour === 1)) wrong++;
    }
    return wrong / count;
  };
  const [best] = [0, 1, 2, 3]
    .map((quarters) => {
      const soft = turn(seen, size, quarters);
      return { soft, wrong: wrongIn(soft) };
    })
    .toSorted((a, b) => a.wrong - b.wrong);
  if (best.wrong > MAX_WRONG_KNOWN) return null;

  const { soft } = best;
  for (const guess of readFormats(fieldOf(soft, size), versions)) {
    if (guess.shape.size !== size) continue;
    const result = decodeData(
      guess.isMirrored ? flip(soft, size) : soft,
      guess
    );
    if (result !== null) return result;
  }
  return null;
};
