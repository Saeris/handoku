/**
 * Whether the blocks of a symbol say that they were damaged by the same thing.
 *
 * Larger symbols are dealt out to several blocks, each with its own error correction, and nothing in the symbol says that the blocks belong together. When one label is stuck over part of another of the same size, or a screen changes its code while the picture is taken, some blocks are repaired to what the one says and some to what the other says. Every block is then sound and the text is on neither.
 *
 * What was repaired shows it, because damage knows nothing of codewords. Whatever spoils a module, a scratch or a glint, a sticker or a grid that is laid badly, is as likely to spoil the module beside it if that belongs to the same codeword as if it belongs to another block. With two labels it is not. A block that went to the one label has wrong what shows of the other, and right beside that the blocks that went to the other label have nothing wrong, and neither do those that say the same on both.
 */

import type { Block, Plan } from "./patches.js";

/** Where the modules of a symbol are as well as its codewords. */
export interface Layout extends Plan {
  /** The module that each bit is in, codeword by codeword, with the highest bit of each first. */
  readonly moduleOf: ArrayLike<number>;
}

/** A way from one module to another, and its reverse, as columns and rows. */
type Way = readonly [across: number, down: number];

/** To the modules round about, which show the most. */
const ROUND_ABOUT: readonly Way[] = [
  [1, 0],
  [-1, 1],
  [0, 1],
  [1, 1]
];
/** To those above and below. */
const UP_AND_DOWN: readonly Way[] = [
  [0, 1],
  [0, 2],
  [0, 3]
];

/**
 * The most evidence of two labels, in bits, that a symbol is still believed with.
 *
 * It takes more than that both round about and up and down. Codewords of QR stand in columns, two modules wide, all the way down the symbol, and a strip down it can happen to fit those. That makes no difference between modules above and below each other. Bands across the symbol do there, and make none round about, because codewords do not start in the same rows.
 *
 * If every module were damaged by itself, 10 bits would come up by chance once in some thousands. Damage comes in patches, and then both do in one to five of a thousand symbols that are damaged badly.
 *
 * After a guess at what lies over the symbol, 6 bits round about are too many by themselves. The guess has been chosen out of hundreds because the blocks came out sound with it, so that they are sound says less.
 */
const MOST = { roundAbout: 10, upAndDown: 5, afterGuess: 6 } as const;

/** Which modules were read wrongly, going by what the blocks were repaired to. */
export const wrongModules = (
  read: readonly Block[],
  repaired: readonly Block[],
  { codewordOf, placeOf, moduleOf }: Layout
): Uint8Array => {
  const isWrong = new Uint8Array(codewordOf.length);
  const width = moduleOf.length / placeOf.length;
  for (const [codeword, [block, position]] of placeOf.entries()) {
    const changed = read[block][position] ^ repaired[block][position];
    if (changed === 0) continue;
    for (let bit = 0; bit < width; bit++) {
      isWrong[moduleOf[codeword * width + bit]] =
        (changed >> (width - 1 - bit)) & 1;
    }
  }
  return isWrong;
};

/**
 * How much says that two labels are mixed up in a symbol, in bits.
 *
 * Of the modules that some ways lead to from a wrong one, it compares how many are wrong in the same codeword and how many in other blocks. That is done for each way by itself, since a scratch may run along one of them, and put together as in the test of Mantel and Haenszel: by how much fewer are wrong in other blocks than would be if it made no difference, against how much that varies by chance.
 */
const evidenceOfTwo = (
  isWrong: Uint8Array,
  { columns, codewordOf, placeOf }: Layout,
  ways: readonly Way[]
): number => {
  let missing = 0;
  let variance = 0;
  for (const [across, down] of ways) {
    let [own, ownWrong, others, othersWrong] = [0, 0, 0, 0];
    for (let module = 0; module < isWrong.length; module++) {
      if (isWrong[module] === 0) continue;
      const codeword = codewordOf[module];
      for (const sign of [1, -1]) {
        const x = (module % columns) + sign * across;
        if (x < 0 || x >= columns) continue;
        const beside = module + sign * (down * columns + across);
        const other = codewordOf[beside] ?? -1;
        if (other < 0) continue;
        if (other === codeword) {
          own++;
          ownWrong += isWrong[beside];
        } else if (placeOf[other][0] !== placeOf[codeword][0]) {
          others++;
          othersWrong += isWrong[beside];
        }
      }
    }
    const all = own + others;
    if (own === 0 || others === 0) continue;
    const wrong = ownWrong + othersWrong;
    missing += (others * wrong) / all - othersWrong;
    variance +=
      (own * others * wrong * (all - wrong)) / (all * all * (all - 1));
  }
  return missing <= 0 || variance === 0
    ? 0
    : missing ** 2 / variance / (2 * Math.LN2);
};

/**
 * Whether all blocks of a symbol were repaired to the same label, going by what was wrong in each.
 *
 * `read` has the blocks as they were read, all in one reading, and `repaired` as they were after that. `isGuessed` tells whether that took a guess at which codewords to do without. A symbol with little wrong is always believed, because so few modules cannot show enough. So is one with mistakes in a single block: with two labels, whatever belongs to the one is wrong in the blocks that went to the other, and the other way round.
 */
export const agree = (
  read: readonly Block[],
  repaired: readonly Block[],
  layout: Layout,
  isGuessed = false
): boolean => {
  const damaged = read.filter((block, i) =>
    block.some((value, at) => value !== repaired[i][at])
  );
  if (damaged.length < 2) return true;
  const isWrong = wrongModules(read, repaired, layout);
  const roundAbout = evidenceOfTwo(isWrong, layout, ROUND_ABOUT);
  if (isGuessed) return roundAbout <= MOST.afterGuess;
  return (
    roundAbout <= MOST.roundAbout ||
    evidenceOfTwo(isWrong, layout, UP_AND_DOWN) <= MOST.upAndDown
  );
};
