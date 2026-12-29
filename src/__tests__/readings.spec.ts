import { describe, expect, it, vi } from "vite-plus/test";
import type { Attempts } from "../patches.js";
import { Leftovers, readEachWay, shareWrong } from "../readings.js";

const never = (): boolean => false;

/** Something to try later that takes note of it, and comes to `result`. */
const noting =
  <T>(notes: string[], name: string, result: T | null = null) =>
  (attempts: Attempts): T | null => {
    notes.push(name);
    attempts.tried.add(name);
    attempts.left -= 100;
    return result;
  };

const shout = (text: string): string => `${text}!`;

describe(`readings that came to nothing`, () => {
  it(`are tried again starting with the ones that look most like a symbol, because there is seldom time for all`, () => {
    const notes: string[] = [];
    const leftovers = new Leftovers<string>();
    leftovers.leave(0.3, noting(notes, `poor`, `text`));
    leftovers.leave(0.1, noting(notes, `good`));
    leftovers.leave(0.4, noting(notes, `worse`));
    leftovers.leave(0.2, noting(notes, `fair`));
    expect(leftovers.retry(never)).toBe(`text`);
    expect(notes).toStrictEqual([`good`, `fair`, `poor`]);
  });

  it(`are tried once each, and as many at a time as asked for`, () => {
    const notes: string[] = [];
    const leftovers = new Leftovers<string>();
    for (const name of [`a`, `b`, `c`]) leftovers.leave(0, noting(notes, name));
    expect(leftovers.retry(never, 1)).toBeNull();
    expect(notes).toHaveLength(1);
    leftovers.retry(never);
    leftovers.retry(never);
    expect(notes).toHaveLength(3);
  });

  it(`do not count if they are the same codewords again, because that costs nothing`, () => {
    const notes: string[] = [];
    const leftovers = new Leftovers<string>();
    leftovers.leave(0, noting(notes, `same`));
    leftovers.leave(0, noting(notes, `same`));
    leftovers.leave(0, noting(notes, `other`));
    leftovers.retry(never, 2);
    expect(notes).toStrictEqual([`same`, `same`, `other`]);
  });

  it(`are given up on when time is up, or when as much has been guessed at as may be in one image`, () => {
    const notes: string[] = [];
    const leftovers = new Leftovers<string>();
    for (let i = 0; i < 10; i++) leftovers.leave(0, noting(notes, `${i}`));
    let looks = 0;
    leftovers.retry(() => ++looks > 2);
    expect(notes).toHaveLength(2);
    leftovers.leave(0, (attempts) => {
      attempts.left = 0;
      return null;
    });
    leftovers.retry(never);
    expect(notes.length).toBeLessThanOrEqual(10);
    const before = notes.length;
    leftovers.leave(0, noting(notes, `late`));
    leftovers.retry(never);
    expect(notes).toHaveLength(before);
  });

  it(`are kept to the best few, because a photograph of print can have thousands`, () => {
    const notes: string[] = [];
    const leftovers = new Leftovers<string>();
    for (let i = 100; i > 0; i--) {
      leftovers.leave(i / 100, noting(notes, `${i}`));
    }
    leftovers.retry(never);
    expect(notes).toStrictEqual(
      Array.from({ length: 16 }, (_, i) => `${i + 1}`)
    );
  });

  it(`wait to be read as symbols that are not flat until asked for, once each and in order, because that takes long and most of them are no symbols`, () => {
    const notes: string[] = [];
    const leftovers = new Leftovers<string>();
    for (const name of [`a`, `b`, `c`]) {
      leftovers.bend(() => {
        notes.push(name);
        return name === `b` ? `text` : null;
      });
    }
    expect(leftovers.retry(never)).toBeNull();
    expect(notes).toStrictEqual([]);
    expect(leftovers.readBent(() => true)).toBeNull();
    expect(notes).toStrictEqual([]);
    expect(leftovers.readBent(never)).toBe(`text`);
    expect(leftovers.readBent(never)).toBeNull();
    expect(notes).toStrictEqual([`a`, `b`, `c`]);
  });

  it(`of a symbol read as one that is not flat are finished like any other of it, and tried as if something lay over it before the next`, () => {
    const notes: string[] = [];
    const leftovers = new Leftovers<string>();
    leftovers.ofOne<string>((some) => {
      some.bend(() => `bent`);
      return null;
    }, shout);
    expect(leftovers.readBent(never)).toBe(`bent!`);
    leftovers.ofOne<string>((some) => {
      some.bend((again) => {
        again.leave(0.1, noting(notes, `covered`, `both`));
        return null;
      });
      return null;
    }, shout);
    leftovers.bend(() => {
      notes.push(`next`);
      return null;
    });
    expect(leftovers.readBent(never)).toBe(`both!`);
    expect(notes).toStrictEqual([`covered`]);
  });

  it(`of one symbol are finished in the same way when they are read later, and share what may be guessed at in the image`, () => {
    const notes: string[] = [];
    const leftovers = new Leftovers<string>();
    const later = leftovers.ofOne<string>((some) => {
      some.leave(0.1, noting(notes, `first`, `later`));
      return null;
    }, shout);
    expect(later).toBeNull();
    expect(leftovers.ofOne<string>(() => `now`, shout)).toBe(`now!`);
    expect(leftovers.retry(never)).toBe(`later!`);

    const all = new Set<Attempts>();
    const note = (attempts: Attempts): null => {
      all.add(attempts);
      return null;
    };
    for (let symbol = 0; symbol < 2; symbol++) {
      leftovers.ofOne<string>((some) => {
        some.leave(0, note);
        return some.retry(never);
      }, shout);
    }
    leftovers.leave(0, note);
    leftovers.retry(never);
    expect(all.size).toBe(1);
  });
});

const steps = () => ({
  judge: vi.fn<(grays: Float32Array) => Float32Array>((grays) =>
    grays.map((gray) => gray + 1)
  ),
  sharpen: vi.fn<(soft: Float32Array) => Float32Array>((soft) =>
    soft.map((value) => 10 * value)
  ),
  decode: vi.fn<(soft: Float32Array) => string | null>((soft) =>
    soft[0] === 20 ? `text` : null
  ),
  leave: vi.fn<(soft: Float32Array) => void>()
});

describe(`reading modules in more ways than one`, () => {
  it(`takes blur out if they do not read as they look, and leaves what did not read for later`, () => {
    const ways = steps();
    expect(readEachWay(Float32Array.of(1), ways, never)).toBe(`text`);
    expect(ways.leave.mock.calls).toStrictEqual([[Float32Array.of(2)]]);
    const both = steps();
    expect(readEachWay(Float32Array.of(3), both, never)).toBeNull();
    expect(both.leave.mock.calls).toStrictEqual([
      [Float32Array.of(4)],
      [Float32Array.of(40)]
    ]);
  });

  it(`does not take blur out once time is up, because for a large symbol that is a step of its own`, () => {
    const ways = steps();
    expect(readEachWay(Float32Array.of(1), ways, () => true)).toBeNull();
    expect(ways.sharpen).not.toHaveBeenCalled();
  });

  it(`goes by the modules whose colour is known to say how much is wrong`, () => {
    const soft = Float32Array.of(1, -1, 1, -1, 1);
    expect(shareWrong(soft, Uint8Array.of(1, 1, 0, 0, 2))).toBe(0.5);
  });
});
