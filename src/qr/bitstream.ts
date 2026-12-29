/**
 * Reading the decoded bitstream back into text.
 *
 * By this point the codewords have been de-interleaved and repaired, so what
 * remains is a plain bit sequence in the format ISO/IEC 18004 §7.4 describes:
 * a mode indicator, a character count whose WIDTH depends on both the mode and
 * the symbol version, then the payload, repeating until a terminator or the
 * bits run out.
 *
 * Every mode of ISO/IEC 18004 is read, and the Hanzi mode that GB/T 18284 adds to it. None of it needs a table beyond the 45 alphanumeric characters: character sets come from the platform's `TextDecoder` (see `charset.ts`). A mode indicator neither standard defines returns `null` rather than throwing, because a camera pointed at the world sees all sorts of symbols and an unreadable one is a non-event.
 */

import type {
  QrFnc1,
  QrMode,
  QrPayload,
  QrSegment,
  QrStructuredAppend
} from "../types.js";
import { decodeText, eciCharset, guessCharset, latin1 } from "./charset.js";

/** Mode indicators, from ISO/IEC 18004 Table 2. */
export const MODE = {
  terminator: 0x0,
  numeric: 0x1,
  alphanumeric: 0x2,
  byte: 0x4,
  kanji: 0x8,
  eci: 0x7,
  structuredAppend: 0x3,
  fnc1First: 0x5,
  fnc1Second: 0x9,
  // Defined by GB/T 18284, not ISO/IEC 18004.
  hanzi: 0xd
} as const;

/**
 * The alphanumeric character set, in code order.
 *
 * Note it is uppercase-only and includes nine punctuation characters — a
 * deliberately small set, which is why alphanumeric mode packs two characters
 * into 11 bits.
 */
const ALPHANUMERIC = `0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:`;

/**
 * Character-count field widths, by mode and version range.
 *
 * The width changes at versions 10 and 27 because larger symbols can hold more
 * characters than a short field could express. Using one width everywhere is a
 * classic decoder bug: it works perfectly for small QRs and silently
 * misreads every large one, because the count is read with the wrong number of
 * bits and everything after it shifts.
 */
const countBits = (mode: number, version: number): number => {
  const tier = version <= 9 ? 0 : version <= 26 ? 1 : 2;

  switch (mode) {
    case MODE.numeric: {
      return [10, 12, 14][tier];
    }
    case MODE.alphanumeric: {
      return [9, 11, 13][tier];
    }
    case MODE.byte: {
      return [8, 16, 16][tier];
    }
    case MODE.kanji:
    case MODE.hanzi: {
      return [8, 10, 12][tier];
    }
    default: {
      return 0;
    }
  }
};

/** A cursor over a bit array that knows when it has run out. */
export class BitReader {
  #bits: Uint8Array;
  #position = 0;

  constructor(bits: Uint8Array) {
    this.#bits = bits;
  }

  get remaining(): number {
    return this.#bits.length - this.#position;
  }

  /**
   * Read `count` bits as an unsigned integer, most significant first.
   *
   * Returns `null` rather than a short read when the stream runs out. A
   * truncated field silently treated as a small number is how a corrupted
   * symbol turns into confident garbage instead of a clean failure.
   */
  read(count: number): number | null {
    if (count > this.remaining) return null;

    let value = 0;
    for (let i = 0; i < count; i++) {
      value = (value << 1) | this.#bits[this.#position + i];
    }
    this.#position += count;
    return value;
  }
}

/** Numeric, alphanumeric and FNC1 output is all ASCII, so each character is one byte. */
const ascii = (text: string): Uint8Array =>
  Uint8Array.from(text, (character) => character.charCodeAt(0));

/** Read `count` digits packed three-to-ten-bits. */
const readNumeric = (reader: BitReader, count: number): string | null => {
  let out = ``;
  let left = count;

  while (left >= 3) {
    const triple = reader.read(10);
    // 10 bits can express up to 1023, but only 000-999 are legal. A larger
    // value means the stream is not what it claims to be.
    if (triple === null || triple > 999) return null;
    out += String(triple).padStart(3, `0`);
    left -= 3;
  }

  if (left === 2) {
    const pair = reader.read(7);
    if (pair === null || pair > 99) return null;
    out += String(pair).padStart(2, `0`);
  } else if (left === 1) {
    const single = reader.read(4);
    if (single === null || single > 9) return null;
    out += String(single);
  }

  return out;
};

