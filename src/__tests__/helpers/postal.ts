import bwipjs from "bwip-js/node";
import {
  encodeAustraliaPost,
  encodeIMb,
  encodeJapanPost,
  encodePLANET,
  encodePOSTNET,
  encodeRM4SCC,
  type FourState
} from "etiket/postal";
import type { PostalFormat } from "../../postal/decode-bars.js";
import type { GrayImage, Point } from "../../types.js";
import { noise } from "../render.js";
import { fitTransform } from "./fit-transform.js";

/** Runs bwip-js's encoder alone. Taken from the default export for the reason given in `data-matrix.ts`. */
// oxlint-disable-next-line import/no-named-as-default-member -- the named export is the wrong one, as above
const { raw } = bwipjs;

const BWIP_NAMES: Readonly<Record<PostalFormat, string>> = {
  usps_imb: `onecode`,
  postnet: `postnet`,
  planet: `planet`,
  rm4scc: `royalmail`,
  australia_post: `auspost`,
  japan_post: `japanpost`
};

/** Encode with bwip-js, stopping before it draws anything. It gives where each bar starts and how high it is, and those are made into the letters of `postal/bars.ts`. */
export const encodeWithBwip = (
  format: PostalFormat,
  text: string,
  options: Readonly<Record<string, boolean | number | string>> = {}
): string => {
  const [symbol] = raw(BWIP_NAMES[format], text, { ...options });
  if (!(`bbs` in symbol)) throw new Error(`Not a symbol of bars`);
  const tops = symbol.bbs.map((from, i) => from + symbol.bhs[i]);
  const highest = Math.max(...tops);
  const lowest = Math.min(...symbol.bbs);
  return symbol.bbs
    .map((from, i) => {
      const isUp = tops[i] > highest - 0.01;
      // The bars of these two stand on one line, which is the bottom of the middle strip and not of a bar that goes down.
      const isDown =
        format !== `postnet` && format !== `planet` && from < lowest + 0.01;
      return isUp ? (isDown ? `F` : `A`) : isDown ? `D` : `T`;
    })
    .join(``);
};

const IMB_TRACKING = 20;
const SORTING = 8;
const FORMAT = 2;
const POSTCODE = 7;
const joined = (bars: readonly FourState[]): string => bars.join(``);
const fromHeights = (bars: readonly number[]): string =>
  bars.map((isTall) => (isTall === 1 ? `A` : `T`)).join(``);

/** How what the customer put into a barcode of Australia Post is written. */
type CustomerTable = "character" | "numeric";

const ETIKET: Readonly<
  Record<PostalFormat, (text: string, table: CustomerTable) => string>
> = {
  usps_imb: (text) =>
    joined(encodeIMb(text.slice(0, IMB_TRACKING), text.slice(IMB_TRACKING))),
  postnet: (text) => fromHeights(encodePOSTNET(text)),
  planet: (text) => fromHeights(encodePLANET(text)),
  rm4scc: (text) => joined(encodeRM4SCC(text)),
  australia_post: (text, custInfoEncoding) =>
    joined(
      encodeAustraliaPost(
        text.slice(0, FORMAT),
        text.slice(FORMAT, FORMAT + SORTING),
        text.slice(FORMAT + SORTING),
        { custInfoEncoding }
      )
    ),
  japan_post: (text) =>
    joined(encodeJapanPost(text.slice(0, POSTCODE), text.slice(POSTCODE)))
};

/** Encode with etiket, likewise, from the text that bwip-js takes. */
export const encodeWithEtiket = (
  format: PostalFormat,
  text: string,
  table: CustomerTable = `character`
): string => ETIKET[format](text, table);

/** How to draw the bars of a symbol. Lengths are in pitches, from one bar to the next, unless they say otherwise. */
export interface DrawingOptions {
  /** Pixels from one bar to the next. */
  readonly pitch?: number;
  readonly barWidth?: number;
  /** How high a bar is that goes neither up nor down, and how much further others go. */
  readonly strip?: number;
  readonly band?: number;
  /** Paper round the symbol. */
  readonly margin?: number;
  /** How the symbol is turned in the image, in degrees, clockwise. */
  readonly turn?: number;
  /** How far the paper is turned away from the camera, about an axis along the bars and one across them, in degrees. The camera is twice as far off as the symbol is long. */
  readonly yaw?: number;
  readonly tip?: number;
  /** How far the paper turns from the middle of the symbol to one of its ends, in degrees, as round a bottle. */
  readonly wrap?: number;
  /** How far the middle of the symbol is above its ends. */
  readonly bow?: number;
  /** How far light spreads, as a standard deviation. */
  readonly blur?: number;
  readonly dark?: number;
  readonly light?: number;
  /** How much less light there is on the left of the image than on the right, up to 1. */
  readonly shade?: number;
  /** The most that a grey level is off by. */
  readonly grain?: number;
  /** Columns at the start and at the end that lie under something as light as the paper, or under a reflection, which comes on over two columns. */
  readonly covered?: readonly [number, number];
  readonly glare?: readonly [number, number];
  /** Where else something as light as the paper lies on the bars, by the column and the distance below the middle of the symbol. */
  readonly hidden?: ((column: number, below: number) => boolean) | null;
  /** Whatever else is printed there, by the column and the distance below the middle of the symbol. */
  readonly beside?: (column: number, below: number) => boolean;
}

