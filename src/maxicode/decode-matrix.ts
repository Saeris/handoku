/**
 * Matrix to text, for MaxiCode.
 *
 * The counterpart of `qr/decode-matrix.ts`, and pure in the same way: given the modules of a symbol it produces what was encoded, with no pixels involved, which is what lets it be tested against encoders.
 *
 * A symbol is corrected in three blocks. The first, the primary message, is by itself and says what the other two are, which are the secondary message, codeword about. There is text only if all three are sound, because the first of them alone says nothing of whether the others belong to it.
 */

import { agree, wrongModules, type Layout } from "../agreement.js";
import {
  repairBeside,
  repairCovered,
  type Attempts,
  type Block,
  type Means,
  type Repair
} from "../patches.js";
import { BinaryField } from "../qr/galois.js";
import { certainty, repairBlock } from "../qr/reed-solomon.js";
import type { BitMatrix, MaxiCodeCarrier, MaxiCodePayload } from "../types.js";
import { CODEWORD_BITS, COLUMNS, DATA_MODULES, ROWS } from "./layout.js";
import { readMessage } from "./message.js";
import { isOfOneLabel } from "./two-labels.js";

const FIELD = new BinaryField(0x43, 1);

/** Certainty, in bits, that neither block of the secondary message is accepted without: a random one would pass once in 260,000 tries. It costs them nothing that they could repair. */
const MIN_CERTAINTY = 18;
/**
 * The same for the primary message, which a random one would pass once in eight million tries.
 *
 * It has ten check codewords and not twenty, so what is past repair ends up at the very floor far more often, and it says which way a parcel goes. It may have four damaged codewords, or six doubtful ones and no other damage, where it could repair five or ten.
 */
const MIN_PRIMARY_CERTAINTY = 23;

/** What a symbol is for. In modes 2 and 3 it is on a parcel and has the fields of a {@link MaxiCodeCarrier}, 4 is for any text, and 5 is for less of it with more error correction. */
export type MaxiCodeMode = 2 | 3 | 4 | 5;

/** What a successful matrix decode yields. */
export interface MaxiCodeDecodeResult extends MaxiCodePayload {
  readonly mode: MaxiCodeMode;
  /**
   * The ISO/IEC 15424 symbology identifier: `]U1` in modes 2 and 3 and `]U0` otherwise.
   *
   * The identifiers for symbols with an ECI are not used, because they announce that the text has the ECI escaped into it, and this has it decoded. The segments say what was declared.
   */
  readonly symbologyIdentifier: string;
}

/** Codewords of the primary message, and how many of them are data. */
const PRIMARY = 20;
const PRIMARY_DATA = 10;
/** Codewords of each of the other two blocks, and how many are check codewords in mode 5 and in the others. */
const SECONDARY = 62;
const ENHANCED_CHECKS = 28;
const STANDARD_CHECKS = 20;

/** The block that each codeword is in, 0 for the primary message, and its place there. The other two alternate. */
const PLACES = Array.from(
  { length: DATA_MODULES.length / CODEWORD_BITS },
  (_, codeword): readonly [block: number, position: number] => {
    const beyond = codeword - PRIMARY;
    return beyond < 0 ? [0, codeword] : [1 + (beyond % 2), beyond >> 1];
  }
);
/** Where the codewords are, from a given one on. Rows are taken to be right below each other, though every other one is half a module further on. */
const layoutFrom = (
  first: number,
  placeOf: Layout["placeOf"]
): Layout & { readonly codewordOf: Int16Array } => {
  const moduleOf = DATA_MODULES.subarray(first * CODEWORD_BITS);
  const codewordOf = new Int16Array(ROWS * COLUMNS).fill(-1);
  for (const [bit, module] of moduleOf.entries()) {
    codewordOf[module] = Math.trunc(bit / CODEWORD_BITS);
  }
  return { columns: COLUMNS, codewordOf, placeOf, moduleOf };
};
/** The whole symbol. */
const WHOLE = layoutFrom(0, PLACES);
/** The secondary message by itself, whose two blocks have as many check codewords as each other. */
const SECOND = layoutFrom(
  PRIMARY,
  PLACES.slice(PRIMARY).map(([block, position]) => [block - 1, position])
);

/** What to go by if the codewords cannot be repaired as they were read. */
interface Aid {
  /** Modules not to trust, as for {@link decodeMaxiCode}. */
  readonly unreliable?: Uint8Array;
  /** To try the secondary message as if something lay over it. */
  readonly attempts?: Attempts;
  /** What a repair has to leave over beyond what it always has to, in bits, if this is one of many ways to read the symbol. */
  readonly cost?: number;
}

/** The codewords as they were read, by block, and in each block those that are not to be trusted. */
interface Read {
  readonly blocks: readonly Uint8Array[];
  readonly doubtful: ReadonlyArray<readonly number[]>;
}

