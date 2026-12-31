/**
 * Matrix to text, for Micro QR.
 *
 * The counterpart of `qr/decode-matrix.ts`, and pure in the same way: given the modules of a symbol it produces what was encoded, with no pixels involved, which is what lets it be tested against encoders.
 */

import {
  keepPlans,
  repairCovered,
  type Attempts,
  type Block,
  type Repair
} from "../patches.js";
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

/** What the format field may say, read forwards and backwards. `field` is how dark each module of it is: positive for dark. */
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
  return guesses;
};

/** Whether a block is also zero at the roots after its own, up to those of a longer run. */
const hasMoreChecks = (block: Block, checks: number, most: number): boolean => {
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
  block: Block,
  { number, data }: Shape
): MicroQrPayload | null => {
  const half = number % 2 === 1 ? 4 : 0;
  const bits = Uint8Array.from(
    { length: data * 8 - half },
    (_, i) => (block[i >> 3] >> (7 - (i % 8))) & 1
  );
  return readMicroBitstream(bits, number);
};

/** Where each module of data belongs, in reading order: the codeword, and the bit of it. */
const bitsOf = ({
  number,
  size,
  data
}: Shape): Array<readonly [module: number, word: number, bit: number]> => {
  // The half codeword is the first four bits of a whole one.
  const half = number % 2 === 1 ? data - 1 : -1;
  let word = 0;
  let bit = 7;
  return Array.from(dataModules(size), (module) => {
    const place = [module, word, bit] as const;
    if (bit === (word === half ? 4 : 0)) {
      word++;
      bit = 7;
    } else {
      bit--;
    }
    return place;
  });
};

/** Where the codewords of a symbol are. */
const planOf = keepPlans((shape: Shape) => {
  const { size, data, checks } = shape;
  const codewordOf = new Int16Array(size * size).fill(-1);
  for (const [module, word] of bitsOf(shape)) codewordOf[module] = word;
  return {
    columns: size,
    codewordOf,
    placeOf: Array.from(
      { length: data + checks },
      (_, word) => [0, word] as const
    )
  };
});

/** What to go by if the codewords cannot be repaired as they were read. */
interface Aid {
  /** 1 for each module not to trust. */
  readonly unreliable?: Float32Array;
  /** To try them as if something lay over the symbol. */
  readonly attempts?: Attempts;
  /** What a repair has to leave over beyond {@link MIN_CERTAINTY}, in bits, if this is one of many ways to read the symbol. */
  readonly cost?: number;
}

const never = (): boolean => false;

/** Read what a repaired block says, or return `null` if it cannot be what was printed. */
const readBlock = (
  block: Block,
  { shape, mask }: Format
): MicroQrDecodeResult | null => {
  const { version, number, size, level, data, checks } = shape;
  const half = number % 2 === 1 ? data - 1 : -1;
  const isOdd = half >= 0 && block[half] === ODD_PADDING;
  if (half >= 0 && !isOdd && (block[half] & 0xf) !== 0) return null;

  // The block itself stays as it was repaired, or it would no longer satisfy the check codewords of a higher level.
  const payload = readData(isOdd ? block.with(half, 0) : block, shape);
  if (payload === null) return null;
  let stricter = stricterThan(shape);
  while (stricter && hasMoreChecks(block, checks, stricter.checks)) {
    const other = readData(block, stricter)?.value;
    // What really is of the higher level always says something there. If that reading breaks off, the check codewords only fit by chance, as those of M2-M do in one of 256 sound M2-L symbols, which have one fewer.
    if (other !== undefined && other !== payload.value) return null;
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
};

/**
 * Read the data of an upright symbol whose format is known.
 *
 * `soft` is how dark each module is: positive for dark, and negative for light.
 */
export const decodeData = (
  soft: Float32Array,
  format: Format,
  { unreliable, attempts, cost = 0 }: Aid = {},
  expired: () => boolean = never
): MicroQrDecodeResult | null => {
  const { shape, mask } = format;
  const { version, size, data, checks, reserved } = shape;
  const words = new Uint8Array(data + checks);
  const isDoubtful = new Uint8Array(words.length);
  for (const [module, word, bit] of bitsOf(shape)) {
    const isSet =
      soft[module] > 0 !==
      shouldFlip(QR_MASKS[mask], module % size, Math.trunc(module / size));
    if (isSet) words[word] |= 1 << bit;
    if (unreliable?.[module] === 1) isDoubtful[word] = 1;
  }

  const doubtful = Array.from(isDoubtful.keys())
    .filter((i) => isDoubtful[i] === 1)
    .slice(0, checks - reserved);
  // Without the erasures first. They are guesses, and a block that can do without them has more left to vouch for it.
  for (const erasures of doubtful.length === 0 ? [[]] : [[], doubtful]) {
    const block = words.slice();
    const errors = repairBlock(block, checks, erasures, reserved);
    if (errors < 0) continue;
    const bits = certainty(words.length, checks, erasures.length, errors);
    // An M1 can only be read whole and has 16 bits even then, which is let pass once and not for one guess after another.
    const isWholeM1 = version === `M1` && cost === 0;
    if (bits < MIN_CERTAINTY + cost && !isWholeM1) continue;
    const result = readBlock(block, format);
    if (result !== null) return result;
  }
  if (attempts === undefined) return null;

  const repairs: Array<Repair | undefined> = [];
  const isRepaired = repairCovered(
    [words],
    repairs,
    planOf(shape),
    { checks, reserved, field: QR_FIELD, least: MIN_CERTAINTY },
    attempts,
    expired
  );
  return isRepaired && repairs[0] !== undefined
    ? readBlock(repairs[0].codewords, format)
    : null;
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
 * `unreliable` marks modules that whoever sampled them could not read confidently, as a mask the same shape as `matrix` where 1 marks "do not trust this". Knowing where the damage is lets a symbol repair up to twice as much of it, short of the check codewords that are kept to vouch for the result.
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

  const seen = Float32Array.from(bits, (bit) => (bit === 1 ? 1 : -1));
  const marks = unreliable && Float32Array.from(unreliable);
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
      return { quarters, soft, wrong: wrongIn(soft) };
    })
    .toSorted((a, b) => a.wrong - b.wrong);
  if (best.wrong > MAX_WRONG_KNOWN) return null;

  const { soft, quarters } = best;
  const doubts = marks && turn(marks, size, quarters);
  for (const guess of readFormats(fieldOf(soft, size), versions)) {
    if (guess.shape.size !== size) continue;
    const result = decodeData(
      guess.isMirrored ? flip(soft, size) : soft,
      guess,
      {
        unreliable: guess.isMirrored ? doubts && flip(doubts, size) : doubts
      }
    );
    if (result !== null) return result;
  }
  return null;
};