/** Offsets in standard deviations that stand for a whole bell curve between them. */
const SPREAD = [-1.28, -0.52, 0, 0.52, 1.28];
const RADIANS = Math.PI / 180;

/** Draw a symbol as a camera would see it. The corners are those of its outline, half a pitch outside the middles of the first and the last bar, clockwise from the top left. */
export const drawBars = (
  bars: string,
  {
    pitch = 8,
    barWidth = 0.42,
    strip = 1.1,
    band = 1.2,
    margin = 3,
    turn = 0,
    yaw = 0,
    tip = 0,
    wrap = 0,
    bow = 0,
    blur = 0,
    dark = 30,
    light = 225,
    shade = 0,
    grain = 0,
    covered: [coveredStart, coveredEnd] = [0, 0],
    glare: [glareStart, glareEnd] = [0, 0],
    hidden = null,
    beside = (): boolean => false
  }: DrawingOptions = {}
): { image: GrayImage; corners: Point[] } => {
  const count = bars.length;
  const half = count / 2;
  const height = strip / 2 + band;
  const radius = half / (wrap * RADIANS);
  const reach = wrap === 0 ? half : radius * Math.sin(wrap * RADIANS);

  const cos = Math.cos(turn * RADIANS);
  const sin = Math.sin(turn * RADIANS);
  /** Where a point of the paper is seen, in pixels from the middle. */
  const seen = (x: number, y: number): Point => {
    const away =
      1 +
      (x * Math.sin(yaw * RADIANS) + y * Math.sin(tip * RADIANS)) / (4 * half);
    const u = (pitch * x * Math.cos(yaw * RADIANS)) / away;
    const v = (pitch * y * Math.cos(tip * RADIANS)) / away;
    return { x: u * cos - v * sin, y: u * sin + v * cos };
  };
  const frame = (x: number, y: number): Point[] => [
    seen(-x, -y),
    seen(x, -y),
    seen(x, y),
    seen(-x, y)
  ];
  const outer = frame(reach + margin, height + bow + margin);
  const left = Math.min(...outer.map(({ x }) => x));
  const top = Math.min(...outer.map(({ y }) => y));
  const width = Math.ceil(Math.max(...outer.map(({ x }) => x)) - left);
  const rows = Math.ceil(Math.max(...outer.map(({ y }) => y)) - top);
  const inImage = ({ x, y }: Point): Point => ({ x: x - left, y: y - top });

  const flat = [
    { x: -reach, y: -height },
    { x: reach, y: -height },
    { x: reach, y: height },
    { x: -reach, y: height }
  ];
  const corners = frame(reach, height).map(inImage);
  const toPaper = fitTransform(
    corners.map((source, i) => ({ source, target: flat[i] }))
  );
  if (toPaper === null) throw new Error(`The paper is seen from its edge`);

  const shadeAt = (px: number, py: number): number => {
    const w = toPaper.a13 * px + toPaper.a23 * py + toPaper.a33;
    const x = (toPaper.a11 * px + toPaper.a21 * py + toPaper.a31) / w;
    const y = (toPaper.a12 * px + toPaper.a22 * py + toPaper.a32) / w;
    const along =
      wrap === 0
        ? x
        : radius * Math.asin(Math.max(-1, Math.min(1, x / radius)));
    const u = along + half;
    const v = y + bow * (1 - (along / half) ** 2) - bow / 2;
    const column = Math.floor(u);
    const bar = bars.at(column < 0 ? count : column);
    const isCovered =
      u < coveredStart || u > count - coveredEnd || hidden?.(u, v) === true;
    const isBar =
      bar !== undefined &&
      !isCovered &&
      Math.abs(u - column - 0.5) < barWidth / 2 &&
      v > -strip / 2 - (bar === `A` || bar === `F` ? band : 0) &&
      v < strip / 2 + (bar === `D` || bar === `F` ? band : 0);
    const isInk = isBar || beside(u, v);
    // A reflection is as bright as light gets, and leaves nothing of what is under it.
    const shine = Math.max(
      glareStart === 0 ? 0 : Math.min(1, (glareStart + 1 - u) / 2),
      glareEnd === 0 ? 0 : Math.min(1, (u - count + glareEnd + 1) / 2)
    );
    const grey = isInk ? dark : light;
    return shine <= 0 ? grey : grey + (250 - grey) * shine;
  };

  const random = noise(count * 31 + Math.round(pitch * 100));
  const data = new Uint8ClampedArray(width * rows);
  // Each point of the spread also covers a part of the pixel.
  const offsets = SPREAD.map((z, i) => z * blur * pitch + (i - 2) / 5 + 0.5);
  for (const i of data.keys()) {
    const x = i % width;
    const y = Math.trunc(i / width);
    let sum = 0;
    for (const dy of offsets) {
      for (const dx of offsets) sum += shadeAt(x + dx, y + dy);
    }
    const lit = 1 - shade * (1 - x / width);
    data[i] =
      (sum / (offsets.length * offsets.length)) * lit + grain * random();
  }
  return { image: { data, width, height: rows }, corners };
};
