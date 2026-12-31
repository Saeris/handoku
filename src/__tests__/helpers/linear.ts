import { encodeCode128 } from "etiket";
import type { GrayImage } from "../../types.js";

export interface RenderOptions {
  /** Pixels per module. */
  readonly scale?: number;
  readonly height?: number;
  /** Clear space either side, in modules. */
  readonly quiet?: number;
  /** Pixels every bar gains, and the space after it loses, as spreading ink does. */
  readonly spread?: number;
  /** What the quiet zone runs into: 255 is more paper. */
  readonly surround?: number;
}

/** Draw alternating bar and space widths, bar first, as a picture of a barcode. */
export const renderWidths = (
  widths: readonly number[],
  {
    scale = 3,
    height = 60,
    quiet = 10,
    spread = 0,
    surround = 255
  }: RenderOptions = {}
): GrayImage => {
  const margin = surround === 255 ? 0 : 12;
  const row: number[] = [];
  const push = (count: number, value: number): void => {
    for (let i = 0; i < count; i++) row.push(value);
  };

  push(margin, surround);
  push(quiet * scale, 255);
  for (const [index, width] of widths.entries()) {
    const bar = index % 2 === 0;
    push(width * scale + (bar ? spread : -spread), bar ? 0 : 255);
  }
  push(quiet * scale, 255);
  push(margin, surround);

  const data = new Uint8ClampedArray(row.length * height);
  for (let y = 0; y < height; y++) data.set(row, y * row.length);
  return { data, width: row.length, height };
};

export interface PhotographOptions {
  /** Pixels per module, whole or not. */
  readonly scale: number;
  /** How many pixels wide the patch of paper is that each pixel averages. One is as sharp as a camera can be. */
  readonly soft: number;
  /** Where the first pixel falls, in pixels. */
  readonly phase?: number;
  /** How far a lamp mirrored in the left half of the symbol turns what is there to white, as a share. */
  readonly glare?: number;
}

/** Draw alternating bar and space widths, bar first, as a camera sees them: every pixel is the average of the light over the paper before it, so edges fall inside pixels and small bars never get quite dark. */
export const photograph = (
  widths: readonly number[],
  { scale, soft, phase = 0, glare = 0 }: PhotographOptions
): GrayImage => {
  const [dark, light, height, quiet] = [25, 235, 60, 12];
  const total = widths.reduce((sum, width) => sum + width, 0) + 2 * quiet;
  const width = Math.ceil(total * scale);
  const row = Uint8ClampedArray.from({ length: width }, (_, x) => {
    const from = (x + 0.5 - soft / 2 + phase) / scale - quiet;
    const to = from + soft / scale;
    let ink = 0;
    let at = 0;
    for (const [i, modules] of widths.entries()) {
      if (i % 2 === 0) {
        ink += Math.max(0, Math.min(to, at + modules) - Math.max(from, at));
      }
      at += modules;
    }
    const seen = light - ((light - dark) * ink) / (to - from);
    return (
      seen + glare * (255 - seen) * Math.exp(-((16 * (x / width - 0.3)) ** 2))
    );
  });

  const data = new Uint8ClampedArray(width * height);
  for (let y = 0; y < height; y++) data.set(row, y * width);
  return { data, width, height };
};

/** Turn dark and light modules into widths. */
export const widthsOf = (modules: string): number[] =>
  (modules.match(/1+|0+/g) ?? []).map((run) => run.length);

/** Draw a symbol given as rows of modules, `true` for the dark ones, with a clear margin of `quiet` modules. */
export const renderModules = (
  rows: readonly (readonly boolean[])[],
  { scale = 2, quiet = 6 }: Pick<RenderOptions, `scale` | `quiet`> = {}
): GrayImage => {
  const width =
    (Math.max(...rows.map((row) => row.length)) + 2 * quiet) * scale;
  const height = (rows.length + 2 * quiet) * scale;
  const data = new Uint8ClampedArray(width * height).fill(255);
  for (let y = 0; y < rows.length * scale; y++) {
    for (const [x, dark] of rows[Math.floor(y / scale)].entries()) {
      const from = (y + quiet * scale) * width + (x + quiet) * scale;
      if (dark) data.fill(0, from, from + scale);
    }
  }
  return { data, width, height };
};

/** Turn a picture a quarter turn clockwise. */
export const rotate = ({ data, width, height }: GrayImage): GrayImage => {
  const turned = new Uint8ClampedArray(data.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      turned[x * height + (height - 1 - y)] = data[y * width + x];
    }
  }
  return { data: turned, width: height, height: width };
};

/** Put a picture on a larger sheet of paper. */
export const place = (
  image: GrayImage,
  x: number,
  y: number,
  width: number,
  height: number
): GrayImage => {
  const data = new Uint8ClampedArray(width * height).fill(255);
  for (let row = 0; row < image.height; row++) {
    const from = row * image.width;
    data.set(
      image.data.subarray(from, from + image.width),
      (y + row) * width + x
    );
  }
  return { data, width, height };
};

/** Cut a rectangle out of a picture, as the edge of a frame does. */
export const crop = (
  image: GrayImage,
  x: number,
  y: number,
  width: number,
  height: number
): GrayImage => {
  const data = new Uint8ClampedArray(width * height);
  for (let row = 0; row < height; row++) {
    const from = (y + row) * image.width + x;
    data.set(image.data.subarray(from, from + width), row * width);
  }
  return { data, width, height };
};

/** Deterministic, so a failure is reproducible. */
export const randoms = (seed: number): (() => number) => {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) % 0x80000000;
    return Math.abs(state) / 0x80000000;
  };
};

/** Sensor grain: the worst case for a decoder that looks for short runs. */
export const noise = (
  width: number,
  height: number,
  seed: number
): GrayImage => {
  const next = randoms(seed);
  const data = new Uint8ClampedArray(width * height);
  for (let i = 0; i < data.length; i++) data[i] = next() * 256;
  return { data, width, height };
};

const FUNCTION_WIDTHS = [
  `114131`,
  `311141`,
  `411131`,
  `211412`,
  `211214`,
  `211232`
];

/**
 * Encode raw Code 128 characters, start included, adding the check and the stop.
 *
 * The encoder in `etiket` takes text and chooses the characters, so it cannot be asked for the ones worth testing: a shift, FNC4, FNC1 where GS1 does not put it. The widths of 0 to 99 still come from it, so this is not the decoder's own table read back.
 */
export const encodeCode128Raw = (codes: readonly number[]): number[] => {
  let sum = codes[0];
  for (let i = 1; i < codes.length; i++) sum += i * codes[i];

  const widths = [...codes, sum % 103].flatMap((code) =>
    code < 100
      ? encodeCode128(String(code).padStart(2, `0`), { charset: `C` }).slice(
          6,
          12
        )
      : Array.from(FUNCTION_WIDTHS[code - 100], Number)
  );
  return [...widths, 2, 3, 3, 1, 1, 1, 2];
};
