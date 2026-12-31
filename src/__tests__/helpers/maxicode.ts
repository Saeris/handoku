import bwipjs from "bwip-js/node";
import { encodeMaxiCode } from "etiket/2d";
import {
  CODEWORD_BITS,
  COLUMNS,
  DATA_MODULES,
  OUTER_RADIUS,
  OUTLINE,
  ROWS,
  placeOf
} from "../../maxicode/layout.js";
import { fitTransform } from "./fit-transform.js";
import type { BitMatrix, GrayImage, Point } from "../../types.js";
import { toBitMatrix } from "./data-matrix.js";

/** Runs bwip-js's encoder alone. Taken from the default export for the reason given in `data-matrix.ts`. */
// oxlint-disable-next-line import/no-named-as-default-member -- the named export is the wrong one, as above
const { raw } = bwipjs;

/** Encode with bwip-js, stopping before it draws anything. For this symbology it leaves the numbers of the dark modules. */
export const encodeWithBwip = (
  text: string,
  options: Readonly<Record<string, boolean | number | string>> = {}
): BitMatrix => {
  const [symbol] = raw(`maxicode`, text, options);
  if (!(`pixs` in symbol)) throw new Error(`Not a matrix symbol`);
  const bits = new Uint8Array(ROWS * COLUMNS);
  for (const module of symbol.pixs) bits[module] = 1;
  return { bits, width: COLUMNS, height: ROWS };
};

/** Encode with etiket. */
export const encodeWithEtiket = (
  ...args: Parameters<typeof encodeMaxiCode>
): BitMatrix => toBitMatrix(encodeMaxiCode(...args));

/** Multiply in the field of 64 with the polynomial 0x43, the long way, so as to share nothing with the decoder. */
const multiply = (a: number, b: number): number => {
  let product = 0;
  for (let i = 0; i < 6; i++) if ((b >> i) & 1) product ^= a << i;
  for (let i = 10; i >= 6; i--) {
    if ((product >> i) & 1) product ^= 0x43 << (i - 6);
  }
  return product;
};

/** Codewords of data followed by so many check codewords. */
export const withChecks = (
  data: readonly number[],
  checks: number
): number[] => {
  let generator = [1];
  let root = 1;
  for (let i = 0; i < checks; i++) {
    root = multiply(root, 2);
    const next = [...generator, 0];
    for (const [at, factor] of generator.entries()) {
      next[at + 1] ^= multiply(factor, root);
    }
    generator = next;
  }
  const rest = [...data, ...Array.from({ length: checks }, () => 0)];
  for (const at of data.keys()) {
    const lead = rest[at];
    for (const [i, factor] of generator.entries()) {
      rest[at + i] ^= multiply(factor, lead);
    }
  }
  return [...data, ...rest.slice(data.length)];
};

/** The 144 codewords of a symbol: 20 of the primary message, and then those of the other two blocks in turn. */
export const wordsOf = ({ bits }: BitMatrix): number[] => {
  const words = Array.from({ length: 144 }, () => 0);
  for (const [i, module] of DATA_MODULES.entries()) {
    const at = Math.trunc(i / CODEWORD_BITS);
    words[at] = words[at] * 2 + bits[module];
  }
  return words;
};

/** The same symbol with other codewords in it. */
export const withWords = (
  { bits, ...rest }: BitMatrix,
  words: readonly number[]
): BitMatrix => {
  const changed = bits.slice();
  for (const [i, module] of DATA_MODULES.entries()) {
    const word = words[Math.trunc(i / CODEWORD_BITS)];
    changed[module] = (word >> (CODEWORD_BITS - 1 - (i % CODEWORD_BITS))) & 1;
  }
  return { ...rest, bits: changed };
};

/** The symbol as it is, with every codeword from this one on at random. */
export const scrambleFrom = (
  matrix: BitMatrix,
  first: number,
  random: () => number
): BitMatrix =>
  withWords(
    matrix,
    wordsOf(matrix).map((word, i) =>
      i < first ? word : Math.floor(random() * 64)
    )
  );

type Quad = readonly [Point, Point, Point, Point];

export interface DrawOptions {
  /** Pixels to a module. */
  readonly module?: number;
  readonly degrees?: number;
  /** How far each corner is pushed out, as a share of how far it is from the middle. Unequal shares are a photograph at a slant. */
  readonly push?: readonly [number, number, number, number];
  /** The angle on a cylinder at the sides of the symbol, for one that is round a bottle. */
  readonly wrap?: number;
  /** How wide a dark module is as a share of what it should be, for ink that has spread or not taken. The rings get wider or narrower by as much on every side. */
  readonly ink?: number;
  /** The radius of the light middle, in modules. Encoders do not agree on it. */
  readonly middle?: number;
  /** How wide and how high the rings are as a share of what they should be next to the modules. Printers do not agree on that either. */
  readonly rings?: readonly [wide: number, high: number];
  readonly dark?: number;
  readonly light?: number;
}

