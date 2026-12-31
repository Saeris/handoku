import { describe, expect, it } from "vite-plus/test";
import { binarizeAt } from "../binarize.js";
import { fitTransform } from "./helpers/fit-transform.js";
import type { GrayImage } from "../types.js";

describe(`fitting a plane to measured points`, () => {
  it(`recovers a transform exactly from its own output`, () => {
    // WHY: a transposed or mis-indexed homography still produces plausible-looking numbers, so the solver cannot be checked by eye. Round-tripping points through a known transform catches that.
    const known = {
      a11: 2.5,
      a21: 0.3,
      a31: 17,
      a12: -0.4,
      a22: 2.1,
      a32: 23,
      a13: 0.0004,
      a23: 0.0002,
      a33: 1
    };

    const project = (x: number, y: number): { x: number; y: number } => {
      const w = known.a13 * x + known.a23 * y + known.a33;
      return {
        x: (known.a11 * x + known.a21 * y + known.a31) / w,
        y: (known.a12 * x + known.a22 * y + known.a32) / w
      };
    };

    const samples = [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
      [0.3, 0.7],
      [0.8, 0.2]
    ] as const;

    const fitted = fitTransform(
      samples.map(([x, y]) => ({
        source: { x, y },
        target: project(x, y)
      }))
    );
    expect(fitted).not.toBeNull();

    for (const [x, y] of [
      [0.15, 0.85],
      [0.5, 0.5],
      [0.95, 0.05]
    ] as const) {
      const expected = project(x, y);
      const w = fitted!.a13 * x + fitted!.a23 * y + fitted!.a33;
      expect((fitted!.a11 * x + fitted!.a21 * y + fitted!.a31) / w).toBeCloseTo(
        expected.x,
        4
      );
      expect((fitted!.a12 * x + fitted!.a22 * y + fitted!.a32) / w).toBeCloseTo(
        expected.y,
        4
      );
    }
  });
});

describe(`binarizing at a chosen threshold`, () => {
  it(`thresholds exactly where told`, () => {
    // WHY: the linear reader sweeps thresholds, and a binarizer that adjusted the value it was given would collapse the sweep back to one choice.
    const image: GrayImage = {
      data: new Uint8ClampedArray([10, 100, 140, 250]),
      width: 2,
      height: 2
    };

    expect([...binarizeAt(image, 120).bits]).toEqual([1, 1, 0, 0]);
    expect([...binarizeAt(image, 50).bits]).toEqual([1, 0, 0, 0]);
  });
});