/** Read `count` characters packed two-to-eleven-bits. */
const readAlphanumeric = (reader: BitReader, count: number): string | null => {
  let out = ``;
  let left = count;

  while (left >= 2) {
    const pair = reader.read(11);
    // 45 * 45 - 1 is the largest legal pair; beyond that the stream is wrong.
    if (pair === null || pair > 44 * 45 + 44) return null;
    out += ALPHANUMERIC[Math.floor(pair / 45)] + ALPHANUMERIC[pair % 45];
    left -= 2;
  }

  if (left === 1) {
    const single = reader.read(6);
    if (single === null || single > 44) return null;
    out += ALPHANUMERIC[single];
  }

  return out;
};

/** Read `count` bytes, exactly as stored. */
const readBytes = (reader: BitReader, count: number): Uint8Array | null => {
  if (count * 8 > reader.remaining) return null;

  const bytes = new Uint8Array(count);
  for (let i = 0; i < count; i++) bytes[i] = reader.read(8) ?? 0;
  return bytes;
};

/**
 * Read `count` Kanji characters back into their Shift JIS bytes.
 *
 * Kanji mode stores a double-byte Shift JIS code in 13 bits by subtracting the start of its range (0x8140 or 0xC140) and then packing the two bytes base 0xC0 (§7.4.6). Undoing that is arithmetic, so no character table is involved until the platform decodes the result.
 */
const readKanji = (reader: BitReader, count: number): Uint8Array | null => {
  if (count * 13 > reader.remaining) return null;

  const bytes = new Uint8Array(count * 2);
  for (let i = 0; i < count; i++) {
    const value = reader.read(13) ?? 0;
    const high = Math.floor(value / 0xc0);
    const trail = (value % 0xc0) + 0x40;
    // Values no encoder can produce: not a Shift JIS trail byte.
    if (trail === 0x7f || trail > 0xfc) return null;
    bytes[i * 2] = high + (high < 0x1f ? 0x81 : 0xc1);
    bytes[i * 2 + 1] = trail;
  }
  return bytes;
};

/**
 * Read `count` Hanzi characters back into their GB 2312 bytes.
 *
 * The same idea as Kanji mode, packed base 0x60: rows 0xA1-0xAA and 0xB0-0xFA of GB 2312, with the unused rows between them closed up.
 */
const readHanzi = (reader: BitReader, count: number): Uint8Array | null => {
  if (count * 13 > reader.remaining) return null;

  const bytes = new Uint8Array(count * 2);
  for (let i = 0; i < count; i++) {
    const value = reader.read(13) ?? 0;
    const row = Math.floor(value / 0x60);
    const cell = value % 0x60;
    if (row > 0x54 || cell > 0x5d) return null;
    bytes[i * 2] = row + (row < 0x0a ? 0xa1 : 0xa6);
    bytes[i * 2 + 1] = cell + 0xa1;
  }
  return bytes;
};

/** Read an ECI assignment number, whose leading bits give its own length of one to three bytes. */
const readEci = (reader: BitReader): number | null => {
  const first = reader.read(8);
  if (first === null || first >= 0xe0) return null;
  if (first < 0x80) return first;

  const extra = first < 0xc0 ? 1 : 2;
  const rest = reader.read(extra * 8);
  if (rest === null) return null;
  return (first & (extra === 1 ? 0x3f : 0x1f)) * (1 << (extra * 8)) + rest;
};

/** The application indicator of FNC1 in second position: two digits stored as their value, or a letter stored as its ASCII code plus 100. */
const readApplicationIndicator = (reader: BitReader): string | null => {
  const value = reader.read(8);
  if (value === null) return null;
  if (value < 100) return String(value).padStart(2, `0`);

  const letter = String.fromCharCode(value - 100);
  return /^[A-Za-z]$/.test(letter) ? letter : null;
};

/** A segment as parsed, before any character set is applied. */
export interface RawSegment {
  readonly mode: QrMode;
  readonly bytes: Uint8Array;
  readonly eci: number | undefined;
}

