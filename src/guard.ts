/**
 * Checks at the public boundary.
 *
 * One rule, applied at every entry point: an argument that could only come from a bug in the calling code throws here, at once, with a message naming it; a well-formed image with no symbol in it returns `null`. Without the first half, a wrong dimension surfaced as a `RangeError` from a typed array deep inside the pipeline, a short buffer decoded as black pixels and returned a `null` indistinguishable from "no code", and a size far larger than the data ran for minutes.
 *
 * Requiring the data to match the dimensions also bounds memory: the pipeline allocates a multiple of `width * height`, and a caller cannot claim more pixels than they actually hold.
 */

import type { GrayImage } from "./types.js";

const assertDimension = (name: string, value: number): void => {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new RangeError(
      `handoku: image ${name} must be a positive integer, got ${String(value)}`
    );
  }
};

/** One byte per element, which `Uint8ClampedArray`, `Uint8Array` and a Node `Buffer` all are. */
const assertBytes = (data: unknown): number => {
  if (
    !ArrayBuffer.isView(data) ||
    !(`length` in data) ||
    typeof data.length !== `number` ||
    data.byteLength !== data.length
  ) {
    throw new TypeError(
      `handoku: image data must be a Uint8ClampedArray or Uint8Array`
    );
  }
  return data.length;
};

/** Throw unless `data` holds exactly `channels` bytes for each pixel. */
export const assertPixels = (
  data: unknown,
  width: number,
  height: number,
  channels: 1 | 4
): void => {
  assertDimension(`width`, width);
  assertDimension(`height`, height);
  const length = assertBytes(data);
  const expected = width * height * channels;
  if (length === expected) return;

  const hint =
    length === 0
      ? `; an empty buffer usually means it was transferred to a worker`
      : channels === 1 && length === expected * 4
        ? `; this looks like RGBA, convert it with toGray first`
        : ``;

  throw new RangeError(
    `handoku: a ${width}x${height} ${channels === 1 ? `greyscale` : `RGBA`} image needs ${expected} bytes, got ${length}${hint}`
  );
};

/** Throw unless `image` is a well-formed {@link GrayImage}. */
export const assertGrayImage = (image: GrayImage): void => {
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- callers without type checking can pass anything
  if (typeof image !== `object` || image === null) {
    throw new TypeError(
      `handoku: expected an image of { data, width, height }`
    );
  }
  assertPixels(image.data, image.width, image.height, 1);
};

/** Throw on a time budget that would silently mean "no limit". */
export const assertBudget = (timeBudgetMs: number | undefined): void => {
  if (timeBudgetMs === undefined) return;
  if (typeof timeBudgetMs !== `number` || !(timeBudgetMs >= 0)) {
    throw new RangeError(
      `handoku: timeBudgetMs must be 0 or more, got ${String(timeBudgetMs)}`
    );
  }
};
