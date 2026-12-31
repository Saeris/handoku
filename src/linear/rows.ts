/**
 * Turning an image into rows of widths, only as many as are asked for.
 *
 * `binarize` thresholds every pixel of an image. A sweep then looks at 256 rows of it, so on a photograph three quarters of that work or more is thrown away. These sources decide the same threshold, to the bit, but apply it only to the rows the sweep visits.
 *
 * That is also what makes a time budget enforceable. The work comes in pieces of at most one block row, and the deadline is checked between them, where a whole-image pass could only be checked before it began.
 */

import type { GrayImage } from "../types.js";
import type { PixelLine, ScanRow } from "./symbology.js";

/** Matches `binarize`: the thresholds have to be the same ones. */
const BLOCK = 8;
const MIN_DYNAMIC_RANGE = 24;

/** A row whose arrays are reused from one call to the next. */
export interface RowBuffer extends ScanRow {
  count: number;
  line?: PixelLine;
}

export const createRowBuffer = (length: number): RowBuffer => ({
  count: 0,
  widths: new Int32Array(length + 2),
  edges: new Int32Array(length + 3)
});

/** The same row read right to left, with its positions still measured from the left of the REVERSED row. */
export const reverseRow = (row: ScanRow, into: RowBuffer): RowBuffer => {
  const { count, widths, edges, line } = row;
  const length = edges[count];
  into.count = count;
  into.line = line && {
    data: line.data,
    offset: line.offset + (length - 1) * line.stride,
    stride: -line.stride
  };
  for (let i = 0; i < count; i++) into.widths[i] = widths[count - 1 - i];
  for (let i = 0; i <= count; i++) into.edges[i] = length - edges[count - i];
  return into;
};

/**
 * An image as a stack of rows.
 *
 * `rows` and `length` are along the scan, not the image: sideways, a row is a column.
 */
export interface RowSource {
  readonly rows: number;
  readonly length: number;
  readonly sideways: boolean;
  /** How many rows of the image each of these is made from. Two closer together than this share pixels, and agreeing is not evidence. */
  readonly blend: number;
  readonly read: (index: number, into: RowBuffer) => RowBuffer;
}

/** Threshold one line of pixels and record where it changes colour. */
const scan = (
  { data }: GrayImage,
  into: RowBuffer,
  length: number,
  offset: number,
  stride: number,
  thresholds: Int32Array,
  thresholdOffset: number,
  thresholdStride: number
): RowBuffer => {
  const { widths, edges } = into;
  let count = 0;
  let dark = false;
  let start = 0;
  let pixel = offset;
  let threshold = thresholdOffset;
  edges[0] = 0;

  for (let block = 0; block < length; block += BLOCK) {
    const limit = thresholds[threshold];
    const end = block + BLOCK < length ? block + BLOCK : length;
    for (let i = block; i < end; i++) {
      if (data[pixel] < limit !== dark) {
        widths[count++] = i - start;
        edges[count] = i;
        start = i;
        dark = !dark;
      }
      pixel += stride;
    }
    threshold += thresholdStride;
  }

  widths[count++] = length - start;
  edges[count] = length;
  if (dark) {
    widths[count++] = 0;
    edges[count] = length;
  }
  into.count = count;
  into.line = { data, offset, stride };
  return into;
};

/** A bit matrix's row, for callers that did their own thresholding. */
export const rowOfBits = (
  bits: Uint8Array,
  offset: number,
  length: number
): RowBuffer => {
  const row = scan(
    // Inverted, because a set bit is dark and `scan` calls LOW values dark.
    {
      data: Uint8ClampedArray.from(
        bits.subarray(offset, offset + length),
        (bit) => 1 - bit
      ),
      width: length,
      height: 1
    },
    createRowBuffer(length),
    length,
    0,
    1,
    Int32Array.of(1),
    0,
    0
  );
  // Bits are not light: there is nothing in them that the widths do not say.
  row.line = undefined;
  return row;
};

/** One threshold for the whole image. */
export const fixedRows = (image: GrayImage, threshold: number): RowSource => {
  const thresholds = Int32Array.of(threshold);
  const { width, height } = image;
  return {
    rows: height,
    length: width,
    sideways: false,
    blend: 1,
    read: (index, into) =>
      scan(image, into, width, index * width, 1, thresholds, 0, 0)
  };
};

/** The threshold `binarizeGlobal` would choose, or `null` if time ran out. */
export const globalThreshold = (
  { data, width }: GrayImage,
  spent: () => boolean
): number | null => {
  const histogram = new Uint32Array(32);
  for (let start = 0; start < data.length; start += width * BLOCK) {
    if (spent()) return null;
    const end = Math.min(data.length, start + width * BLOCK);
    for (let i = start; i < end; i++) histogram[data[i] >> 3]++;
  }

  let first = 0;
  for (let i = 1; i < 32; i++) {
    if (histogram[i] > histogram[first]) first = i;
  }

  let second = first;
  let bestScore = 0;
  for (let i = 0; i < 32; i++) {
    const score = histogram[i] * (i - first) * (i - first);
    if (score > bestScore) {
      bestScore = score;
      second = i;
    }
  }

  const low = Math.min(first, second);
  const high = Math.max(first, second);
  let valley = low;
  let bestValley = -1;
  for (let i = low + 1; i < high; i++) {
    const score = (i - low) * (high - i) * (high - low) - histogram[i] * 4;
    if (score > bestValley) {
      bestValley = score;
      valley = i;
    }
  }

  return (valley << 3) + 4;
};

