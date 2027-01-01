import bwipjs from "bwip-js/node";
import { encodeHanXin } from "etiket/2d";
import {
  INFO_BITS,
  LEVELS,
  VERSIONS,
  blocksOf,
  infoModules,
  infoOf,
  isMasked,
  planOf
} from "../../hanxin/layout.js";
import type { BitMatrix } from "../../types.js";
import { toBitMatrix } from "./data-matrix.js";

/** Runs bwip-js's encoder alone. Taken from the default export for the reason given in `data-matrix.ts`. */
// oxlint-disable-next-line import/no-named-as-default-member -- the named export is the wrong one, as above
const { raw } = bwipjs;

/** Which symbol to draw. The level and the mask count from 0. */
export interface Kind {
  readonly version: number;
  readonly level: number;
  readonly mask: number;
}

/** One symbol of every version, with the levels and masks in turn. */
export const EVERY: readonly Kind[] = Array.from(
  { length: VERSIONS },
  (_, i) => ({ version: i + 1, level: i % 4, mask: (i >> 2) % 4 })
);

export const nameOf = ({ version, level, mask }: Kind): string =>
  `${version}-${LEVELS[level]} with mask ${mask}`;

/** Encode with bwip-js, stopping before it draws anything. Throws if the text does not fit. */
export const encodeWithBwip = (
  text: string,
  { version, level, mask }: Kind,
  more: Readonly<Record<string, boolean>> = {}
): BitMatrix => {
  const options: Readonly<Record<string, boolean | number | string>> = {
    version: String(version),
    eclevel: LEVELS[level],
    mask: mask + 1,
    ...more
  };
  const [symbol] = raw(`hanxin`, text, options);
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
  { version, level, mask }: Kind
): BitMatrix =>
  toBitMatrix(
    encodeHanXin(text, {
      version,
      ecLevel: (level + 1) as 1 | 2 | 3 | 4,
      mask: (mask + 1) as 1 | 2 | 3 | 4
    })
  );

/** The bits of some bytes, highest first. */
export const bitsOf = (bytes: readonly number[]): Uint8Array =>
  Uint8Array.from(
    bytes.flatMap((byte) =>
      Array.from({ length: 8 }, (_, bit) => (byte >> (7 - bit)) & 1)
    )
  );

/** The same symbol with one of the places that say what it is, or both, saying something else. */
export const withInfo = (
  matrix: BitMatrix,
  { version, level, mask }: Kind,
  which: readonly number[] = [0, 1]
): BitMatrix => {
  const bits = matrix.bits.slice();
  const said = infoOf(version, level, mask);
  for (const [i, pair] of infoModules(version).entries()) {
    for (const place of which) {
      bits[pair[place]] = (said >> (INFO_BITS - 1 - i)) & 1;
    }
  }
  return { ...matrix, bits };
};

/** The same symbol with the data of one mask under another. */
export const withMask = (
  matrix: BitMatrix,
  { version, mask }: Kind,
  other: number
): BitMatrix => {
  const { data, size } = planOf(version);
  const bits = matrix.bits.slice();
  for (const place of data) {
    const [x, y] = [place % size, Math.trunc(place / size)];
    bits[place] ^= Number(isMasked(mask, x, y) !== isMasked(other, x, y));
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

/** The modules of each codeword of each block, highest bit first. */
export const blocksOfModules = ({ version, level }: Kind): number[][][] => {
  const { data: modules } = planOf(version);
  let next = 0;
  return blocksOf(version, level).map(({ data, checks }) =>
    Array.from({ length: data + checks }, () => {
      next += 8;
      return Array.from(modules.subarray(next - 8, next));
    })
  );
};

/** The same symbol with random modules wherever there is data. */
export const scrambleData = (
  matrix: BitMatrix,
  { version }: Kind,
  random: () => number
): BitMatrix => {
  const bits = matrix.bits.slice();
  for (const place of planOf(version).data) {
    bits[place] = random() < 0.5 ? 1 : 0;
  }
  return { ...matrix, bits };
};

/** A quarter turn. */
export const quarter = ({ bits, width }: BitMatrix): BitMatrix => ({
  width,
  height: width,
  bits: bits.map((_, i) => {
    const x = i % width;
    const y = Math.trunc(i / width);
    return bits[(width - 1 - x) * width + y];
  })
});

export const mirrored = ({ bits, width }: BitMatrix): BitMatrix => ({
  width,
  height: width,
  bits: bits.map((_, i) => bits[i - (i % width) + width - 1 - (i % width)])
});

export const rowsOf = ({ bits, width, height }: BitMatrix): boolean[][] =>
  Array.from({ length: height }, (_, y) =>
    Array.from({ length: width }, (__, x) => bits[y * width + x] === 1)
  );
