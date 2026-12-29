import { describe, expect, it } from "vite-plus/test";
import { agree } from "../agreement.js";
import type { Plan } from "../patches.js";
import { randoms } from "./helpers/linear.js";

const SIDE = 20;
/** Codewords in a block, and how many of them are check codewords. */
const LENGTH = 100;
const CHECKS = 40;

/** Codewords of one module each, dealt out to the blocks in turn. */
const planOf = (blocks: number): Plan => ({
  columns: SIDE,
  codewordOf: Array.from({ length: SIDE * SIDE }, (_, i) => i),
  placeOf: Array.from(
    { length: SIDE * SIDE },
    (_, i) => [i % blocks, Math.trunc(i / blocks)] as const
  )
});

type Damage = (x: number, y: number, block: number) => boolean;

/** Whether the blocks of a symbol agree that had this wrong in it. */
const agreeAfter = (
  damage: Damage,
  {
    blocks = 4,
    checks = CHECKS,
    expired
  }: { blocks?: number; checks?: number; expired?: () => boolean } = {}
): boolean => {
  const plan = planOf(blocks);
  const sound = Array.from(
    { length: blocks },
    () => new Uint8Array(Math.ceil((SIDE * SIDE) / blocks))
  );
  const read = sound.map((block) => block.slice());
  for (const [i, [block, position]] of plan.placeOf.entries()) {
    if (damage(i % SIDE, Math.trunc(i / SIDE), block)) {
      read[block][position] = 1;
    }
  }
  return agree(read, sound, plan, checks, expired);
};

/** Two labels that meet at a slant. The first three blocks went to the one on the left, and the last to the one on the right, so each has wrong what belongs to the other. */
const isOnLeft = (x: number, y: number): boolean => x + 0.3 * y < 15;
const twoLabels: Damage = (x, y, block) => isOnLeft(x, y) === (block === 3);

/** The same places as for two labels, and fewer of them. */
const fewOfTwoLabels: Damage = (x, y, block) =>
  y % 3 === 0 && twoLabels(x, y, block);

const sticker: Damage = (x, y) => x > 4 && x < 15 && y > 7 && y < 17;

describe(`whether the blocks of a symbol went to the same label`, () => {
  it(`is doubted where some have wrong what the others have right, because each block may be sound and the text still be on no label`, () => {
    expect(agreeAfter(twoLabels)).toBe(false);
  });

  it(`is not doubted for one label over another, if all blocks went to the same one`, () => {
    expect(agreeAfter((x, y) => !isOnLeft(x, y))).toBe(true);
  });

  it.each<[string, Damage]>([
    [`a sticker`, sticker],
    [`a scratch`, (x, y) => Math.abs(x - y) < 2],
    [
      `one over a corner and another over the one across`,
      (x, y) => (x < 7 && y < 7) || (x > 12 && y > 12)
    ]
  ])(`is not doubted under %s, which spoils all blocks alike`, (_, damage) => {
    expect(agreeAfter(damage)).toBe(true);
  });

  it(`is not doubted if there is little wrong, wherever that is, because two versions of a block differ in more than all its check codewords`, () => {
    expect(agreeAfter(fewOfTwoLabels)).toBe(true);
  });

  it(`is not doubted if a single block had anything wrong, because there is nothing to hold that against`, () => {
    expect(agreeAfter((x, _, block) => block === 1 && x < 10)).toBe(true);
  });

  it(`is doubted for only a few in a hundred symbols that are as full of grain as can be repaired, however many blocks there are to compare`, () => {
    for (const [blocks, length, checks] of [
      [2, 200, 40],
      [4, LENGTH, CHECKS],
      [10, 40, 20]
    ]) {
      const random = randoms(blocks);
      const share = (0.42 * checks) / length;
      let doubted = 0;
      for (let i = 0; i < 300; i++) {
        if (!agreeAfter(() => random() < share, { blocks, checks })) doubted++;
      }
      // One in five of the last kind, if it did not matter how many pairs of blocks there are.
      expect(doubted).toBeLessThanOrEqual(24);
    }
  });

  it(`is left open when time is up, which is no better than a no, because for the largest symbols this takes as long as all the rest`, () => {
    let looks = 0;
    expect(agreeAfter(sticker, { expired: () => ++looks > 5 })).toBe(false);
    expect(looks).toBe(6);
  });
});
