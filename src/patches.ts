/**
 * Reading a symbol that something lies over, without looking for what does.
 *
 * A label, a fingertip or a glint takes out one compact part of a symbol, and error correction repairs about twice as much of it when told which codewords to do without. Nothing here looks at the image to find that part. It is guessed: a square is laid over one place of the symbol after another, as large as error correction can spare, and the codewords under it are left out. A guess that misses leaves more damage than can be repaired and so comes to nothing, and one that has nearly all of the damage under it gives blocks that add up. Error correction does the looking.
 *
 * Larger symbols are dealt out to several blocks, whose codewords lie between each other. {@link repairBeside} goes by those that can be repaired by themselves: they show which of their codewords were wrong, and what touches those in print is likely to be wrong too. That follows damage of any shape, a scratch as well as a label. {@link repairCovered} is for what is left then. What lies over a symbol lies in one place, so one guess has to repair all of the blocks that are left. If each could have its own, one might add up to what is on the label, and the next to what is under it.
 *
 * Every guess is also a chance for random codewords to add up. How large it is follows from how many are left out, so it is added up, and an image gets no more guesses once all of them together are as likely to go wrong as a single repair is allowed to be.
 *
 * All of that is in this file, with {@link unreadOf} for the codewords that PDF417 may have found no trace of, and {@link GUESSING} turns it off.
 */

import type { Field } from "./qr/galois.js";
import { certainty, repairBlock, syndromesOf } from "./qr/reed-solomon.js";

/** The one switch for all of this file. With `isOn` set to `false` the readers go by error correction alone, and nothing else has to change: the tests of what is guessed are skipped then. */
export const GUESSING: { readonly isOn: boolean } = { isOn: true };

/** Where the codewords of a symbol are. */
export interface Plan {
  /** Modules in a row. */
  readonly columns: number;
  /** The codeword that each module is part of, row by row, and -1 for one that is part of none. */
  readonly codewordOf: ArrayLike<number>;
  /** The block that each codeword is in, and its place there. */
  readonly placeOf: ReadonlyArray<readonly [block: number, position: number]>;
}

/** What can be spent on guesses. */
export interface Means {
  /** Check codewords in a block. */
  readonly checks: number;
  /** How many of those may not be spent on repairs, whatever they vouch for. */
  readonly reserved?: number;
  readonly field: Field;
  /** The certainty that a single repair is not accepted without, in bits. */
  readonly least: number;
}

/** Codewords to do without, by block. */
type Patch = ReadonlyArray<readonly number[]>;

/** Sizes to guess, as shares of the codewords that can be spared. The larger ones cover the most and the smaller ones leave something over for damage elsewhere. */
const SHARES = [1, 0.75, 0.5];
/** How far apart to lay the squares, as a share of their side. */
const STEP = 0.34;
/** Where there are fewer check codewords than this, each is dear, and it pays to make do with fewer guesses. */
const FEW_CHECKS = 16;
/** What a repair by a guess has to have left over beyond what one without has to, in bits, with few check codewords and with more. It is also how many guesses there may be: 64 and 256. */
const COST = { few: 6, more: 8 } as const;

type Area = readonly [left: number, top: number, right: number, bottom: number];

/** Tells which codewords are under some areas, or `null` if that is more of a block than can be spared. */
const createCounter = ({
  columns,
  codewordOf,
  placeOf
}: Plan): ((areas: readonly Area[], spare: number) => Patch | null) => {
  const rows = codewordOf.length / columns;
  const blocks = 1 + Math.max(...placeOf.map(([block]) => block));
  const seen = new Uint32Array(placeOf.length);
  let turn = 0;
  return (areas, spare) => {
    turn++;
    const patch = Array.from({ length: blocks }, (): number[] => []);
    for (const [left, top, right, bottom] of areas) {
      for (let y = Math.max(0, top); y < Math.min(rows, bottom); y++) {
        for (let x = Math.max(0, left); x < Math.min(columns, right); x++) {
          const codeword = codewordOf[y * columns + x];
          if (codeword < 0 || seen[codeword] === turn) continue;
          seen[codeword] = turn;
          const [block, position] = placeOf[codeword];
          if (patch[block].push(position) > spare) return null;
        }
      }
    }
    return patch;
  };
};

