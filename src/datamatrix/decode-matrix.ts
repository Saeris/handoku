/**
 * Matrix to text, for Data Matrix ECC 200.
 *
 * The counterpart of `qr/decode-matrix.ts`, and pure in the same way: given the modules of a symbol it produces what was encoded, with no pixels involved, which is what lets it be tested against encoders.
 */

import { agree } from "../agreement.js";
import {
  keepPlans,
  repairBeside,
  repairCovered,
  type Attempts,
  type Repair
} from "../patches.js";
import { BinaryField, type Field } from "../qr/galois.js";
import { certainty, repairBlock } from "../qr/reed-solomon.js";
import type { BitMatrix, DataMatrixPayload } from "../types.js";
import { readCodewords } from "./codewords.js";
import { placement } from "./placement.js";
import { symbolSize, type SymbolSize } from "./sizes.js";

/** Data Matrix's field: x^8 + x^5 + x^3 + x^2 + 1, with roots from the first power. The same size as QR's, and incompatible with it. */
export const DATA_MATRIX_FIELD: Field = new BinaryField(0x12d, 1);

/**
 * Certainty, in bits, that no block is accepted without.
 *
 * Repairs of errors alone never come this low: the least is 19 bits, for two errors in a 10x10. Erasures can go all the way to nothing, where every pattern of modules is a valid symbol, so this is what they are held to. It costs the last two or three check codewords of a block, which is half of what a 10x10 has.
 */
const MIN_CERTAINTY = 18;

/** What a successful matrix decode yields. */
export interface DataMatrixDecodeResult extends DataMatrixPayload {
  /** The size of the symbol in modules, which is all the format there is. */
  readonly rows: number;
  readonly columns: number;
  /**
   * The ISO/IEC 15424 symbology identifier: `]d2` for GS1, `]d3` for a format named by an application indicator, and `]d1` otherwise. The rectangular extension has `]d8`, `]d9` and `]d7`.
   *
   * The identifiers for symbols with an ECI are not used, because they announce that the text has the ECI escaped into it, and this has it decoded. The segments say what was declared.
   */
  readonly symbologyIdentifier: string;
}

/** Which block a codeword belongs to, by its position in the symbol. */
type Interleaving = (codeword: number) => number;

/**
 * The ways the codewords may have been dealt out to blocks.
 *
 * One at a time to each block in turn, and in all sizes but one the data comes out even. A 144x144 has 1558 data codewords over 10 blocks, so the deal stops after the eighth, and encoders disagree on what comes next: most go on to the ninth, and some start the check codewords from the first block again, as the standard's text can be read to say. Nothing in the symbol tells which. Trying both is safe, because under the wrong one every check codeword of every block is out of place.
 */
const interleavings = ({
  dataCodewords,
  blocks
}: SymbolSize): Interleaving[] => {
  const inTurn: Interleaving = (codeword) => codeword % blocks;
  if (dataCodewords % blocks === 0) return [inTurn];
  return [
    inTurn,
    (codeword) =>
      (codeword < dataCodewords ? codeword : codeword - dataCodewords) % blocks
  ];
};

/** Where the codewords of a symbol are, under one of its interleavings. */
const planOf = keepPlans((size: SymbolSize, deal: number) => {
  const blockOf = interleavings(size)[deal];
  const modules = placement(size);
  const codewordOf = new Int16Array(size.rows * size.columns).fill(-1);
  for (const [bit, module] of modules.entries()) codewordOf[module] = bit >> 3;
  const lengths = Array.from({ length: size.blocks }, () => 0);
  const placeOf = Array.from({ length: modules.length / 8 }, (_, codeword) => {
    const block = blockOf(codeword);
    return [block, lengths[block]++] as const;
  });
  return { columns: size.columns, codewordOf, placeOf, moduleOf: modules };
});

/** Repair one block, or return `undefined`. */
const repair = (
  block: Uint8Array,
  checks: number,
  doubtful: readonly number[],
  least: number
): Repair | undefined => {
  // Without the erasures first. They are guesses, and a block that can do without them has more left to vouch for it.
  for (const erasures of doubtful.length === 0 ? [[]] : [[], doubtful]) {
    const codewords = block.slice();
    const errors = repairBlock(
      codewords,
      checks,
      erasures,
      0,
      DATA_MATRIX_FIELD
    );
    if (errors < 0) continue;

    const bits = certainty(
      block.length,
      checks,
      erasures.length,
      errors,
      DATA_MATRIX_FIELD
    );
    if (bits >= least) return { codewords, bits };
  }
  return undefined;
};

