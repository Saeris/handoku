import bwipjs from "bwip-js/node";
import { encodeRMQR } from "etiket/qr";
import {
  FIELD_MODULES,
  FORMATS,
  farFieldModules,
  formatOf,
  sequenceOf,
  type Field,
  type Format
} from "../../rmqr/layout.js";
import type { BitMatrix, RmqrVersion } from "../../types.js";
import { toBitMatrix } from "./data-matrix.js";

/** Runs bwip-js's encoder alone. Taken from the default export for the reason given in `data-matrix.ts`. */
// oxlint-disable-next-line import/no-named-as-default-member -- the named export is the wrong one, as above
const { raw } = bwipjs;

/** Every combination of size and error correction, in the order the format fields count them. */
export const EVERY: readonly Format[] = Array.from(
  { length: FORMATS },
  (_, i) => formatOf(i)
);

export const nameOf = ({ size, level }: Format): string =>
  `${size.version}-${level}`;

export const formatNamed = (version: RmqrVersion, level: `M` | `H`): Format => {
  const found = EVERY.find(
    (format) => format.size.version === version && format.level === level
  );
  if (found === undefined) throw new Error(`No such format`);
  return found;
};

/** Encode with bwip-js, stopping before it draws anything. Throws if the text does not fit. */
export const encodeWithBwip = (
  text: string,
  { size, level }: Format,
  more: Readonly<Record<string, boolean>> = {}
): BitMatrix => {
  // Without the last of these it raises the level when there is room.
  const options: Readonly<Record<string, boolean | number | string>> = {
    version: size.version,
    eclevel: level,
    fixedeclevel: true,
    ...more
  };
  const [symbol] = raw(`rectangularmicroqrcode`, text, options);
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
  { index, level }: Format,
  eci?: number
): BitMatrix =>
  toBitMatrix(
    encodeRMQR(text, {
      version: index % (FORMATS / 2),
      ecLevel: level,
      ...(eci === undefined ? {} : { eci })
    })
  );

/** The same symbol with one of its format fields, or both, saying something else. */
export const withFormat = (
  matrix: BitMatrix,
  index: number,
  fields: readonly Field[] = [0, 1]
): BitMatrix => {
  const { width: columns, height: rows } = matrix;
  const bits = matrix.bits.slice();
  for (const field of fields) {
    const places =
      field === 0 ? FIELD_MODULES : farFieldModules({ rows, columns });
    for (const [bit, [x, y]] of places.entries()) {
      bits[y * columns + x] = (sequenceOf(index, field) >> bit) & 1;
    }
  }
  return { ...matrix, bits };
};

/** Turn over the modules at these places. */
export const flipAt = (
  matrix: BitMatrix,
  places: Iterable<number>
): BitMatrix => {
  const bits = matrix.bits.slice();
  for (const place of places) bits[place] ^= 1;
  return { ...matrix, bits };
};
