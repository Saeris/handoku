/**
 * Reading the data bits back into text.
 *
 * Characters come from five sets, of 5 bits each except the one for digits, which takes 4. Some codes change the set, for good or for one character, and one says that so many bytes follow as they are. So nothing here is aligned to anything, and a single wrong turn makes nonsense of all that follows.
 *
 * What the bytes mean is up to the character set, which is the platform's to decode, as for QR (see `charset.ts`). Only the guess at one that was not declared is Aztec's own.
 *
 * Anything that is not defined returns `null`. These bits have been through error correction, so a stream that does not parse is one that was never an Aztec symbol, and the part that did parse is no more to be trusted than the rest.
 */

import { decodeText, eciCharset, latin1 } from "../qr/charset.js";
import type {
  AztecMode,
  AztecPayload,
  AztecSegment,
  AztecStructuredAppend,
  QrFnc1
} from "../types.js";

/** The sets of characters. Bytes are a mode as well, and not a set. */
type CharacterSet = Exclude<AztecMode, "binary">;

/** What a code stands for when it is not a character: another set, for good or for the next character alone, or something that is read in its own way. */
type Control =
  | { readonly latch: CharacterSet }
  | { readonly shift: CharacterSet }
  | { readonly reads: "bytes" | "flag" };

/** Every character from one code to another. */
const range = (from: number, to: number): string[] =>
  Array.from({ length: to - from + 1 }, (_, i) =>
    String.fromCharCode(from + i)
  );

const PUNCT_ONCE: Control = { shift: `punct` };
const BYTES: Control = { reads: `bytes` };

/** What each code of each set means, by its value. */
const SETS: Readonly<Record<CharacterSet, ReadonlyArray<string | Control>>> = {
  upper: [
    PUNCT_ONCE,
    ` `,
    ...range(0x41, 0x5a),
    { latch: `lower` },
    { latch: `mixed` },
    { latch: `digit` },
    BYTES
  ],
  lower: [
    PUNCT_ONCE,
    ` `,
    ...range(0x61, 0x7a),
    { shift: `upper` },
    { latch: `mixed` },
    { latch: `digit` },
    BYTES
  ],
  mixed: [
    PUNCT_ONCE,
    ` `,
    ...range(0x01, 0x0d),
    ...range(0x1b, 0x1f),
    ...Array.from(`@\\^_\`|~\u007F`),
    { latch: `lower` },
    { latch: `upper` },
    { latch: `punct` },
    BYTES
  ],
  punct: [
    { reads: `flag` },
    `\r`,
    `\r\n`,
    `. `,
    `, `,
    `: `,
    ...Array.from(`!"#$%&'()*+,-./:;<=>?[]{}`),
    { latch: `upper` }
  ],
  digit: [
    PUNCT_ONCE,
    ` `,
    ...range(0x30, 0x39),
    `,`,
    `.`,
    { latch: `upper` },
    { shift: `upper` }
  ]
};

/** Bits to a code. */
const widthOf = (set: CharacterSet): number => (set === `digit` ? 4 : 5);

/** What an FNC1 stands for when it separates fields. */
const GROUP_SEPARATOR = 0x1d;

/** An FNC1 in second position is preceded by one letter or two digits, which say whose format this is. */
const APPLICATION_INDICATOR = /^(?:[A-Za-z]|\d\d)$/;

/** The longest filler: one bit less than the longest codeword. */
const MOST_FILLER = 11;

/** The data bits, and how far into them reading has got. */
class BitReader {
  readonly #bits: Uint8Array;
  #position = 0;

  constructor(bits: Uint8Array) {
    this.#bits = bits;
  }

  get remaining(): number {
    return this.#bits.length - this.#position;
  }

  /** Whether all that is left is the ones that fill up the last codeword. No set has a character whose code is all ones, so nothing is lost by stopping there. */
  get isFiller(): boolean {
    return (
      this.remaining <= MOST_FILLER &&
      this.#bits.subarray(this.#position).every((bit) => bit === 1)
    );
  }