const readBlocks = (
  bits: Uint8Array,
  unreliable: Uint8Array | undefined
): Read => {
  const blocks = [PRIMARY, SECONDARY, SECONDARY].map(
    (length) => new Uint8Array(length)
  );
  const doubtful = blocks.map((): number[] => []);
  for (const [codeword, [block, position]] of PLACES.entries()) {
    let word = 0;
    let isDoubtful = false;
    for (let bit = 0; bit < CODEWORD_BITS; bit++) {
      const module = DATA_MODULES[codeword * CODEWORD_BITS + bit];
      word = (word << 1) | bits[module];
      if (unreliable?.[module] === 1) isDoubtful = true;
    }
    blocks[block][position] = word;
    if (isDoubtful) doubtful[block].push(position);
  }
  return { blocks, doubtful };
};

/** Repair a block if at least so many bits are left to vouch for the result. Returns `undefined` otherwise, and when time runs out. */
const repair = (
  block: Uint8Array,
  doubtful: readonly number[],
  checks: number,
  least: number,
  expired: () => boolean
): Repair | undefined => {
  // Without the erasures first. They are guesses, and a block that can do without them has more left to vouch for it.
  for (const erasures of doubtful.length === 0 ? [[]] : [[], doubtful]) {
    if (expired()) return undefined;
    const codewords = block.slice();
    const errors = repairBlock(codewords, checks, erasures, 0, FIELD, expired);
    if (errors < 0) continue;
    const bits = certainty(
      block.length,
      checks,
      erasures.length,
      errors,
      FIELD
    );
    if (bits >= least) return { codewords, bits };
  }
  return undefined;
};

/** Whether a block has all the check codewords of mode 5. What satisfies those satisfies the fewer of the other modes as well, and the rest of them would come out as text. */
const isEnhanced = (block: Block): boolean => {
  const errors = repairBlock(
    block.slice(),
    ENHANCED_CHECKS,
    [],
    ENHANCED_CHECKS,
    FIELD
  );
  return errors === 0;
};

/** Whether a block says nothing at all. Codewords of 0 satisfy the error correction however many of them are check codewords, so what is worn off or covered in white looks like a sound block, which would come out as a run of carriage returns. */
const isBlank = (block: Block): boolean => block.every((word) => word === 0);

