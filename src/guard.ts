/**
 * Checks at the public boundary.
 *
 * One rule, applied at every entry point: an argument that could only come from a bug in the calling code throws here, at once, with a message naming it; a well-formed image with no symbol in it returns `null`. Without the first half, a wrong dimension surfaced as a `RangeError` from a typed array deep inside the pipeline, a short buffer decoded as black pixels and returned a `null` indistinguishable from "no code", and a size far larger than the data ran for minutes.
 *
 * Requiring the data to match the dimensions also bounds memory: the pipeline allocates a multiple of `width * height`, and a caller cannot claim more pixels than they actually hold.
 */

import type { AztecDecoderOptions } from "./aztec/decoder.js";
import type { DataMatrixDecoderOptions } from "./datamatrix/decoder.js";
import type { HanXinDecoderOptions } from "./hanxin/decoder.js";
import type { MaxiCodeDecoderOptions } from "./maxicode/decoder.js";
import type { MicroPdf417DecoderOptions } from "./micropdf417/decoder.js";
import type { MicroQrDecoderOptions } from "./microqr/decoder.js";
import type { Pdf417DecoderOptions } from "./pdf417/decoder.js";
import type { PostalDecoderOptions } from "./postal/decoder.js";
import type { QrDecoderOptions } from "./qr/decoder.js";
import type { RmqrDecoderOptions } from "./rmqr/decoder.js";
import type { GrayImage } from "./types.js";

const assertDimension = (name: string, value: number): void => {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new RangeError(
      `handoku: image ${name} must be a positive integer, got ${String(value)}`
    );
  }
};

/** `Uint8ClampedArray`, `Uint8Array`, and a Node `Buffer`, which is one of those. Signed bytes are as long but not the same thing: they make every pixel brighter than 127 negative. Told by name, so that an array from another realm passes. */
const isBytes = (data: unknown): data is Uint8Array | Uint8ClampedArray =>
  ArrayBuffer.isView(data) &&
  [`[object Uint8Array]`, `[object Uint8ClampedArray]`].includes(
    Object.prototype.toString.call(data)
  );

