/**
 * Reading a symbol that something lies over, without looking for what does.
 *
 * A label, a fingertip or a glint takes out one compact part of a symbol, and error correction repairs about twice as much of it when told which codewords to do without. Nothing here looks at the image to find that part. It is guessed: a square is laid over one place of the symbol after another, as large as error correction can spare, and the codewords under it are left out. A guess that misses leaves more damage than can be repaired and so comes to nothing, and one that has nearly all of the damage under it gives a block that adds up. Error correction does the looking.
 *
 * Larger symbols are dealt out to several blocks, whose codewords lie between each other. One that can be repaired by itself shows which of its codewords were wrong, and then what touches those in print is the first guess for the other blocks. That follows damage of any shape, a scratch as well as a label.
 *
 * Every guess is also a chance for a block to add up that should not, so the more there are, the more a repair has to have left over to be believed.
 *
 * All of that is in this file, and {@link repairCovered} is all that the readers know of it, with {@link unreadOf} for the codewords that PDF417 may have found no trace of. If one did nothing but return `false`, and the other but return nothing, they would go by error correction alone.
 */

import type { Field } from "./qr/galois.js";
import { certainty, repairBlock } from "./qr/reed-solomon.js";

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

interface Guesses {
  readonly patches: readonly Patch[];
  /** The certainty that a repair by one of these is not to be accepted without. All of them together are then as unlikely to go wrong as a single repair is. */
  readonly least: number;
}

const NONE: Guesses = { patches: [], least: Infinity };

/** Sizes to guess, as shares of the codewords that can be spared. The larger ones cover the most and the smaller ones leave something over for damage elsewhere. */
const SHARES = [1, 0.75, 0.5];
/** How far apart to lay the squares, as a share of their side. */
const STEP = 0.34;
/** Where there are fewer check codewords than this, each is dear, and it pays to make do with fewer guesses. */
const FEW_CHECKS = 16;
/** What the number of guesses may cost, in bits, with few check codewords and with more: 64 guesses and 256. */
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

/** What guessing may cost, in bits, and how many codewords of a block can be done without if it does. */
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
): Guesses | null => {
  const { least } = means;
  const { cost, spare } = limitsOf(means);
  const length = 1 + Math.max(...plan.placeOf.map(([, position]) => position));
  // In the smallest symbols a guess could do without no more than error correction finds by itself.
  if (spare <= mostErrors(length, means)) return NONE;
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
  return {
    patches: [...found.values()],
    least: least + Math.log2(Math.max(1, found.size))
  };
};

/** The guesses made last for a symbol, for the next attempt at it. */
const LAST = new WeakMap<Plan, readonly [checks: number, guesses: Guesses]>();

/** What may be lying over a symbol, the largest first, or `null` if `expired` turns true on the way. */
const guessPatches = (
  plan: Plan,
  means: Means,
  expired: () => boolean
): Guesses | null => {
  const last = LAST.get(plan);
  if (last?.[0] === means.checks) return last[1];
  const guesses = makeGuesses(plan, means, expired);
  if (guesses !== null) LAST.set(plan, [means.checks, guesses]);
  return guesses;
};

/** Which codewords were never read, and so are to be left out, given what was read of each: -1 if nothing. */
export const unreadOf = (values: ArrayLike<number>): number[] =>
  Array.from(values).flatMap((value, i) => (value < 0 ? [i] : []));

/** Codewords as they were read. */
export type Block = Uint8Array | Uint16Array;

/** A block that was repaired, and the {@link certainty} of it. */
export interface Repair {
  readonly codewords: Block;
  readonly bits: number;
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

/**
 * Repair the blocks of a symbol that error correction could not repair by itself, as if something lay over the symbol.
 *
 * `repairs` has the blocks that need nothing more, and the others are added to it as they are solved. Returns whether that is all of them. It gives up at the first block that no guess helps with, and when `expired` turns true.
 */
export const repairCovered = (
  blocks: readonly Block[],
  repairs: Array<Repair | undefined>,
  plan: Plan,
  means: Means,
  expired: () => boolean
): boolean => {
  const { checks, reserved = 0, field } = means;
  const { cost, spare } = limitsOf(means);
  const isWhole = (): boolean =>
    blocks.every((_, block) => repairs[block] !== undefined);
  const repair = (block: number, patch: Patch, bits: number): boolean => {
    const codewords = blocks[block].slice();
    const erased = patch[block];
    const errors = repairBlock(
      codewords,
      checks,
      erased,
      reserved,
      field,
      expired
    );
    if (errors < 0) return false;
    const found = certainty(
      codewords.length,
      checks,
      erased.length,
      errors,
      field
    );
    if (found < bits) return false;
    repairs[block] = { codewords, bits: found };
    return true;
  };

  /** Go by the blocks that were repaired, for as long as that repairs another. It is one more guess, or a few, so it has to leave as much as the most guesses would. */
  const follow = (): void => {
    let isFurther = repairs.some((block) => block !== undefined);
    while (isFurther && !isWhole()) {
      isFurther = false;
      const beside = besideDamage(blocks, repairs, plan).map((positions) =>
        positions.slice(0, spare)
      );
      for (const [block, positions] of beside.entries()) {
        if (repairs[block] !== undefined || positions.length === 0) continue;
        if (expired()) return;
        if (repair(block, beside, means.least + cost)) isFurther = true;
      }
    }
  };

  follow();
  if (isWhole()) return true;
  const guesses = guessPatches(plan, means, expired);
  if (guesses === null) return false;
  for (const block of blocks.keys()) {
    if (repairs[block] !== undefined) continue;
    let patch: Patch | undefined;
    for (const guess of guesses.patches) {
      if (expired()) return false;
      if (!repair(block, guess, guesses.least)) continue;
      patch = guess;
      break;
    }
    if (patch === undefined) return false;
    // What lies over one block lies over the others, and there this is no longer one guess of many.
    for (const other of blocks.keys()) {
      if (repairs[other] === undefined) repair(other, patch, means.least);
    }
    follow();
  }
  return true;
};

/** Plans that are kept: enough for the two readings of a symbol that its size or its format may leave open. */
const KEPT_PLANS = 2;

/** Keep the last plans that were drawn, since a symbol is attempted more than once. The guesses are kept with them, and are a megabyte for the largest symbols, so there are no more than {@link KEPT_PLANS}. */
export const keepPlans = <Key extends readonly unknown[]>(
  draw: (...key: Key) => Plan
): ((...key: Key) => Plan) => {
  const kept: Array<readonly [key: Key, plan: Plan]> = [];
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
