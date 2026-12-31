/**
 * Where everything is in a MaxiCode symbol.
 *
 * There is one size: 33 rows of hexagons, 30 in the even rows and 29 in the odd ones, which are half a module to the right so that the hexagons fit together. In the middle are three dark rings, round those six groups of three modules that say which way up it is, and the rest is data.
 *
 * Modules are numbered along the rows with 30 to a row, so the last number of an odd row stands for nothing. The order the data is in was taken from the tables in two encoders and a reader, which agree on it. All but its first nine codewords go by rule, so only those are written out.
 */

import type { Point } from "../types.js";

export const ROWS = 33;
export const COLUMNS = 30;
/** Bits to a codeword. */
export const CODEWORD_BITS = 6;

/** The modules of a codeword that is two across and three down, from the number of the one at its top left. */
const block = (at: number): number[] => [
  at + 1,
  at,
  at + 31,
  at + 30,
  at + 61,
  at + 60
];

/** The first nine codewords, which are fitted in round the groups that say which way up it is. */
const SCATTERED = [
  [469, 529, 286, 316, 347, 346],
  [673, 672, 703, 702, 647, 676],
  [283, 282, 313, 312, 370, 610],
  [618, 379, 378, 409, 408, 439],
  [705, 704, 559, 589, 588, 619],
  [458, 518, 640, 701, 675, 674],
  [285, 284, 315, 314, 310, 340],
  [531, 289, 288, 319, 349, 348],
  [456, 486, 517, 516, 471, 470]
];
/** Where the other eleven of the primary message are, which are whole blocks near the rings. */
const PRIMARY = [368, 548, 648, 638, 278, 380, 560, 546, 366, 290, 650];

/** The blocks of the secondary message: back and forth over the symbol from the top, three rows at a time, leaving out the middle. */
const secondary = (): number[] => {
  const found: number[] = [];
  for (let row = 0; row < ROWS; row += 3) {
    // Blocks from here to column 22 belong to the middle.
    const middle = row < 9 || row > 21 ? 22 : row === 9 || row === 21 ? 8 : 6;
    const line: number[] = [];
    for (let column = 0; column < COLUMNS - 2; column += 2) {
      if (column < middle || column >= 22) line.push(row * COLUMNS + column);
    }
    found.push(...(row % 2 === 0 ? line : line.toReversed()));
  }
  return found;
};

/** The modules of the last two columns, three to a pair of rows. The first pair starts at the second row, because the two modules above it are dark in every symbol. */
const rightEdge = (): number[] =>
  Array.from({ length: 16 }, (_, i) =>
    [58, 89, 88].map((at) => at + 60 * i)
  ).flat();

/** The module of every bit of data, codeword by codeword with the highest bit first. */
export const DATA_MODULES = Uint16Array.from([
  ...SCATTERED.flat(),
  ...[...PRIMARY, ...secondary()].flatMap(block),
  ...rightEdge()
]);

/** Modules that say which way up a symbol is, and two in a corner, which are the same in every symbol: 1 for dark. */
export const MARKS: ReadonlyArray<readonly [module: number, colour: number]> = [
  ...[28, 29, 280, 281, 311, 457, 488, 500, 530, 670, 677, 700, 707].map(
    (module) => [module, 1] as const
  ),
  ...[287, 317, 318, 487, 501, 671, 706].map((module) => [module, 0] as const)
];

/** Distance from one row to the next, in modules across. */
const ROW_HEIGHT = Math.sqrt(3) / 2;
/** The module that the rings are centred on, by its row and column. */
const MIDDLE_ROW = 16;
const MIDDLE_COLUMN = 14;

/** Where the middle of a module is from the middle of the rings, in modules across. */
export const placeOf = (module: number): Point => {
  const row = Math.trunc(module / COLUMNS);
  return {
    x: (module % COLUMNS) + (row % 2) / 2 - MIDDLE_COLUMN,
    y: (row - MIDDLE_ROW) * ROW_HEIGHT
  };
};

/** The corners of the symbol from its top left, clockwise, in the same measure. */
export const OUTLINE: readonly [Point, Point, Point, Point] = [
  { x: -14.5, y: -16.5 * ROW_HEIGHT },
  { x: 15.5, y: -16.5 * ROW_HEIGHT },
  { x: 15.5, y: 16.5 * ROW_HEIGHT },
  { x: -14.5, y: 16.5 * ROW_HEIGHT }
];

/** Where the rings end, in modules across. */
export const OUTER_RADIUS = 4.42;
/** Dark rings and light ones between them. They are equally wide, whatever the light middle leaves of the radius, which is not the same with every encoder. */
export const RINGS = 5;
