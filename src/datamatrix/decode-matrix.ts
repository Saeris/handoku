/**
 * Matrix to text, for Data Matrix ECC 200.
 *
 * The counterpart of `qr/decode-matrix.ts`, and pure in the same way: given the modules of a symbol it produces what was encoded, with no pixels involved, which is what lets it be tested against encoders.
 */

import { BinaryField, type Field } from "../qr/galois.js";
import { certainty, repairBlock } from "../qr/reed-solomon.js";
import type { BitMatrix } from "../types.js";
import { readCodewords, type DataMatrixPayload } from "./codewords.js";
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

/** Repair one block, or return `null`. */
const repair = (
  block: Uint8Array,
  checks: number,
  doubtful: readonly number[]
): Uint8Array | null => {
  // Without the erasures first. They are guesses, and a block that can do without them has more left to vouch for it.
  for (const erasures of doubtful.length === 0 ? [[]] : [[], doubtful]) {
    const attempt = block.slice();
    const errors = repairBlock(attempt, checks, erasures, 0, DATA_MATRIX_FIELD);
    if (errors < 0) continue;

    const bits = certainty(
      block.length,
      checks,
      erasures.length,
      errors,
      DATA_MATRIX_FIELD
    );
    if (bits >= MIN_CERTAINTY) return attempt;
  }
  return null;
};

/** Undo the interleaving and repair every block, returning the data codewords in reading order, or `null` if any block is past repair. */
const repairSymbol = (
  codewords: Uint8Array,
  isDoubtful: Uint8Array,
  { dataCodewords, checkCodewords, blocks }: SymbolSize,
  blockOf: Interleaving
): Uint8Array | null => {
  const members = Array.from({ length: blocks }, (): number[] => []);
  for (let i = 0; i < codewords.length; i++) members[blockOf(i)].push(i);

  const data = new Uint8Array(dataCodewords);
  for (const positions of members) {
    const repaired = repair(
      Uint8Array.from(positions, (position) => codewords[position]),
      checkCodewords / blocks,
      Array.from(positions.keys()).filter((i) => isDoubtful[positions[i]] === 1)
    );
    if (repaired === null) return null;

    for (const [i, position] of positions.entries()) {
      if (position < dataCodewords) data[position] = repaired[i];
    }
  }
  return data;
};

/**
 * Decode the modules of a symbol into what it says.
 *
 * `matrix` is the whole symbol, finder patterns included and quiet zone not, turned so that the solid edges of the finder are on the left and at the bottom. The finder itself is not looked at: whoever found the symbol has done that.
 *
 * `unreliable` marks modules the imaging layer could not read confidently, as a mask the same shape as `matrix` where 1 marks "do not trust this". Knowing where the damage is lets a block repair up to twice as much of it, short of the two or three check codewords that are kept to vouch for the result.
 *
 * Returns `null` for anything unreadable. A mirrored symbol is that too, and is left to the caller to flip over the diagonal from bottom left to top right and try again. The flip maps the finder onto itself, so nothing here could tell, and each further attempt is another chance of reading something that is not there, which the caller is the one to ration.
 */
export const decodeDataMatrix = (
  matrix: BitMatrix,
  unreliable?: Uint8Array
): DataMatrixDecodeResult | null => {
  const size = symbolSize(matrix.height, matrix.width);
  if (size === null) return null;

  const modules = placement(size);
  const codewords = new Uint8Array(modules.length / 8);
  const isDoubtful = new Uint8Array(codewords.length);
  for (const [bit, module] of modules.entries()) {
    const codeword = bit >> 3;
    codewords[codeword] = (codewords[codeword] << 1) | matrix.bits[module];
    if (unreliable?.[module] === 1) isDoubtful[codeword] = 1;
  }

  for (const blockOf of interleavings(size)) {
    const data = repairSymbol(codewords, isDoubtful, size, blockOf);
    if (data === null) continue;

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