  /** The next bits as a number, or -1 if there are not so many. */
  next(count: number): number {
    if (this.remaining < count) return -1;
    let value = 0;
    for (let i = 0; i < count; i++) {
      value = value * 2 + this.#bits[this.#position++];
    }
    return value;
  }
}

/** A segment as parsed, before any character set is applied. */
interface RawSegment {
  readonly mode: AztecMode;
  readonly bytes: number[];
  readonly eci: number | undefined;
}

/** Read what follows a binary shift: a length of 5 bits, or 0 and one of 11 that counts from 31, and then so many bytes. */
const readBinary = (reader: BitReader): number[] | null => {
  const short = reader.next(5);
  const long = short === 0 ? reader.next(11) : 0;
  if (short < 0 || long < 0) return null;
  const length = short === 0 ? 31 + long : short;
  if (reader.remaining < length * 8) return null;
  return Array.from({ length }, () => reader.next(8));
};

/** Read an ECI assignment number of so many digits, written in the codes of the digit set. */
const readEci = (reader: BitReader, digits: number): number | null => {
  let assignment = 0;
  for (let i = 0; i < digits; i++) {
    const digit = reader.next(4) - 2;
    if (digit < 0 || digit > 9) return null;
    assignment = assignment * 10 + digit;
  }
  return assignment;
};

/** A symbol of a message in parts starts by going to the mixed set and straight back. */
const APPENDED = [29, 29];
/** And goes on with a name between spaces, if it has one, and two letters: which part it is and how many there are. */
const PLACE = /^(?: (?<id>[^ ]+) )?(?<index>[A-Z])(?<total>[A-Z])/;

/** Where in a message this symbol belongs, and how many bytes say so. */
const placeOf = (
  bytes: readonly number[]
): readonly [length: number, place: AztecStructuredAppend] | null => {
  const found = PLACE.exec(latin1(Uint8Array.from(bytes)));
  if (found?.groups === undefined) return null;
  const groups: Readonly<Record<string, string | undefined>> = found.groups;
  const { id, index: letter = ``, total: last = `` } = groups;
  const index = letter.charCodeAt(0) - 0x41;
  const total = last.charCodeAt(0) - 0x40;
  if (total < 2 || index >= total) return null;
  return [
    found[0].length,
    { index, total, ...(id === undefined ? {} : { id }) }
  ];
};

/** Everything in a stream of bits, in order. */
interface Parsed {
  readonly segments: readonly RawSegment[];
  readonly fnc1: QrFnc1 | undefined;
  readonly structuredAppend: AztecStructuredAppend | undefined;
}

/** Take so many bytes off the front. */
const dropBytes = (
  segments: readonly RawSegment[],
  count: number
): RawSegment[] => {
  let left = count;
  return segments
    .map((segment) => {
      const bytes = segment.bytes.slice(left);
      left = Math.max(0, left - segment.bytes.length);
      return { ...segment, bytes };
    })
    .filter(({ bytes }) => bytes.length > 0);
};

