/**
 * Finding where bars start and end along a line of grey pixels.
 *
 * There is no threshold. A line is followed from peak to trough and back, and an edge is where it passes halfway between the two. So a bar one module wide that blur has left half as dark as its neighbours still has two edges, where any one threshold for the line would lose it, and light that falls off across the page does not matter.
 */

import type { GrayImage, Point } from "../types.js";

/** The edges along a line. They alternate: every second one goes from light to dark. */
export interface Edges {
  count: number;
  /** Whether the first goes from light to dark, which is where a bar starts. */
  isFirstDark: boolean;
  /** Where each is, in pixels from the start of the line. */
  readonly at: Float32Array;
}

export const createEdges = (length: number): Edges => ({
  count: 0,
  isFirstDark: false,
  at: new Float32Array(length + 2)
});

/**
 * Find the edges in `length` values, `stride` apart from `offset` on.
 *
 * A turn of less than `swing` is taken for grain and passed over. Both ends of the line count as edges if there are any others, because a symbol cut out of its page with nothing round it starts there.
 */
export const findEdges = (
  data: Uint8ClampedArray | Float32Array,
  offset: number,
  stride: number,
  length: number,
  swing: number,
  into: Edges
): Edges => {
  const { at } = into;
  into.count = 0;
  let count = 0;
  // The turn before, and the highest or lowest value since.
  let from = 0;
  let fromValue = data[offset];
  let peak = 0;
  let peakValue = fromValue;
  /** 1 while it gets lighter, -1 while it gets darker, and 0 before the first turn. */
  let heading = 0;

  for (let i = 1, pixel = offset + stride; i <= length; i++, pixel += stride) {
    const isEnd = i === length;
    const value = isEnd ? 0 : data[pixel];
    if (!isEnd) {
      if (heading === 0) {
        if (Math.abs(value - fromValue) >= swing) {
          heading = value > fromValue ? 1 : -1;
          into.isFirstDark = heading > 0;
          at[count++] = 0;
          peak = i;
          peakValue = value;
        } else if (
          Math.abs(value - fromValue) > Math.abs(peakValue - fromValue)
        ) {
          peak = i;
          peakValue = value;
        }
        continue;
      }
      if ((value - peakValue) * heading > 0) {
        peak = i;
        peakValue = value;
        continue;
      }
      if ((peakValue - value) * heading < swing) continue;
    } else if (heading === 0) break;

    // It has turned, so there is an edge between the turn before and this one.
    const middle = (fromValue + peakValue) / 2;
    let j = from + 1;
    while (j < peak && (data[offset + j * stride] - middle) * heading < 0) j++;
    const before = data[offset + (j - 1) * stride];
    const after = data[offset + j * stride];
    // The value belongs to the middle of a pixel.
    at[count++] =
      j - 0.5 + (after === before ? 0.5 : (middle - before) / (after - before));
    from = peak;
    fromValue = peakValue;
    peak = i;
    peakValue = value;
    heading = -heading;
  }
  if (count > 0) at[count++] = length;
  into.count = count;
  return into;
};

/** The grey values along a line from one point to another. */
export interface Profile {
  length: number;
  /** Where the first value is, in the units of {@link lengthOf} from the start of the line. The others follow at steps of 1. */
  first: number;
  readonly values: Float32Array;
}

/** The length of a line, counted along the axis it runs closest to. So values are taken in the middle of pixels in that direction, and a line along a row or column of pixels is read exactly as it is. */
export const lengthOf = (from: Point, to: Point): number =>
  Math.max(Math.abs(to.x - from.x), Math.abs(to.y - from.y));

/** Read the grey values along a path from point to point, or their negative, for the part of it that is in the image, from `margin` before it to as much after. The path goes one way along the axis that it runs closest to. Between two pixels, both count by how near they are. */
export const readProfile = (
  { data, width, height }: GrayImage,
  path: readonly Point[],
  margin: number,
  isInverted: boolean,
  into: Profile
): Profile => {
  const { values } = into;
  const last = path.length - 1;
  const [head, tail] = [path[0], path[last]];
  const isFlat = Math.abs(tail.x - head.x) >= Math.abs(tail.y - head.y);
  const along = path.map(({ x, y }) => (isFlat ? x : y));
  const across = path.map(({ x, y }) => (isFlat ? y : x));
  const [size, acrossSize] = isFlat ? [width, height] : [height, width];
  const [ahead, sideways] = isFlat ? [1, width] : [width, 1];
  const step = along[last] >= along[0] ? 1 : -1;
  const start = along[0] - step * margin;
  const end = along[last] + step * margin;

  let pixel = step > 0 ? Math.ceil(start - 0.5) : Math.floor(start - 0.5);
  if (step > 0 && pixel < 0) pixel = 0;
  if (step < 0 && pixel >= size) pixel = size - 1;
  const stop =
    step > 0 ? Math.min(end - 0.5, size - 1) : Math.max(end - 0.5, 0);
  into.first = (pixel + 0.5 - along[0]) * step;

  let length = 0;
  let piece = 0;
  let slope = NaN;
  for (; (stop - pixel) * step >= 0 && length < values.length; pixel += step) {
    while (piece < last - 1 && (pixel + 0.5 - along[piece + 1]) * step > 0) {
      piece++;
      slope = NaN;
    }
    if (Number.isNaN(slope)) {
      const run = along[piece + 1] - along[piece];
      slope = (across[piece + 1] - across[piece]) / (run || 1e-6);
    }
    const position = across[piece] + slope * (pixel + 0.5 - along[piece]) - 0.5;
    const row = Math.floor(position);
    if (!(row >= -1 && row < acrossSize)) {
      // Out of the image. Nothing before it counts if it has not been in yet.
      if (length > 0) break;
      into.first++;
      continue;
    }
    const near = data[Math.max(0, row) * sideways + pixel * ahead];
    const far =
      data[Math.min(acrossSize - 1, row + 1) * sideways + pixel * ahead];
    const value = near + (far - near) * (position - row);
    values[length++] = isInverted ? 255 - value : value;
  }
  into.length = length;
  return into;
};

/** How far along a path each of its points is, in the units of {@link lengthOf}, or `null` if it turns back on itself or away. */
export const placesAlong = (path: readonly Point[]): Float64Array | null => {
  const [head, tail] = [path[0], path.at(-1) ?? path[0]];
  const isFlat = Math.abs(tail.x - head.x) >= Math.abs(tail.y - head.y);
  const sign = (isFlat ? tail.x >= head.x : tail.y >= head.y) ? 1 : -1;
  const places = Float64Array.from(
    path,
    ({ x, y }) => (isFlat ? x - head.x : y - head.y) * sign
  );
  return places.every((place, i) => i === 0 || place > places[i - 1])
    ? places
    : null;
};