/** An area that is let out from a point or a side, by how far. */
type Growing = (reach: number) => readonly Area[];

/** What to guess at one size: how far to let it out to begin with, by how much at a time, and at the most. */
interface Shapes {
  readonly shapes: readonly Growing[];
  readonly reach: number;
  readonly step: number;
  readonly most: number;
}

/** Squares all over the symbol. */
const squaresOver = ({ columns, codewordOf }: Plan, share: number): Shapes => {
  const rows = codewordOf.length / columns;
  // Codewords are cut by its edges, so a square has more of them under it than its area says.
  const side = Math.max(1.5, Math.sqrt(share * columns * rows) - 1.5);
  const reach = side / 2;
  const pitch = Math.max(1, side * STEP);
  const inset = reach - 0.5;
  const along = (length: number): number[] => {
    const room = Math.max(0, length - 2 * inset);
    const steps = Math.max(1, Math.ceil(room / pitch));
    return Array.from(
      { length: steps + 1 },
      (_, i) => (length - room) / 2 + (room * i) / steps
    );
  };
  const across = along(columns);
  return {
    reach,
    step: Math.max(0.5, reach / 16),
    most: Math.max(columns, rows),
    shapes: along(rows).flatMap((y) =>
      across.map((x): Growing => (r) => [
        [
          Math.round(x - r),
          Math.round(y - r),
          Math.round(x + r),
          Math.round(y + r)
        ]
      ])
    )
  };
};

/** Strips along each side, and along two opposite ones, which are what a curved label turns out of sight. */
const stripsOver = ({ columns, codewordOf }: Plan, share: number): Shapes => {
  const rows = codewordOf.length / columns;
  // In shares of the symbol, so that one reach does for both ways.
  const left = (r: number): Area => [0, 0, Math.round(r * columns), rows];
  const right = (r: number): Area => [
    Math.round((1 - r) * columns),
    0,
    columns,
    rows
  ];
  const top = (r: number): Area => [0, 0, columns, Math.round(r * rows)];
  const bottom = (r: number): Area => [
    0,
    Math.round((1 - r) * rows),
    columns,
    rows
  ];
  return {
    reach: share,
    step: Math.max(1 / Math.max(columns, rows), share / 32),
    most: 1,
    shapes: [
      (r) => [left(r)],
      (r) => [right(r)],
      (r) => [top(r)],
      (r) => [bottom(r)],
      (r) => [left(r / 2), right(r / 2)],
      (r) => [top(r / 2), bottom(r / 2)]
    ]
  };
};

/** Let every shape out as far as can be spared, or return `null` if `expired` turns true on the way. */
const letOut = (
  { shapes, reach, step, most }: Shapes,
  under: (areas: readonly Area[]) => Patch | null,
  expired: () => boolean
): Patch[] | null => {
  const patches: Patch[] = [];
  for (const shape of shapes) {
    if (expired()) return null;
    let best = under(shape(reach));
    if (best === null) {
      for (let r = reach - step; r > 0 && best === null; r -= step) {
        best = under(shape(r));
      }
    } else {
      for (let r = reach + step; r <= most; r += step) {
        const larger = under(shape(r));
        if (larger === null) break;
        best = larger;
      }
    }
    if (best?.some((positions) => positions.length > 0) === true) {
      patches.push(best);
    }
  }
  return patches;
};

/** How many errors can be repaired in a block without a guess. */
const mostErrors = (
  length: number,
  { checks, reserved = 0, field, least }: Means
): number => {
  let errors = 0;
  while (
    2 * (errors + 1) <= checks - reserved &&
    certainty(length, checks, 0, errors + 1, field) >= least
  ) {
    errors++;
  }
  return errors;
};

/** What a guess costs, in bits, and how many codewords of a block can be done without if it does. */
const limitsOf = ({
  checks,
  reserved = 0,
  field,
  least
}: Means): { cost: number; spare: number } => {
  const cost = checks < FEW_CHECKS ? COST.few : COST.more;
  const held = Math.ceil((least + cost) / Math.log2(field.size));
  return { cost, spare: Math.max(0, checks - Math.max(reserved, held)) };
};