const ROW_HEIGHT = Math.sqrt(3) / 2;

/** Whether a point is dark, in modules from the middle of the rings. */
const isDarkAt = (
  { bits }: BitMatrix,
  x: number,
  y: number,
  ink: number,
  middle: number,
  [wide, high]: readonly [number, number]
): boolean => {
  const spread = (ink - 1) / 2;
  const radius = Math.hypot(x / wide, y / high);
  const width = (OUTER_RADIUS - middle) / 5;
  const isRing = [0, 2, 4].some(
    (ring) =>
      radius >= middle + ring * width - spread &&
      radius < middle + (ring + 1) * width + spread
  );
  if (isRing || radius < OUTER_RADIUS) return isRing;
  const above = Math.floor(y / ROW_HEIGHT) + (ROWS - 1) / 2;
  for (const row of [above, above + 1]) {
    if (row < 0 || row >= ROWS) continue;
    const shift = (row % 2) / 2;
    const middleOne = Math.round(x + 14 - shift);
    for (const column of [middleOne - 1, middleOne, middleOne + 1]) {
      if (column < 0 || column >= COLUMNS - (row % 2)) continue;
      const module = row * COLUMNS + column;
      if (bits[module] !== 1) continue;
      const place = placeOf(module);
      const dx = Math.abs(x - place.x);
      const dy = Math.abs(y - place.y);
      // How far out it is towards the nearest side of the hexagon.
      if (Math.max(dx, dx / 2 + dy * ROW_HEIGHT) < ink / 2) return true;
    }
  }
  return false;
};

/** Draw a symbol in the middle of an image, each pixel averaged over its area as a camera would. Returns where its corners are as well. */
export const draw = (
  matrix: BitMatrix,
  {
    module = 5,
    degrees = 0,
    push = [0, 0, 0, 0],
    wrap = 0,
    ink = 1,
    middle = 0.58,
    rings = [1, 1],
    dark = 0,
    light = 255
  }: DrawOptions = {}
): { image: GrayImage; corners: Quad } => {
  const side = Math.ceil(48 * module);
  const angle = (degrees * Math.PI) / 180;
  const put = ({ x, y }: Point, amount: number): Point => ({
    x:
      side / 2 +
      (x * Math.cos(angle) - y * Math.sin(angle)) * module * (1 + amount),
    y:
      side / 2 +
      (x * Math.sin(angle) + y * Math.cos(angle)) * module * (1 + amount)
  });
  const [a, b, c, d] = OUTLINE;
  const flat: Quad = [
    put(a, push[0]),
    put(b, push[1]),
    put(c, push[2]),
    put(d, push[3])
  ];
  const toSymbol = fitTransform(
    flat.map((source, i) => ({ source, target: OUTLINE[i] }))
  );
  if (toSymbol === null) throw new Error(`The corners are not a quadrilateral`);
  const radius = (15 * module) / wrap;
  /** From where a point seems to be on an upright cylinder to where it would be on a flat sheet. */
  const unrolled = (x: number): number =>
    wrap === 0 ? x : side / 2 + radius * Math.asin((x - side / 2) / radius);
  const rolled = ({ x, y }: Point): Point => ({
    x: wrap === 0 ? x : side / 2 + radius * Math.sin((x - side / 2) / radius),
    y
  });

  const data = new Uint8ClampedArray(side * side);
  const steps = 3;
  for (let i = 0; i < data.length; i++) {
    let sum = 0;
    for (let k = 0; k < steps * steps; k++) {
      const px = unrolled((i % side) + ((k % steps) + 0.5) / steps);
      const py = Math.trunc(i / side) + (Math.trunc(k / steps) + 0.5) / steps;
      const w = toSymbol.a13 * px + toSymbol.a23 * py + toSymbol.a33;
      const u = (toSymbol.a11 * px + toSymbol.a21 * py + toSymbol.a31) / w;
      const v = (toSymbol.a12 * px + toSymbol.a22 * py + toSymbol.a32) / w;
      sum += isDarkAt(matrix, u, v, ink, middle, rings) ? dark : light;
    }
    data[i] = sum / (steps * steps);
  }
  return {
    image: { data, width: side, height: side },
    corners: [
      rolled(flat[0]),
      rolled(flat[1]),
      rolled(flat[2]),
      rolled(flat[3])
    ]
  };
};
