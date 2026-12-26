/**
 * Reading the data codewords back into text.
 *
 * Where QR has segments that state their length, Data Matrix has modes that are latched into and out of. ASCII is the one it starts in and always returns to, and the other five are left by a codeword or value that says so, or silently when too little of the symbol is left for them to use. That last rule is the one to get right: miss it, and the last character or two come out as something else.
 *
 * The modes only decide how bytes are packed. What the bytes mean is up to the character set, which is the platform's to decode, as for QR (see `charset.ts`).
 *
 * Anything the standard does not define returns `null`. These codewords have been through error correction, so a stream that does not parse is one that was never a Data Matrix, and the part that did parse is no more to be trusted than the rest.
 */

import { decodeText, eciCharset, guessCharset } from "../qr/charset.js";
import type { QrFnc1 } from "../types.js";

/** How a run of a Data Matrix payload was packed. */
export type DataMatrixMode =
  | `ascii`
  | `c40`
  | `text`
  | `x12`
  | `edifact`
  | `base256`;

/** One run of a Data Matrix payload, as the symbol encoded it. */
export interface DataMatrixSegment {
  readonly mode: DataMatrixMode;
  /** This segment's share of {@link DataMatrixPayload.bytes}. */
  readonly bytes: Uint8Array;
  /** The ECI assignment number in force, when the symbol declared one. */
  readonly eci?: number;
  /** The `TextDecoder` label the segment was read as: declared when `eci` is set, otherwise a guess. Absent when `eci` names no known character set. */
  readonly charset?: string;
}

/** A symbol's place in a message split across up to 16 symbols. */
export interface DataMatrixStructuredAppend {
  /** Zero-based position of this symbol. */
  readonly index: number;
  /** Number of symbols in the message. */
  readonly total: number;
  /** A number shared by the symbols of one message, and with luck by no others. Unlike QR's parity it cannot be checked against the message. */
  readonly fileId: number;
}

/** What a Data Matrix symbol says. The counterpart of `QrPayload`. */
export interface DataMatrixPayload {
  readonly value: string;
  /** The payload bytes, one for each character except where the character set needs more. */
  readonly bytes: Uint8Array;
  readonly segments: readonly DataMatrixSegment[];
  /** `false` when this runtime could not decode part of the payload in its character set. The text then holds U+FFFD there, and `bytes` still holds everything. */
  readonly textComplete: boolean;
  readonly fnc1?: QrFnc1;
  readonly structuredAppend?: DataMatrixStructuredAppend;
}

/** What the codewords mean in ASCII mode, besides characters (1 to 128), pairs of digits (130 to 229) and the latches in {@link LATCHES}. */
const CODEWORD = {
  pad: 129,
  fnc1: 232,
  structuredAppend: 233,
  upperShift: 235,
  macro05: 236,
  macro06: 237,
  eci: 241,
  /** Leaves C40, Text and X12. Means nothing in ASCII mode. */
  unlatch: 254
} as const;

/** What an FNC1 stands for when it separates fields. */
const GROUP_SEPARATOR = 0x1d;

/** Every character from one code to another. */
const range = (from: number, to: number): string =>
  String.fromCharCode(
    ...Array.from({ length: to - from + 1 }, (_, i) => from + i)
  );

const DIGITS = range(0x30, 0x39);
const UPPER = range(0x41, 0x5a);
const LOWER = range(0x61, 0x7a);
/** Values 0 to 2 of the first set are the shifts to the other three, so they hold nothing. */
const SHIFTS = `\0\0\0`;
const CONTROLS = range(0x00, 0x1f);
/** ASCII's punctuation, less what C40's fourth set and Text's hold. */
const PUNCTUATION = `!"#$%&'()*+,-./:;<=>?@[\\]^_`;
const BRACES = range(0x7b, 0x7f);

/** Values of the third set that are not characters. */
const SHIFTED_FNC1 = 27;
const SHIFTED_UPPER_SHIFT = 30;

