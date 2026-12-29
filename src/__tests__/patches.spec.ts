import { describe, expect, it, vi } from "vite-plus/test";
import {
  GUESSING,
  Attempts,
  keepPlans,
  repairBeside,
  repairCovered,
  unreadOf,
  type Block,
  type Plan,
  type Repair
} from "../patches.js";
import { BinaryField } from "../qr/galois.js";
import { certainty, encode } from "../qr/reed-solomon.js";

const COLUMNS = 10;
const ROWS = 4;
const CHECKS = 16;
const LEAST = 18;

const never = (): boolean => false;

/** A field that counts what is multiplied in it, which is nearly all there is to error correction. */
class CountingField extends BinaryField {
  steps = 0;
  override multiply(a: number, b: number): number {
    this.steps++;
    return super.multiply(a, b);
  }
}
const newField = (): CountingField => new CountingField(0x11d, 0);

/** Codewords of one module each, dealt out to blocks a row at a time so that every block is as far under a patch as the others. */
const planOf = (blocks: number): Plan => ({
  columns: COLUMNS,
  codewordOf: Array.from({ length: COLUMNS * ROWS * blocks }, (_, i) => i),
  placeOf: Array.from({ length: COLUMNS * ROWS * blocks }, (_, i) => {
    const row = Math.trunc(i / COLUMNS);
    const block = row % blocks;
    return [block, Math.trunc(row / blocks) * COLUMNS + (i % COLUMNS)] as const;
  })
});

const SOUND = Uint8Array.from(
  encode(
    Array.from({ length: COLUMNS * ROWS - CHECKS }, (_, i) => 7 * i + 1),
    CHECKS
  )
);
/** The three columns on the left are twelve codewords, which is as many as can be left out: the last four check codewords have to vouch for one guess of so many. */
const covered = (...others: readonly number[]): Uint8Array =>
  SOUND.map((value, i) =>
    i % COLUMNS < 3 || others.includes(i) ? value ^ 0x5a : value
  );

const REPAIRED: Repair = { codewords: SOUND, bits: 99 };

interface Setting {
  readonly field?: CountingField;
  readonly expired?: () => boolean;
  /** The blocks that need nothing more. */
  readonly repairs?: (Repair | undefined)[];
  readonly attempts?: Attempts;
  readonly reserved?: number;
}

const meansOf = (field: CountingField, reserved = 0) => ({
  checks: CHECKS,
  reserved,
  field,
  least: LEAST
});

const repair = (
  blocks: readonly Uint8Array[],
  {
    field = newField(),
    expired = never,
    repairs = [],
    attempts = new Attempts(),
    reserved
  }: Setting = {}
): (Repair | undefined)[] => {
  const plan = planOf(blocks.length);
  const means = meansOf(field, reserved);
  repairCovered(blocks, repairs, plan, means, attempts, expired);
  return repairs;
};

/** The block with these codewords read wrongly. Rows of the symbol belong to the blocks in turn, so what is above and below a codeword is of another block. */
const wrongAt = (...positions: readonly number[]): Uint8Array =>
  SOUND.map((value, i) => (positions.includes(i) ? value ^ 0x5a : value));

/** Go by what was wrong in the first block, which has been repaired already. */
const follow = (
  blocks: readonly Uint8Array[],
  { field = newField(), expired = never }: Setting = {}
): (Repair | undefined)[] => {
  const repairs: (Repair | undefined)[] = [REPAIRED];
  const plan = planOf(blocks.length);
  repairBeside(blocks, repairs, plan, meansOf(field), expired);
  return repairs;
};

/** Two columns covered, which is eight codewords, and three errors elsewhere. */
const SPOILT = SOUND.map((value, i) =>
  i % COLUMNS < 2 || [6, 18, 39].includes(i) ? value ^ 0x5a : value
);

/** What becomes of a covered block beside one that was repaired already with these codewords wrong. */
const besideOne = (...wrong: readonly number[]): Block | undefined =>
  repair([covered(), wrongAt(...wrong)], { repairs: [undefined, REPAIRED] })[0]
    ?.codewords;

const ruined = (seed: number): Uint8Array =>
  SOUND.map((value, i) => value ^ (1 + ((i * seed) % 255)));

