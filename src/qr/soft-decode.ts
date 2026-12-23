/**
 * From modules with a confidence each to a payload.
 *
 * Reed-Solomon repairs twice as much damage when it is told where the damage is, and the modules it cannot trust are the ones nearest their threshold. So each block is tried as read, and then again with its least certain codewords given up as erasures, a few more each time.
 *
 * That makes many more attempts than reading a symbol once, and each is a chance to land on a valid block that is not the one printed. Every repair therefore has to leave enough of the error correction unspent to vouch for itself. See {@link isCredible}.
 */

import type { QrPayload } from "../types.js";
import { readBitstream } from "./bitstream.js";
import {
  blockStructure,
  interleaveMap,
  reservedChecks,
  type BlockStructure
} from "./blocks.js";
import { formatSequence, type ErrorCorrectionLevel } from "./format.js";
import { knownModules } from "./known-modules.js";
import { dataBitOrigins, shouldFlip } from "./mask.js";
import { certainty, repairBlock } from "./reed-solomon.js";

/** Error-correction levels in the order the format field encodes them. */
const LEVELS: readonly ErrorCorrectionLevel[] = [`M`, `L`, `H`, `Q`];

const clamp = (value: number): number => Math.max(-1, Math.min(1, value));
const signOf = (sequence: number, bit: number): number =>
  ((sequence >> bit) & 1) === 1 ? 1 : -1;

/** A format value, and how well the symbol's two copies of the field agree with it, from -1 to 1. */
export interface FormatGuess {
  readonly index: number;
  readonly score: number;
}

/** Every format, best match first. */
export const rankFormats = (
  soft: Float32Array,
  size: number
): FormatGuess[] => {
  const at = (x: number, y: number): number => clamp(soft[y * size + x]);
  const field: number[] = [];
  for (let x = 0; x <= 5; x++) field.push(at(x, 8));
  field.push(at(7, 8), at(8, 8), at(8, 7));
  for (let y = 5; y >= 0; y--) field.push(at(8, y));
  for (let i = 0; i < 7; i++) field[i] += at(8, size - 1 - i);
  for (let i = 7; i < 15; i++) field[i] += at(size - 15 + i, 8);

  return Array.from({ length: 32 }, (_, index) => {
    const sequence = formatSequence(index);
    const sum = field.reduce(
      (total, value, bit) => total + value * signOf(sequence, 14 - bit),
      0
    );
    return { index, score: sum / 30 };
  }).toSorted((a, b) => b.score - a.score);
};

/** A block that was repaired, and the {@link certainty} of it. */
interface Repair {
  readonly codewords: Uint8Array;
  readonly bits: number;
}

/** Repairs already made on one symbol, by format. Attempts that place the grid differently fail on different blocks, and a block that has been repaired stays repaired. */
export type RepairedBlocks = Map<number, Array<Repair | undefined>>;

/** Certainty no repair is accepted without. Repairs of errors alone never come this low, but giving up nearly every check codeword to erasures does. */
const MIN_CERTAINTY = 18;
/** Certainty past which a repair needs no second opinion. */
const AMPLE_CERTAINTY = 28;
/** The most a doubtful repair may contradict the image, as a share of the block's evidence relative to its share of check codewords. True repairs at this certainty come to about 0.16, and chance ones to about 0.3. */
const MAX_DISSENT = 0.25;
/** Format agreement needed when the blocks alone are not {@link AMPLE_EVIDENCE}. A weak filter on top of the blocks: a quarter of the grids laid over photographs without a symbol reach this against their best format. */
const MIN_FORMAT = 0.45;
const AMPLE_EVIDENCE = 40;
/** Format agreement below which there is no format to speak of. */
const FORMAT_FLOOR = 0.2;

/** One block as it was read. */
interface ReadBlock {
  readonly codewords: Uint8Array;
  /** Per codeword, the confidence of its least certain bit. */
  readonly trust: Float32Array;
  /** Per bit, how much it counts as evidence. */
  readonly weights: Float32Array;
}

/**
 * Whether a repair can be believed.
 *
 * Certainty comes first. Where it is short, the repair also has to agree with the image: a true one overturns the modules that were doubtful anyway, and a chance one overturns confident ones too.
 */
export const isCredible = (
  { codewords, weights }: Pick<ReadBlock, "codewords" | "weights">,
  repaired: Uint8Array,
  checks: number,
  bits: number
): boolean => {
  if (bits < MIN_CERTAINTY) return false;
  if (bits >= AMPLE_CERTAINTY) return true;

  let against = 0;
  let total = 0;
  for (let i = 0; i < weights.length; i++) {
    const codeword = Math.trunc(i / 8);
    const changed = codewords[codeword] ^ repaired[codeword];
    total += weights[i];
    if (((changed >> (7 - (i % 8))) & 1) === 1) against += weights[i];
  }
  return against / total <= (MAX_DISSENT * checks) / codewords.length;
};

/** Repair a block, giving up more of its least certain codewords until one attempt is credible. */
const repair = (
  read: ReadBlock,
  checks: number,
  reserved: number
): Repair | null => {
  const { codewords, trust } = read;
  const doubtful = Array.from(codewords.keys()).toSorted(
    (a, b) => trust[a] - trust[b]
  );
  const stride = checks > 20 ? 2 : 1;
  for (
    let erased = 0;
    erased <= checks - Math.max(2, reserved);
    erased += erased === 0 ? 2 : stride
  ) {
    const attempt = codewords.slice();
    const errors = repairBlock(
      attempt,
      checks,
      doubtful.slice(0, erased),
      reserved
    );
    if (errors < 0) continue;
    const bits = certainty(codewords.length, checks, erased, errors);
    if (isCredible(read, attempt, checks, bits)) {
      return { codewords: attempt, bits };
    }
  }
  return null;
};

