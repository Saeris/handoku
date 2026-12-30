/**
 * Reading the data codewords back into text.
 *
 * Characters come from five sets of 64 codes, and some codes change the set: for good, for one character, or for two or three. Nine digits in a row may be written as one number. So a single wrong turn makes nonsense of all that follows.
 *
 * What the bytes mean is up to the character set, which is the platform's to decode, as for QR (see `charset.ts`).
 *
 * Anything that is not defined returns `null`. These codewords have been through error correction, so ones that do not parse were never a MaxiCode symbol, and the part that did parse is no more to be trusted than the rest.
 */

import { decodeText, eciCharset, latin1, utf8OrLatin1 } from "../qr/charset.js";
import type {
  MaxiCodeCarrier,
  MaxiCodePayload,
  MaxiCodeSegment,
  MaxiCodeSegmentMode,
  MaxiCodeStructuredAppend
} from "../types.js";

/** The sets of characters. Numbers and what a carrier's fields say are modes as well, and not sets. */
type CharacterSet = "a" | "b" | "c" | "d" | "e";

/** What a code stands for when it is not a byte: another set, for good or for so many characters, or something that is read in its own way. */
type Control =
  | { readonly latch: CharacterSet }
  | { readonly shift: CharacterSet; readonly count: number }
  | { readonly reads: "eci" | "number" | "padding" };

/** Every byte from one value to another. */
const range = (from: number, to: number): number[] =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);
const bytesOf = (text: string): number[] =>
  Array.from(text, (character) => character.charCodeAt(0));

const shiftTo = (shift: CharacterSet, count = 1): Control => ({ shift, count });
const ECI: Control = { reads: `eci` };
const NUMBER: Control = { reads: `number` };
const PADDING: Control = { reads: `padding` };
/** The codes 27 to 31, in every set but the last. */
const COMMON = [ECI, 0x1c, 0x1d, 0x1e, NUMBER];

/** What each code of each set means, by its value. Set B leaves three undefined. */
const SETS: Readonly<
  Record<CharacterSet, ReadonlyArray<number | Control | undefined>>
> = {
  a: [
    0x0d,
    ...range(0x41, 0x5a),
    ...COMMON,
    0x20,
    PADDING,
    ...range(0x22, 0x3a),
    shiftTo(`b`),
    shiftTo(`c`),
    shiftTo(`d`),
    shiftTo(`e`),
    { latch: `b` }
  ],
  b: [
    ...range(0x60, 0x7a),
    ...COMMON,
    0x7b,
    PADDING,
    0x7d,
    0x7e,
    0x7f,
    ...bytesOf(`;<=>?[\\]^_ ,./:@!|`),
    undefined,
    shiftTo(`a`, 2),
    shiftTo(`a`, 3),
    undefined,
    shiftTo(`a`),
    shiftTo(`c`),
    shiftTo(`d`),
    shiftTo(`e`),
    { latch: `a` }
  ],
  c: [
    ...range(0xc0, 0xda),
    ...COMMON,
    ...range(0xdb, 0xdf),
    0xaa,
    0xac,
    0xb1,
    0xb2,
    0xb3,
    0xb5,
    0xb9,
    0xba,
    0xbc,
    0xbd,
    0xbe,
    ...range(0x80, 0x89),
    { latch: `a` },
    0x20,
    { latch: `c` },
    shiftTo(`d`),
    shiftTo(`e`),
    { latch: `b` }
  ],
  d: [
    ...range(0xe0, 0xfa),
    ...COMMON,
    ...range(0xfb, 0xff),
    0xa1,
    0xa8,
    0xab,
    0xaf,
    0xb0,
    0xb4,
    0xb7,
    0xb8,
    0xbb,
    0xbf,
    ...range(0x8a, 0x94),
    { latch: `a` },
    0x20,
    shiftTo(`c`),
    { latch: `d` },
    shiftTo(`e`),
    { latch: `b` }
  ],
  e: [
    ...range(0x00, 0x1a),
    ECI,
    PADDING,
    undefined,
    0x1b,
    NUMBER,
    ...range(0x1c, 0x1f),
    0x9f,
    0xa0,
    ...range(0xa2, 0xa7),
    0xa9,
    0xad,
    0xae,
    0xb6,
    ...range(0x95, 0x9e),
    { latch: `a` },
    0x20,
    shiftTo(`c`),
    shiftTo(`d`),
    { latch: `e` },
    { latch: `b` }
  ]
};

