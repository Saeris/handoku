import { describe, expect, it, vi } from "vite-plus/test";
import { createHanXinDecoder } from "../hanxin/decoder.js";
import { SHAPES } from "../shapes.js";
import { sizeOf } from "../hanxin/layout.js";
import type { GrayImage } from "../types.js";
import {
  encodeWithBwip,
  rowsOf,
  scrambleData,
  type Kind
} from "./helpers/han-xin.js";
import { randoms } from "./helpers/linear.js";
import { photograph, photographWrapped } from "./render.js";

/** How many readings each try to decode was told of, and the shades of every image that modules were looked at in. */
const { seen } = vi.hoisted(() => ({
  seen: { readings: [] as number[], shades: [] as number[] }
}));

vi.mock(import(`../hanxin/decode-matrix.js`), async (original) => {
  const module = await original();
  return {
    ...module,
    decodeData: (soft, version, info, options) => {
      seen.readings.push(options?.readings ?? 0);
      return module.decodeData(soft, version, info, options);
    }
  };
});
vi.mock(import(`../shapes.js`), async (original) => {
  const module = await original();
  return {
    ...module,
    sampleGrid: (image, grid) => {
      seen.shades.push(new Set(image.data).size);
      return module.sampleGrid(image, grid);
    }
  };
});

/** Everything about it is sound but the data. */
const KIND: Kind = { version: 5, level: 1, mask: 0 };
const SPOILT = rowsOf(
  scrambleData(encodeWithBwip(`4207`, KIND), KIND, randoms(9))
);
const decoder = createHanXinDecoder({
  polarity: `dark-on-light`,
  timeBudgetMs: 0
});

/** What goes on while an image that holds nothing to read is looked at. */
const workOn = (image: GrayImage): typeof seen => {
  Object.assign(seen, { readings: [], shades: [] });
  expect(decoder.decode(image)).toBeNull();
  return seen;
};

/** At four pixels a module, with paper round it. */
const upright = (modules: readonly (readonly boolean[])[]): GrayImage => {
  const far = 20 + 4 * modules.length;
  return photograph(modules, {
    width: far + 20,
    height: far + 20,
    corners: [
      { x: 20, y: 20 },
      { x: far, y: 20 },
      { x: far, y: far },
      { x: 20, y: far }
    ]
  });
};

describe(`the readings of a Han Xin symbol that will not decode`, () => {
  it(`ask for more certainty each time, because each is another chance for random modules to pass`, () => {
    const { readings } = workOn(upright(SPOILT));
    expect(readings[0]).toBe(0);
    expect(readings.length).toBeGreaterThan(1);
    const [, ...later] = readings;
    expect(Math.min(...later)).toBeGreaterThan(0);
  });

  it.runIf(SHAPES.isOn)(
    `ask for that of 64 readings from the first bent grid on, because its shape is a guess and there are more to come`,
    () => {
      const wrapping = { module: 5, way: 0, turn: 0.5 };
      const { readings } = workOn(photographWrapped(SPOILT, wrapping));
      // The flat ones are counted, and there are never so many.
      const bent = readings.filter((count) => count >= 63);
      expect(bent.length).toBeGreaterThan(1);
      expect(Math.max(...bent)).toBe(63);
      expect(readings.length).toBeGreaterThan(bent.length);
    }
  );

  it(`are not begun where only the corners are those of a symbol, because error correction is what takes the longest`, () => {
    const large: Kind = { ...KIND, version: 30 };
    const size = sizeOf(large.version);
    const random = randoms(4);
    // A third of everything else is wrong, the lines too. That is few enough for a grid to be laid.
    const corners = rowsOf(encodeWithBwip(`4207`, large)).map((row, y) =>
      row.map((isDark, x) => {
        const isCorner =
          Math.min(x, size - 1 - x) < 9 && Math.min(y, size - 1 - y) < 9;
        return isDark !== (!isCorner && random() < 0.35);
      })
    );
    const { readings } = workOn(upright(corners));
    expect(readings).toStrictEqual([]);
  });

  it(`see each module as either dark or light, as the threshold of the image has it`, () => {
    const { shades } = workOn(upright(SPOILT));
    expect(shades.length).toBeGreaterThan(0);
    expect(Math.max(...shades)).toBe(2);
  });
});
