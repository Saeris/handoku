/**
 * Which module holds which bit.
 *
 * With the finder patterns taken out and the regions pushed together, what is left is one grid. Codewords are laid over it along diagonals that climb to the right and fall to the left by turns, each in the shape the standard's drawings call a utah: a 3x3 square missing its top right module, its other eight numbered in reading order. A shape that hangs over the top or left edge carries on from the opposite one, a few modules along, so that the shapes interlock like a jigsaw.
 *
 * In some sizes the jigsaw does not close at the corners, and one codeword there takes a shape of its own.
 */

import type { SymbolSize } from "./sizes.js";

/** Modules as `[row, column]`, most significant bit first. */
type Shape = ReadonlyArray<readonly [row: number, column: number]>;

/** Relative to the module of the lowest bit, which is the one the diagonals run through. */
const UTAH: Shape = [
  [-2, -2],
  [-2, -1],
  [-1, -2],
  [-1, -1],
  [-1, 0],
  [0, -2],
  [0, -1],
  [0, 0]
];

/**
 * The corner shapes. Negative numbers count back from the far edge, so every one of these is partly at the bottom left and partly at the top right.
 *
 * They are ISO/IEC 16022 Annex F's four corner cases, with the conditions in terms of the grid's size.
 */
const CORNERS: ReadonlyArray<{
  /** The diagonal, as row plus column, that this shape goes in front of. */
  readonly diagonal: (rows: number) => number;
  readonly fits: (columns: number) => boolean;
  readonly shape: Shape;
}> = [
  {
    diagonal: (rows) => rows,
    fits: () => true,
    shape: [
      [-1, 0],
      [-1, 1],
      [-1, 2],
      [0, -2],
      [0, -1],
      [1, -1],
      [2, -1],
      [3, -1]
    ]
  },
  {
    diagonal: (rows) => rows - 2,
    fits: (columns) => columns % 4 !== 0,
    shape: [
      [-3, 0],
      [-2, 0],
      [-1, 0],
      [0, -4],
      [0, -3],
      [0, -2],
      [0, -1],
      [1, -1]
    ]
  },
  {
    diagonal: (rows) => rows - 2,
    fits: (columns) => columns % 8 === 4,
    shape: [
      [-3, 0],
      [-2, 0],
      [-1, 0],
      [0, -2],
      [0, -1],
      [1, -1],
      [2, -1],
      [3, -1]
    ]
  },
  {
    diagonal: (rows) => rows + 6,
    fits: (columns) => columns % 8 === 0,
    shape: [
      [-1, 0],
      [-1, -1],
      [0, -3],
      [0, -2],
      [0, -1],
      [1, -3],
      [1, -2],
      [1, -1]
    ]
  }
];

/** Lay codewords over a grid, returning the module of every bit as `row * columns + column`, eight to a codeword. */
const layOut = (rows: number, columns: number): number[] => {
  const modules: number[] = [];
  const taken = new Uint8Array(rows * columns);
  const take = (row: number, column: number): void => {
    const module = row * columns + column;
    taken[module] = 1;
    modules.push(module);
  };

  const placeUtah = (anchorRow: number, anchorColumn: number): void => {
    if (anchorRow < 0 || anchorRow >= rows) return;
    if (anchorColumn < 0 || anchorColumn >= columns) return;
    if (taken[anchorRow * columns + anchorColumn] === 1) return;

    for (const [down, across] of UTAH) {
      let row = anchorRow + down;
      let column = anchorColumn + across;
      if (row < 0) {
        row += rows;
        column += 4 - ((rows + 4) % 8);
      }
      if (column < 0) {
        column += columns;
        row += 4 - ((columns + 4) % 8);
      }
      // Coming back in on the right can put it below the bottom, though only in the extended rectangles.
      take(row % rows, column);
    }
  };

  // Every fourth diagonal holds anchors, and row plus column is the same all along one.
  for (let diagonal = 4; diagonal < rows + columns; diagonal += 4) {
    if (diagonal % 8 === 4) {
      for (const corner of CORNERS) {
        if (corner.diagonal(rows) !== diagonal || !corner.fits(columns)) {
          continue;
        }
        for (const [row, column] of corner.shape) {
          take(
            row < 0 ? row + rows : row,
            column < 0 ? column + columns : column
          );
        }
      }
      for (let row = diagonal; row >= 0; row -= 2) {
        placeUtah(row, diagonal - row);
      }
    } else {
      for (let row = 1; row < diagonal; row += 2) {
        placeUtah(row, diagonal - row);
      }
    }
  }
  return modules;
};

/** Where a row or column of the grid is in the symbol. Every region it is past adds the two finder edges between them, and the first region has one before it. */
const withFinders = (at: number, regionLength: number): number =>
  at + 1 + 2 * Math.floor(at / regionLength);

const PLACEMENTS = new Map<SymbolSize, Int32Array>();

/** The module of every bit of a symbol, as an index into its whole matrix, finder patterns included. Eight to a codeword, most significant first. */
export const placement = (size: SymbolSize): Int32Array => {
  const known = PLACEMENTS.get(size);
  if (known !== undefined) return known;

  const { rows, columns, regionsDown, regionsAcross } = size;
  const gridRows = rows - 2 * regionsDown;
  const gridColumns = columns - 2 * regionsAcross;

  const modules = Int32Array.from(layOut(gridRows, gridColumns), (module) => {
    const row = Math.floor(module / gridColumns);
    const column = module % gridColumns;
    return (
      withFinders(row, gridRows / regionsDown) * columns +
      withFinders(column, gridColumns / regionsAcross)
    );
  });
  PLACEMENTS.set(size, modules);
  return modules;
};
