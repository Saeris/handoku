/**
 * The sizes there are of MicroPDF417, and the patterns that say which one a symbol is.
 *
 * A symbol has one to four columns of codewords, and for each of those a few numbers of rows. How many of its codewords are for error correction follows from the size and is written nowhere else. Every row starts and ends with a row address pattern of ten modules, and with three or four columns there is one in the middle as well. There are 52 to go round for the two sides and another 52 for the middle. From one row to the next they count up by one, and where they start is different for each size.
 *
 * The figures are those of the encoders bwip-js, etiket and Zint, which agree.
 */

import { CLUSTERS, MODULES } from "../pdf417/patterns.js";

/** A size of symbol. */
export interface Size {
  /** Codewords to a row, from 1 to 4. */
  readonly columns: number;
  readonly rows: number;
  /** How many of its codewords, the last ones, are there to check the others. */
  readonly checks: number;
  /** Which row address pattern its first row has at the left, in the middle and at the right, from 0. The middle is -1 if there is none. */
  readonly first: Readonly<Record<Role, number>>;
}

/** Where in a row an address pattern is. */
export type Role = "left" | "middle" | "right";

const size = (
  columns: number,
  rows: number,
  checks: number,
  left: number,
  middle: number,
  right: number
): Size => ({
  columns,
  rows,
  checks,
  // They are counted from 1 where they are written down.
  first: { left: left - 1, middle: middle - 1, right: right - 1 }
});

/** With three columns or four, most sizes have the same patterns. */
const wide = (columns: number): Size[] => [
  size(columns, 6, 12, 1, 1, 1),
  size(columns, 8, 14, 7, 7, 7),
  size(columns, 10, 16, 15, 15, 15),
  size(columns, 12, 18, 25, 25, 25),
  size(columns, 15, 21, 37, 37, 37),
  size(columns, 20, 26, 1, 17, 33),
  size(columns, 26, 32, 1, 9, 17),
  size(columns, 32, 38, 21, 29, 37),
  size(columns, 38, 44, 15, 31, 47),
  size(columns, 44, 50, 1, 25, 49)
];

/** All of them. */
export const SIZES: readonly Size[] = [
  size(1, 11, 7, 1, 0, 9),
  size(1, 14, 7, 8, 0, 8),
  size(1, 17, 7, 36, 0, 36),
  size(1, 20, 8, 19, 0, 19),
  size(1, 24, 8, 9, 0, 17),
  size(1, 28, 8, 25, 0, 33),
  size(2, 8, 8, 1, 0, 1),
  size(2, 11, 9, 1, 0, 9),
  size(2, 14, 9, 8, 0, 8),
  size(2, 17, 10, 36, 0, 36),
  size(2, 20, 11, 19, 0, 19),
  size(2, 23, 13, 9, 0, 17),
  size(2, 26, 15, 27, 0, 35),
  ...wide(3),
  size(4, 4, 8, 47, 19, 43),
  ...wide(4)
];

/** How many address patterns there are for the sides, and as many for the middle. */
export const ADDRESSES = 52;
/** Modules to one of them. */
export const ADDRESS_MODULES = 10;
/** Bars and spaces to one, beginning with a bar. */
export const ADDRESS_ELEMENTS = 6;

/** The patterns for the sides and those for the middle, by the modules of each as two digits of base 32, the first module highest. From one to the next, a single edge moves by one module. */
const TABLES = {
  side: `p2t2tipirirqpqtqsququasaoaoqoisiuiumuksktkt4t6tetct8p8pcpep6pmtmsmomokpkrkr4r6rercr8q8qoqsquqeqcq4q6q2r2`,
  middle: `meiejeheh6hmgmgigqhqhih2j2jijqnqninmjmjkj4j6i6i2m2n2n6n4ncjchch8j8n8m8mcm4m6k6kekckskololgkgmgigioismsmu`
} as const;

/** The modules of an address pattern, 1 for a dark one. */
const modulesOf = (table: string, address: number): readonly number[] => {
  const bits = Number.parseInt(table.slice(2 * address, 2 * address + 2), 32);
  return Array.from(
    { length: ADDRESS_MODULES },
    (_, i) => (bits >> (ADDRESS_MODULES - 1 - i)) & 1
  );
};

const tableOf = (table: string): ReadonlyArray<readonly number[]> =>
  Array.from({ length: ADDRESSES }, (_, address) => modulesOf(table, address));

/** The modules of every address pattern, those of the sides and those of the middle. */
export const ADDRESS_PATTERNS = {
  side: /* @__PURE__ */ tableOf(TABLES.side),
  middle: /* @__PURE__ */ tableOf(TABLES.middle)
} as const;

/** The modules of the address pattern that a row has in one of the places for them. */
export const addressIn = (
  { first }: Size,
  role: Role,
  row: number
): readonly number[] =>
  ADDRESS_PATTERNS[role === `middle` ? `middle` : `side`][
    (first[role] + row) % ADDRESSES
  ];

/** Which of the three sets of patterns the codewords of a row are from. */
export const clusterOf = ({ first }: Size, row: number): number =>
  (first.left + row) % CLUSTERS;

/** Where the parts of a row start, in modules from the edge of the symbol. */
export interface Parts {
  /** Every one of them, and the end of the last but the bar that a row ends with. */
  readonly starts: readonly number[];
  /** Which of those are codewords, in their order. */
  readonly codewords: readonly number[];
  /** Where the address patterns are, for those there are. */
  readonly addresses: ReadonlyArray<readonly [role: Role, start: number]>;
  /** Modules to a whole row. */
  readonly width: number;
}

export const partsOf = (columns: number): Parts => {
  // With three columns the pattern in the middle comes after the first, and with four after the second.
  const before = columns > 2 ? columns - 2 : columns;
  const starts = [0];
  const codewords: number[] = [];
  const addresses: Array<readonly [Role, number]> = [];
  const addAddress = (role: Role): void => {
    const start = starts.at(-1) ?? 0;
    addresses.push([role, start]);
    starts.push(start + ADDRESS_MODULES);
  };
  addAddress(`left`);
  for (let column = 0; column < columns; column++) {
    if (column === before) addAddress(`middle`);
    codewords.push(starts.length - 1);
    starts.push((starts.at(-1) ?? 0) + MODULES);
  }
  addAddress(`right`);
  return { starts, codewords, addresses, width: (starts.at(-1) ?? 0) + 1 };
};

/** The size with so many codewords in so many columns, or `undefined` if there is none. */
export const sizeOf = (codewords: number, columns: number): Size | undefined =>
  SIZES.find(
    (one) => one.columns === columns && one.columns * one.rows === codewords
  );
