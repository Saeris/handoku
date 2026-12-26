/**
 * Where everything in an Aztec symbol is printed.
 *
 * All of it is laid out from the middle: a bullseye, a ring round that with the orientation marks and the mode message, and the data in layers two modules thick round the ring. So positions here are offsets from the middle module, `x` to the right and `y` down, and what goes round the symbol is written for one side and turned for the other three.
 *
 * There are two kinds. Compact ones have a bullseye of 9 modules and up to 4 layers. Full-range ones have a bullseye of 13, up to 32 layers, and a reference grid: lines of alternating modules through the middle and every 16 modules from it, which the data goes round.
 */

import { BinaryField, type Field } from "../qr/galois.js";
import type { AztecKind } from "../types.js";

/** Position of a module from the middle one: `x`, then `y`. */
export type Offset = readonly [x: number, y: number];

/** The kinds with layers of data. A rune is a compact symbol that has none. */
export type LayeredKind = Exclude<AztecKind, "rune">;

/** One size of symbol. */
export interface AztecShape {
  readonly kind: LayeredKind;
  readonly layers: number;
  /** Modules along a side. */
  readonly size: number;
  /** Bits to a codeword, which is also what the field of the error correction is named by. */
  readonly wordBits: number;
  /** Data and check codewords together. */
  readonly words: number;
  /** Modules that hold data. A few before the first codeword may be left over. */
  readonly bits: number;
}

/** How far the ring with the marks and the mode message is from the middle. */
export const RING: Readonly<Record<LayeredKind, number>> = {
  compact: 5,
  full: 7
};

const MAX_LAYERS: Readonly<Record<LayeredKind, number>> = {
  compact: 4,
  full: 32
};

/** Modules between two lines of the reference grid. */
const GRID = 16;

export const shapeOf = (
  kind: LayeredKind,
  layers: number
): AztecShape | null => {
  if (!(layers >= 1 && layers <= MAX_LAYERS[kind])) return null;
  const isCompact = kind === `compact`;
  const wordBits = layers <= 2 ? 6 : layers <= 8 ? 8 : layers <= 22 ? 10 : 12;
  const bits = ((isCompact ? 88 : 112) + 16 * layers) * layers;
  return {
    kind,
    layers,
    size: isCompact
      ? 11 + 4 * layers
      : 15 + 4 * layers + 2 * Math.floor((2 * layers + 6) / (GRID - 1)),
    wordBits,
    words: Math.floor(bits / wordBits),
    bits
  };
};

/** The shape of each kind that is this large. Three sizes are both compact and full-range. */
export const shapesOfSize = (size: number): AztecShape[] =>
  ([`compact`, `full`] as const).flatMap((kind) =>
    Array.from({ length: MAX_LAYERS[kind] }, (_, i) =>
      shapeOf(kind, i + 1)
    ).flatMap((shape) => (shape?.size === size ? [shape] : []))
  );

/** The field each length of codeword is corrected in, all with roots from the first power. The one for 8 bits is Data Matrix's. */
const POLYNOMIALS: Readonly<Record<number, number>> = {
  4: 0x13,
  6: 0x43,
  8: 0x12d,
  10: 0x409,
  12: 0x1069
};
const fields = new Map<number, Field>();

/** The field for codewords of this many bits, made when it is first asked for: the largest takes a moment, and few symbols need it. */
export const fieldOf = (wordBits: number): Field => {
  const made =
    fields.get(wordBits) ?? new BinaryField(POLYNOMIALS[wordBits], 1);
  fields.set(wordBits, made);
  return made;
};

/** Which way a symbol lies: this many quarter turns clockwise as seen in the image, after swapping its axes if it is mirrored. */
export interface Pose {
  readonly turns: number;
  readonly isMirrored: boolean;
}

export const POSES: readonly Pose[] = [false, true].flatMap((isMirrored) =>
  [0, 1, 2, 3].map((turns) => ({ turns, isMirrored }))
);

/** Where a module of the symbol as printed is found when it lies this way. */
export const posed = ([x, y]: Offset, { turns, isMirrored }: Pose): Offset => {
  let at: Offset = isMirrored ? [y, x] : [x, y];
  for (let i = 0; i < turns; i++) at = [-at[1], at[0]];
  return at;
};

