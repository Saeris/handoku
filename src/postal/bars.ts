/**
 * The bars of a postal barcode, as letters.
 *
 * Every bar crosses a strip in the middle of the symbol, and all that it says is whether it goes on above that strip and whether it goes on below it. That makes four kinds, and a symbol is written here as a string of them, from left to right: `F` for one that does both, `A` for one that goes up, `D` for one that goes down and `T` for one that does neither. The letters are those of the specification of the Intelligent Mail barcode: full, ascender, descender and tracker.
 */

/** The same symbol turned upside down: the last bar comes first, and what went up goes down. Anything that is no bar stays as it is. */
export const turnOver = (bars: string): string =>
  Array.from(bars, (bar) => (bar === `A` ? `D` : bar === `D` ? `A` : bar))
    .toReversed()
    .join(``);

/** Which of some bars go up, as a number with a bit for each and the first bar highest. */
export const ascendersOf = (bars: string): number =>
  Array.from(bars).reduce(
    (bits, bar) => bits * 2 + (bar === `A` || bar === `F` ? 1 : 0),
    0
  );

/** Which of them go down, likewise. */
export const descendersOf = (bars: string): number =>
  Array.from(bars).reduce(
    (bits, bar) => bits * 2 + (bar === `D` || bar === `F` ? 1 : 0),
    0
  );

/** Cut bars into groups of one length, which has to divide how many there are. */
export const groupsOf = (bars: string, length: number): string[] =>
  Array.from({ length: bars.length / length }, (_, i) =>
    bars.slice(i * length, (i + 1) * length)
  );

/** The numbers below 2 to the power of `length` that have so many bits set, in order. */
export const withBitsSet = (length: number, count: number): number[] =>
  Array.from({ length: 2 ** length }, (_, bits) => bits).filter((bits) => {
    let left = count;
    for (let rest = bits; rest > 0; rest >>= 1) left -= rest & 1;
    return left === 0;
  });
