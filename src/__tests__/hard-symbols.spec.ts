import { setImmediate } from "node:timers/promises";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { encodeQR } from "etiket/qr";
import { describe, expect, it } from "vite-plus/test";
import { blur } from "../binarize.js";
import { createQrDecoder } from "../qr/decoder.js";
import { SHAPES } from "../shapes.js";
import type { GrayImage } from "../types.js";
import { cover, noise, photograph, render, scramble } from "./render.js";

const TEXT = `https://example.com/link?user_code=TFKS`;

const read = (image: GrayImage): string | undefined =>
  createQrDecoder({ timeBudgetMs: 0 }).decode(image)?.value;

const square = (
  left: number,
  top: number,
  side: number
): Parameters<typeof photograph>[1]["corners"] => [
  { x: left, y: top },
  { x: left + side, y: top },
  { x: left + side, y: top + side },
  { x: left, y: top + side }
];

/** Each of these is one way that photographs of real symbols fail, reduced to a drawing. */
describe(`symbols that are hard to read`, () => {
  it(`reads a symbol blurred until neighbouring modules run together`, () => {
    // WHY: at this blur a lone light module between dark ones is darker than the threshold, so every reading of one module at a time gets it wrong. Undoing the smear from its neighbours is what recovers it.
    const matrix = encodeQR(TEXT, { ecLevel: `L` });
    const image = photograph(matrix, {
      width: 260,
      height: 260,
      corners: square(40, 40, matrix.length * 6)
    });
    expect(read(blur(blur(image, 3), 3))).toBe(TEXT);
  });

  it.skipIf(!SHAPES.isOn)(
    `reads a symbol bent round a curve, which no flat grid fits`,
    () => {
      const matrix = encodeQR(TEXT.repeat(4), { ecLevel: `L` });
      const image = photograph(matrix, {
        width: 420,
        height: 460,
        corners: square(50, 40, 320),
        bend: 20
      });
      expect(read(image)).toBe(TEXT.repeat(4));
    }
  );

  it(`reads a symbol with a hard shadow across it`, () => {
    // WHY: no single threshold separates the modules on both sides.
    const matrix = encodeQR(TEXT);
    const image = photograph(matrix, {
      width: 300,
      height: 300,
      corners: square(50, 50, 200)
    });
    const data = image.data.map((value, i) =>
      (i % 300) + Math.floor(i / 300) > 290
        ? 15 + value * 0.25
        : 80 + value * 0.65
    );
    expect(read({ ...image, data })).toBe(TEXT);
  });

  it(`reads a symbol printed against dark content with no quiet zone`, () => {
    const matrix = encodeQR(TEXT);
    const side = matrix.length * 6;
    const image = photograph(matrix, {
      width: side + 18,
      height: side + 18,
      corners: square(18, 18, side)
    });
    const top = cover(image, [0, 0, side + 18, 18], 0);
    expect(read(cover(top, [0, 0, 18, side + 18], 0))).toBe(TEXT);
  });

  it(`reads a symbol cropped to its very edge`, () => {
    // WHY: the outer ring then has no pixels beyond it to end it, which looks like a finder that is cut off.
    const matrix = encodeQR(TEXT);
    const side = matrix.length * 6;
    const corners = square(0, 0, side);
    expect(
      read(photograph(matrix, { width: side, height: side, corners }))
    ).toBe(TEXT);
  });

  it(`reads a symbol of faint contrast through sensor noise`, () => {
    const matrix = encodeQR(TEXT);
    const random = noise(3);
    const image = photograph(matrix, {
      width: 300,
      height: 300,
      corners: square(50, 50, 200),
      dark: 120,
      light: 160
    });
    const data = image.data.map((value) => value + 25 * random());
    expect(read({ ...image, data })).toBe(TEXT);
  });

  it(`reads one symbol when several share the frame`, () => {
    // WHY: three finders of different symbols can make a better triangle than three of the same one.
    const matrix = encodeQR(TEXT);
    const width = 660;
    const height = 460;
    const data = new Uint8ClampedArray(width * height).fill(255);
    for (const [left, top] of [
      [20, 20],
      [230, 20],
      [440, 20],
      [20, 230],
      [230, 230],
      [440, 230]
    ]) {
      const one = photograph(matrix, {
        width,
        height,
        corners: square(left, top, matrix.length * 6)
      });
      for (let i = 0; i < data.length; i++) {
        data[i] = Math.min(data[i], one.data[i]);
      }
    }
    expect(read({ data, width, height })).toBe(TEXT);
  });
});

describe(`frames in sequence`, () => {
  it(`reads each frame as it is, even when the caller reuses one image object`, () => {
    // WHY: a camera loop writes every frame into the same buffer. A decoder that remembers anything by image identity answers with the previous frame's symbol, or misses this one because the last had none.
    const width = 300;
    const frame = {
      data: new Uint8ClampedArray(width * width).fill(255),
      width,
      height: width
    };
    const decoder = createQrDecoder({ timeBudgetMs: 0 });
    expect(decoder.decode(frame)).toBeNull();

    for (const text of [`first frame`, `second frame`]) {
      const matrix = encodeQR(text);
      frame.data.set(
        photograph(matrix, {
          width,
          height: width,
          corners: square(50, 50, matrix.length * 7)
        }).data
      );
      expect(decoder.decode(frame)?.value).toBe(text);
    }

    frame.data.fill(255);
    expect(decoder.decode(frame)).toBeNull();
  });

  it(`lets go of a frame once it is decoded, so that a long scan does not hold on to every one`, async () => {
    // WHY: a decoder lives as long as the camera is open. Two megabytes a frame, kept, is a crash within a minute.
    setFlagsFromString(`--expose_gc`);
    const collect: () => void = runInNewContext(`gc`);
    const decoder = createQrDecoder();

    const decodeOne = (): WeakRef<GrayImage> => {
      // Three finders and unreadable data, so that every cache there is gets filled.
      const matrix = scramble(encodeQR(TEXT), noise(3));
      const image = render(matrix, 5);
      expect(decoder.decode(image)).toBeNull();
      return new WeakRef(image);
    };
    const frame = decodeOne();

    // A WeakRef holds its target until the current task is over, and code still being compiled can hold it for longer.
    for (let i = 0; i < 20 && frame.deref() !== undefined; i++) {
      await setImmediate();
      collect();
    }
    expect(frame.deref()).toBeUndefined();
    // The decoder itself is still alive at this point.
    expect(decoder.decode(render([], 5))).toBeNull();
  });
});
