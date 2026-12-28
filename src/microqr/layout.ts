/**
 * Where everything is in a Micro QR symbol, and which kinds of symbol there are.
 *
 * A symbol is one finder pattern in the top left corner, a line of alternating modules along the top edge and another down the left one, a single format field round the finder, and data in the rest. All of it follows from the size.
 */

import { formatSequence, type ErrorCorrectionLevel } from "../qr/format.js";
import type { MicroQrVersion } from "../types.js";

/** Error correction levels that Micro QR has. */
export type MicroQrLevel = Exclude<ErrorCorrectionLevel, "H">;

/** One of the eight combinations of size and error correction. */
export interface Shape {
  readonly version: MicroQrVersion;
  /** The digit in the name of the version. */
  readonly number: number;
  /** Modules along a side. */
  readonly size: number;
  /** Absent in M1, whose check codewords only detect errors. */
  readonly level?: MicroQrLevel;
  /** Codewords of data. In M1 and M3 the last of them is half as long as the others. */
  readonly data: number;
  /** Check codewords. */
  readonly checks: number;
  /** How many of those may not be spent on repairs. */
  readonly reserved: number;
}

/**
 * In the order the format field counts them.
 *
 * The codewords are as two encoders have them, etiket and bwip-js. How many errors each may repair is from public descriptions of ISO/IEC 18004: none, 1, 2, 2, 4, 3, 5 and 7.
 */
const SHAPES: readonly Shape[] = (
  [
    [1, undefined, 3, 2, 2],
    [2, `L`, 5, 5, 3],
    [2, `M`, 4, 6, 2],
    [3, `L`, 11, 6, 2],
    [3, `M`, 9, 8, 0],
    [4, `L`, 16, 8, 2],
    [4, `M`, 14, 10, 0],
    [4, `Q`, 10, 14, 0]
  ] as const
).map(([number, level, data, checks, reserved]) => ({
  version: `M${number}`,
  number,
  size: 2 * number + 9,
  ...(level === undefined ? {} : { level }),
  data,
  checks,
  reserved
}));

/** What a format field says. */
export interface Format {
  readonly shape: Shape;
  /** Which of the four masks was applied, as the format field counts them. */
  readonly mask: number;
}

/** How many formats there are. */
export const FORMATS = 32;

/** Modules of the format field. */
export const FORMAT_BITS = 15;

/** What takes QR's format sequences to those of Micro QR: they are the same code under another mask. */
const REMASK = 0x5412 ^ 0x4445;

/** The 15 bits a format is written as. */
export const sequenceOf = (index: number): number =>
  formatSequence(index) ^ REMASK;

/** The format a raw value stands for. */
export const formatOf = (index: number): Format => ({
  shape: SHAPES[index >> 2],
  mask: index & 3
});

/**
 * The shape whose symbols can pass for this one's: the same size with the next higher level of error correction, if there is one.
 *
 * What satisfies all the check codewords of the higher level satisfies the first few as well. In M3 the half codeword is in a different place at each level, but that spoils only three codewords, and once in 256 symbols few enough of them to be repaired.
 */
export const stricterThan = (shape: Shape): Shape | undefined => {
  const next = SHAPES[SHAPES.indexOf(shape) + 1] as Shape | undefined;
  return next?.number === shape.number ? next : undefined;
};

/** Which of QR's masks each of the four is. */
export const QR_MASKS = [1, 4, 6, 7] as const;

/** Where the format field is, first bit first: along the row under the finder, and then up the column beside it. Mirrored, it is the same modules in the opposite order. */
export const FORMAT_MODULES: ReadonlyArray<readonly [x: number, y: number]> =
  Array.from({ length: FORMAT_BITS }, (_, i) =>
    i < 8 ? [i + 1, 8] : [8, FORMAT_BITS - i]
  );

/** Modules along a side of the square that holds the finder, its separator and the format field. */
export const CORNER = 9;

/** The colour of a module that every symbol of this version has: 1 for dark, 0 for light, and 2 for those that differ. */
export const colourOf = (x: number, y: number): number => {
  const far = Math.max(x, y);
  if (far <= 7) {
    // Rings round the middle of the finder, the outermost of which is the separator.
    const ring = Math.max(Math.abs(x - 3), Math.abs(y - 3));
    return ring === 2 || ring === 4 ? 0 : 1;
  }
  return Math.min(x, y) === 0 ? 1 - (far % 2) : 2;
};

/** {@link colourOf} for every module of a square in the top left corner. */
export const knownModules = (size: number): Uint8Array =>
  Uint8Array.from({ length: size * size }, (_, i) =>
    colourOf(i % size, Math.trunc(i / size))
  );

/** The modules that hold data, in the order they are read: in columns of two from the right, up and down in turn. */
const placeData = (size: number): Uint16Array => {
  const modules: number[] = [];
  for (let right = size - 1, up = true; right > 0; right -= 2, up = !up) {
    for (let step = 0; step < size; step++) {
      const y = up ? size - 1 - step : step;
      for (const x of [right, right - 1]) {
        const isFixed = y === 0 || (x < CORNER && y < CORNER);
        if (!isFixed) modules.push(y * size + x);
      }
    }
  }
  return Uint16Array.from(modules);
};

const PLACED = new Map<number, Uint16Array>();

/** The modules that hold data in a symbol of a size, in the order they are read. */
export const dataModules = (size: number): Uint16Array => {
  const placed = PLACED.get(size) ?? placeData(size);
  PLACED.set(size, placed);
  return placed;
};
