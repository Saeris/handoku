/**
 * Matrix to text, for Han Xin.
 *
 * The counterpart of `qr/decode-matrix.ts`, and pure in the same way: given the modules of a symbol it produces what was encoded, with no pixels involved, which is what lets it be tested against encoders.
 */

import { assertUndeclaredCharset } from "../guard.js";
import { certainty, repairBlock } from "../qr/reed-solomon.js";
import { shareWrong } from "../readings.js";
import type { BitMatrix, HanXinPayload } from "../types.js";
import { readHanXinBitstream, type UndeclaredCharset } from "./bitstream.js";
import {
  FIELD,
  INFO_BITS,
  LEVELS,
  VERSIONS,
  blocksOf,
  infoModules,
  infoOf,
  isMasked,
  planOf,
  sizeOf,
  type Block,
  type HanXinLevel
} from "./layout.js";

/** Certainty, in bits, that no block is accepted without at the first try: a random one would pass once in 260,000. Each further try is another chance for that, so with every doubling of them it takes a bit more. */
const MIN_CERTAINTY = 18;

/** What a successful matrix decode yields. */
export interface HanXinDecodeResult extends HanXinPayload {
  /** 1 to 84, which have from 23 to 189 modules along a side. */
  readonly version: number;
  readonly errorCorrectionLevel: HanXinLevel;
  /** The ISO/IEC 15424 symbology identifier: `]h0`, or `]h1` with an ECI and `]h2` for GS1. */
  readonly symbologyIdentifier: string;
}

/** What a symbol says about itself beside its finders, both counted from 0. */
export interface Info {
  readonly level: number;
  readonly mask: number;
}

/** The most modules of one place that may have the wrong colour. Any two that a symbol of one size can say differ in at least 9, so no more than one is this close. */
const MAX_INFO_ERRORS = 4;

/**
 * What a symbol of a known version says about itself, by both of the places that say it. `null` if neither can be read, or if they say different things and neither is the likelier.
 *
 * `soft` is how dark each module is: positive for dark.
 */
export const readInfo = (
  soft: ArrayLike<number>,
  version: number
): Info | null => {
  const places = infoModules(version);
  let best: Info | null = null;
  let least = Infinity;
  for (let said = 0; said < 16; said++) {
    const info = { level: said >> 2, mask: said & 3 };
    const bits = infoOf(version, info.level, info.mask);
    const errors = [0, 0];
    for (const [i, pair] of places.entries()) {
      const isDark = ((bits >> (INFO_BITS - 1 - i)) & 1) === 1;
      for (const which of [0, 1]) {
        if (soft[pair[which]] > 0 !== isDark) errors[which]++;
      }
    }
    const sum = errors[0] + errors[1];
    if (sum === least) best = null;
    if (sum >= least) continue;
    least = sum;
    best = Math.min(...errors) <= MAX_INFO_ERRORS ? info : null;
  }
  return best;
};

/** Whether codewords would be a sound symbol of this level as they are. */
const isSound = (
  words: Uint8Array,
  version: number,
  level: number
): boolean => {
  let from = 0;
  return blocksOf(version, level).every(({ data, checks }) => {
    const block = words.slice(from, (from += data + checks));
    // With all of the checks held back, nothing that would have to be repaired gets through.
    return repairBlock(block, checks, [], checks, FIELD) === 0;
  });
};

/** What the data codewords say, which are read one block after the other. */
const readData = (
  words: Uint8Array,
  blocks: readonly Block[],
  undeclared: UndeclaredCharset | undefined
): HanXinPayload | null => {
  const bits: number[] = [];
  let from = 0;
  for (const { data, checks } of blocks) {
    for (const word of words.subarray(from, from + data)) {
      for (let bit = 7; bit >= 0; bit--) bits.push((word >> bit) & 1);
    }
    from += data + checks;
  }
  return readHanXinBitstream(Uint8Array.from(bits), undeclared);
};

/**
 * Repair one block in place, which has been tried so often `before`. `false` if that cannot be done, or not so that it can be vouched for.
 *
 * `marked` are the codewords that a caller knows to be damaged, by their place in the block.
 */
const repair = (
  words: Uint8Array,
  marked: readonly number[],
  checks: number,
  before: number,
  expired?: () => boolean
): boolean => {
  const floor = MIN_CERTAINTY + Math.log2(before + 1);
  const left = (erasures: number, errors: number): number =>
    certainty(words.length, checks, erasures, errors);
  // Each takes from what vouches for the block, so no more are given up than leave enough. The rest are taken as they were read.
  const erasures = marked.filter((_, i) => left(i + 1, 0) >= floor);
  const errors = repairBlock(words, checks, erasures, 0, FIELD, expired);
  return errors >= 0 && left(erasures.length, errors) >= floor;
};

/** The digit of the symbology identifier, as open-source readers have it. */
const variantOf = ({ fnc1, segments }: HanXinPayload): number =>
  fnc1 === undefined
    ? segments.some(({ eci }) => eci !== undefined)
      ? 1
      : 0
    : 2;

