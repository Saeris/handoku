/**
 * Matrix to text, for Aztec.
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
import type { Field } from "../qr/galois.js";
import { certainty, repairBlock } from "../qr/reed-solomon.js";
import type { AztecKind, AztecPayload, BitMatrix } from "../types.js";
import {
  POSES,
  dataModules,
  fieldOf,
  marksOf,
  modeModules,
  posed,
  shapeOf,
  shapesOfSize,
  type AztecShape,
  type LayeredKind,
  type Offset,
  type Pose
} from "./layout.js";
import { readMessage } from "./message.js";

/**
 * Certainty, in bits, that no block is accepted without: a random one would pass once in 260,000 tries.
 *
 * It costs the last three check codewords of a small symbol and the last two of a large one, and a symbol that was given fewer cannot be read at all.
 */
const MIN_CERTAINTY = 18;

/** What a successful matrix decode yields. */
export interface AztecDecodeResult extends AztecPayload {
  readonly kind: AztecKind;
  /** Layers of data round the middle, from 1 to 4 in a compact symbol and to 32 in a full-range one. 0 in a rune, which has none. */
  readonly layers: number;
  /** Modules along a side. */
  readonly size: number;
  /**
   * The ISO/IEC 15424 symbology identifier: `]z1` for GS1, `]z2` for a format named by an application indicator, and `]z0` otherwise. A symbol of a message in parts has `]z7`, `]z8` and `]z6`, and a rune `]zC`.
   *
   * The identifiers for symbols with an ECI are not used, because they announce that the text has the ECI escaped into it, and this has it decoded. The segments say what was declared.
   */
  readonly symbologyIdentifier: string;
}

/** Colours a module may be asked for by its offset from the middle one: 1 for dark. */
export type ModuleAt = (offset: Offset) => number;

/** The most orientation marks that may have the wrong colour. Any two ways of lying differ in at least 4 of the 12, so no other can be a better match than one that is within this, and any two that are not mirrored differ in 8. */
const MAX_WRONG_MARKS = 2;

/** The ways a symbol may be lying, by its orientation marks. */
export const posesOf = (kind: LayeredKind, at: ModuleAt): Pose[] => {
  const marks = marksOf(kind);
  return POSES.filter((pose) => {
    let wrong = 0;
    for (const [offset, isDark] of marks) {
      if ((at(posed(offset, pose)) === 1) !== isDark) wrong++;
    }
    return wrong <= MAX_WRONG_MARKS;
  });
};

/** What the ring round the bullseye says. */
export interface Mode {
  /** The words of it, repaired: the message and its check words, of 4 bits each. */
  readonly words: Uint8Array;
  /** How many of them had to be. */
  readonly errors: number;
}

const MODE_DATA_WORDS: Readonly<Record<LayeredKind, number>> = {
  compact: 2,
  full: 4
};

/** Every word of a rune has these bits turned over, which is all that tells one from a compact symbol. */
const RUNE = 0b1010;

/** Read and repair the mode message of a symbol that lies this way. */
export const readMode = (
  kind: AztecKind,
  at: ModuleAt,
  pose: Pose
): Mode | null => {
  const ring = kind === `full` ? `full` : `compact`;
  const modules = modeModules(ring);
  const words = new Uint8Array(modules.length / 4);
  for (const [i, module] of modules.entries()) {
    words[i >> 2] = (words[i >> 2] << 1) | at(posed(module, pose));
  }
  if (kind === `rune`) for (const i of words.keys()) words[i] ^= RUNE;
  const errors = repairBlock(
    words,
    words.length - MODE_DATA_WORDS[ring],
    [],
    0,
    fieldOf(4)
  );
  return errors < 0 ? null : { words, errors };
};

/** The mode message as it is printed, one entry to a module. */
export const bitsOfMode = ({ words }: Mode): number[] =>
  Array.from({ length: words.length * 4 }, (_, i) => {
    const word = words[i >> 2];
    return (word >> (3 - (i % 4))) & 1;
  });

/** What a mode message asks for: a symbol of this shape, so many of whose words are data. */
export interface Format {
  readonly shape: AztecShape;
  readonly dataWords: number;
  /** Whether the message had to be repaired to say so, in which case it may have been repaired into another. */
  readonly isRepaired: boolean;
}

/** What a mode message says, or `null` if no symbol of text is like that. One that programs a reader is not: it says so by claiming more data than it has room for. */
export const formatOf = (
  kind: LayeredKind,
  { words, errors }: Mode
): Format | null => {
  let message = 0;
  for (let i = 0; i < MODE_DATA_WORDS[kind]; i++) {
    message = message * 16 + words[i];
  }
  const countBits = kind === `compact` ? 6 : 11;
  const shape = shapeOf(kind, (message >> countBits) + 1);
  const dataWords = (message & (2 ** countBits - 1)) + 1;
  return shape === null || dataWords >= shape.words
    ? null
    : { shape, dataWords, isRepaired: errors > 0 };
};