const makeGuesses = (
  plan: Plan,
  means: Means,
  expired: () => boolean
): readonly Patch[] | null => {
  const { cost, spare } = limitsOf(means);
  const length = 1 + Math.max(...plan.placeOf.map(([, position]) => position));
  // In the smallest symbols a guess could do without no more than error correction finds by itself.
  if (spare <= mostErrors(length, means)) return [];
  const most = 2 ** cost;

  const count = createCounter(plan);
  const found = new Map<string, Patch>();
  for (const share of SHARES) {
    const spent = Math.max(1, Math.round(share * spare));
    for (const shapesOver of [squaresOver, stripsOver]) {
      const made = letOut(
        shapesOver(plan, spent / length),
        (areas) => count(areas, spent),
        expired
      );
      if (made === null) return null;
      const fresh = new Map(
        made.map((patch) => [
          patch
            .map((positions) => positions.toSorted((a, b) => a - b))
            .join(`;`),
          patch
        ])
      );
      for (const name of found.keys()) fresh.delete(name);
      if (found.size + fresh.size > most) continue;
      for (const [name, patch] of fresh) found.set(name, patch);
    }
  }
  return [...found.values()];
};

/** The guesses made last for a symbol, for the next attempt at it. */
const LAST = new WeakMap<
  Plan,
  readonly [checks: number, guesses: readonly Patch[]]
>();

/** What may be lying over a symbol, the largest first, or `null` if `expired` turns true on the way. */
const guessPatches = (
  plan: Plan,
  means: Means,
  expired: () => boolean
): readonly Patch[] | null => {
  const last = LAST.get(plan);
  if (last?.[0] === means.checks) return last[1];
  const guesses = makeGuesses(plan, means, expired);
  if (guesses !== null) LAST.set(plan, [means.checks, guesses]);
  return guesses;
};

/** Which codewords were never read, and so are to be left out, given what was read of each: -1 if nothing. */
export const unreadOf = (values: ArrayLike<number>): number[] =>
  GUESSING.isOn
    ? Array.from(values).flatMap((value, i) => (value < 0 ? [i] : []))
    : [];

/** Codewords as they were read. */
export type Block = Uint8Array | Uint16Array;

/** A block that was repaired, and the {@link certainty} of it. */
export interface Repair {
  readonly codewords: Block;
  readonly bits: number;
  /** Whether that took a guess at which codewords to do without. */
  readonly isGuessed?: boolean;
}

/** Which codewords touch one that was wrong in a block that has been repaired, by block, with those that touch the most first. */
const besideDamage = (
  blocks: readonly Block[],
  repairs: ReadonlyArray<Repair | undefined>,
  { columns, codewordOf, placeOf }: Plan
): Patch => {
  const isWrong = placeOf.map(([block, position]) => {
    const repaired = repairs[block]?.codewords;
    return (
      repaired !== undefined && repaired[position] !== blocks[block][position]
    );
  });
  const touches = new Uint16Array(placeOf.length);
  for (let i = 0; i < codewordOf.length; i++) {
    if (codewordOf[i] < 0 || !isWrong[codewordOf[i]]) continue;
    const x = i % columns;
    for (let row = i - x - columns; row <= i - x + columns; row += columns) {
      for (let to = Math.max(0, x - 1); to <= x + 1 && to < columns; to++) {
        const beside = codewordOf[row + to] ?? -1;
        if (beside >= 0) touches[beside]++;
      }
    }
  }
  const patch = blocks.map((): number[] => []);
  const most = Array.from(touches.keys())
    .filter((codeword) => touches[codeword] > 0)
    .toSorted((a, b) => touches[b] - touches[a]);
  for (const codeword of most) {
    const [block, position] = placeOf[codeword];
    patch[block].push(position);
  }
  return patch;
};

/** How many codewords to make guesses for in one image, because it takes time: hundreds of attempts at the smallest symbols, and eight at the largest Aztec code. */
const MOST_CODEWORDS = 13_000;