/** How a symbol is read whose modules are known. */
export interface DataOptions {
  /** How often the same symbol has been sampled and come to nothing. */
  readonly readings?: number;
  /** The mask that `decodeHanXin` takes, for the symbol upright. */
  readonly unreliable?: ArrayLike<number> | undefined;
  /** What the caller knows bytes to be in that declare no character set. */
  readonly undeclaredCharset?: UndeclaredCharset | undefined;
  readonly expired?: () => boolean;
}

/**
 * Read the data of an upright symbol that is known to be of this kind.
 *
 * `soft` is how dark each module is: positive for dark.
 */
export const decodeData = (
  soft: ArrayLike<number>,
  version: number,
  { level, mask }: Info,
  { readings = 0, unreliable, undeclaredCharset, expired }: DataOptions = {}
): HanXinDecodeResult | null => {
  const { data: modules, size } = planOf(version);
  const words = new Uint8Array(modules.length >> 3);
  const marked = new Set<number>();
  for (const [i, module] of modules.entries()) {
    const isTurned = isMasked(mask, module % size, Math.trunc(module / size));
    if (soft[module] > 0 !== isTurned) words[i >> 3] |= 0x80 >> (i % 8);
    if (unreliable?.[module] === 1) marked.add(i >> 3);
  }

  const blocks = blocksOf(version, level);
  let from = 0;
  for (const { data, checks } of blocks) {
    if (expired?.() === true) return null;
    const start = from;
    const block = words.subarray(start, (from += data + checks));
    const known = Array.from(block.keys()).filter((i) => marked.has(start + i));
    if (!repair(block, known, checks, readings, expired)) return null;
  }

  // Where two levels cut a symbol into the same blocks, the checks of the lower one are among those of the higher. A sound symbol of the higher level passes for one of the lower there, whose last data are really checks.
  for (let higher = level + 1; higher < LEVELS.length; higher++) {
    if (isSound(words, version, higher)) return null;
  }
  const payload = readData(words, blocks, undeclaredCharset);
  return (
    payload && {
      ...payload,
      version,
      errorCorrectionLevel: LEVELS[level],
      symbologyIdentifier: `]h${variantOf(payload)}`
    }
  );
};

/** The most of the modules with a fixed colour that may have the other one. In random modules half of them do. */
export const MAX_WRONG_KNOWN = 0.25;

/** The same symbol in a mirror from its bottom left to its top right. It leaves the corners and the lines as they are, and only what is beside the corners tells. */
export const mirror = (soft: Float32Array, size: number): Float32Array =>
  soft.map(
    (_, i) =>
      soft[(size - 1 - (i % size)) * size + size - 1 - Math.trunc(i / size)]
  );

/**
 * Decode the modules of a symbol into what it says.
 *
 * `matrix` is the whole symbol without a quiet zone, whichever way it is turned and also in a mirror: the corner whose finder is turned round says which way that is, and what stands beside the finders whether it is a mirror.
 *
 * `unreliable` marks modules that are known to be damaged, as a mask the same shape as `matrix` where 1 marks "do not trust this". A codeword with such a module is worked out from the others, which costs half as much as finding a wrong one, so a symbol can repair up to twice as much, short of the check codewords that are kept to vouch for the result. Where more are marked than that allows, only the first are left out. A mark on a codeword that was right costs as much as one on damage.
 *
 * `undeclaredCharset` is what bytes are read as that declare no character set, as for `createHanXinDecoder`.
 *
 * Returns `null` for anything unreadable.
 */
export const decodeHanXin = (
  { bits, width, height }: BitMatrix,
  unreliable?: Uint8Array,
  { undeclaredCharset }: Pick<DataOptions, "undeclaredCharset"> = {}
): HanXinDecodeResult | null => {
  assertUndeclaredCharset(undeclaredCharset);
  const version = (width - sizeOf(0)) / 2;
  if (width !== height || !Number.isInteger(version)) return null;
  if (version < 1 || version > VERSIONS) return null;
  const { known } = planOf(version);
  const last = width - 1;

  const [best] = [0, 1, 2, 3]
    .map((turns) => {
      const from = Array.from({ length: bits.length }, (_, i) => {
        let [x, y] = [i % width, Math.trunc(i / width)];
        for (let turn = 0; turn < turns; turn++) [x, y] = [last - y, x];
        return y * width + x;
      });
      const soft = Float32Array.from(from, (i) => (bits[i] === 1 ? 1 : -1));
      return { from, soft, wrong: shareWrong(soft, known) };
    })
    .toSorted((a, b) => a.wrong - b.wrong);
  if (best.wrong > MAX_WRONG_KNOWN) return null;

  let readings = 0;
  for (const isMirrored of [false, true]) {
    const soft = isMirrored ? mirror(best.soft, width) : best.soft;
    const info = readInfo(soft, version);
    if (info === null) continue;
    const upright =
      unreliable && Float32Array.from(best.from, (i) => unreliable[i]);
    const mask = upright && isMirrored ? mirror(upright, width) : upright;
    const result = decodeData(soft, version, info, {
      readings: readings++,
      unreliable: mask,
      undeclaredCharset
    });
    if (result !== null) return result;
  }
  return null;
};