/** What to go by for blocks that cannot be repaired as they were read. */
interface Aid {
  /** Modules not to trust, as for {@link decodeDataMatrix}. */
  readonly unreliable?: Uint8Array;
  /** To try them as if something lay over the symbol. */
  readonly attempts?: Attempts;
  /** What a repair has to leave over beyond {@link MIN_CERTAINTY}, in bits, if this is one of many ways to read the symbol. */
  readonly cost?: number;
  readonly expired?: () => boolean;
}

const never = (): boolean => false;

/** Decode the modules of a symbol of a known size, as {@link decodeDataMatrix} does. */
export const decodeModules = (
  bits: Uint8Array,
  size: SymbolSize,
  { unreliable, attempts, cost = 0, expired = never }: Aid
): DataMatrixDecodeResult | null => {
  const modules = placement(size);
  const codewords = new Uint8Array(modules.length / 8);
  const isDoubtful = new Uint8Array(codewords.length);
  for (const [bit, module] of modules.entries()) {
    const codeword = bit >> 3;
    codewords[codeword] = (codewords[codeword] << 1) | bits[module];
    if (unreliable?.[module] === 1) isDoubtful[codeword] = 1;
  }

  const { dataCodewords, blocks: count } = size;
  const checks = size.checkCodewords / count;
  const least = MIN_CERTAINTY + cost;
  for (const [deal, blockOf] of interleavings(size).entries()) {
    const members = Array.from({ length: count }, (): number[] => []);
    for (let i = 0; i < codewords.length; i++) members[blockOf(i)].push(i);
    const blocks = members.map((positions) =>
      Uint8Array.from(positions, (position) => codewords[position])
    );
    const repairs: Array<Repair | undefined> = [];
    for (const [i, positions] of members.entries()) {
      const doubtful = Array.from(positions.keys()).filter(
        (at) => isDoubtful[positions[at]] === 1
      );
      repairs[i] = repair(blocks[i], checks, doubtful, least);
    }
    const plan = planOf(size, deal);
    const means = { checks, field: DATA_MATRIX_FIELD, least: MIN_CERTAINTY };
    const isRepaired =
      repairBeside(blocks, repairs, plan, { ...means, least }, expired) ||
      (attempts !== undefined &&
        repairCovered(blocks, repairs, plan, means, attempts, expired));
    if (!isRepaired) continue;
    const whole = repairs.filter((block) => block !== undefined);
    const repaired = whole.map((block) => block.codewords);
    const isGuessed = whole.some((block) => block.isGuessed);
    if (!agree(blocks, repaired, plan, isGuessed)) continue;

    const data = new Uint8Array(dataCodewords);
    for (const [i, { codewords: block }] of whole.entries()) {
      for (const [at, position] of members[i].entries()) {
        if (position < dataCodewords) data[position] = block[at];
      }
    }
    const payload = readCodewords(data);
    if (payload === null) return null;
    const { rows, columns, isExtended } = size;
    const variant = payload.fnc1 === undefined ? 1 : payload.fnc1.position + 1;
    return {
      ...payload,
      rows,
      columns,
      symbologyIdentifier: `]d${isExtended ? variant + 6 : variant}`
    };
  }
  return null;
};

/**
 * Decode the modules of a symbol into what it says.
 *
 * `matrix` is the whole symbol, finder patterns included and quiet zone not, turned so that the solid edges of the finder are on the left and at the bottom. The finder itself is not looked at: whoever found the symbol has done that.
 *
 * `unreliable` marks modules that whoever sampled them could not read confidently, as a mask the same shape as `matrix` where 1 marks "do not trust this". Knowing where the damage is lets a block repair up to twice as much of it, short of the two or three check codewords that are kept to vouch for the result.
 *
 * Returns `null` for anything unreadable. A mirrored symbol is that too, and is left to the caller to flip over the diagonal from bottom left to top right and try again. The flip maps the finder onto itself, so nothing here could tell, and each further attempt is another chance of reading something that is not there, which the caller is the one to ration.
 */
export const decodeDataMatrix = (
  matrix: BitMatrix,
  unreliable?: Uint8Array
): DataMatrixDecodeResult | null => {
  const size = symbolSize(matrix.height, matrix.width);
  return size && decodeModules(matrix.bits, size, { unreliable });
};
