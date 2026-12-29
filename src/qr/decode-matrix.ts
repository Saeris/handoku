/**
 * Matrix to text — the whole of stage 1, assembled.
 *
 * Everything above this point is pure: given a bit matrix, this produces the
 * string that was encoded, with no pixels, cameras, or DOM involved. That is
 * what makes it exhaustively testable against etiket, which encodes the same
 * matrices this reads.
 */

import { agree } from "../agreement.js";
import type { BitMatrix, QrPayload } from "../types.js";
import {
  bitsToCodewords,
  blockStructure,
  deinterleave,
  interleaveMap,
  reservedChecks
} from "./blocks.js";
import { readBitstream } from "./bitstream.js";
import {
  readFormat,
  readVersion,
  type ErrorCorrectionLevel
} from "./format.js";
import { dataBitOrigins, readDataBits } from "./mask.js";
import {
  certainty,
  decode as correctBlock,
  encode,
  ReedSolomonError
} from "./reed-solomon.js";
import { MIN_CERTAINTY, planOf } from "./soft-decode.js";

/** What a successful matrix decode yields. */
export interface MatrixDecodeResult extends QrPayload {
  readonly value: string;
  readonly version: number;
  readonly errorCorrectionLevel: ErrorCorrectionLevel;
  readonly mask: number;
}

/**
 * Decode a bit matrix into the text it encodes.
 *
 * Returns `null` for anything unreadable. Every failure here is a normal
 * outcome rather than an exception: a camera sees far more non-symbols than
 * symbols, and a decoder that threw on each one would make its callers write
 * try/catch around their hot loop.
 */
export const decodeMatrix = (
  matrix: BitMatrix,
  /**
   * Modules the imaging layer could not read confidently, as a mask the same
   * shape as `matrix` where 1 marks "do not trust this".
   *
   * Reed-Solomon corrects twice as many codewords when it is told WHERE the
   * damage is: the bound is `2 * errors + erasures <= check codewords`. A
   * region blown out by glare or crushed by shadow is visibly untrustworthy,
   * and thresholding it into a confident bit throws that away. Measured on a
   * version 3 symbol at ecM, a blob covering 15% of the area decodes 0% of the
   * time as errors and 100% as erasures.
   *
   * Optional because it costs a per-frame allocation the ordinary path does
   * not need, and because a decoder handed no mask must behave exactly as it
   * did before.
   */
  unreliable?: Uint8Array
): MatrixDecodeResult | null => {
  const version = readVersion(matrix);
  if (version === null) return null;

  const format = readFormat(matrix);
  if (format === null) return null;

  const structure = blockStructure(version, format.errorCorrectionLevel);
  if (structure === null) return null;

  // Unmasked as it is read, since the traversal and the mask have to agree
  // about coordinates.
  const bits = readDataBits(matrix, version, format.mask);
  const codewords = bitsToCodewords(bits);

  const blocks = deinterleave(codewords, structure);

  // Follow the untrusted modules through the same traversal the data took:
  // module -> bit -> codeword -> block. Interleaving scatters a contiguous
  // image blob across blocks, which is what stops any one block from
  // absorbing all of it, so this replays that scattering rather than assuming
  // damage stays together.
  const erasures = blocks.map((): number[] => []);
  if (unreliable !== undefined) {
    const origins = dataBitOrigins(matrix.width, version);
    const damagedCodewords = new Set<number>();

    for (const [bit, [x, y]] of origins.entries()) {
      if (unreliable[y * matrix.width + x] === 1) {
        damagedCodewords.add(Math.floor(bit / 8));
      }
    }

    const layout = interleaveMap(structure);
    for (const codeword of damagedCodewords) {
      const slot = layout[codeword];
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- out-of-range index at runtime; the type omits `undefined` because `noUncheckedIndexedAccess` is off
      if (slot !== undefined) erasures[slot[0]].push(slot[1]);
    }
  }

  // Each block is repaired independently — that is the entire point of the
  // interleaving this just undid.
  const checks = structure.errorCodewordsPerBlock;
  const read = blocks.map(({ data, error }) =>
    Uint8Array.from([...data, ...error])
  );
  const repairs: number[][] = [];
  for (const [index, block] of read.entries()) {
    try {
      repairs.push(
        correctBlock(
          [...block],
          checks,
          erasures[index],
          reservedChecks(version, format.errorCorrectionLevel)
        )
      );
    } catch (error) {
      // One block beyond repair loses the symbol. Reported as an unreadable
      // frame rather than an exception, for the reason above.
      if (error instanceof ReedSolomonError) return null;
      throw error;
    }
  }

  // Marks can use up all check codewords, and then any block at all can be repaired. And each block may be sound and the text still be on no label, if one lies half over another.
  const whole = repairs.map((data) => Uint8Array.from(encode(data, checks)));
  const isCertain = whole.every((block, index) => {
    const erased = new Set(erasures[index]);
    const errors = block.filter(
      (value, at) => value !== read[index][at] && !erased.has(at)
    ).length;
    return (
      certainty(block.length, checks, erased.size, errors) >= MIN_CERTAINTY
    );
  });
  if (!isCertain) return null;
  const plan = planOf(matrix.width, format.errorCorrectionLevel);
  if (!agree(read, whole, plan)) return null;
  const repaired = repairs.flat();

  // Back to a bit array for the segment reader. The codewords are bytes, so
  // this is a plain unpack.
  const dataBits = new Uint8Array(repaired.length * 8);
  for (const [index, codeword] of repaired.entries()) {
    for (let bit = 0; bit < 8; bit++) {
      dataBits[index * 8 + bit] = (codeword >> (7 - bit)) & 1;
    }
  }

  const payload = readBitstream(dataBits, version);
  if (payload === null) return null;

  return {
    ...payload,
    version,
    errorCorrectionLevel: format.errorCorrectionLevel,
    mask: format.mask
  };
};