/** The code that pads a message in the first two sets, and starts one that is in parts. */
const PAD_CODE = 33;

/** A segment as parsed, before any character set is applied. */
interface RawSegment {
  readonly mode: MaxiCodeSegmentMode;
  readonly bytes: number[];
  readonly eci: number | undefined;
}

/** Read an ECI assignment number from this place on: one codeword, or up to four if the first starts with as many ones less one. */
const readEci = (
  codewords: Uint8Array,
  at: number
): readonly [assignment: number, length: number] | null => {
  const first = codewords.at(at) ?? 0;
  const more = first < 32 ? 0 : first < 48 ? 1 : first < 56 ? 2 : 3;
  if (at + more >= codewords.length) return null;
  let assignment = first & (63 >> more);
  // The bit that ends the ones is in there too, and is none.
  for (let i = 1; i <= more; i++) {
    assignment = assignment * 64 + codewords[at + i];
  }
  return assignment > 999_999 ? null : [assignment, more + 1];
};

/** Codewords and digits of a number. */
const NUMBER_CODEWORDS = 5;
const NUMBER_DIGITS = 9;

/** Read nine digits written as a number of 30 bits. */
const readNumber = (codewords: Uint8Array, at: number): number[] | null => {
  if (at + NUMBER_CODEWORDS > codewords.length) return null;
  let value = 0;
  for (let i = 0; i < NUMBER_CODEWORDS; i++) {
    value = value * 64 + codewords[at + i];
  }
  const digits = String(value).padStart(NUMBER_DIGITS, `0`);
  return digits.length > NUMBER_DIGITS ? null : bytesOf(digits);
};

/** Where a symbol belongs in a message in parts, which two codewords at the start say. */
const placeOf = (codewords: Uint8Array): MaxiCodeStructuredAppend | null => {
  if (codewords[0] !== PAD_CODE) return null;
  const index = codewords[1] >> 3;
  const total = (codewords[1] & 7) + 1;
  // A message of nothing starts with padding as well, and more of it is no such place.
  return total < 2 || index >= total ? null : { index, total };
};

/** Walk the codewords, collecting segments. `null` if any of it is malformed. */
const parse = (codewords: Uint8Array): RawSegment[] | null => {
  const segments: RawSegment[] = [];
  let eci: number | undefined;
  /** The set in use, the one to go back to and after how many characters. */
  let set: CharacterSet = `a`;
  let after: CharacterSet = `a`;
  let left = 0;

  const push = (mode: MaxiCodeSegmentMode, bytes: readonly number[]): void => {
    const last = segments.at(-1);
    if (last?.mode === mode && last.eci === eci) last.bytes.push(...bytes);
    else segments.push({ mode, bytes: [...bytes], eci });
    if (left > 0 && --left === 0) set = after;
  };

  for (let at = 0; at < codewords.length; at++) {
    const code = codewords[at];
    const meaning: number | Control | undefined = SETS[set][code];
    if (meaning === undefined) return null;
    if (typeof meaning === `number`) {
      push(set, [meaning]);
    } else if (`latch` in meaning) {
      set = meaning.latch;
      left = 0;
    } else if (`shift` in meaning) {
      // Where to go back to after a shift within a shift is not something that readers agree on, and encoders do not write any.
      if (left > 0) return null;
      after = set;
      set = meaning.shift;
      left = meaning.count;
    } else if (meaning.reads === `number`) {
      const digits = readNumber(codewords, at + 1);
      if (digits === null) return null;
      push(`numeric`, digits);
      at += NUMBER_CODEWORDS;
    } else if (meaning.reads === `eci`) {
      const read = readEci(codewords, at + 1);
      if (read === null || left > 0) return null;
      [eci] = read;
      at += read[1];
    } else {
      // Nothing comes after the padding but more of it.
      return left === 0 && codewords.subarray(at).every((next) => next === code)
        ? segments
        : null;
    }
  }
  return left > 0 ? null : segments;
};