/** The four sets of C40 and Text, which trade the places of upper and lower case and are otherwise the same. */
const CHARACTER_SETS = {
  c40: [
    `${SHIFTS} ${DIGITS}${UPPER}`,
    CONTROLS,
    PUNCTUATION,
    `\`${LOWER}${BRACES}`
  ],
  text: [
    `${SHIFTS} ${DIGITS}${LOWER}`,
    CONTROLS,
    PUNCTUATION,
    `\`${UPPER}${BRACES}`
  ]
} as const;

const X12_CHARACTERS = `\r*> ${DIGITS}${UPPER}`;

/** The data codewords, and how far into them reading has got. */
class CodewordReader {
  readonly #codewords: Uint8Array;
  #position = 0;

  constructor(codewords: Uint8Array) {
    this.#codewords = codewords;
  }

  /** How many codewords have been read, which is also the standard's one-based position of the last one. */
  get position(): number {
    return this.#position;
  }

  get remaining(): number {
    return this.#codewords.length - this.#position;
  }

  /** The next codeword, or 0 past the end. ASCII mode and the headers have no use for 0, so there it is refused like any other codeword out of place. The other modes do, and look at `remaining` first. */
  next(): number {
    return this.remaining === 0 ? 0 : this.#codewords[this.#position++];
  }
}

/** Read the values that C40, Text and X12 pack three to two codewords, up to where the mode ends. */
const readTriples = (reader: CodewordReader): number[] | null => {
  const values: number[] = [];
  // One codeword left over cannot hold a triple, so it is back in ASCII without being told.
  while (reader.remaining >= 2) {
    const high = reader.next();
    if (high === CODEWORD.unlatch) break;

    const packed = high * 256 + reader.next() - 1;
    if (packed < 0 || packed >= 40 ** 3) return null;
    values.push(
      Math.floor(packed / 1600),
      Math.floor(packed / 40) % 40,
      packed % 40
    );
  }
  return values;
};

/** Read C40 or Text, whose rarer characters take a shift and a value, and those above ASCII up to four values in all. A character can start in one triple and end in the next. */
const readShifted = (
  reader: CodewordReader,
  sets: readonly string[]
): number[] | null => {
  const values = readTriples(reader);
  if (values === null) return null;

  const bytes: number[] = [];
  let set = 0;
  let upper = 0;
  for (const value of values) {
    if (set === 0 && value < SHIFTS.length) {
      set = value + 1;
      continue;
    }
    if (set === 2 && value === SHIFTED_UPPER_SHIFT) {
      if (upper > 0) return null;
      upper = 128;
    } else if (set === 2 && value === SHIFTED_FNC1) {
      if (upper > 0) return null;
      bytes.push(GROUP_SEPARATOR);
    } else {
      if (value >= sets[set].length) return null;
      bytes.push(sets[set].charCodeAt(value) + upper);
      upper = 0;
    }
    set = 0;
  }
  // A shift with nothing after it is how the last triple is filled up. An upper shift is not, so something has been lost.
  return upper > 0 ? null : bytes;
};

const readX12 = (reader: CodewordReader): number[] | null =>
  readTriples(reader)?.map((value) => X12_CHARACTERS.charCodeAt(value)) ?? null;

/** Read EDIFACT, which packs four 6-bit characters into three codewords. */
const readEdifact = (reader: CodewordReader): number[] => {
  const bytes: number[] = [];
  // With fewer than three left it is back in ASCII without being told.
  while (reader.remaining >= 3) {
    let packed = 0;
    // Taken as they are needed, because the codewords after the one that an unlatch ends in are not EDIFACT's.
    for (const spare of [2, 4, 6, 0]) {
      if (spare > 0) packed = (packed << 8) | reader.next();
      const value = (packed >> spare) & 0x3f;
      if (value === 0x1f) return bytes;
      // The sixth bit says which half of the range the character is in, and the seventh is its opposite.
      bytes.push(value < 0x20 ? value + 0x40 : value);
    }
  }
  return bytes;
};

