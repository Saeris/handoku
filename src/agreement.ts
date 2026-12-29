/**
 * Whether the blocks of a symbol say that they were damaged by the same thing.
 *
 * Larger symbols are dealt out to several blocks, each with its own error correction, and nothing in the symbol says that the blocks belong together. When one label is stuck over part of another of the same size, or a screen changes its code while the picture is taken, some blocks are repaired to what the one says and some to what the other says. Every block is then sound and the text is on neither.
 *
 * What was repaired shows it. The codewords of the blocks lie between each other in print, so a scratch, a glint or a sticker makes mistakes in all of them alike. With two labels, the blocks that went to the first have their mistakes where the second one shows, and the others have theirs only where the first one does.
 */

import type { Block, Plan } from "./patches.js";

/** How many codewords of the same block to go by for how much is wrong round about, and how many of the other to compare with that. */
const NEAREST = { own: 4, other: 2 } as const;
/** How often a codeword is wrong where the other label shows, next to the edge of one or by a mistake of its own. */
const STRAY = 0.2;
/** Evidence of two labels, in bits, over which a symbol is not believed, if there is one pair of blocks to look at. That is 64 to one. With more pairs there is more to be found by chance, and it takes as many times the evidence. */
const MOST_EVIDENCE = 6;
/** The least number of mistakes that two blocks have between them if they went to different labels, as a share of the least number of codewords that two versions of a block differ in. What the one has wrong and what the other has wrong make up about one version's difference from the other, since they lie on either side of the edge. */
const LEAST_MISTAKES = 0.85;

/** A codeword that was repaired. */
interface Mistake {
  /** The share of codewords round about that are wrong in the same block, and in each of the others. */
  readonly own: number;
  readonly others: readonly number[];
}

/** For every block, its mistakes, or `null` if `expired` turns true on the way: in the largest symbols this can take as long as all the rest. */
const surveyMistakes = (
  isWrong: ReadonlyArray<readonly boolean[]>,
  { columns, codewordOf, placeOf }: Plan,
  expired: () => boolean
): Mistake[][] | null => {
  // Where each codeword is, as the sum over its modules.
  const x = new Float64Array(placeOf.length);
  const y = new Float64Array(placeOf.length);
  const modules = new Uint8Array(placeOf.length);
  for (let i = 0; i < codewordOf.length; i++) {
    const codeword = codewordOf[i];
    if (codeword < 0) continue;
    x[codeword] += i % columns;
    y[codeword] += Math.trunc(i / columns);
    modules[codeword]++;
  }

  const mistakes = isWrong.map((): Mistake[] => []);
  const distances = new Float64Array(isWrong.length * NEAREST.own);
  const wrongs = new Uint8Array(distances.length);
  for (const [at, [block, position]] of placeOf.entries()) {
    if (!isWrong[block][position]) continue;
    if (expired()) return null;
    distances.fill(Infinity);
    for (const [to, [other, place]] of placeOf.entries()) {
      if (to === at) continue;
      const distance =
        (x[to] / modules[to] - x[at] / modules[at]) ** 2 +
        (y[to] / modules[to] - y[at] / modules[at]) ** 2;
      // Kept in order, the nearest first.
      const from = other * NEAREST.own;
      let i = from + NEAREST.own - 1;
      if (distance >= distances[i]) continue;
      for (; i > from && distances[i - 1] > distance; i--) {
        distances[i] = distances[i - 1];
        wrongs[i] = wrongs[i - 1];
      }
      distances[i] = distance;
      wrongs[i] = Number(isWrong[other][place]);
    }
    const shareOf = (other: number, count: number): number => {
      const from = other * NEAREST.own;
      const nearest = wrongs.subarray(from, from + count);
      return nearest.reduce((sum, wrong) => sum + wrong, 0) / count;
    };
    mistakes[block].push({
      own: shareOf(block, NEAREST.own),
      others: isWrong.map((_, other) => shareOf(other, NEAREST.other))
    });
  }
  return mistakes;
};

/** How much more likely the mistakes of one block are if another went to a different label than if the same thing damaged both, in bits. */
const evidenceIn = (
  mistakes: readonly Mistake[],
  /** The share of the whole block that is wrong. */
  overall: number,
  other: number
): number =>
  mistakes.reduce((bits, { own, others }) => {
    // How much is wrong here, for all that can be told from so few: as if there were one more, that is as often wrong as any.
    const rate = (own * NEAREST.own + overall) / (NEAREST.own + 1);
    const wrong = others[other];
    return (
      bits +
      (1 - wrong) * Math.max(0, Math.log2((1 - STRAY) / (1 - rate))) +
      wrong * Math.min(0, Math.log2(STRAY / rate))
    );
  }, 0);

/**
 * Whether all blocks of a symbol were repaired to the same label, going by what was wrong in each.
 *
 * `read` has the blocks as they were read, `repaired` as they were after that, and `checks` is the number of check codewords in each. It takes two blocks with nearly all the mistakes that can be repaired to raise a doubt, so one that is lightly damaged is never refused, wherever its mistakes are. If `expired` turns true before it is known, the answer is no.
 */
export const agree = (
  read: readonly Block[],
  repaired: readonly Block[],
  plan: Plan,
  checks: number,
  expired: () => boolean = () => false
): boolean => {
  const isWrong = read.map((block, i) =>
    Array.from(block, (codeword, at) => codeword !== repaired[i][at])
  );
  const counts = isWrong.map((block) => block.filter(Boolean).length);
  const isDoubtful = (one: number, other: number): boolean =>
    one !== other &&
    counts[one] > 0 &&
    counts[other] > 0 &&
    counts[one] + counts[other] >= LEAST_MISTAKES * (checks + 1);
  const pairs = counts.flatMap((_, one) =>
    Array.from({ length: one }, (__, other) => [one, other] as const).filter(
      (pair) => isDoubtful(...pair)
    )
  );
  if (pairs.length === 0) return true;

  const mistakes = surveyMistakes(isWrong, plan, expired);
  if (mistakes === null) return false;
  const most = MOST_EVIDENCE + Math.log2(pairs.length);
  const evidence = (one: number, other: number): number =>
    evidenceIn(mistakes[one], counts[one] / read[one].length, other);
  return pairs.every(
    ([one, other]) => evidence(one, other) + evidence(other, one) <= most
  );
};