const assertBytes = (data: unknown): number => {
  if (!isBytes(data)) {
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

/** Throw on an option that used to exist, because code that is not type-checked would go on passing it and never learn that it does nothing. */
export const assertNotRemoved = (
  options: object,
  removed: Readonly<Record<string, string>>
): void => {
  for (const [name, advice] of Object.entries(removed)) {
    if (Reflect.get(options, name) !== undefined) {
      throw new TypeError(`handoku: the ${name} option was removed. ${advice}`);
    }
  }
};

const POLARITIES = [`both`, `dark-on-light`, `light-on-dark`];

const assertPolarity = (polarity: string | undefined): void => {
  if (polarity !== undefined && !POLARITIES.includes(polarity)) {
    throw new RangeError(
      `handoku: polarity must be ${POLARITIES.join(`, `)}, got ${polarity}`
    );
  }
};

/** Throw on Data Matrix decoder options that would fail later, or be ignored. */
export const assertDataMatrixOptions = (
  { polarity, sizes, timeBudgetMs }: DataMatrixDecoderOptions,
  known: readonly string[]
): void => {
  assertBudget(timeBudgetMs);
  assertPolarity(polarity);
  if (sizes === undefined) return;
  // A `Set` has no `length`, so the next check would not notice an empty one.
  if (!Array.isArray(sizes)) {
    throw new TypeError(
      `handoku: sizes must be an array of sizes, as in ["10x10", "8x32"]`
    );
  }
  // An empty list would be a decoder that never finds anything, with no sign of why.
  if (sizes.length === 0) {
    throw new RangeError(`handoku: sizes must name at least one size`);
  }
  for (const size of sizes) {
    if (!known.includes(size)) {
      throw new RangeError(
        `handoku: ${size} is not a size of Data Matrix, which are written rows by columns, as in 8x32`
      );
    }
  }
};

const AZTEC_KINDS: readonly string[] = [`compact`, `full`, `rune`];

/** Throw on Aztec decoder options that would fail later, or be ignored. */
export const assertAztecOptions = ({
  kinds,
  polarity,
  timeBudgetMs
}: AztecDecoderOptions): void => {
  assertBudget(timeBudgetMs);
  assertPolarity(polarity);
  if (kinds === undefined) return;
  // A string has `includes` and a `Set` has no `length`, so neither would fail by itself.
  if (!Array.isArray(kinds)) {
    throw new TypeError(
      `handoku: kinds must be an array of kinds, as in ["compact", "rune"]`
    );
  }
  // An empty list would be a decoder that never finds anything, with no sign of why.
  if (kinds.length === 0) {
    throw new RangeError(`handoku: kinds must name at least one kind`);
  }
  for (const kind of kinds) {
    if (!AZTEC_KINDS.includes(kind)) {
      throw new RangeError(
        `handoku: ${kind} is not a kind of Aztec symbol, which are ${AZTEC_KINDS.join(`, `)}`
      );
    }
  }
};

/** Throw on MaxiCode decoder options that would fail later, or be ignored. */
export const assertMaxiCodeOptions = ({
  polarity,
  timeBudgetMs
}: MaxiCodeDecoderOptions): void => {
  assertBudget(timeBudgetMs);
  assertPolarity(polarity);
};

/** Throw on MicroPDF417 decoder options that would fail later, or be ignored. */
export const assertMicroPdf417Options = ({
  polarity,
  timeBudgetMs
}: MicroPdf417DecoderOptions): void => {
  assertBudget(timeBudgetMs);
  assertPolarity(polarity);
};

const MICRO_QR_VERSIONS: readonly string[] = [`M1`, `M2`, `M3`, `M4`];

/** Throw on Micro QR decoder options that would fail later, or be ignored. */
export const assertMicroQrOptions = ({
  polarity,
  timeBudgetMs,
  versions
}: MicroQrDecoderOptions): void => {
  assertBudget(timeBudgetMs);
  assertPolarity(polarity);
  if (versions === undefined) return;
  // A string has `includes` and a `Set` has no `length`, so neither would fail by itself.
  if (!Array.isArray(versions)) {
    throw new TypeError(
      `handoku: versions must be an array of versions, as in ["M1", "M2"]`
    );
  }
  // An empty list would be a decoder that never finds anything, with no sign of why.
  if (versions.length === 0) {
    throw new RangeError(`handoku: versions must name at least one version`);
  }
  for (const version of versions) {
    if (!MICRO_QR_VERSIONS.includes(version)) {
      throw new RangeError(
        `handoku: ${version} is not a version of Micro QR, which are ${MICRO_QR_VERSIONS.join(`, `)}`
      );
    }
  }
};

const UNDECLARED: readonly string[] = [`gb18030`, `iso-8859-1`, `utf-8`];

/** Throw on a character set for undeclared bytes that a Han Xin reader does not take. */
export const assertUndeclaredCharset = (charset: string | undefined): void => {
  if (charset !== undefined && !UNDECLARED.includes(charset)) {
    throw new RangeError(
      `handoku: undeclaredCharset must be ${UNDECLARED.join(`, `)}, got ${charset}`
    );
  }
};

/** Throw on Han Xin decoder options that would fail later, or be ignored. */
export const assertHanXinOptions = ({
  polarity,
  timeBudgetMs,
  undeclaredCharset
}: HanXinDecoderOptions): void => {
  assertBudget(timeBudgetMs);
  assertPolarity(polarity);
  assertUndeclaredCharset(undeclaredCharset);
};

/** Throw on PDF417 decoder options that would fail later, or be ignored. */
export const assertPdf417Options = ({
  polarity,
  timeBudgetMs
}: Pdf417DecoderOptions): void => {
  assertBudget(timeBudgetMs);
  assertPolarity(polarity);
};

const POSTAL_FORMATS: readonly string[] = [
  `usps_imb`,
  `postnet`,
  `planet`,
  `rm4scc`,
  `australia_post`,
  `japan_post`
];

/** Throw on lengths that no symbol of a format has. */
const assertLengths = (
  format: string,
  lengths: readonly number[] | undefined,
  known: readonly number[]
): void => {
  if (lengths === undefined) return;
  if (
    !Array.isArray(lengths) ||
    lengths.length === 0 ||
    lengths.some((length) => !known.includes(length))
  ) {
    throw new RangeError(
      `handoku: ${format} lengths must be an array of ${known.join(`, `)}, got ${String(lengths) || `none`}`
    );
  }
};

/** Throw on postal decoder options that would fail later, or be ignored. */
export const assertPostalOptions = (
  { formats, planet, polarity, postnet, timeBudgetMs }: PostalDecoderOptions,
  known: Readonly<Record<"postnet" | "planet", readonly number[]>>
): void => {
  assertBudget(timeBudgetMs);
  assertPolarity(polarity);
  assertLengths(`postnet`, postnet?.lengths, known.postnet);
  assertLengths(`planet`, planet?.lengths, known.planet);
  if (formats === undefined) return;
  // A string has `includes` and a `Set` has no `length`, so neither would fail by itself.
  if (!Array.isArray(formats)) {
    throw new TypeError(
      `handoku: formats must be an array of formats, as in ["usps_imb", "rm4scc"]`
    );
  }
  // An empty list would be a decoder that never finds anything, with no sign of why.
  if (formats.length === 0) {
    throw new RangeError(`handoku: formats must name at least one format`);
  }
  for (const format of formats) {
    if (!POSTAL_FORMATS.includes(format)) {
      throw new RangeError(
        `handoku: the postal decoder does not read ${format}, only ${POSTAL_FORMATS.join(`, `)}`
      );
    }
  }
};

/** Throw on rMQR decoder options that would fail later, or be ignored. */
export const assertRmqrOptions = ({
  polarity,
  timeBudgetMs
}: RmqrDecoderOptions): void => {
  assertBudget(timeBudgetMs);
  assertPolarity(polarity);
};

/** Throw on QR decoder options that would fail later, or be ignored. */
export const assertQrOptions = (options: QrDecoderOptions): void => {
  const { polarity, timeBudgetMs } = options;
  assertBudget(timeBudgetMs);
  assertPolarity(polarity);
  assertNotRemoved(options, {
    retryBlurred: `Delete it: blurred symbols no longer need a separate pass`
  });
};
