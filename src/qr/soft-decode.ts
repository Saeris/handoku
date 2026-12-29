/**
 * From modules with a confidence each to a payload.
 *
 * Each block is repaired as it was read, and what that leaves over is tried again as if something lay across the symbol. See `patches.ts`.
 *
 * That makes many more attempts than reading a symbol once, and each is a chance to land on a valid block that is not the one printed. Every repair therefore has to leave enough of the error correction unspent to vouch for itself.
 */

import { agree } from "../agreement.js";
import {
  keepPlans,
  repairBeside,
  repairCovered,
  type Attempts,
  type Block,
  type Repair
} from "../patches.js";
import type { QrPayload } from "../types.js";
import { readBitstream } from "./bitstream.js";
import {
  blockStructure,
  interleaveMap,
  reservedChecks,
  type BlockStructure
} from "./blocks.js";
import { formatSequence, type ErrorCorrectionLevel } from "./format.js";
import { QR_FIELD } from "./galois.js";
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

/** The blocks of a symbol that have been repaired so far. */
interface Solved {
  readonly repairs: Array<Repair | undefined>;
  /** The readings of the symbol that repaired any of them, or the closest one once all are repaired. */
  readings: ReadonlyArray<readonly Block[]>;
}

/** Repairs already made on one symbol, by format. Attempts that place the grid differently fail on different blocks, and a block that has been repaired stays repaired. */
export type RepairedBlocks = Map<number, Solved>;

/** Certainty, in bits, that no repair is accepted without. Repairs of errors alone never come this low, but doing without nearly every check codeword does. */
export const MIN_CERTAINTY = 18;
/** Format agreement needed when the blocks alone are not {@link AMPLE_EVIDENCE}. A weak filter on top of the blocks: a quarter of the grids laid over photographs without a symbol reach this against their best format. */
const MIN_FORMAT = 0.45;
const AMPLE_EVIDENCE = 40;
/** Format agreement below which there is no format to speak of. */
const FORMAT_FLOOR = 0.2;

/** Repair a block as it was read, or return `undefined`. */
const repair = (
  read: Uint8Array,
  checks: number,
  reserved: number
): Repair | undefined => {
  const codewords = read.slice();
  const errors = repairBlock(codewords, checks, [], reserved);
  if (errors < 0) return undefined;
  const bits = certainty(codewords.length, checks, 0, errors);
  return bits < MIN_CERTAINTY ? undefined : { codewords, bits };
};

/** The reading of a symbol that has the fewest mistakes. */
const closestOf = (
  readings: ReadonlyArray<readonly Block[]>,
  repaired: readonly Block[]
): readonly Block[] => {
  const mistakes = readings.map((read) =>
    read.reduce(
      (sum, block, i) =>
        sum + block.filter((value, at) => value !== repaired[i][at]).length,
      0
    )
  );
  return readings[mistakes.indexOf(Math.min(...mistakes))];
};

const ORIGINS = new Map<number, ReturnType<typeof dataBitOrigins>>();
const originsFor = (size: number): ReturnType<typeof dataBitOrigins> => {
  const cached = ORIGINS.get(size);
  if (cached !== undefined) return cached;
  const origins = dataBitOrigins(size, (size - 17) / 4);
  ORIGINS.set(size, origins);
  return origins;
};

/** Where the codewords of a symbol are. */
export const planOf = keepPlans((size: number, level: ErrorCorrectionLevel) => {
  const structure = blockStructure((size - 17) / 4, level);
  const placeOf = structure === null ? [] : interleaveMap(structure);
  const codewordOf = new Int16Array(size * size).fill(-1);
  // The last few bits of some sizes belong to no codeword.
  const moduleOf = originsFor(size)
    .slice(0, placeOf.length * 8)
    .map(([x, y]) => y * size + x);
  for (const [i, module] of moduleOf.entries()) codewordOf[module] = i >> 3;
  return { columns: size, codewordOf, placeOf, moduleOf };
});

/** Undo the mask and the interleaving. */
const readBlocks = (
  soft: Float32Array,
  size: number,
  mask: number,
  structure: BlockStructure
): Uint8Array[] => {
  const { group1, group2, errorCodewordsPerBlock } = structure;
  const lengths = [
    ...Array.from({ length: group1.blocks }, () => group1.dataCodewords),
    ...Array.from(
      { length: group2?.blocks ?? 0 },
      () => group2?.dataCodewords ?? 0
    )
  ].map((data) => data + errorCodewordsPerBlock);
  const blocks = lengths.map((length) => new Uint8Array(length));

  const origins = originsFor(size);
  for (const [i, [block, position]] of interleaveMap(structure).entries()) {
    for (let bit = 0; bit < 8; bit++) {
      const [x, y] = origins[i * 8 + bit];
      const isDark = soft[y * size + x] > 0;
      if (isDark !== shouldFlip(mask, x, y)) {
        blocks[block][position] |= 0x80 >> bit;
      }
    }
  }
  return blocks;
};

const toBits = (blocks: readonly Block[], checks: number): Uint8Array => {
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
  blocks: readonly Block[],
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
  expired: () => boolean = () => false,
  attempts?: Attempts
): SoftReading | null => {
  const version = (size - 17) / 4;
  // The runner-up is worth a try when damage covers part of the field.
  for (const { index, score } of rankFormats(soft, size).slice(0, 2)) {
    if (score < FORMAT_FLOOR) break;
    const level = LEVELS[index >> 3];
    const structure = blockStructure(version, level);
    if (structure === null) continue;

    const checks = structure.errorCodewordsPerBlock;
    const reserved = reservedChecks(version, level);
    const solved = repaired.get(index) ?? { repairs: [], readings: [] };
    repaired.set(index, solved);
    const { repairs } = solved;
    const read = readBlocks(soft, size, index & 7, structure);
    const before = repairs.filter(Boolean).length;
    let missing = 0;
    for (const [i, codewords] of read.entries()) {
      repairs[i] ??= repair(codewords, checks, reserved);
      if (repairs[i] !== undefined) continue;
      // Failing is the slow part, and one failed block is enough to know the symbol will not read this time.
      if (expired()) return null;
      missing++;
    }
    const plan = planOf(size, level);
    let isWhole = missing === 0;
    if (!isWhole && score >= MIN_FORMAT) {
      const means = { checks, reserved, field: QR_FIELD, least: MIN_CERTAINTY };
      isWhole =
        repairBeside(read, repairs, plan, means, expired) ||
        (attempts !== undefined &&
          repairCovered(read, repairs, plan, means, attempts, expired));
    }
    if (repairs.filter(Boolean).length > before) {
      solved.readings = [...solved.readings, read];
    }
    if (!isWhole) continue;

    const whole = repairs.filter((block) => block !== undefined);
    const blocks = whole.map(({ codewords }) => codewords);
    // Not by this reading, if there was a better one. Under a grid that fits badly everything looks wrong everywhere.
    const closest = closestOf([...solved.readings, read], blocks);
    solved.readings = [closest];
    const isGuessed = whole.some((block) => block.isGuessed);
    if (!agree(closest, blocks, plan, isGuessed)) continue;
    const evidence = whole.reduce((total, { bits }) => total + bits, 0);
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