/** The threshold surface `binarize` would compute, one value per block. */
export interface LocalThresholds {
  readonly values: Int32Array;
  readonly blocksWide: number;
}

/** Compute that surface, or `null` if time ran out. */
export const localThresholds = (
  { data, width, height }: GrayImage,
  spent: () => boolean
): LocalThresholds | null => {
  const blocksWide = Math.ceil(width / BLOCK);
  const blocksHigh = Math.ceil(height / BLOCK);
  const averages = new Int32Array(blocksWide * blocksHigh);
  let total = 0;

  for (let blockY = 0; blockY < blocksHigh; blockY++) {
    if (spent()) return null;
    const startY = blockY * BLOCK;
    const endY = Math.min(startY + BLOCK, height);
    for (let blockX = 0; blockX < blocksWide; blockX++) {
      const startX = blockX * BLOCK;
      const endX = Math.min(startX + BLOCK, width);
      let sum = 0;
      let min = 255;
      let max = 0;
      for (let y = startY; y < endY; y++) {
        const row = y * width;
        for (let x = startX; x < endX; x++) {
          const value = data[row + x];
          sum += value;
          if (value < min) min = value;
          if (value > max) max = value;
        }
      }
      const average = sum / ((endY - startY) * (endX - startX));
      // Flat blocks have no edge in them, so they take their neighbours' word for it below.
      averages[blockY * blocksWide + blockX] =
        max - min >= MIN_DYNAMIC_RANGE ? Math.round(average) : -1;
      total += average;
    }
  }

  const fallback = Math.round(total / Math.max(1, averages.length));
  const values = new Int32Array(averages.length);
  for (let blockY = 0; blockY < blocksHigh; blockY++) {
    if (spent()) return null;
    const top = Math.max(0, blockY - 2);
    const bottom = Math.min(blocksHigh - 1, blockY + 2);
    for (let blockX = 0; blockX < blocksWide; blockX++) {
      const left = Math.max(0, blockX - 2);
      const right = Math.min(blocksWide - 1, blockX + 2);
      let sum = 0;
      let count = 0;
      for (let y = top; y <= bottom; y++) {
        for (let x = left; x <= right; x++) {
          const value = averages[y * blocksWide + x];
          if (value < 0) continue;
          sum += value;
          count++;
        }
      }
      values[blockY * blocksWide + blockX] =
        count === 0 ? fallback : Math.round(sum / count);
    }
  }

  return { values, blocksWide };
};

/** Rows thresholded against their own neighbourhood. */
export const localRows = (
  image: GrayImage,
  { values, blocksWide }: LocalThresholds,
  blend = 1
): RowSource => {
  const { width, height } = image;
  return {
    rows: height,
    length: width,
    sideways: false,
    blend,
    read: (index, into) =>
      scan(
        image,
        into,
        width,
        index * width,
        1,
        values,
        Math.floor(index / BLOCK) * blocksWide,
        1
      )
  };
};

/**
 * The same thresholds, walked down the columns.
 *
 * For a barcode printed down the frame, which no horizontal row crosses. Reading the columns in place costs nothing beyond the reading, where turning the whole image first cost a pass over every pixel.
 */
export const localColumns = (
  image: GrayImage,
  { values, blocksWide }: LocalThresholds
): RowSource => {
  const { width, height } = image;
  return {
    rows: width,
    length: height,
    sideways: true,
    blend: 1,
    read: (index, into) =>
      scan(
        image,
        into,
        height,
        index,
        width,
        values,
        Math.floor(index / BLOCK),
        blocksWide
      )
  };
};

/** How far above and below a pixel is averaged with it. */
const RADIUS = 3;
/** Rows that go into each averaged one. */
export const AVERAGED_ROWS = RADIUS * 2 + 1;

/**
 * `averageColumns`, a row at a time, or `null` if time ran out.
 *
 * Each pixel becomes the average of those within three above and below it. One running sum per column, moved down the image together, so memory is read in the order it is laid out.
 */
export const averagedDown = (
  { data, width, height }: GrayImage,
  spent: () => boolean
): GrayImage | null => {
  const output = new Uint8ClampedArray(width * height);
  const sums = new Int32Array(width);
  let count = 0;

  const shift = (y: number, sign: 1 | -1): void => {
    if (y < 0 || y >= height) return;
    count += sign;
    const row = y * width;
    for (let x = 0; x < width; x++) sums[x] += sign * data[row + x];
  };

  for (let y = 0; y < RADIUS; y++) shift(y, 1);
  for (let y = 0; y < height; y++) {
    if (y % BLOCK === 0 && spent()) return null;
    shift(y + RADIUS, 1);
    shift(y - RADIUS - 1, -1);
    const row = y * width;
    for (let x = 0; x < width; x++) output[row + x] = sums[x] / count;
  }

  return { data: output, width, height };
};