/** What has been guessed at so far in one image. */
export class Attempts {
  /** The codewords that guesses were made for, which would come to nothing again. */
  readonly tried = new Set<string>();
  /** How likely it was that any of the guesses so far would repair random codewords. */
  risk = 0;
  /** What a guess has to leave over by now beyond what the first ones had to, in bits. */
  more = 0;
  /** The share of the risk there may be in all that may be used up before a guess has to leave more. */
  #share = 0.5;

  /** How many more codewords to make guesses for. */
  left = MOST_CODEWORDS;

  /**
   * Take on the risk of one more guess, unless that is a guess that cannot come to anything.
   *
   * `riskOf` tells how large it is if the guess has to leave some bits more, and `most` how large all of them together may be. Half of that is for guesses that leave as little as they may. Then each has to leave `step` more, half of what is left is for those, and so on. So the sum never gets there, and a symbol that is come to after many others still has guesses made for it, that do without a codeword or two less.
   */
  take(riskOf: (more: number) => number, most: number, step: number): boolean {
    let risk = riskOf(this.more);
    while (this.risk + risk > this.#share * most) {
      this.more += step;
      this.#share += (1 - this.#share) / 2;
      risk = riskOf(this.more);
    }
    this.risk += risk;
    return risk > 0;
  }
}

/** How likely a guess is to repair a block of random codewords, given how many of them it leaves out and the certainty it is not accepted without. */
const createRisk = (
  length: number,
  { checks, reserved = 0, field }: Means
): ((erased: number, least: number) => number) => {
  const known = new Map<string, number>();
  return (erased, least) => {
    const name = `${erased} ${least}`;
    let risk = known.get(name);
    if (risk === undefined) {
      risk = 0;
      for (let errors = 0; 2 * errors + erased <= checks - reserved; errors++) {
        const bits = certainty(length, checks, erased, errors, field);
        if (bits >= least) risk += 2 ** -bits;
      }
      known.set(name, risk);
    }
    return risk;
  };
};

/**
 * Tells whether a guess could have repaired the blocks that were repaired without it.
 *
 * What lies over a symbol lies over all of its blocks. If one of them has more wrong outside the area than the guess could have repaired in it, then something else is the matter with the symbol, and that the guess repairs another block says nothing.
 */
const createWitness = (
  blocks: readonly Block[],
  repairs: ReadonlyArray<Repair | undefined>,
  { checks, reserved = 0, field }: Means,
  least: number
): ((guess: Patch) => boolean) => {
  const repaired = blocks.flatMap((read, block) => {
    const codewords = repairs[block]?.codewords;
    if (codewords === undefined) return [];
    const isWrong = Array.from(read, (value, i) => value !== codewords[i]);
    return [{ block, isWrong, count: isWrong.filter(Boolean).length }];
  });
  return (guess) =>
    repaired.every(({ block, isWrong, count }) => {
      const erased = guess[block];
      const errors = count - erased.filter((at) => isWrong[at]).length;
      return (
        2 * errors + erased.length <= checks - reserved &&
        certainty(isWrong.length, checks, erased.length, errors, field) >= least
      );
    });
};

/** Repairs blocks doing without some codewords, if that leaves enough to vouch for the result. */
const createRepairer = (
  blocks: readonly Block[],
  { checks, reserved = 0, field }: Means,
  expired: () => boolean
): ((
  block: number,
  erased: readonly number[],
  least: number
) => Repair | undefined) => {
  const syndromes = blocks.map((): Uint16Array | null | undefined => undefined);
  return (block, erased, least) => {
    const codewords = blocks[block].slice();
    syndromes[block] ??= syndromesOf(codewords, checks, field);
    const errors = repairBlock(
      codewords,
      checks,
      erased,
      reserved,
      field,
      expired,
      syndromes[block]
    );
    if (errors < 0) return undefined;
    const bits = certainty(
      codewords.length,
      checks,
      erased.length,
      errors,
      field
    );
    return bits < least ? undefined : { codewords, bits, isGuessed: true };
  };
};

const isWhole = (
  blocks: readonly Block[],
  repairs: ReadonlyArray<Repair | undefined>
): boolean => blocks.every((_, block) => repairs[block] !== undefined);