const ORIGINS = new Map<number, ReturnType<typeof dataBitOrigins>>();
const originsFor = (size: number): ReturnType<typeof dataBitOrigins> => {
  const cached = ORIGINS.get(size);
  if (cached !== undefined) return cached;
  const origins = dataBitOrigins(size, (size - 17) / 4);
  ORIGINS.set(size, origins);
  return origins;
};

/** Undo the mask and the interleaving, keeping each bit's confidence. */
const readBlocks = (
  soft: Float32Array,
  size: number,
  mask: number,
  structure: BlockStructure
): ReadBlock[] => {
  const { group1, group2, errorCodewordsPerBlock } = structure;
  const lengths = [
    ...Array.from({ length: group1.blocks }, () => group1.dataCodewords),
    ...Array.from(
      { length: group2?.blocks ?? 0 },
      () => group2?.dataCodewords ?? 0
    )
  ].map((data) => data + errorCodewordsPerBlock);
  const blocks = lengths.map((length) => ({
    codewords: new Uint8Array(length),
    trust: new Float32Array(length).fill(Infinity),
    weights: new Float32Array(length * 8)
  }));

  const origins = originsFor(size);
  for (const [i, [block, position]] of interleaveMap(structure).entries()) {
    const { codewords, trust, weights } = blocks[block];
    for (let bit = 0; bit < 8; bit++) {
      const [x, y] = origins[i * 8 + bit];
      const value = soft[y * size + x];
      const isDark = value > 0;
      if (isDark !== shouldFlip(mask, x, y)) {
        codewords[position] |= 0x80 >> bit;
      }
      const confidence = Math.abs(value);
      trust[position] = Math.min(trust[position], confidence);
      weights[position * 8 + bit] = Math.min(1, confidence);
    }
  }
  return blocks;
};

const toBits = (blocks: readonly Uint8Array[], checks: number): Uint8Array => {
  const data = blocks.flatMap((block) => [
    ...block.subarray(0, block.length - checks)
  ]);
  const bits = new Uint8Array(data.length * 8);
  for (const [i, codeword] of data.entries()) {
    for (let bit = 0; bit < 8; bit++) {
      bits[i * 8 + bit] = (codeword >> (7 - bit)) & 1;
    }
  }
  return bits;
};

/** What a symbol says. */
export interface SoftPayload extends QrPayload {
  readonly value: string;
}

/** A payload, and the symbol it turned out to be printed as. */
export interface SoftReading {
  readonly payload: SoftPayload;
  /** Every module: 1 for dark, -1 for light, and 0 for the few that neither the payload nor the function patterns settle. */
  readonly printed: Float32Array;
}

/** Lay repaired blocks back out as modules. */
const printedModules = (
  blocks: readonly Uint8Array[],
  size: number,
  mask: number,
  structure: BlockStructure
): Float32Array => {
  const printed = Float32Array.from(knownModules(size), (value) => -value);
  const origins = originsFor(size);
  for (const [i, [block, position]] of interleaveMap(structure).entries()) {
    for (let bit = 0; bit < 8; bit++) {
      const [x, y] = origins[i * 8 + bit];
      const isSet = ((blocks[block][position] >> (7 - bit)) & 1) === 1;
      printed[y * size + x] = isSet === shouldFlip(mask, x, y) ? -1 : 1;
    }
  }
  return printed;
};

/** Read a symbol from its soft modules, or return `null`. Pass the same `repaired` to every attempt at one symbol to build on the blocks already solved. Once `expired` is true it gives up at the first block it cannot repair, so that a symbol already in hand is still read. */
export const decodeSoft = (
  soft: Float32Array,
  size: number,
  repaired: RepairedBlocks = new Map(),
  expired: () => boolean = () => false
): SoftReading | null => {
  const version = (size - 17) / 4;
  // The runner-up is worth a try when damage covers part of the field.
  for (const { index, score } of rankFormats(soft, size).slice(0, 2)) {
    if (score < FORMAT_FLOOR) break;
    const level = LEVELS[index >> 3];
    const structure = blockStructure(version, level);
    if (structure === null) continue;

    const checks = structure.errorCodewordsPerBlock;
    const solved = repaired.get(index) ?? [];
    repaired.set(index, solved);
    let evidence = 0;
    const blocks: Uint8Array[] = [];
    for (const [i, read] of readBlocks(
      soft,
      size,
      index & 7,
      structure
    ).entries()) {
      const result =
        solved[i] ?? repair(read, checks, reservedChecks(version, level));
      if (result === null) {
        // Failing is the slow part, and one failed block is enough to know the symbol will not read this time.
        if (expired()) return null;
        continue;
      }
      solved[i] = result;
      blocks.push(result.codewords);
      evidence += result.bits;
    }

    const count = structure.group1.blocks + (structure.group2?.blocks ?? 0);
    if (blocks.length < count) continue;
    if (evidence < AMPLE_EVIDENCE && score < MIN_FORMAT) continue;

    const payload = readBitstream(toBits(blocks, checks), version);
    if (payload !== null) {
      return {
        payload,
        printed: printedModules(blocks, size, index & 7, structure)
      };
    }
  }
  return null;
};