/** Read Base 256: a length, then that many bytes. Both are scrambled by position, so that a run of one byte does not print as stripes. */
const readBase256 = (reader: CodewordReader): number[] | null => {
  const next = (): number => {
    const codeword = reader.next();
    return (codeword + 255 - ((149 * reader.position) % 255)) % 256;
  };

  if (reader.remaining === 0) return null;
  let length = next();
  if (length === 0) {
    length = reader.remaining;
  } else if (length >= 250) {
    if (reader.remaining === 0) return null;
    const rest = next();
    if (rest >= 250) return null;
    length = (length - 249) * 250 + rest;
  }
  return length > reader.remaining ? null : Array.from({ length }, next);
};

/** The codewords that switch to another mode, and how to read it. */
const LATCHES: Partial<
  Record<
    number,
    readonly [
      mode: DataMatrixMode,
      read: (reader: CodewordReader) => number[] | null
    ]
  >
> = {
  230: [`c40`, (reader) => readShifted(reader, CHARACTER_SETS.c40)],
  231: [`base256`, readBase256],
  238: [`x12`, readX12],
  239: [`text`, (reader) => readShifted(reader, CHARACTER_SETS.text)],
  240: [`edifact`, readEdifact]
};

/** Read an ECI assignment number, whose first codeword gives its length of one to three. */
const readEci = (reader: CodewordReader): number | null => {
  /** A digit in base 254, stored one up. */
  const digit = (): number => {
    const codeword = reader.next();
    return codeword >= 1 && codeword <= 254 ? codeword - 1 : Number.NaN;
  };

  const first = reader.next();
  let assignment = Number.NaN;
  if (first >= 1 && first <= 127) {
    assignment = first - 1;
  } else if (first >= 128 && first <= 191) {
    assignment = 127 + (first - 128) * 254 + digit();
  } else if (first >= 192 && first <= 207) {
    assignment = 16_383 + (first - 192) * 254 ** 2 + digit() * 254 + digit();
  }
  return assignment <= 999_999 ? assignment : null;
};

const readStructuredAppend = (
  reader: CodewordReader
): DataMatrixStructuredAppend | null => {
  if (reader.remaining < 3) return null;
  const sequence = reader.next();
  const index = sequence >> 4;
  const total = 17 - (sequence & 0x0f);
  const file = [reader.next(), reader.next()];
  if (total > 16 || index >= total) return null;
  if (file.some((codeword) => codeword < 1 || codeword > 254)) return null;
  return { index, total, fileId: file[0] * 256 + file[1] };
};

/** A segment as parsed, before any character set is applied. */
interface RawSegment {
  readonly mode: DataMatrixMode;
  readonly bytes: number[];
  readonly eci: number | undefined;
}

/** Everything in a stream of codewords, in order. */
interface Parsed {
  readonly segments: readonly RawSegment[];
  readonly fnc1: QrFnc1 | undefined;
  readonly structuredAppend: DataMatrixStructuredAppend | undefined;
  /** Text that a single codeword stands for, around the data. */
  readonly macro: readonly [header: string, trailer: string];
}

/** An FNC1 in second position is preceded by one letter or two digits, which say whose format this is. */
const APPLICATION_INDICATOR = /^(?:[A-Za-z]|\d\d)$/;