/** Everything in a bitstream, in order. */
interface Parsed {
  readonly segments: readonly RawSegment[];
  readonly fnc1?: QrFnc1 | undefined;
  readonly structuredAppend?: QrStructuredAppend | undefined;
}

const MODE_NAMES: Partial<Record<number, QrMode>> = {
  [MODE.numeric]: `numeric`,
  [MODE.alphanumeric]: `alphanumeric`,
  [MODE.byte]: `byte`,
  [MODE.kanji]: `kanji`,
  [MODE.hanzi]: `hanzi`
};

/** Read one data segment's payload, applying the FNC1 escapes to alphanumeric data. */
export const readSegment = (
  reader: BitReader,
  mode: QrMode,
  count: number,
  fnc1: boolean
): Uint8Array | null => {
  if (mode === `byte`) return readBytes(reader, count);
  if (mode === `kanji`) return readKanji(reader, count);
  if (mode === `hanzi`) return readHanzi(reader, count);
  if (mode === `numeric`) {
    const digits = readNumeric(reader, count);
    return digits === null ? null : ascii(digits);
  }

  const text = readAlphanumeric(reader, count);
  if (text === null) return null;
  // Alphanumeric mode has no group separator, so under FNC1 a lone `%` stands for it and `%%` for a percent sign (§7.4.8).
  return ascii(
    fnc1
      ? text.replaceAll(/%%?/g, (match) => (match === `%%` ? `%` : `\u001D`))
      : text
  );
};

/** How long the headers of a symbology are that has the segments of QR and other headers. */
export interface HeaderSizes {
  /** Bits of a mode indicator. */
  readonly modeBits: number;
  /** What QR's indicator is for each, in order. */
  readonly modes: readonly number[];
  /** Bits of a character count, for a mode by QR's indicator. */
  readonly countBits: (mode: number) => number;
}

/** Walk the bitstream, collecting segments and headers. `null` if any of it is malformed. */
const parse = (
  reader: BitReader,
  version: number,
  headers?: HeaderSizes
): Parsed | null => {
  const modeBits = headers?.modeBits ?? 4;
  const segments: RawSegment[] = [];
  let fnc1: QrFnc1 | undefined;
  let structuredAppend: QrStructuredAppend | undefined;
  let eci: number | undefined;

  // Fewer bits left than a mode indicator has cannot hold one. That is the normal way a stream ends when the terminator was shortened or omitted, which is legal.
  while (reader.remaining >= modeBits) {
    const indicator = reader.read(modeBits) ?? MODE.terminator;
    const mode = headers === undefined ? indicator : headers.modes[indicator];
    if (mode === MODE.terminator) break;

    if (mode === MODE.eci) {
      const assignment = readEci(reader);
      if (assignment === null) return null;
      eci = assignment;
    } else if (mode === MODE.structuredAppend) {
      // A header describes the whole symbol, so a second one, or one after data, means the stream is not what it claims to be.
      if (structuredAppend !== undefined || segments.length > 0) return null;

      const index = reader.read(4);
      const last = reader.read(4);
      const parity = reader.read(8);
      if (index === null || last === null || parity === null) return null;
      if (index > last) return null;
      structuredAppend = { index, total: last + 1, parity };
    } else if (mode === MODE.fnc1First || mode === MODE.fnc1Second) {
      if (fnc1 !== undefined || segments.length > 0) return null;

      if (mode === MODE.fnc1First) {
        fnc1 = { position: 1 };
      } else {
        const applicationIndicator = readApplicationIndicator(reader);
        if (applicationIndicator === null) return null;
        fnc1 = { position: 2, applicationIndicator };
      }
    } else {
      const name = MODE_NAMES[mode];
      if (name === undefined) return null;

      // Hanzi mode names a character subset ahead of its count, and only one (GB 2312) is defined.
      if (name === `hanzi` && reader.read(4) !== 1) return null;

      const count = reader.read(
        headers?.countBits(mode) ?? countBits(mode, version)
      );
      if (count === null) return null;

      const bytes = readSegment(reader, name, count, fnc1 !== undefined);
      if (bytes === null) return null;
      segments.push({ mode: name, bytes, eci });
    }
  }

  return { segments, fnc1, structuredAppend };
};

