import bwipjs from "bwip-js/node";
import { encodeMicroPDF417 } from "etiket/2d";
import {
  partsOf,
  addressIn,
  clusterOf,
  sizeOf,
  type Size
} from "../../micropdf417/sizes.js";
import { CODEWORDS } from "../../pdf417/field.js";
import { MODULES, patterns } from "../../pdf417/patterns.js";
import type { BitMatrix, GrayImage, Point } from "../../types.js";
import { toBitMatrix } from "./data-matrix.js";
import { noise } from "../render.js";

/** Runs bwip-js's encoder alone. Taken from the default export for the reason given in `data-matrix.ts`. */
// oxlint-disable-next-line import/no-named-as-default-member -- the named export is the wrong one, as above
const { raw } = bwipjs;

/** Encode with bwip-js, stopping before it draws anything, with one row of modules to a row of codewords. */
export const encodeWithBwip = (
  text: string,
  options: Readonly<Record<string, boolean | number | string>> = {}
): BitMatrix => {
  const all: Record<string, boolean | number | string> = {
    rowmult: 1,
    ...options
  };
  const [symbol] = raw(`micropdf417`, text, all);
  if (!(`pixs` in symbol)) throw new Error(`Not a matrix symbol`);
  return {
    bits: Uint8Array.from(symbol.pixs),
    width: symbol.pixx,
    height: symbol.pixy
  };
};

/** Encode with etiket, likewise. */
export const encodeWithEtiket = (
  ...args: Parameters<typeof encodeMicroPDF417>
): BitMatrix => toBitMatrix(encodeMicroPDF417(...args).matrix);

const COLUMNS_OF = new Map([1, 2, 3, 4].map((n) => [partsOf(n).width, n]));

/** The size of a symbol, by its modules. */
export const sizeIn = ({ width, height }: BitMatrix): Size => {
  const columns = COLUMNS_OF.get(width) ?? 0;
  const size = sizeOf(columns * height, columns);
  if (size === undefined) throw new Error(`No size is ${height} by ${width}`);
  return size;
};

/** Read the codewords off the modules of a symbol, which need no measuring here. */
export const wordsIn = (matrix: BitMatrix): number[] => {
  const { lookup } = patterns();
  const size = sizeIn(matrix);
  const { starts, codewords } = partsOf(size.columns);
  return Array.from({ length: size.rows }, (_, row) =>
    codewords.map((part) => {
      const from = row * matrix.width + starts[part];
      const pattern = Number.parseInt(
        matrix.bits.subarray(from + 1, from + MODULES - 1).join(``),
        2
      );
      const index = lookup[pattern];
      if (Math.trunc(index / CODEWORDS) !== clusterOf(size, row)) {
        throw new Error(`Row ${row} has something else in part ${part}`);
      }
      return index % CODEWORDS;
    })
  ).flat();
};

/** Codewords of data followed by so many check codewords, by long division, so as to share nothing with the decoder. */
export const withChecks = (
  data: readonly number[],
  checks: number
): number[] => {
  let generator = [1];
  let root = 1;
  for (let i = 0; i < checks; i++) {
    root = (root * 3) % CODEWORDS;
    const next = [...generator, 0];
    for (const [at, factor] of generator.entries()) {
      next[at + 1] = (next[at + 1] + (CODEWORDS - root) * factor) % CODEWORDS;
    }
    generator = next;
  }
  const rest = [...data, ...Array.from({ length: checks }, () => 0)];
  for (const at of data.keys()) {
    const lead = rest[at];
    for (const [i, factor] of generator.entries()) {
      rest[at + i] = (rest[at + i] + (CODEWORDS - lead) * factor) % CODEWORDS;
    }
  }
  return [
    ...data,
    ...rest.slice(data.length).map((left) => (CODEWORDS - left) % CODEWORDS)
  ];
};

let modulesOf: Map<number, readonly number[]> | undefined;

/** The modules of a pattern, by its number among those of all three clusters. */
const modulesIn = (index: number): readonly number[] => {
  if (modulesOf === undefined) {
    modulesOf = new Map();
    for (const [pattern, at] of patterns().lookup.entries()) {
      if (at < 0) continue;
      const inside = Array.from(
        { length: MODULES - 2 },
        (_, i) => (pattern >> (MODULES - 3 - i)) & 1
      );
      modulesOf.set(at, [1, ...inside, 0]);
    }
  }
  return modulesOf.get(index) ?? [];
};