/** The twelve modules that say which way up a symbol is: three at each corner of the ring, all dark at the top left, two at the top right, one at the bottom right and none at the last. */
export const marksOf = (
  kind: LayeredKind
): ReadonlyArray<readonly [at: Offset, isDark: boolean]> => {
  const r = RING[kind];
  return [
    [[-r, -r + 1], true],
    [[-r, -r], true],
    [[-r + 1, -r], true],
    [[r - 1, -r], false],
    [[r, -r], true],
    [[r, -r + 1], true],
    [[r, r - 1], true],
    [[r, r], false],
    [[r - 1, r], false],
    [[-r + 1, r], false],
    [[-r, r], false],
    [[-r, r - 1], false]
  ];
};

/** The modules of the mode message in the order they are read, clockwise from the top left. */
export const modeModules = (kind: LayeredKind): Offset[] => {
  const r = RING[kind];
  const reach = kind === `compact` ? 3 : 5;
  const top: Offset[] = [];
  for (let x = -reach; x <= reach; x++) {
    // A line of the reference grid runs through the middle.
    if (kind === `compact` || x !== 0) top.push([x, -r]);
  }
  return [0, 1, 2, 3].flatMap((turns) =>
    top.map((at) => posed(at, { turns, isMirrored: false }))
  );
};

/**
 * The module each bit of the data is in, as positions in the rows of the symbol.
 *
 * The outermost layer comes first. Each goes round counter-clockwise from the top left, down the left side, in pairs of the outer module and the inner one.
 */
export const dataModules = ({
  kind,
  layers,
  size,
  bits
}: AztecShape): Int32Array => {
  const middle = (size - 1) / 2;
  const furthest = 2 * layers + RING[kind];
  /** From the count of modules out from the middle, where the lines of the grid are not counted, to how far that is. */
  const outward = (count: number): number =>
    kind === `compact` ? count : count + Math.floor((count - 1) / (GRID - 1));

  const modules = new Int32Array(bits);
  let bit = 0;
  for (let edge = furthest; edge > furthest - 2 * layers; edge -= 2) {
    // Everything from one edge to the other, less the two modules that belong to the next side.
    const counts: number[] = [];
    for (let count = -edge; count <= edge - 2; count++) {
      if (kind === `compact` || count !== 0) counts.push(count);
    }
    for (let side = 0; side < 4; side++) {
      for (const count of counts) {
        for (const depth of [edge, edge - 1]) {
          let x = -outward(depth);
          let y = Math.sign(count) * outward(Math.abs(count));
          for (let i = 0; i < side; i++) [x, y] = [y, -x];
          modules[bit++] = (middle + y) * size + middle + x;
        }
      }
    }
  }
  return modules;
};

/** What a symbol has printed whatever it says: 1 for dark, 0 for light and 2 for the rest. With the bits of its mode message, those are filled in too. */
export const knownModules = (
  { kind, size }: Pick<AztecShape, "kind" | "size">,
  mode: ArrayLike<number> = []
): Uint8Array => {
  const middle = (size - 1) / 2;
  const ring = RING[kind];
  const known = new Uint8Array(size * size).fill(2);
  for (let i = 0; i < known.length; i++) {
    const x = Math.abs((i % size) - middle);
    const y = Math.abs(Math.trunc(i / size) - middle);
    const out = Math.max(x, y);
    if (out < ring) known[i] = 1 - (out % 2);
    else if (kind === `full` && x % GRID === 0) known[i] = 1 - (y % 2);
    else if (kind === `full` && y % GRID === 0) known[i] = 1 - (x % 2);
  }
  const at = ([x, y]: Offset): number => (middle + y) * size + middle + x;
  for (const [offset, isDark] of marksOf(kind)) {
    known[at(offset)] = isDark ? 1 : 0;
  }
  for (const [i, offset] of modeModules(kind).entries()) {
    if (i < mode.length) known[at(offset)] = mode[i];
  }
  return known;
};
