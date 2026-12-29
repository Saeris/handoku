/**
 * Where everything is in an rMQR symbol, and which kinds of symbol there are.
 *
 * A symbol is a strip of 7 to 17 rows. One finder pattern is in its top left corner and a smaller one in the bottom right, modules alternate all along the four edges, and columns of them, each with a square at both ends, cut the wider ones into pieces. What kind it is stands beside both finders. All of it follows from the size.
 */

import { shouldFlip } from "../qr/mask.js";
import type { RmqrVersion } from "../types.js";

/** Error correction levels that rMQR has. */
export type RmqrLevel = `M` | `H`;

/** One of the 32 sizes. */
export interface Size {
  readonly version: RmqrVersion;
  readonly rows: number;
  readonly columns: number;
}

/** What a format field says: one of the 64 combinations of size and error correction. */
export interface Format {
  /** Its number, as the field writes it. */
  readonly index: number;
  readonly size: Size;
  readonly level: RmqrLevel;
}

/**
 * The sizes, and then for levels M and H the check codewords in all and the blocks they are shared by, in the order the format fields count them.
 *
 * As two encoders have them, bwip-js and etiket. The codewords of data are what is left of the symbol.
 */
const SIZES: ReadonlyArray<
  readonly [
    version: RmqrVersion,
    checksM: number,
    blocksM: number,
    checksH: number,
    blocksH: number
  ]
> = [
  [`R7x43`, 7, 1, 10, 1],
  [`R7x59`, 9, 1, 14, 1],
  [`R7x77`, 12, 1, 22, 1],
  [`R7x99`, 16, 1, 30, 1],
  [`R7x139`, 24, 1, 44, 2],
  [`R9x43`, 9, 1, 14, 1],
  [`R9x59`, 12, 1, 22, 1],
  [`R9x77`, 18, 1, 32, 2],
  [`R9x99`, 24, 1, 44, 2],
  [`R9x139`, 36, 2, 66, 3],
  [`R11x27`, 8, 1, 10, 1],
  [`R11x43`, 12, 1, 20, 1],
  [`R11x59`, 16, 1, 32, 2],
  [`R11x77`, 24, 1, 44, 2],
  [`R11x99`, 32, 2, 60, 2],
  [`R11x139`, 48, 2, 90, 3],
  [`R13x27`, 9, 1, 14, 1],
  [`R13x43`, 14, 1, 28, 1],
  [`R13x59`, 22, 1, 40, 2],
  [`R13x77`, 32, 2, 56, 2],
  [`R13x99`, 40, 2, 78, 3],
  [`R13x139`, 60, 3, 112, 4],
  [`R15x43`, 18, 1, 36, 2],
  [`R15x59`, 26, 1, 48, 2],
  [`R15x77`, 36, 2, 72, 3],
  [`R15x99`, 48, 2, 88, 4],
  [`R15x139`, 72, 3, 130, 5],
  [`R17x43`, 22, 1, 40, 2],
  [`R17x59`, 32, 2, 60, 2],
  [`R17x77`, 44, 2, 84, 3],
  [`R17x99`, 60, 3, 104, 4],
  [`R17x139`, 80, 4, 156, 6]
];

/** Columns that alternate from edge to edge, by how many columns there are. */
const ALIGNED: Readonly<Record<number, readonly number[]>> = {
  27: [],
  43: [21],
  59: [19, 39],
  77: [25, 51],
  99: [23, 49, 75],
  139: [27, 55, 83, 111]
};

/** How many formats there are. */
export const FORMATS = 64;

/** Modules of a format field. */
export const FORMAT_BITS = 18;

/** The code of the format fields: six bits, and twelve to check them by. It is the one that says the version of an ordinary QR code. */
const FORMAT_GENERATOR = 0b1_1111_0010_0101;

/** What the field beside the finder is combined with, and the one beside the smaller finder. */
const FIELD_MASKS = [0x1fab2, 0x20a7b] as const;

/** Which of the two format fields: the one beside the finder, or the one beside the smaller finder in the opposite corner. */
export type Field = 0 | 1;

/** The 18 bits a format is written as in a field. */
export const sequenceOf = (index: number, field: Field): number => {
  const shifted = index << 12;
  let rest = shifted;
  for (let bit = FORMAT_BITS - 1; bit >= 12; bit--) {
    if (((rest >> bit) & 1) === 1) rest ^= FORMAT_GENERATOR << (bit - 12);
  }
  return (shifted | rest) ^ FIELD_MASKS[field];
};

/** Where the modules of the field beside the finder are, the lowest bit first: down three columns of five, and three modules of a fourth. */
export const FIELD_MODULES: ReadonlyArray<readonly [x: number, y: number]> =
  Array.from({ length: FORMAT_BITS }, (_, bit) => [
    8 + Math.trunc(bit / 5),
    1 + (bit % 5)
  ]);