/**
 * Whether a repaired block fits a longer run of roots than it was made with.
 *
 * It does when the mode message was misread as giving more data than there is. What satisfies all the check words satisfies the first few of them as well, so the block looks sound, and the rest of its check words would come out as text. This is the only thing that shows it.
 *
 * A message that claims one word too many leaves only the next root to show it, so after one that had to be repaired that root alone is enough to refuse. It is zero by chance as well, which costs one good symbol with a damaged ring in 64 if it has 1 or 2 layers, and in 256 or more if it is larger. A message that needed no repair is hardly ever wrong: it takes six damaged words out of seven, or seven out of ten, that happen to spell another. So there it takes as many roots to refuse as to accept, unless the block was repaired by a guess at what lies over the symbol: under another label the message can be clear and belong to that one.
 */
const hasMoreChecks = (
  block: Block,
  checks: number,
  isRepaired: boolean,
  field: Field
): boolean => {
  const extra = isRepaired
    ? 1
    : Math.ceil(MIN_CERTAINTY / Math.log2(field.size));
  for (let i = 0; i < extra; i++) {
    const root = field.firstRoot + checks + i;
    let value = 0;
    for (const word of block) {
      value = field.add(field.multiply(value, field.exp(root)), word);
    }
    if (value !== 0) return false;
  }
  return true;
};

/** Repair the codewords, or return `undefined`, which it also does when time runs out. */
const repair = (
  words: Block,
  checks: number,
  doubtful: readonly number[],
  field: Field,
  least: number,
  expired: () => boolean
): Repair | undefined => {
  // Without the erasures first. They are guesses, and a block that can do without them has more left to vouch for it.
  for (const erasures of doubtful.length === 0 ? [[]] : [[], doubtful]) {
    if (expired()) return undefined;
    const codewords = words.slice();
    const errors = repairBlock(codewords, checks, erasures, 0, field, expired);
    if (errors < 0) continue;
    const bits = certainty(
      words.length,
      checks,
      erasures.length,
      errors,
      field
    );
    if (bits >= least) return { codewords, bits };
  }
  return undefined;
};

/** Where the codewords of a symbol are. */
const planOf = keepPlans((shape: AztecShape) => {
  const { size, wordBits, words, bits } = shape;
  const spare = bits - words * wordBits;
  const codewordOf = new Int16Array(size * size).fill(-1);
  for (const [bit, module] of dataModules(shape).entries()) {
    if (bit >= spare) {
      codewordOf[module] = Math.trunc((bit - spare) / wordBits);
    }
  }
  return {
    columns: size,
    codewordOf,
    placeOf: Array.from({ length: words }, (_, word) => [0, word] as const)
  };
});

/**
 * Undo the stuffing that keeps a codeword from being all dark or all light, and return the bits of the message.
 *
 * Where all bits but the last are alike, the last one is their opposite and means nothing. So no codeword of data has all its bits alike, and one that does shows that this is not data, for which this returns `null`.
 */
const unstuff = (words: Block, wordBits: number): Uint8Array | null => {
  const ones = 2 ** wordBits - 1;
  const bits = new Uint8Array(words.length * wordBits);
  let count = 0;
  for (const word of words) {
    if (word === 0 || word === ones) return null;
    const used = word === 1 || word === ones - 1 ? wordBits - 1 : wordBits;
    for (let i = 1; i <= used; i++) {
      bits[count++] = (word >> (wordBits - i)) & 1;
    }
  }
  return bits.subarray(0, count);
};

/** What to go by if the codewords cannot be repaired as they were read. */
interface Aid {
  /** Modules not to trust, as for {@link decodeAztec}. */
  readonly unreliable?: Uint8Array;
  /** To try them as if something lay over the symbol. */
  readonly attempts?: Attempts;
  /** What a repair has to leave over beyond {@link MIN_CERTAINTY}, in bits, if this is one of many ways to read the symbol. */
  readonly cost?: number;
}

