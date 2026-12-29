import { describe, expect, it } from "vite-plus/test";
import { agree, type Layout } from "../agreement.js";
import { randoms } from "./helpers/linear.js";

const SIDE = 32;
/** Codewords in a column of them, each two modules wide and four high. */
const DOWN = SIDE / 4;

/** A symbol of 128 codewords in columns that go up and down by turns, as in a QR code, and that are dealt out to the blocks in that order. */
const layoutOf = (blocks: number): Layout => {
  const codewordOf = Array.from({ length: SIDE * SIDE }, (_, module) => {
    const column = Math.trunc((module % SIDE) / 2);
    const row = Math.trunc(module / SIDE / 4);
    return column * DOWN + (column % 2 === 0 ? row : DOWN - 1 - row);
  });
  const modules = Array.from(codewordOf.keys());
  return {
    columns: SIDE,
    codewordOf,
    placeOf: Array.from(
      { length: codewordOf.length / 8 },
      (_, i) => [i % blocks, Math.trunc(i / blocks)] as const
    ),
    moduleOf: modules.toSorted((a, b) => codewordOf[a] - codewordOf[b])
  };
};

type Damage = (x: number, y: number, block: number, codeword: number) => number;

interface Symbol {
  readonly blocks?: number;
  readonly seed?: number;
  readonly isGuessed?: boolean;
}

/** Whether the blocks of a symbol agree in which each module was wrong with some chance. */
const agreeAfter = (
  damage: Damage,
  { blocks = 4, seed = 1, isGuessed }: Symbol = {}
): boolean => {
  const random = randoms(seed);
  const layout = layoutOf(blocks);
  const sound = Array.from(
    { length: blocks },
    () => new Uint8Array(layout.placeOf.length / blocks)
  );
  const read = sound.map((block) => block.slice());
  for (const [i, module] of Array.from(layout.moduleOf).entries()) {
    const codeword = i >> 3;
    const [block, position] = layout.placeOf[codeword];
    const [x, y] = [module % SIDE, Math.trunc(module / SIDE)];
    if (random() < damage(x, y, block, codeword)) {
      read[block][position] |= 0x80 >> (i & 7);
    }
  }
  return agree(read, sound, layout, isGuessed);
};

/** How many of a hundred symbols with the same damage are doubted. */
const doubted = (damage: Damage, symbol: Symbol = {}): number =>
  Array.from({ length: 100 }, (_, seed) =>
    agreeAfter(damage, { ...symbol, seed: seed + 1 })
  ).filter((isBelieved) => !isBelieved).length;

/** Half of what is under something else is wrong, since each module is as likely to be dark as light. */
const under =
  (isUnder: (x: number, y: number) => boolean): Damage =>
  (x, y) =>
    isUnder(x, y) ? 0.5 : 0;

/** Two labels of which only the first and the last block say different things. The first went to the one label and the last to the other, so each has wrong what shows of the other. */
const twoLabels =
  (isOfFirst: (x: number, y: number, codeword: number) => boolean): Damage =>
  (x, y, block, codeword) => {
    if (block !== 0 && block !== 3) return 0;
    return isOfFirst(x, y, codeword) === (block === 3) ? 0.5 : 0;
  };
const slant = (x: number, y: number): boolean => x + 0.3 * y < 20;

/** A trace of two labels. */
const faint: Damage = (...at) => 0.3 * twoLabels(slant)(...at);

describe(`whether the blocks of a symbol went to the same label`, () => {
  it.each<[string, Damage]>([
    [`meet at a slant`, twoLabels(slant)],
    [`lie in strips`, twoLabels((_, y) => y % 16 < 8)],
    [
      `are mixed codeword by codeword`,
      twoLabels((_x, _y, codeword) => (codeword * 7) % 11 < 5)
    ],
    [
      `differ in all blocks`,
      (x, y, block) => (slant(x, y) === block < 2 ? 0.5 : 0)
    ],
    [
      `have something else over the seam`,
      (x, y, ...rest) =>
        Math.abs(x - 14) < 2 ? 0.5 : twoLabels(slant)(x, y, ...rest)
    ]
  ])(
    `is doubted when two labels %s, because each block may be sound and the text still be on neither`,
    (_, damage) => {
      expect(doubted(damage)).toBeGreaterThan(90);
    }
  );

  it.each<[string, Damage]>([
    [`a sticker`, under((x, y) => x > 7 && x < 23 && y > 11 && y < 26)],
    [`a label that all blocks went to`, under(slant)],
    [`a scratch from corner to corner`, under((x, y) => Math.abs(x - y) < 2)],
    [`a line across`, under((_, y) => y === 13)],
    [`a line down`, under((x) => x === 13)],
    [
      `one patch in a corner and another in the one across`,
      under((x, y) => (x < 11 && y < 11) || (x > 20 && y > 20))
    ],
    [
      `dots that fall where codewords meet`,
      under((x, y) => x % 4 > 0 && x % 4 < 3 && (y + 5) % 8 < 2)
    ],
    [`grain`, () => 0.05],
    [`grain that gets worse to one side`, (x) => (0.2 * x) / SIDE]
  ])(
    `is not doubted under %s, because that spoils all blocks alike`,
    (_, damage) => {
      for (const blocks of [2, 4, 8]) {
        expect(doubted(damage, { blocks })).toBeLessThanOrEqual(1);
        // After a guess less is enough, and so it comes up more often by chance.
        expect(doubted(damage, { blocks, isGuessed: true })).toBeLessThan(10);
      }
    }
  );

  it.each([
    [`10 bits round about`, 99, 142],
    [`5 bits up and down`, 387, 98],
    [`6 bits round about after a guess`, 184, 379, true]
  ])(
    `is doubted from %s, and no sooner, because less comes up in symbols that are only damaged and more lets two labels through`,
    (_, believed, refused, isGuessed = false) => {
      // WHY: these come as close to the limit as a tenth or two of a bit, below it and above, and are past the other one where it takes both. Found by trying a thousand.
      expect(agreeAfter(faint, { seed: believed, isGuessed })).toBe(true);
      expect(agreeAfter(faint, { seed: refused, isGuessed })).toBe(false);
    }
  );

  it(`is not doubted if there is little wrong, wherever that is, because a few codewords come to lie that way by chance`, () => {
    expect(
      agreeAfter((_x, _y, _block, codeword) =>
        codeword === 5 || codeword === 80 ? 0.5 : 0
      )
    ).toBe(true);
  });

  it(`is not doubted if all that is wrong is in one block, because with two labels each has something wrong where the other shows`, () => {
    expect(doubted((_x, _y, block) => (block === 0 ? 0.5 : 0))).toBe(0);
  });

  it(`is not doubted in a symbol of one block, because there is nothing to hold that against`, () => {
    expect(doubted(under(slant), { blocks: 1 })).toBe(0);
  });
});