/** The bits of a carrier's fields, numbered from 1 at the first of the primary message. They were put wherever they fell once they had been divided among codewords. */
const POSTCODE_BITS = [
  39, 40, 41, 42, 31, 32, 33, 34, 35, 36, 25, 26, 27, 28, 29, 30, 19, 20, 21,
  22, 23, 24, 13, 14, 15, 16, 17, 18, 7, 8, 9, 10, 11, 12, 1, 2
];
const COUNTRY_BITS = [53, 54, 43, 44, 45, 46, 47, 48, 37, 38];
const SERVICE_BITS = [55, 56, 57, 58, 59, 60, 49, 50, 51, 52];
/** Digits of the longest postcode of mode 2. */
const MOST_DIGITS = 9;
/** The characters a postcode of mode 3 may have, which are those of the first set that are not a control character or a code for something else. */
const POSTCODE = /^[ "-:A-Z]{6}$/;

/** The fields of a carrier, or `null` if what is there is none. The postcode is as it is encoded, filled up with spaces in mode 3. */
const readCarrier = (
  primary: Block,
  isNumeric: boolean
): MaxiCodeCarrier | null => {
  const numberAt = (places: readonly number[]): number => {
    let value = 0;
    for (const place of places) {
      const word = primary[Math.trunc((place - 1) / CODEWORD_BITS)];
      value = value * 2 + ((word >> (5 - ((place - 1) % CODEWORD_BITS))) & 1);
    }
    return value;
  };

  const country = numberAt(COUNTRY_BITS);
  const service = numberAt(SERVICE_BITS);
  if (country > 999 || service > 999) return null;

  let postcode = ``;
  if (isNumeric) {
    const length = numberAt(POSTCODE_BITS.slice(0, CODEWORD_BITS));
    const value = numberAt(POSTCODE_BITS.slice(CODEWORD_BITS));
    if (length > MOST_DIGITS || value >= 10 ** length) return null;
    if (length > 0) postcode = String(value).padStart(length, `0`);
  } else {
    for (let i = 0; i < POSTCODE_BITS.length; i += CODEWORD_BITS) {
      const code = numberAt(POSTCODE_BITS.slice(i, i + CODEWORD_BITS));
      // The letters are at 1 to 26, and the rest where ASCII has them. The control characters at 27 to 31 and the codes above 58 are turned down below.
      postcode += String.fromCharCode(code > 0 && code < 27 ? code + 64 : code);
    }
    if (!POSTCODE.test(postcode)) return null;
  }
  return {
    postcode,
    country: String(country).padStart(3, `0`),
    serviceClass: String(service).padStart(3, `0`)
  };
};

/** The primary message and the mode it says, or `null` if it is past repair or there is no text in a symbol like that. */
const readPrimary = (
  { blocks, doubtful }: Read,
  cost: number,
  expired: () => boolean
): { readonly primary: Block; readonly mode: MaxiCodeMode } | null => {
  const primary = repair(
    blocks[0],
    doubtful[0],
    PRIMARY - PRIMARY_DATA,
    MIN_PRIMARY_CERTAINTY + cost,
    expired
  )?.codewords;
  if (primary === undefined) return null;
  const mode = primary[0] & 0xf;
  if (mode === 2 || mode === 3) return { primary, mode };
  // Mode 6 is a message to the reader itself, which holds settings and not text. The two bits in front of the mode are the end of a carrier's postcode, and encoders leave them empty where there is none.
  return (mode === 4 || mode === 5) && primary[0] === mode
    ? { primary, mode }
    : null;
};

/** Whether the modules have a primary message that can be repaired, which is all that has to be known to give up on what is none. All of it is close round the rings. `cost` is as for {@link decodeModules}. */
export const hasPrimary = (
  bits: Uint8Array,
  cost: number,
  expired: () => boolean
): boolean => readPrimary(readBlocks(bits, undefined), cost, expired) !== null;

/** Read the modules of an upright symbol. If time runs out, it is given up as unreadable. */
export const decodeModules = (
  bits: Uint8Array,
  { unreliable, attempts, cost = 0 }: Aid,
  expired: () => boolean
): MaxiCodeDecodeResult | null => {
  const read = readBlocks(bits, unreliable);
  const found = readPrimary(read, cost, expired);
  if (found === null) return null;
  const { primary, mode } = found;

  const checks = mode === 5 ? ENHANCED_CHECKS : STANDARD_CHECKS;
  const blocks = read.blocks.slice(1);
  const least = MIN_CERTAINTY + cost;
  const means: Means = { checks, field: FIELD, least };
  const repairs = blocks.map((block, i) =>
    repair(block, read.doubtful[1 + i], checks, least, expired)
  );
  const isRead =
    repairBeside(blocks, repairs, SECOND, means, expired) ||
    (attempts !== undefined &&
      repairCovered(
        blocks,
        repairs,
        SECOND,
        // All of these in one image share one allowance, whichever grid they are made through, so none has to leave more over for the grids.
        { ...means, least: MIN_CERTAINTY },
        attempts,
        expired
      ));
  if (!isRead) return null;
  const secondary = repairs.flatMap((one) => one?.codewords ?? []);
  const repaired = [primary, ...secondary];
  if (
    secondary.some(
      (block) => isBlank(block) || (mode !== 5 && isEnhanced(block))
    ) ||
    // As strict as after a guess, whether there was one or not: two labels are mixed up in a symbol of this kind more easily than in others, and hardly any that is only damaged is lost by it.
    !agree(read.blocks, repaired, WHOLE, true) ||
    !isOfOneLabel(wrongModules(read.blocks, repaired, WHOLE))
  ) {
    return null;
  }
  const data = SECONDARY - checks;
  const [even, odd] = secondary;
  const message = Uint8Array.from({ length: 2 * data }, (_, i) =>
    i % 2 === 0 ? even[i >> 1] : odd[i >> 1]
  );

  const isCarrier = mode === 2 || mode === 3;
  const carrier = isCarrier ? readCarrier(primary, mode === 2) : undefined;
  if (carrier === null) return null;
  const payload = readMessage(
    isCarrier
      ? message
      : Uint8Array.from([...primary.subarray(1, PRIMARY_DATA), ...message]),
    carrier
  );
  return (
    payload && {
      ...payload,
      mode,
      symbologyIdentifier: isCarrier ? `]U1` : `]U0`
    }
  );
};

/**
 * Decode the modules of a symbol into what it says.
 *
 * `matrix` is 33 rows of 30 modules, the right way up. Odd rows are half a module to the right of the even ones and have 29, so their last entry is not looked at, and neither are those under the rings.
 *
 * `unreliable` marks modules the imaging layer could not read confidently, as a mask the same shape as `matrix` where 1 marks "do not trust this". Knowing where the damage is lets a symbol repair up to twice as much of it, short of the check codewords that are kept to vouch for the result.
 *
 * Returns `null` for anything unreadable, and for symbols that hold settings for a scanner instead of text.
 */
export const decodeMaxiCode = (
  { bits, width, height }: BitMatrix,
  unreliable?: Uint8Array
): MaxiCodeDecodeResult | null =>
  width === COLUMNS && height === ROWS
    ? decodeModules(bits, { unreliable }, () => false)
    : null;