const concat = (parts: readonly Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(
    parts.reduce((length, part) => length + part.length, 0)
  );
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
};

/** The character set a segment is in: `null` for data that is ASCII by construction, `undefined` for an ECI this decoder does not know. */
const charsetOf = (
  segment: RawSegment,
  guessed: string
): string | null | undefined => {
  if (segment.mode === `kanji`) return `shift_jis`;
  // GB 18030 is a superset of GB 2312.
  if (segment.mode === `hanzi`) return `gb18030`;
  if (segment.mode !== `byte`) return null;
  return segment.eci === undefined ? guessed : eciCharset(segment.eci);
};

/** Neighbouring segments of one mode and ECI, which are decoded as one so that a character split between them survives. */
const groupRuns = (segments: readonly RawSegment[]): RawSegment[] => {
  const runs: Array<{
    mode: QrMode;
    parts: Uint8Array[];
    eci: number | undefined;
  }> = [];

  for (const { mode, bytes, eci } of segments) {
    const previous = runs.at(-1);
    if (previous?.mode === mode && previous.eci === eci) {
      previous.parts.push(bytes);
    } else {
      runs.push({ mode, parts: [bytes], eci });
    }
  }

  return runs.map(({ mode, parts, eci }) => ({
    mode,
    bytes: concat(parts),
    eci
  }));
};

/** What a readable bitstream holds. */
export interface BitstreamResult extends QrPayload {
  readonly value: string;
}

/** Turn what was parsed into text and bytes. `null` if there was nothing in it. */
export const readSegments = (parsed: Parsed): BitstreamResult | null => {
  const { fnc1, structuredAppend } = parsed;
  const runs = groupRuns(parsed.segments);
  const guessed = guessCharset(
    runs
      .filter((run) => run.mode === `byte` && run.eci === undefined)
      .map((run) => run.bytes)
  );

  // The application indicator is part of the message, ahead of the data, as ZXing transmits it.
  const prefix = fnc1?.position === 2 ? fnc1.applicationIndicator : ``;
  let value = prefix;
  let textComplete = true;

  for (const run of runs) {
    const charset = charsetOf(run, guessed);
    const text =
      charset === null ? latin1(run.bytes) : decodeText(run.bytes, charset);

    if (text === null) {
      textComplete = false;
      // Kanji and Hanzi data are two bytes a character, so their length survives.
      value += `\uFFFD`.repeat(run.mode === `byte` ? 1 : run.bytes.length / 2);
    } else {
      value += text;
    }
  }

  const bytes = concat([
    ascii(prefix),
    ...parsed.segments.map((segment) => segment.bytes)
  ]);
  // An empty payload is a failed decode, not an empty string — a QR always
  // encodes something.
  if (bytes.length === 0) return null;

  let offset = prefix.length;
  const segments = parsed.segments.map((segment): QrSegment => {
    const charset = charsetOf(segment, guessed);
    const start = offset;
    offset += segment.bytes.length;

    return {
      mode: segment.mode,
      bytes: bytes.subarray(start, offset),
      ...(segment.eci === undefined ? {} : { eci: segment.eci }),
      ...(typeof charset === `string` ? { charset } : {})
    };
  });

  return {
    value,
    bytes,
    segments,
    textComplete,
    ...(fnc1 === undefined ? {} : { fnc1 }),
    ...(structuredAppend === undefined ? {} : { structuredAppend })
  };
};

/**
 * Decode a bitstream into text and bytes.
 *
 * Returns `null` for anything it cannot read — a truncated stream, an
 * undefined mode, or a segment whose values are out of range. Callers treat
 * that as "this frame had no readable code", which is the honest reading: a
 * partial decode is not a partial success.
 *
 * A character set the runtime cannot decode is different: the symbol was read correctly and its bytes are good, so it is returned with `textComplete: false`.
 *
 * `headers` are QR's for the version unless given.
 */
export const readBitstream = (
  bits: Uint8Array,
  version: number,
  headers?: HeaderSizes
): BitstreamResult | null => {
  const parsed = parse(new BitReader(bits), version, headers);
  return parsed === null ? null : readSegments(parsed);
};