/** A message in the format of a transport label starts with this and two digits for the year of the format. */
const TRANSPORT_HEADER = `[)>\u001E01\u001D`;
const YEAR_LENGTH = 2;
const GROUP_SEPARATOR = `\u001D`;

/** Put in what a carrier's fields say, before the message or after the header of a transport label. */
const insertCarrier = (
  segments: readonly RawSegment[],
  { postcode, country, serviceClass }: MaxiCodeCarrier
): RawSegment[] => {
  const text = latin1(Uint8Array.from(segments.flatMap(({ bytes }) => bytes)));
  const headerLength = TRANSPORT_HEADER.length + YEAR_LENGTH;
  let before =
    text.startsWith(TRANSPORT_HEADER) && text.length >= headerLength
      ? headerLength
      : 0;
  const fields: RawSegment = {
    mode: `carrier`,
    bytes: [postcode, country, serviceClass].flatMap((field) =>
      bytesOf(field + GROUP_SEPARATOR)
    ),
    eci: undefined
  };
  const found: RawSegment[] = before === 0 ? [fields] : [];
  for (const segment of segments) {
    const { length } = segment.bytes;
    if (before > 0 && before <= length) {
      found.push(
        { ...segment, bytes: segment.bytes.slice(0, before) },
        fields,
        { ...segment, bytes: segment.bytes.slice(before) }
      );
    } else {
      found.push(segment);
    }
    before -= length;
  }
  return found.filter(({ bytes }) => bytes.length > 0);
};

/** Neighbouring segments under one ECI. They are decoded as one, because sets change wherever that saves a codeword, including in the middle of a character. */
const groupRuns = (segments: readonly RawSegment[]): RawSegment[][] => {
  const runs: RawSegment[][] = [];
  for (const segment of segments) {
    const last = runs.at(-1);
    if (last !== undefined && last[0].eci === segment.eci) last.push(segment);
    else runs.push([segment]);
  }
  return runs;
};

/**
 * Decode the codewords of a message into text and bytes, along with the fields of a carrier if the primary message had them, whose postcode is still filled up with spaces.
 *
 * Returns `null` for anything it cannot read, including a symbol that holds nothing. A character set the runtime cannot decode is different: the symbol was read correctly and its bytes are good, so it is returned with `textComplete: false`.
 */
export const readMessage = (
  codewords: Uint8Array,
  carrier?: MaxiCodeCarrier
): MaxiCodePayload | null => {
  const structuredAppend = placeOf(codewords);
  const parsed = parse(
    structuredAppend === null ? codewords : codewords.subarray(2)
  );
  if (parsed === null) return null;
  const raw = carrier === undefined ? parsed : insertCarrier(parsed, carrier);
  if (raw.length === 0) return null;

  const runs = groupRuns(raw).map((segments) => ({
    segments,
    eci: segments[0].eci,
    bytes: Uint8Array.from(segments.flatMap((segment) => segment.bytes))
  }));
  const guessed = utf8OrLatin1(
    runs.filter((run) => run.eci === undefined).map((run) => run.bytes)
  );
  const bytes = Uint8Array.from(raw.flatMap((segment) => segment.bytes));

  let value = ``;
  let textComplete = true;
  let offset = 0;
  const segments: MaxiCodeSegment[] = [];
  for (const run of runs) {
    const { eci } = run;
    const charset = eci === undefined ? guessed : eciCharset(eci);
    const text = decodeText(run.bytes, charset);
    value += text ?? `\uFFFD`;
    textComplete &&= text !== null;

    for (const { mode, bytes: own } of run.segments) {
      segments.push({
        mode,
        bytes: bytes.subarray(offset, offset + own.length),
        ...(eci === undefined ? {} : { eci }),
        ...(charset === undefined ? {} : { charset })
      });
      offset += own.length;
    }
  }

  return {
    value,
    bytes,
    segments,
    textComplete,
    ...(carrier === undefined
      ? {}
      : { carrier: { ...carrier, postcode: carrier.postcode.trimEnd() } }),
    ...(structuredAppend === null ? {} : { structuredAppend })
  };
};