/** The symbol of a size that has these codewords, whatever they are. */
export const symbolOf = (
  codewords: readonly number[],
  size: Size
): BitMatrix => {
  const { starts, codewords: places, addresses, width } = partsOf(size.columns);
  const bits = new Uint8Array(width * size.rows);
  for (let row = 0; row < size.rows; row++) {
    const from = row * width;
    for (const [role, start] of addresses) {
      bits.set(addressIn(size, role, row), from + start);
    }
    for (const [column, part] of places.entries()) {
      const value = codewords[row * size.columns + column];
      const index = clusterOf(size, row) * CODEWORDS + value;
      bits.set(modulesIn(index), from + starts[part]);
    }
    bits[from + width - 1] = 1;
  }
  return { bits, width, height: size.rows };
};

type Quad = readonly [Point, Point, Point, Point];

export interface DrawOptions {
  /** Pixels to a module where the symbol is nearest its middle. */
  readonly module?: number;
  /** How high rows are, in modules. */
  readonly rowHeight?: number;
  readonly degrees?: number;
  /** How far it is turned away from the camera, in degrees, about its columns and then about its rows. */
  readonly slant?: readonly [number, number];
  /** How far away the camera is, in halves of the longer side. */
  readonly distance?: number;
  /** The angle on a tube, in radians, from the middle of the symbol to half its longer side away. */
  readonly turn?: number;
  /** The way it curves, as an angle in radians from its rows. */
  readonly way?: number;
  /** Modules that ink has spread on either side of each bar, or not taken. */
  readonly ink?: number;
  /** The standard deviation of the blur, in pixels. */
  readonly blur?: number;
  /** The most that a pixel is off by. */
  readonly grain?: number;
  readonly seed?: number;
  readonly dark?: number;
  readonly light?: number;
  /** Modules around it. */
  readonly quiet?: number;
  readonly isMirrored?: boolean;
}

export interface Drawing {
  readonly image: GrayImage;
  /** The outer corners, clockwise from where the first row starts. */
  readonly corners: Quad;
}

type Vector = readonly [number, number, number];

const turnOf = (degrees: number): readonly [cos: number, sin: number] => [
  Math.cos((degrees * Math.PI) / 180),
  Math.sin((degrees * Math.PI) / 180)
];

const withBlur = (
  { data, width, height }: GrayImage,
  sigma: number
): GrayImage => {
  const reach = Math.ceil(3 * sigma);
  const weights = Array.from({ length: 2 * reach + 1 }, (_, i) =>
    Math.exp(-((i - reach) ** 2) / (2 * sigma ** 2))
  );
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const pass = (
    from: ArrayLike<number>,
    stride: number,
    length: number
  ): Float32Array => {
    const to = new Float32Array(from.length);
    for (let i = 0; i < to.length; i++) {
      const at = Math.trunc(i / stride) % length;
      let sum = 0;
      for (const [j, weight] of weights.entries()) {
        const beside = Math.min(length - 1, Math.max(0, at + j - reach));
        sum += weight * from[i + (beside - at) * stride];
      }
      to[i] = sum / total;
    }
    return to;
  };
  return {
    data: Uint8ClampedArray.from(pass(pass(data, 1, width), width, height)),
    width,
    height
  };
};

