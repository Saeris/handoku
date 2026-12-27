import bwipjs from "bwip-js/node";
import { encodeAztec } from "etiket/aztec";
import { RING, shapeOf, type AztecShape } from "../../aztec/layout.js";
import type { BitMatrix } from "../../types.js";
import { toBitMatrix } from "./data-matrix.js";

/** Runs bwip-js's encoder alone. Taken from the default export for the reason given in `data-matrix.ts`. */
// oxlint-disable-next-line import/no-named-as-default-member -- the named export is the wrong one, as above
const { raw } = bwipjs;

/** Every size there is: four compact and thirty-two full-range. */
export const EVERY_SHAPE: readonly (readonly [string, AztecShape])[] = (
  [`compact`, `full`] as const
).flatMap((kind) =>
  Array.from({ length: 32 }, (_, i) => shapeOf(kind, i + 1))
    .filter((shape) => shape !== null)
    .map((shape) => [`${kind} ${shape.layers}-layer`, shape] as const)
);

/** Encode with bwip-js, stopping before it draws anything. Bytes above 127 are written as they are if `binarytext` is set and as UTF-8 otherwise. */
export const encodeWithBwip = (
  text: string,
  options: Readonly<Record<string, boolean | number | string>> = {}
): BitMatrix => {
  const [symbol] = raw(`azteccode`, text, options);
  if (!(`pixs` in symbol)) throw new Error(`Not a matrix symbol`);
  return {
    bits: Uint8Array.from(symbol.pixs),
    width: symbol.pixx,
    height: symbol.pixy
  };
};

/** Encode with etiket. */
export const encodeWithEtiket = (
  ...args: Parameters<typeof encodeAztec>
): BitMatrix => toBitMatrix(encodeAztec(...args));

/** Numbers as bits, each followed by how many it takes. */
export const bitsOf = (
  ...codes: readonly (readonly [value: number, width: number])[]
): string =>
  codes
    .map(([value, width]) => value.toString(2).padStart(width, `0`))
    .join(``);

/**
 * A symbol holding exactly these data bits.
 *
 * For what no encoder would choose to write. The stuffing, the error correction and the placement are still bwip-js's, so this shares nothing with the decoder it checks.
 */
export const symbolOf = (bits: string): BitMatrix =>
  encodeWithBwip(bits, { raw: true, format: `compact` });

/** The symbol as it is with everything outside of its mode message at random, which leaves the decoder nothing to stop it but the data itself. */
export const scrambleData = (
  matrix: BitMatrix,
  { kind, size }: Pick<AztecShape, "kind" | "size">,
  random: () => number
): BitMatrix => {
  const middle = (size - 1) / 2;
  return {
    ...matrix,
    bits: matrix.bits.map((bit, i) => {
      const x = Math.abs((i % size) - middle);
      const y = Math.abs(Math.trunc(i / size) - middle);
      if (Math.max(x, y) <= RING[kind]) return bit;
      return random() < 0.5 ? 0 : 1;
    })
  };
};