/**
 * Repair blocks by what was wrong in the ones that were repaired already, for as long as that repairs another.
 *
 * `repairs` has those, and the others are added to it as they are solved. Returns whether that is all of them. Each is one more guess, or a few, so it has to leave as much as the most guesses would.
 */
export const repairBeside = (
  blocks: readonly Block[],
  repairs: Array<Repair | undefined>,
  plan: Plan,
  means: Means,
  expired: () => boolean
): boolean => {
  if (!GUESSING.isOn) return isWhole(blocks, repairs);
  const { cost, spare } = limitsOf(means);
  const repair = createRepairer(blocks, means, expired);
  let isFurther = repairs.some((block) => block !== undefined);
  while (isFurther && !isWhole(blocks, repairs)) {
    isFurther = false;
    const beside = besideDamage(blocks, repairs, plan);
    for (const [block, positions] of beside.entries()) {
      if (repairs[block] !== undefined || positions.length === 0) continue;
      if (expired()) return false;
      repairs[block] = repair(
        block,
        positions.slice(0, spare),
        means.least + cost
      );
      if (repairs[block] !== undefined) isFurther = true;
    }
  }
  return isWhole(blocks, repairs);
};

/**
 * Repair the blocks of a symbol that error correction could not repair by itself, as if something lay over the symbol.
 *
 * It lies in one place, so a guess has to repair every block that is left, and has to account for what was wrong in the others. `repairs` has those, and the ones that are left are added to it if there is such a guess. Returns whether there is. It gives up when `expired` turns true.
 */
export const repairCovered = (
  blocks: readonly Block[],
  repairs: Array<Repair | undefined>,
  plan: Plan,
  means: Means,
  attempts: Attempts,
  expired: () => boolean
): boolean => {
  if (!GUESSING.isOn || attempts.left <= 0) return false;
  /** The blocks that are left, the one that failed last first, since it is the likeliest to fail again. */
  const left = Array.from(blocks.keys()).filter(
    (block) => repairs[block] === undefined
  );
  const name = [left, ...blocks].map((part) => part.join(`,`)).join(`;`);
  if (attempts.tried.has(name)) return false;
  attempts.tried.add(name);
  attempts.left -= plan.placeOf.length;

  const guesses = guessPatches(plan, means, expired);
  if (guesses === null) return false;
  const repair = createRepairer(blocks, means, expired);
  const least = means.least + limitsOf(means).cost;
  const risks = blocks.map(({ length }) => createRisk(length, means));
  const accountsFor = createWitness(blocks, repairs, means, least);
  for (const guess of guesses) {
    if (!accountsFor(guess)) continue;
    const solved: Array<readonly [block: number, repair: Repair]> = [];
    for (const [i, block] of left.entries()) {
      if (expired()) return false;
      const erased = guess[block];
      // All the guesses in an image together are to be no likelier to go wrong than a single repair is.
      const isPossible = attempts.take(
        (more) => risks[block](erased.length, least + more),
        2 ** -means.least,
        Math.log2(means.field.size)
      );
      const repaired = isPossible
        ? repair(block, erased, least + attempts.more)
        : undefined;
      if (repaired === undefined) {
        left.splice(i, 1);
        left.unshift(block);
        break;
      }
      solved.push([block, repaired]);
    }
    if (solved.length < left.length) continue;
    for (const [block, repaired] of solved) repairs[block] = repaired;
    return true;
  }
  return false;
};

/** Plans that are kept: enough for the two readings of a symbol that its size or its format may leave open. */
const KEPT_PLANS = 2;

/** Keep the last plans that were drawn, since a symbol is attempted more than once. The guesses are kept with them, and are a megabyte for the largest symbols, so there are no more than {@link KEPT_PLANS}. */
export const keepPlans = <Key extends readonly unknown[], Drawn extends Plan>(
  draw: (...key: Key) => Drawn
): ((...key: Key) => Drawn) => {
  const kept: Array<readonly [key: Key, plan: Drawn]> = [];
  return (...key) => {
    const known = kept.find(([other]) =>
      other.every((part, i) => part === key[i])
    );
    if (known !== undefined) return known[1];
    const plan = draw(...key);
    kept.unshift([key, plan]);
    kept.length = Math.min(kept.length, KEPT_PLANS);
    return plan;
  };
};