/** Where those of the other field are. Its last three stand above the smaller finder, and not beside it. */
export const farFieldModules = ({
  rows,
  columns
}: Pick<Size, "rows" | "columns">): ReadonlyArray<
  readonly [x: number, y: number]
> =>
  Array.from({ length: FORMAT_BITS }, (_, bit) =>
    bit < 15
      ? [columns - 8 + Math.trunc(bit / 5), rows - 6 + (bit % 5)]
      : [columns - 20 + bit, rows - 6]
  );

/**
 * The colour of a module that every symbol of this size has: 1 for dark, 0 for light, and 2 for those that differ. The format fields are among the last.
 */
export const colourOf = (
  x: number,
  y: number,
  { rows, columns }: Pick<Size, "rows" | "columns">
): number => {
  if (x <= 7 && y <= 7) {
    // Rings round the middle of the finder, the outermost of which is its separator. In a symbol of 7 rows the paper is that.
    const ring = Math.max(Math.abs(x - 3), Math.abs(y - 3));
    return ring === 2 || ring === 4 ? 0 : 1;
  }
  const right = columns - 1 - x;
  const below = rows - 1 - y;
  if (right <= 4 && below <= 4) {
    return Math.max(Math.abs(right - 2), Math.abs(below - 2)) % 2 === 0 ? 1 : 0;
  }
  // The two corners without a finder are marked by three dark modules round a light one.
  if (x <= 1 && below <= 1) return x + below < 2 ? 1 : 0;
  if (right <= 1 && y <= 1) return right + y < 2 ? 1 : 0;
  if (y === 0 || below === 0) return 1 - (x % 2);
  if (x === 0 || right === 0) return 1 - (y % 2);
  for (const column of ALIGNED[columns]) {
    if (x === column) return 1 - (y % 2);
    if (Math.abs(x - column) === 1 && (y <= 2 || below <= 2)) return 1;
  }
  return 2;
};

/** What every symbol of a size has in common. */
export interface Plan {
  /** {@link colourOf} for every module. */
  readonly known: Uint8Array;
  /** The modules that hold data, in the order they are read: in columns of two from the right, up and down in turn. */
  readonly data: Uint16Array;
  /** Which of those are the other way round from what they say, to break up patterns. All symbols have it done to them in the same way. */
  readonly flipped: Uint8Array;
}

/** Which of QR's masks is applied to all symbols. */
const QR_MASK = 4;

const makePlan = (size: Size): Plan => {
  const { rows, columns } = size;
  const known = Uint8Array.from({ length: rows * columns }, (_, i) =>
    colourOf(i % columns, Math.trunc(i / columns), size)
  );
  const isData = known.map((colour) => (colour === 2 ? 1 : 0));
  for (const [x, y] of [...FIELD_MODULES, ...farFieldModules(size)]) {
    isData[y * columns + x] = 0;
  }
  const data: number[] = [];
  for (let right = columns - 2, up = true; right > 0; right -= 2, up = !up) {
    for (let step = 0; step < rows; step++) {
      const y = up ? rows - 1 - step : step;
      for (const x of [right, right - 1]) {
        const at = y * columns + x;
        if (isData[at] === 1) data.push(at);
      }
    }
  }
  return {
    known,
    data: Uint16Array.from(data),
    flipped: Uint8Array.from(data, (at) =>
      shouldFlip(QR_MASK, at % columns, Math.trunc(at / columns)) ? 1 : 0
    )
  };
};

const PLANS = new Map<RmqrVersion, Plan>();

/** The plan for a size, made when it is first asked for. */
export const planOf = (size: Size): Plan => {
  const made = PLANS.get(size.version) ?? makePlan(size);
  PLANS.set(size.version, made);
  return made;
};

/** The format a raw value stands for. */
export const formatOf = (index: number): Format => {
  const [version] = SIZES[index % SIZES.length];
  const [rows, columns] = version.slice(1).split(`x`).map(Number);
  return {
    index,
    size: { version, rows, columns },
    level: index < SIZES.length ? `M` : `H`
  };
};

/** How the codewords of a symbol are shared out. */
export interface Blocks {
  /** Codewords of data in each block. The last blocks may have one more than the first. */
  readonly data: readonly number[];
  /** Check codewords in each block. */
  readonly checks: number;
}

export const blocksOf = ({ index, size }: Format): Blocks => {
  const [, checksM, blocksM, checksH, blocksH] = SIZES[index % SIZES.length];
  const [checks, blocks] =
    index < SIZES.length ? [checksM, blocksM] : [checksH, blocksH];
  // What does not fill a codeword is left over, and says nothing.
  const data = Math.trunc(planOf(size).data.length / 8) - checks;
  return {
    data: Array.from({ length: blocks }, (_, block) =>
      Math.trunc((data + block) / blocks)
    ),
    checks: checks / blocks
  };
};
