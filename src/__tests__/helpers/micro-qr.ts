import bwipjs from "bwip-js/node";
import { encodeMicroQR } from "etiket/qr";
import {
  FORMATS,
  FORMAT_BITS,
  FORMAT_MODULES,
  QR_MASKS,
  dataModules,
  formatOf,
  sequenceOf,
  type MicroQrLevel,
  type Shape
} from "../../microqr/layout.js";
import { shouldFlip } from "../../qr/mask.js";
import { encode as encodeBlock } from "../../qr/reed-solomon.js";
import type { BitMatrix } from "../../types.js";
import { toBitMatrix } from "./data-matrix.js";

/** Runs bwip-js's encoder alone. Taken from the default export for the reason given in `data-matrix.ts`. */
// oxlint-disable-next-line import/no-named-as-default-member -- the named export is the wrong one, as above
const { raw } = bwipjs;

export type Name = `M1` | `M2-${`L` | `M`}` | `M3-${`L` | `M`}` | `M4-${MicroQrLevel}`;

/** Every combination of version and error correction, in the order the format field counts them. */
export const NAMES: readonly Name[] = [
  `M1`,
  `M2-L`,
  `M2-M`,
  `M3-L`,
  `M3-M`,
  `M4-L`,
  `M4-M`,
  `M4-Q`
];

export const shapeOf = (name: Name): Shape =>
  formatOf(NAMES.indexOf(name) * 4).shape;

/** Encode with bwip-js, stopping before it draws anything. Throws if the text does not fit. */
export const encodeWithBwip = (
  text: string,
  name: Name,
  mask = 0
): BitMatrix => {
  const { version, level } = shapeOf(name);
  // Without the last of these it raises the level when there is room, and it counts the masks from 1.
  const options: Readonly<Record<string, boolean | number | string>> = {
    version,
    mask: mask + 1,
    ...(level === undefined ? {} : { eclevel: level, fixedeclevel: true })
  };
  const [symbol] = raw(`microqrcode`, text, options);
  if (!(`pixs` in symbol)) throw new Error(`Not a matrix symbol`);
  return {
    bits: Uint8Array.from(symbol.pixs),
    width: symbol.pixx,
    height: symbol.pixy
  };
};

/** Encode with etiket. Throws if the text does not fit. */
export const encodeWithEtiket = (
  text: string,
  name: Name,
  mask = 0
): BitMatrix => {
  const { number, level } = shapeOf(name);
  return toBitMatrix(
    encodeMicroQR(text, {
      version: number as 1 | 2 | 3 | 4,
      ...(level === undefined ? {} : { ecLevel: level }),
      mask: mask as 0 | 1 | 2 | 3
    })
  );
};

/** The same symbol with another format, by its number among the 32. */
export const withFormat = (matrix: BitMatrix, index: number): BitMatrix => {
  if (index < 0 || index >= FORMATS) throw new Error(`No such format`);
  const bits = matrix.bits.slice();
  for (const [i, [x, y]] of FORMAT_MODULES.entries()) {
    bits[y * matrix.width + x] =
      (sequenceOf(index) >> (FORMAT_BITS - 1 - i)) & 1;
  }
  return { ...matrix, bits };
};

/** Turn over the modules at these places. */
export const flipAt = (
  matrix: BitMatrix,
  places: readonly (readonly [x: number, y: number])[]
): BitMatrix => {
  const bits = matrix.bits.slice();
  for (const [x, y] of places) bits[y * matrix.width + x] ^= 1;
  return { ...matrix, bits };
};

/** The modules of each codeword, in the order they are read. */
export const codewordModules = ({
  number,
  size,
  data,
  checks
}: Shape): number[][] => {
  const modules = Array.from(dataModules(size));
  return Array.from({ length: data + checks }, (_, word) =>
    // In M1 and M3, the last codeword of data is half of one.
    modules.splice(0, number % 2 === 1 && word === data - 1 ? 4 : 8)
  );
};

/** The symbol with these codewords in place of its own, under the mask of format 0 of its shape. A half codeword is given by the high half of a whole one. */
export const withCodewords = (
  name: Name,
  words: readonly number[]
): BitMatrix => {
  const shape = shapeOf(name);
  const matrix = withFormat(
    encodeWithBwip(`1`, name),
    NAMES.indexOf(name) * 4
  );
  const bits = matrix.bits.slice();
  for (const [word, modules] of codewordModules(shape).entries()) {
    for (const [bit, module] of modules.entries()) {
      const x = module % shape.size;
      const y = Math.trunc(module / shape.size);
      const isSet = ((words[word] >> (7 - bit)) & 1) === 1;
      bits[module] = isSet === shouldFlip(QR_MASKS[0], x, y) ? 0 : 1;
    }
  }
  return { ...matrix, bits };
};

/** Numbers as bits, each followed by how many it takes. */
export const bitsOf = (
  ...codes: readonly (readonly [value: number, width: number])[]
): string =>
  codes
    .map(([value, width]) => value.toString(2).padStart(width, `0`))
    .join(``);

/** A symbol holding exactly these data bits and zeros after them, for what no encoder would choose to write. */
export const symbolOf = (name: Name, bits: string): BitMatrix => {
  const { data, checks } = shapeOf(name);
  const words = Array.from({ length: data }, (_, i) =>
    Number.parseInt(bits.slice(i * 8, (i + 1) * 8).padEnd(8, `0`), 2)
  );
  return withCodewords(name, encodeBlock(words, checks));
};

/** The symbol as it is with its data at random, which leaves the decoder nothing to stop it but the check codewords. */
export const scrambleData = (
  matrix: BitMatrix,
  random: () => number
): BitMatrix => {
  const bits = matrix.bits.slice();
  for (const module of dataModules(matrix.width)) {
    bits[module] = random() < 0.5 ? 0 : 1;
  }
  return { ...matrix, bits };
};