describe.skipIf(!GUESSING.isOn)(
  `repairing blocks as if something lay over the symbol`,
  () => {
    it(`finds what lies over one side of it, without being told where that is`, () => {
      const [found] = repair([covered()]);
      expect(found?.codewords).toStrictEqual(SOUND);
    });

    it(`lets a guess out over what holds no codewords, because next to a finder there is little else under it`, () => {
      // Six columns of the finder, and then the codewords, of which the first three columns are covered.
      const width = COLUMNS + 6;
      const plan: Plan = {
        ...planOf(1),
        columns: width,
        codewordOf: Array.from({ length: width * ROWS }, (_, i) => {
          const column = (i % width) - 6;
          return column < 0 ? -1 : Math.trunc(i / width) * COLUMNS + column;
        })
      };
      const repairs: (Repair | undefined)[] = [];
      const means = meansOf(newField());
      repairCovered([covered()], repairs, plan, means, new Attempts(), never);
      expect(repairs[0]?.codewords).toStrictEqual(SOUND);
    });

    it(`tries smaller guesses as well, because a symbol with something over it may be damaged elsewhere too`, () => {
      // With as much left out as can be spared, nothing is left to repair the other three with.
      expect(repair([SPOILT])[0]?.codewords).toStrictEqual(SOUND);
    });

    it(`refuses a repair that would do if it were the only one tried, because every guess is another chance to be wrong`, () => {
      // One more error than the patch accounts for leaves 19 bits. That is over the 18 that a single repair needs, and short of what one out of many guesses does.
      expect(repair([covered(25)])).toStrictEqual([]);
    });

    it(`takes one guess for all blocks or none, because two that are repaired by different ones may be of two labels`, () => {
      const right = SOUND.map((value, i) =>
        i % COLUMNS >= COLUMNS - 3 ? value ^ 0x5a : value
      );
      const alone = { repairs: [undefined, REPAIRED] };
      expect(repair([covered(), SOUND], alone)[0]?.codewords).toStrictEqual(
        SOUND
      );
      expect(
        repair([right, SOUND], { repairs: [undefined, REPAIRED] })[0]?.codewords
      ).toStrictEqual(SOUND);
      expect(repair([covered(), right])).toStrictEqual([]);
      expect(
        repair([covered(), covered()]).map((block) => block?.codewords)
      ).toStrictEqual([SOUND, SOUND]);
    });

    it(`has a guess account for the blocks that were repaired without it, because what lies over a symbol lies over all of its blocks`, () => {
      // Under the guess, there may be any number.
      expect(besideOne(0, 1, 2, 10, 11, 12, 20, 21)).toStrictEqual(SOUND);
      // Elsewhere, no more than the guess could have repaired: with twelve left out, none.
      expect(besideOne(0, 1, 2, 25)).toBeUndefined();
      expect(besideOne(5, 6, 7, 8, 15, 16, 17, 18)).toBeUndefined();
    });

    it(`has it account for no more in those than error correction could repair, because where most codewords are for checking a count that no repair comes to is still an unlikely one`, () => {
      const [columns, rows, checks] = [10, 3, 24];
      const sound = Uint8Array.from(encode([1, 8, 15, 22, 29, 36], checks));
      const plan: Plan = {
        columns,
        codewordOf: Array.from({ length: columns * rows * 2 }, (_, i) => i),
        placeOf: Array.from({ length: columns * rows * 2 }, (_, i) => {
          const row = Math.trunc(i / columns);
          const place = Math.trunc(row / 2) * columns + (i % columns);
          return [row % 2, place] as const;
        })
      };
      const wrong = (isWrong: (i: number) => boolean): Uint8Array =>
        sound.map((value, i) => (isWrong(i) ? value ^ 0x5a : value));
      // Half of the block, and four more.
      const first = wrong((i) => i % 10 < 5 || [9, 15, 27, 29].includes(i));
      const repairedWith = (...others: readonly number[]): boolean => {
        const repairs = [undefined, { codewords: sound, bits: 99 }];
        const blocks = [first, wrong((i) => others.includes(i))];
        const means = { ...meansOf(newField()), checks };
        const attempts = new Attempts();
        return repairCovered(blocks, repairs, plan, means, attempts, never);
      };
      expect(repairedWith(8, 16, 19, 21)).toBe(true);
      expect(repairedWith(8, 16, 19, 21, 23, 24, 25, 27)).toBe(false);
    });

    it(`repairs each block by what was read of it, though they share the guess`, () => {
      const other = Uint8Array.from(
        encode(
          Array.from({ length: COLUMNS * ROWS - CHECKS }, (_, i) => 3 * i + 90),
          CHECKS
        )
      );
      const under = other.map((value, i) =>
        i % COLUMNS < 3 ? value ^ 0xa1 : value
      );
      expect(
        repair([covered(), under]).map((block) => block?.codewords)
      ).toStrictEqual([SOUND, other]);
    });

    it(`does not spend check codewords that are held back, because the smallest QR codes are not to be repaired of more, whatever vouches for the result`, () => {
      const two = SOUND.map((value, i) =>
        i % COLUMNS < 2 ? value ^ 0x5a : value
      );
      const three = two.map((value, i) => (i === 25 ? value ^ 0x5a : value));
      // Eight left out, and then an error besides, which takes two more.
      expect(repair([two], { reserved: 8 })[0]?.codewords).toStrictEqual(SOUND);
      expect(repair([three], { reserved: 6 })[0]?.codewords).toStrictEqual(
        SOUND
      );
      expect(repair([three], { reserved: 8 })).toStrictEqual([]);
      expect(repair([covered()], { reserved: 8 })).toStrictEqual([]);
    });

    it(`wants as much left over in every block, whichever of them comes to a guess last`, () => {
      // WHY: a guess that has solved one block is not a second chance for the others, but neither does it say anything for them. One more error than the patch accounts for leaves 19 bits, over the 18 of a repair without a guess.
      expect(repair([covered(), covered(25)])).toStrictEqual([]);
      expect(repair([covered(25), covered()])).toStrictEqual([]);
    });

    describe(`more than once in an image`, () => {
      it(`does not go over the same codewords again, because the same grid is laid over a symbol time after time`, () => {
        const attempts = new Attempts();
        repair([ruined(3)], { attempts });
        const again = newField();
        repair([ruined(3)], { attempts, field: again });
        expect(again.steps).toBe(0);
        repair([ruined(5)], { attempts, field: again });
        expect(again.steps).toBeGreaterThan(0);
      });

      it(`goes over them again if fewer blocks are left, because a guess that repairs one of two is no use and may be all that the one needs`, () => {
        const attempts = new Attempts();
        const other = ruined(3);
        const blocks = [covered(), other];
        expect(repair(blocks, { attempts })).toStrictEqual([]);
        const repairs = [undefined, { codewords: other, bits: 99 }];
        const found = repair(blocks, { attempts, repairs });
        expect(found[0]?.codewords).toStrictEqual(SOUND);
      });

      it(`wants more left over as the risk adds up, because all guesses together are to be no likelier to go wrong than one repair is`, () => {
        const attempts = new Attempts();
        for (let i = 0; i < 40; i++) {
          repair([ruined(2 * i + 3)], { attempts });
          expect(attempts.risk).toBeLessThan(2 ** -LEAST);
        }
        // What would have been read is not any more, whether the guess is as large as can be or there are errors besides.
        expect(repair([covered()], { attempts })).toStrictEqual([]);
        expect(repair([SPOILT], { attempts })).toStrictEqual([]);
      });

      it(`goes on making guesses that leave enough, because a symbol may be the last of many in a picture`, () => {
        const attempts = new Attempts();
        for (let i = 0; i < 40; i++) repair([ruined(2 * i + 3)], { attempts });
        const two = SOUND.map((value, i) =>
          i % COLUMNS < 2 ? value ^ 0x5a : value
        );
        expect(repair([two], { attempts })[0]?.codewords).toStrictEqual(SOUND);
      });

      it.each([
        [`all alike`, () => 0.3],
        [`that shrink as they have to leave more`, (more: number) => 2 ** -more]
      ])(
        `never comes to more risk than there may be, with guesses %s`,
        (_, riskOf) => {
          const attempts = new Attempts();
          for (let i = 0; i < 1000 && attempts.more < 64; i++) {
            attempts.take((more) => (more < 64 ? riskOf(more) : 0), 1, 8);
          }
          expect(attempts.risk).toBeLessThan(1);
        }
      );

      it(`keeps half of the risk for guesses that leave a codeword more, and half of the rest for ones that leave two`, () => {
        const attempts = new Attempts();
        const moreAfter = (count: number): number => {
          for (let i = 0; i < count; i++) attempts.take(() => 2 ** -6, 1, 8);
          return attempts.more;
        };
        expect(moreAfter(32)).toBe(0);
        expect(moreAfter(1)).toBe(8);
        expect(moreAfter(15)).toBe(8);
        expect(moreAfter(1)).toBe(16);
      });

      it(`counts every number of errors that a guess may still repair, because each is a chance of its own`, () => {
        const attempts = new Attempts();
        const take = vi.spyOn(attempts, `take`);
        repair([ruined(3)], { attempts });
        const chances = Array.from({ length: CHECKS }, (_, erased) => {
          let chance = 0;
          for (let errors = 0; 2 * errors + erased <= CHECKS; errors++) {
            const bits = certainty(COLUMNS * ROWS, CHECKS, erased, errors);
            // Eight bits more than a repair without a guess.
            if (bits >= LEAST + 8) chance += 2 ** -bits;
          }
          return chance;
        });
        const risks = take.mock.calls.map(([riskOf]) => riskOf(0));
        expect(risks.length).toBeGreaterThan(0);
        expect(risks.filter((risk) => !chances.includes(risk))).toStrictEqual(
          []
        );
      });

      it(`does not try a guess that could not leave enough any more, because it takes as long as one that could`, () => {
        const attempts = new Attempts();
        attempts.more = 8 * CHECKS;
        const field = newField();
        repair([ruined(3)], { attempts, field });
        expect(field.steps).toBe(0);
      });

      it(`counts no less than the chance there was, for each guess`, () => {
        const attempts = new Attempts();
        repair([covered()], { attempts });
        // The guess that helped left out as much as can be spared.
        const least = 2 ** -certainty(COLUMNS * ROWS, CHECKS, 12, 0);
        expect(attempts.risk).toBeGreaterThanOrEqual(least);
      });

      it(`goes over 13,000 codewords in all, because with fewer it stops before the symbol that can be read in a picture of many, and with more a few large ones take seconds`, () => {
        const attempts = new Attempts();
        let count = 0;
        for (let i = 0; i < 200; i++) {
          const field = newField();
          repair([ruined(2 * i + 3), ruined(i + 1)], { attempts, field });
          if (field.steps > 0) count += 2 * COLUMNS * ROWS;
        }
        // The last symbol is gone over to the end.
        expect(count).toBeGreaterThanOrEqual(13_000);
        expect(count).toBeLessThan(13_000 + 2 * COLUMNS * ROWS);
      });

      it(`stops after so many codewords, because those of a large symbol take seconds`, () => {
        const attempts = new Attempts();
        attempts.left = 1;
        const field = newField();
        repair([ruined(3)], { attempts, field });
        expect(field.steps).toBeGreaterThan(0);
        expect(attempts.left).toBeLessThanOrEqual(0);
        const more = newField();
        repair([ruined(5)], { attempts, field: more });
        expect(more.steps).toBe(0);
      });
    });

    describe(`going by a block that error correction could repair by itself`, () => {
      const FIRST = wrongAt(0, 9, 29, 30);
      const BESIDE = [0, 1, 8, 9, 18, 19, 20, 21, 28, 29, 30, 31];

      it(`finds damage that no square or strip fits, because what was wrong there runs on into what lies beside it in print`, () => {
        const second = wrongAt(...BESIDE);
        expect(follow([FIRST, second])[1]?.codewords).toStrictEqual(SOUND);
        // The same without a mistake in the first block to go by.
        expect(follow([SOUND, second])[1]).toBeUndefined();
      });

      it(`goes on from the blocks that this repairs, because damage runs from one to the next`, () => {
        const found = follow([
          wrongAt(5, 8, 29),
          wrongAt(4, 5, 6, 7, 8, 9, 28, 29),
          // Only two of these touch what was wrong in the first block.
          wrongAt(3, 4, 5, 6, 7, 8, 9, 18, 19, 27, 28, 29)
        ]);
        expect(found.map((block) => block?.codewords)).toStrictEqual([
          SOUND,
          SOUND,
          SOUND
        ]);
      });

      it(`does without those that touch the most of what was wrong, if more touch it than can be spared`, () => {
        // Twenty touch these, and the twelve in the middle touch two or three of them.
        const first = wrongAt(12, 13, 14, 32, 33, 34);
        const second = SOUND.map((value, i) =>
          i % COLUMNS > 1 && i % COLUMNS < 5 ? value ^ 0x5a : value
        );
        expect(follow([first, second])[1]?.codewords).toStrictEqual(SOUND);
      });

      it(`wants as much left over as for the most guesses, because it is one more of them`, () => {
        // Twelve left out and one repaired leave 19 bits, over the 18 of a repair without a guess.
        expect(follow([FIRST, wrongAt(...BESIDE, 14)])[1]).toBeUndefined();
      });

      it(`does not go through the blocks once time is up, because a large symbol has dozens of them`, () => {
        const field = newField();
        const blocks = [
          FIRST,
          ...Array.from({ length: 8 }, () => wrongAt(...BESIDE))
        ];
        let looks = 0;
        follow(blocks, { field, expired: () => ++looks > 0 });
        expect(field.steps).toBe(0);
        expect(looks).toBe(1);
      });
    });

    it(`makes no guess where it could do without no more than error correction finds by itself, because that could only go wrong`, () => {
      const plan = planOf(1);
      const attempts = new Attempts();
      // Of four check codewords three have to be left over, which leaves one to do without. One error can be repaired as well.
      const means = { ...meansOf(newField()), checks: 4 };
      repairCovered([ruined(3)], [], plan, means, attempts, never);
      expect(attempts.risk).toBe(0);
    });

    it(`makes its guesses anew for the same symbol with more check codewords, because the size of a guess goes by what can be spared`, () => {
      const plan = planOf(1);
      const more = 20;
      const sound = Uint8Array.from(
        encode(Array.from(SOUND.subarray(0, COLUMNS * ROWS - more)), more)
      );
      const under = sound.map((value, i) =>
        i % COLUMNS < 4 ? value ^ 0x5a : value
      );
      const means = meansOf(newField());
      repairCovered([ruined(3)], [], plan, means, new Attempts(), never);
      const repairs: (Repair | undefined)[] = [];
      const others = { ...means, checks: more };
      repairCovered([under], repairs, plan, others, new Attempts(), never);
      expect(repairs[0]?.codewords).toStrictEqual(sound);
    });

    it(`looks at the clock within a repair as well, because one of a large block takes longer than all that is done with a small one`, () => {
      const long = 200;
      const plan: Plan = {
        columns: 20,
        codewordOf: Array.from({ length: long }, (_, i) => i),
        placeOf: Array.from({ length: long }, (_, i) => [0, i] as const)
      };
      const field = newField();
      const means = { ...meansOf(field), checks: 100 };
      let looks = 0;
      const expired = (): boolean => {
        looks++;
        return false;
      };
      const block = Uint8Array.from({ length: long }, (_, i) => (i * 77) % 251);
      repairCovered([block], [], plan, means, new Attempts(), expired);
      // A repair takes some 7,000.
      expect(field.steps / looks).toBeLessThan(3000);
    });

    it(`leaves alone the blocks that were repaired already`, () => {
      const repairs = repair([covered(), covered()], { repairs: [REPAIRED] });
      expect(repairs[0]).toBe(REPAIRED);
      expect(repairs[1]?.codewords).toStrictEqual(SOUND);
    });

    it(`does not go on to the next block with a guess that failed for one, and starts the next guess with that one`, () => {
      const field = newField();
      const spoilt = SOUND.map((value) => value ^ 0x33);
      expect(repair([spoilt, spoilt], { field })).toStrictEqual([]);
      const alone = newField();
      repair([spoilt, SOUND], { field: alone, repairs: [undefined, REPAIRED] });
      expect(field.steps).toBe(alone.steps);
      // The second block is what fails here, and the first is only asked before that is known.
      const other = newField();
      repair([wrongAt(25), spoilt], { field: other });
      expect(other.steps).toBeLessThan(1.1 * alone.steps);
    });

    it(`does no more once time is up, whether that is while guesses are made or while they are tried`, () => {
      const spoilt = SOUND.map((value, i) => value ^ (i + 1));
      const run = (stopAt: number) => {
        const field = newField();
        let looks = 0;
        let making = 0;
        let before = 0;
        const expired = (): boolean => {
          if (field.steps === 0) making++;
          if (++looks === stopAt) before = field.steps;
          return looks >= stopAt;
        };
        repair([spoilt], { field, expired });
        return { looks, making, late: field.steps - before };
      };
      const { looks, making } = run(Infinity);
      expect(making).toBeGreaterThan(10);
      expect(looks - making).toBeGreaterThan(10);
      for (let stopAt = 1; stopAt < looks; stopAt += 7) {
        const hurried = run(stopAt);
        expect(hurried.late).toBe(0);
        // One more is whoever called the error correction.
        expect(hurried.looks - stopAt).toBeLessThanOrEqual(1);
      }
    });
  }
);

describe.skipIf(!GUESSING.isOn)(`codewords that nothing was read of`, () => {
  it(`are the ones without a value, and 0 is one`, () => {
    expect(unreadOf([4, -1, 0, -1])).toStrictEqual([1, 3]);
  });
});

describe(`plans that were drawn`, () => {
  it(`are kept for the next attempt, but only the last two, because the guesses for a large symbol are a megabyte`, () => {
    let drawn = 0;
    const draw = keepPlans((blocks: number) => {
      drawn++;
      return planOf(blocks);
    });
    for (const blocks of [1, 2, 1, 2]) draw(blocks);
    expect(drawn).toBe(2);
    expect(draw(3)).toBe(draw(3));
    draw(1);
    expect(drawn).toBe(4);
  });
});