/** Walk the codewords, collecting segments and headers. `null` if any of it is malformed. */
const parse = (codewords: Uint8Array): Parsed | null => {
  const reader = new CodewordReader(codewords);
  const segments: RawSegment[] = [];
  let fnc1: QrFnc1 | undefined;
  let structuredAppend: DataMatrixStructuredAppend | undefined;
  let macro: Parsed["macro"] = [``, ``];
  let eci: number | undefined;
  /** How many codewords come before the first that FNC1 counts from. */
  let headers = 0;

  const pushAscii = (...bytes: readonly number[]): void => {
    const last = segments.at(-1);
    if (last?.mode === `ascii` && last.eci === eci) last.bytes.push(...bytes);
    else segments.push({ mode: `ascii`, bytes: [...bytes], eci });
  };
  while (reader.remaining > 0) {
    const codeword = reader.next();
    // What follows the first pad is filler. It is not checked: a repair has already vouched for these codewords, and an encoder that scrambles its filler wrongly has still written the message.
    if (codeword === CODEWORD.pad) break;

    if (codeword >= 1 && codeword <= 128) {
      pushAscii(codeword - 1);
    } else if (codeword >= 130 && codeword <= 229) {
      const pair = codeword - 130;
      pushAscii(0x30 + Math.floor(pair / 10), 0x30 + (pair % 10));
    } else if (LATCHES[codeword] === undefined) {
      switch (codeword) {
        case CODEWORD.upperShift: {
          const shifted = reader.next();
          if (shifted < 1 || shifted > 128) return null;
          pushAscii(shifted + 127);
          break;
        }
        case CODEWORD.eci: {
          const assignment = readEci(reader);
          if (assignment === null) return null;
          eci = assignment;
          break;
        }
        case CODEWORD.fnc1: {
          // Position is counted in codewords, not characters, and only a codeword counts: C40 and Text can shift to an FNC1 too, and there it is always a separator.
          const position = reader.position - headers;
          const before = String.fromCharCode(...(segments[0]?.bytes ?? []));
          if (position === 1) {
            fnc1 = { position: 1 };
          } else if (position === 2 && APPLICATION_INDICATOR.test(before)) {
            fnc1 = { position: 2, applicationIndicator: before };
          } else {
            pushAscii(GROUP_SEPARATOR);
          }
          break;
        }
        case CODEWORD.structuredAppend: {
          // A header describes the whole symbol, so it is only one in front of everything else.
          if (reader.position !== 1) return null;
          const header = readStructuredAppend(reader);
          if (header === null) return null;
          structuredAppend = header;
          headers = reader.position;
          break;
        }
        case CODEWORD.macro05:
        case CODEWORD.macro06: {
          if (reader.position - headers !== 1) return null;
          const format = codeword === CODEWORD.macro05 ? `05` : `06`;
          // The envelope of ISO/IEC 15434, which is most of a small symbol when spelled out.
          macro = [`[)>\u001E${format}\u001D`, `\u001E\u0004`];
          break;
        }
        case CODEWORD.unlatch: {
          // Leaving C40, Text or X12 with one codeword left needs no unlatch, and some encoders write one there anyway. Anywhere else it is out of place.
          if (reader.remaining > 0) return null;
          break;
        }
        // Reader programming (234) is among these. Such a symbol holds settings for a scanner, and handing them to a caller as if someone had meant to send them text would be a misreading.
        default: {
          return null;
        }
      }
    } else {
      const [mode, read] = LATCHES[codeword];
      const bytes = read(reader);
      if (bytes === null) return null;
      if (bytes.length > 0) segments.push({ mode, bytes, eci });
    }
  }

  return { segments, fnc1, structuredAppend, macro };
};

const ascii = (text: string): Uint8Array =>
  Uint8Array.from(text, (character) => character.charCodeAt(0));

/** Neighbouring segments under one ECI. They are decoded as one, because modes change wherever that saves a codeword, including in the middle of a character. */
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
 * Decode the data codewords of a symbol into text and bytes.
 *
 * Returns `null` for anything it cannot read, including a symbol that holds nothing. A character set the runtime cannot decode is different: the symbol was read correctly and its bytes are good, so it is returned with `textComplete: false`.
 */
export const readCodewords = (
  codewords: Uint8Array
): DataMatrixPayload | null => {
  const parsed = parse(codewords);
  if (parsed === null) return null;

  const { fnc1, structuredAppend, macro } = parsed;
  const [header, trailer] = macro;
  const runs = groupRuns(parsed.segments).map((segments) => ({
    segments,
    eci: segments[0].eci,
    bytes: Uint8Array.from(segments.flatMap((segment) => segment.bytes))
  }));
  if (runs.length === 0) return null;

  const guessed = guessCharset(
    runs.filter((run) => run.eci === undefined).map((run) => run.bytes)
  );
  const bytes = Uint8Array.from([
    ...ascii(header),
    ...parsed.segments.flatMap((segment) => segment.bytes),
    ...ascii(trailer)
  ]);

  let value = header;
  let textComplete = true;
  let offset = header.length;
  const segments: DataMatrixSegment[] = [];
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
    value: value + trailer,
    bytes,
    segments,
    textComplete,
    ...(fnc1 === undefined ? {} : { fnc1 }),
    ...(structuredAppend === undefined ? {} : { structuredAppend })
  };
};