/** Walk the bits, collecting segments. `null` if any of it is malformed. */
const parse = (bits: Uint8Array): Parsed | null => {
  const opening = new BitReader(bits);
  const isAppended = APPENDED.every((code) => opening.next(5) === code);
  const reader = new BitReader(bits);
  const segments: RawSegment[] = [];
  let fnc1: QrFnc1 | undefined;
  let eci: number | undefined;
  /** The set in use, and the one to go back to after the next character. */
  let set: CharacterSet = `upper`;
  let after: CharacterSet = `upper`;

  const push = (mode: AztecMode, bytes: readonly number[]): void => {
    const last = segments.at(-1);
    if (last?.mode === mode && last.eci === eci) last.bytes.push(...bytes);
    else segments.push({ mode, bytes: [...bytes], eci });
  };
  /** What has been read, less the place in a message, which is not part of it. */
  const readSoFar = (): number[] => {
    const bytes = segments.flatMap((segment) => segment.bytes);
    return bytes.slice(isAppended ? (placeOf(bytes)?.[0] ?? 0) : 0);
  };

  while (reader.remaining > 0 && !reader.isFiller) {
    const code = reader.next(widthOf(set));
    if (code < 0) return null;
    const meaning: string | Control = SETS[set][code];

    if (typeof meaning === `string`) {
      push(
        set,
        Array.from(meaning, (character) => character.charCodeAt(0))
      );
      set = after;
    } else if (`latch` in meaning) {
      set = meaning.latch;
      after = set;
    } else if (`shift` in meaning) {
      // A shift made while shifted goes back to where it was made from, so the first shift turns out to have been for good.
      after = set;
      set = meaning.shift;
    } else if (meaning.reads === `bytes`) {
      const bytes = readBinary(reader);
      if (bytes === null) return null;
      push(`binary`, bytes);
      // Bytes go back to where they were called from, by the same rule.
      after = set;
    } else {
      const digits = reader.next(3);
      if (digits < 0 || digits > 6) return null;
      if (digits > 0) {
        const assignment = readEci(reader, digits);
        if (assignment === null) return null;
        eci = assignment;
      } else {
        const before = readSoFar();
        const text = latin1(Uint8Array.from(before));
        if (fnc1 === undefined && before.length === 0) {
          fnc1 = { position: 1 };
        } else if (fnc1 === undefined && APPLICATION_INDICATOR.test(text)) {
          fnc1 = { position: 2, applicationIndicator: text };
        } else {
          push(`punct`, [GROUP_SEPARATOR]);
        }
      }
      set = after;
    }
  }

  const place = isAppended
    ? placeOf(segments.flatMap((segment) => segment.bytes))
    : null;
  return {
    segments: dropBytes(segments, place?.[0] ?? 0),
    fnc1,
    structuredAppend: place?.[1]
  };
};

/** Neighbouring segments under one ECI. They are decoded as one, because modes change wherever that saves a bit, including in the middle of a character. */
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
 * The character set of bytes that declared none: UTF-8 if every run is valid and some byte is above ASCII, because encoders in the wild write it undeclared, and otherwise ISO-8859-1, which is what the standard says.
 *
 * Shift JIS, which is guessed for QR, is not considered here, because accented capitals pass for half-width katakana.
 */
const undeclaredCharset = (runs: readonly Uint8Array[]): string =>
  runs.some((run) => run.some((byte) => byte > 0x7f)) &&
  runs.every((run) => decodeText(run, `utf-8`) !== null)
    ? `utf-8`
    : `iso-8859-1`;

/**
 * Decode the data bits of a symbol into text and bytes.
 *
 * Returns `null` for anything it cannot read, including a symbol that holds nothing. A character set the runtime cannot decode is different: the symbol was read correctly and its bytes are good, so it is returned with `textComplete: false`.
 */
export const readMessage = (bits: Uint8Array): AztecPayload | null => {
  const parsed = parse(bits);
  if (parsed === null) return null;

  const { fnc1, structuredAppend } = parsed;
  const runs = groupRuns(parsed.segments).map((segments) => ({
    segments,
    eci: segments[0].eci,
    bytes: Uint8Array.from(segments.flatMap((segment) => segment.bytes))
  }));
  if (runs.length === 0) return null;

  const guessed = undeclaredCharset(
    runs.filter((run) => run.eci === undefined).map((run) => run.bytes)
  );
  const bytes = Uint8Array.from(
    parsed.segments.flatMap((segment) => segment.bytes)
  );

  let value = ``;
  let textComplete = true;
  let offset = 0;
  const segments: AztecSegment[] = [];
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
    ...(fnc1 === undefined ? {} : { fnc1 }),
    ...(structuredAppend === undefined ? {} : { structuredAppend })
  };
};