/** Read the data of an upright symbol whose mode message is known. If time runs out, it is given up as unreadable. */
export const decodeData = (
  modules: Uint8Array,
  { shape, dataWords, isRepaired }: Format,
  { unreliable, attempts, cost = 0 }: Aid,
  expired: () => boolean
): AztecDecodeResult | null => {
  const { kind, layers, size, wordBits, words: count, bits } = shape;

  const words = wordBits > 8 ? new Uint16Array(count) : new Uint8Array(count);
  const isDoubtful = new Uint8Array(count);
  const placed = dataModules(shape);
  const spare = bits - count * wordBits;
  for (let bit = spare; bit < bits; bit++) {
    const word = Math.trunc((bit - spare) / wordBits);
    const module = placed[bit];
    words[word] = (words[word] << 1) | modules[module];
    if (unreliable?.[module] === 1) isDoubtful[word] = 1;
  }

  const checks = count - dataWords;
  const field = fieldOf(wordBits);
  const doubtful = Array.from(isDoubtful.keys()).filter(
    (i) => isDoubtful[i] === 1
  );
  const least = MIN_CERTAINTY + cost;
  const repairs = [repair(words, checks, doubtful, field, least, expired)];
  const isGuessed = attempts !== undefined && repairs[0] === undefined;
  if (isGuessed) {
    repairCovered(
      [words],
      repairs,
      planOf(shape),
      { checks, field, least: MIN_CERTAINTY },
      attempts,
      expired
    );
  }
  const repaired = repairs[0]?.codewords;
  if (
    repaired === undefined ||
    hasMoreChecks(repaired, checks, isRepaired || isGuessed, field)
  ) {
    return null;
  }
  const message = unstuff(repaired.subarray(0, dataWords), wordBits);
  const payload = message && readMessage(message);
  if (payload === null) return null;

  const variant =
    (payload.fnc1?.position ?? 0) +
    (payload.structuredAppend === undefined ? 0 : 6);
  return {
    ...payload,
    kind,
    layers,
    size,
    symbologyIdentifier: `]z${variant}`
  };
};

/** Read a rune, whose mode message is all there is of it: a number up to 255, given as three digits. */
export const decodeRune = ({ words }: Mode): AztecDecodeResult => {
  const value = String(words[0] * 16 + words[1]).padStart(3, `0`);
  const bytes = Uint8Array.from(value, (digit) => digit.charCodeAt(0));
  return {
    value,
    bytes,
    segments: [{ mode: `digit`, bytes, charset: `utf-8` }],
    textComplete: true,
    kind: `rune`,
    layers: 0,
    size: 11,
    symbologyIdentifier: `]zC`
  };
};

/** Turn a symbol that lies some way so that it is upright. */
const turnUpright = (
  modules: Uint8Array,
  size: number,
  pose: Pose
): Uint8Array => {
  const middle = (size - 1) / 2;
  return modules.map((_, i) => {
    const [x, y] = posed(
      [(i % size) - middle, Math.trunc(i / size) - middle],
      pose
    );
    return modules[(middle + y) * size + middle + x];
  });
};

/**
 * Decode the modules of a symbol into what it says.
 *
 * `matrix` is the whole symbol without a quiet zone, either way round and any way up: its orientation marks say which. The bullseye is not looked at: whoever found the symbol has done that.
 *
 * `unreliable` marks modules that whoever sampled them could not read confidently, as a mask the same shape as `matrix` where 1 marks "do not trust this". Knowing where the damage is lets a symbol repair up to twice as much of it, short of the two or three check codewords that are kept to vouch for the result.
 *
 * `kinds` are the ones to accept, as for `createAztecDecoder`. Runes have to be asked for here too, because a square of 11 modules that came from somewhere else can be taken for one.
 *
 * Returns `null` for anything unreadable, and for symbols that hold settings for a scanner instead of text.
 */
export const decodeAztec = (
  matrix: BitMatrix,
  unreliable?: Uint8Array,
  kinds: readonly AztecKind[] = [`compact`, `full`]
): AztecDecodeResult | null => {
  const { bits, width: size, height } = matrix;
  if (size !== height) return null;
  const middle = (size - 1) / 2;
  const at: ModuleAt = ([x, y]) => bits[(middle + y) * size + middle + x];

  if (size === 11) {
    if (!kinds.includes(`rune`)) return null;
    for (const pose of posesOf(`compact`, at)) {
      const mode = readMode(`rune`, at, pose);
      // It has nothing else to vouch for it, so none of it may be damaged.
      if (mode?.errors === 0) return decodeRune(mode);
    }
    return null;
  }

  for (const { kind, layers } of shapesOfSize(size)) {
    if (!kinds.includes(kind)) continue;
    for (const pose of posesOf(kind, at)) {
      const mode = readMode(kind, at, pose);
      const format = mode === null ? null : formatOf(kind, mode);
      if (format?.shape.layers !== layers) continue;
      const result = decodeData(
        turnUpright(bits, size, pose),
        format,
        {
          unreliable: unreliable && turnUpright(unreliable, size, pose)
        },
        () => false
      );
      if (result !== null) return result;
    }
  }
  return null;
};