/** Draw a symbol as a camera sees it, flat or round a tube, each pixel averaged over its area. */
export const drawSymbol = (
  { bits, width, height }: BitMatrix,
  {
    module = 3,
    rowHeight = 2,
    degrees = 0,
    slant: [yaw, pitch] = [0, 0],
    distance = 5,
    turn = 0,
    way = 0,
    ink = 0,
    blur = 0,
    grain = 0,
    seed = 1,
    dark = 20,
    light = 235,
    quiet = 4,
    isMirrored = false
  }: DrawOptions = {}
): Drawing => {
  const tall = height * rowHeight;
  const half = Math.max(width, tall) / 2;
  const far = distance * half;
  const radius = turn === 0 ? Infinity : half / turn;
  const [cosZ, sinZ] = turnOf(degrees);
  const [cosY, sinY] = turnOf(yaw);
  const [cosX, sinX] = turnOf(pitch);
  const [cosWay, sinWay] = [Math.cos(way), Math.sin(way)];
  const flip = isMirrored ? -1 : 1;
  /** From the label to the camera, whose picture is upright. The last is how near it is. */
  const turned = ([x, y, z]: Vector): Vector => {
    const [x1, z1] = [x * cosY + z * sinY, z * cosY - x * sinY];
    const [y2, z2] = [y * cosX - z1 * sinX, z1 * cosX + y * sinX];
    return [x1 * cosZ - y2 * sinZ, x1 * sinZ + y2 * cosZ, z2];
  };
  const back = ([x, y, z]: Vector): Vector => {
    const [x1, y1] = [x * cosZ + y * sinZ, y * cosZ - x * sinZ];
    const [y2, z2] = [y1 * cosX + z * sinX, z * cosX - y1 * sinX];
    return [x1 * cosY - z2 * sinY, y2, x1 * sinY + z2 * cosY];
  };
  const project = (u: number, v: number): Point => {
    const x = (u - width / 2) * flip;
    const y = v - tall / 2;
    let point: Vector = [x, y, 0];
    if (turn !== 0) {
      const angle = (x * cosWay + y * sinWay) / radius;
      const across = y * cosWay - x * sinWay;
      const along = radius * Math.sin(angle);
      point = [
        along * cosWay - across * sinWay,
        along * sinWay + across * cosWay,
        radius * (Math.cos(angle) - 1)
      ];
    }
    const [px, py, pz] = turned(point);
    const scale = (module * far) / (far - pz);
    return { x: px * scale, y: py * scale };
  };
  const eye = back([0, 0, far]);
  /** Where on the label a point of the picture is, or `null` if it is beside it. */
  const locate = (px: number, py: number): Point | null => {
    const [dx, dy, dz] = back([px / module, py / module, -far]);
    let point: Point;
    if (turn === 0) {
      const share = -eye[2] / dz;
      point = { x: eye[0] + dx * share, y: eye[1] + dy * share };
    } else {
      const [a, b] = [
        eye[0] * cosWay + eye[1] * sinWay,
        dx * cosWay + dy * sinWay
      ];
      const depth = eye[2] + radius;
      const square = b * b + dz * dz;
      const mixed = a * b + depth * dz;
      const under =
        mixed * mixed - square * (a * a + depth * depth - radius ** 2);
      if (under < 0) return null;
      const share = (-mixed - Math.sqrt(under)) / square;
      const angle = Math.atan2(a + b * share, depth + dz * share);
      const across =
        (eye[1] + dy * share) * cosWay - (eye[0] + dx * share) * sinWay;
      const along = radius * angle;
      point = {
        x: along * cosWay - across * sinWay,
        y: along * sinWay + across * cosWay
      };
    }
    return { x: point.x * flip + width / 2, y: point.y + tall / 2 };
  };

  const outline: Point[] = [];
  for (let i = 0; i <= 20; i++) {
    const [u, v] = [(width * i) / 20, (tall * i) / 20];
    outline.push(project(u, 0), project(u, tall));
    outline.push(project(0, v), project(width, v));
  }
  const margin = quiet * module;
  const xs = outline.map(({ x }) => x);
  const ys = outline.map(({ y }) => y);
  const left = Math.floor(Math.min(...xs) - margin);
  const top = Math.floor(Math.min(...ys) - margin);
  const wide = Math.ceil(Math.max(...xs) + margin) - left;
  const high = Math.ceil(Math.max(...ys) + margin) - top;

  const isDark = (u: number, v: number): boolean => {
    const row = Math.floor(v / rowHeight);
    if (row < 0 || row >= height) return false;
    const at = (x: number): boolean =>
      x >= 0 && x < width && bits[row * width + Math.floor(x)] === 1;
    return ink >= 0
      ? at(u) || at(u - ink) || at(u + ink)
      : at(u + ink) && at(u - ink);
  };
  const steps = 3;
  const random = noise(seed);
  const data = new Uint8ClampedArray(wide * high);
  for (let i = 0; i < data.length; i++) {
    let count = 0;
    for (let step = 0; step < steps * steps; step++) {
      const x = left + (i % wide) + ((step % steps) + 0.5) / steps;
      const y =
        top + Math.trunc(i / wide) + (Math.trunc(step / steps) + 0.5) / steps;
      const at = locate(x, y);
      if (at !== null && isDark(at.x, at.y)) count++;
    }
    data[i] = light + ((dark - light) * count) / steps ** 2;
  }
  let image: GrayImage = { data, width: wide, height: high };
  if (blur > 0) image = withBlur(image, blur);
  if (grain > 0) {
    image = {
      ...image,
      data: image.data.map((grey) => grey + grain * random())
    };
  }
  const corner = (u: number, v: number): Point => {
    const { x, y } = project(u, v);
    return { x: x - left, y: y - top };
  };
  const [a, b, c, d] = [
    corner(0, 0),
    corner(width, 0),
    corner(width, tall),
    corner(0, tall)
  ];
  return { image, corners: isMirrored ? [a, d, c, b] : [a, b, c, d] };
};

/** Put drawings one below another, each some pixels farther to the right. */
export const stack = (images: readonly GrayImage[], indent = 0): GrayImage => {
  const width = Math.max(...images.map((image, i) => image.width + i * indent));
  const height = images.reduce((sum, image) => sum + image.height, 0);
  const data = new Uint8ClampedArray(width * height).fill(235);
  let top = 0;
  for (const [i, image] of images.entries()) {
    for (let y = 0; y < image.height; y++) {
      const row = image.data.subarray(y * image.width, (y + 1) * image.width);
      data.set(row, (top + y) * width + i * indent);
    }
    top += image.height;
  }
  return { data, width, height };
};
