import { encodeQR } from "etiket/qr";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { binarize } from "../binarize.js";
import { createQrDecoder } from "../qr/decoder.js";
import { detectFinders } from "../qr/finders.js";
import { growMesh, realignMesh, sampleMesh } from "../qr/mesh.js";
import { decodeSoft } from "../qr/soft-decode.js";
import { equalize, softModules } from "../qr/soft-modules.js";
import { rankTrios } from "../qr/trios.js";
import type { Pose } from "../qr/pose.js";
import { noise, render, scramble } from "./render.js";

const MODULE = 4;
const MATRIX = scramble(encodeQR(`HANDOKU`, { version: 6 }), noise(4));
const SIZE = MATRIX.length;
/** Finders that look right around data that will never read: what a decoder spends longest on. */
const UNREADABLE = render(MATRIX, MODULE);

const finderAt = (column: number, row: number): Pose => ({
  x: (column + 4) * MODULE - 0.5,
  y: (row + 4) * MODULE - 0.5,
  ux: MODULE,
  uy: 0,
  vx: 0,
  vy: MODULE,
  score: 1
});
const TRIO = {
  topLeft: finderAt(3.5, 3.5),
  topRight: finderAt(SIZE - 3.5, 3.5),
  bottomLeft: finderAt(3.5, SIZE - 3.5)
};

const never = (): boolean => false;
const grown = () => {
  const mesh = growMesh(UNREADABLE, TRIO, SIZE, {}, never);
  if (mesh === null) throw new Error(`The mesh did not grow`);
  return mesh;
};

/** A clock that runs out at the `count`th look. */
const runsOutAt = (count: number) => {
  let looks = 0;
  return {
    expired: (): boolean => ++looks >= count,
    looks: (): number => looks
  };
};

/**
 * A viewfinder calls the decoder between frames, so running over its budget is a frozen preview.
 *
 * What bounds the overrun is how much work is done between looks at the clock. That can be counted, where the time it takes depends on the machine and on what else it is doing. Each step is held to two things: it looks often enough, and it stops at once when told to.
 */
describe(`steps that take long enough to overrun`, () => {
  const mesh = grown();
  const nodes = (mesh.cells + 1) ** 2;
  const soft = softModules(sampleMesh(UNREADABLE, mesh), SIZE);
  const matrix = binarize(UNREADABLE);
  const finders = detectFinders(matrix);

  it.each([
    [
      `the finder search, every few rows`,
      matrix.height / 16 - 1,
      (expired: () => boolean) => detectFinders(matrix, expired).length === 0
    ],
    [
      `weighing which finders belong together, before each trio`,
      finders.length + 1,
      (expired: () => boolean) =>
        rankTrios(UNREADABLE, finders, expired).length === 0
    ],
    [
      `growing a mesh, at every node that is not part of a finder`,
      nodes - 3 * 4,
      (expired: () => boolean) =>
        growMesh(UNREADABLE, TRIO, SIZE, {}, expired) === null
    ],
    [
      `realigning a mesh, at every node`,
      nodes,
      (expired: () => boolean) =>
        realignMesh(UNREADABLE, mesh, soft, expired) === null
    ],
    [
      `undoing blur, every round`,
      4,
      (expired: () => boolean) => equalize(soft, SIZE, expired) !== null
    ],
    [
      `repairing blocks, after each that fails`,
      2,
      (expired: () => boolean) =>
        decodeSoft(soft, SIZE, new Map(), expired) === null
    ]
  ])(`%s`, (_, least, stopped) => {
    const patient = runsOutAt(Infinity);
    stopped(patient.expired);
    expect(patient.looks()).toBeGreaterThanOrEqual(Math.floor(least));

    for (const count of [1, 2, Math.floor(least)]) {
      const clock = runsOutAt(count);
      expect(stopped(clock.expired)).toBe(true);
      // One more look is a caller noticing. Any beyond that is work done after time was up.
      expect(clock.looks()).toBeLessThanOrEqual(count + 1);
    }
  });

  it(`stops relaxing a mesh between passes, not only while it grows`, () => {
    const patient = runsOutAt(Infinity);
    growMesh(UNREADABLE, TRIO, SIZE, {}, patient.expired);
    // One look for each node that is not one of the four a finder covers, then one for each of three passes.
    expect(patient.looks()).toBe(nodes - 3 * 4 + 3);

    const last = runsOutAt(patient.looks() - 2);
    expect(growMesh(UNREADABLE, TRIO, SIZE, {}, last.expired)).toBeNull();
    expect(last.looks()).toBe(patient.looks() - 2);
  });
});

/** How often the clock is looked at after it jumps past any deadline, which it does at the `count`th look. */
const lateAt = (count: number): number => {
  let looks = 0;
  const clock = vi
    .spyOn(performance, `now`)
    .mockImplementation(() => (++looks >= count ? 1e9 : 0));
  expect(createQrDecoder({ timeBudgetMs: 120 }).decode(UNREADABLE)).toBeNull();
  clock.mockRestore();
  return looks - count;
};

describe(`a frame with no time left`, () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it(`is given up before any scale of it is made, since shrinking a large frame is already a step`, () => {
    // Large enough to be searched at every scale.
    const large = render(MATRIX, 24);
    let looks = 0;
    // The first look sets the deadline and the next finds it past.
    vi.spyOn(performance, `now`).mockImplementation(() => 1e6 * looks++);

    expect(createQrDecoder({ timeBudgetMs: 120 }).decode(large)).toBeNull();

    expect(looks).toBe(2);
  });

  it(`does not start another attempt at a symbol it has just failed to read`, () => {
    // WHY: every step can stop promptly and the decoder still run on, if what called it goes ahead with the next one.
    // Past the finder search and into the first mesh, and then into the repairs of what it leads to, where nothing is left to look at but the way out. Two of the looks are for the readings that were left for later.
    for (const count of [150, 200, 250, 400]) {
      expect(lateAt(count)).toBeLessThanOrEqual(9);
    }
  });
});
