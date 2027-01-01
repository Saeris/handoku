/**
 * Reading the data bits of a Han Xin symbol.
 *
 * A message is made of segments, each of which starts with four bits that say how it is packed. Most of them end where a value stands that no character has, and not after a number of characters that they give in front. The packing for Chinese is by the bytes of GB 18030, so none of it needs a table.
 */

import { BitReader } from "../qr/bitstream.js";
import { decodeText, eciCharset, strictDecoder } from "../qr/charset.js";
import type { HanXinMode, HanXinPayload, HanXinSegment } from "../types.js";

/** The bits that say how a segment is packed. */
const MODE = {
  numeric: 1,
  text: 2,
  binary: 3,
  region1: 4,
  region2: 5,
  doubleByte: 6,
  fourByte: 7,
  eci: 8,
  // Those that start with this take eight bits.
  long: 14
} as const;

/** What follows `MODE.long` for GS1. The only other one that is known is for web addresses. */
const LONG_GS1 = 1;

const GROUP_SEPARATOR = 0x1d;

/** A character set that a caller can say bytes are in which declare none. */
export type UndeclaredCharset = `gb18030` | `iso-8859-1` | `utf-8`;

/** A segment as parsed, before any character set is applied. */
interface RawSegment {
  readonly mode: HanXinMode;
  readonly bytes: Uint8Array;
  readonly eci: number | undefined;
}

/** Values up to this many are digits. From there on they are the ones that end a segment, by how many digits its last group has. */
const DIGIT_GROUPS = 1000;
const LAST_DIGITS: Readonly<Record<number, number>> = {
  1021: 1,
  1022: 2,
  1023: 3
};

/** Groups of three digits, of which the last may have fewer. In GS1 there may be separators between them. */
const readNumeric = (reader: BitReader, isGs1: boolean): number[] | null => {
  const out: number[] = [];
  let group: number | null = null;
  for (;;) {
    const value = reader.read(10);
    if (value === null) return null;
    const last = LAST_DIGITS[value] as number | undefined;
    if (last === undefined && value > DIGIT_GROUPS) return null;
    if (value === DIGIT_GROUPS && !isGs1) return null;

    if (group !== null) {
      const digits = last ?? 3;
      if (group >= 10 ** digits) return null;
      for (const digit of String(group).padStart(digits, `0`)) {
        out.push(digit.charCodeAt(0));
      }
    }
    if (last !== undefined) {
      // A separator at the end leaves no group to be shorter.
      return out.length === 0 || (group === null && last !== 3) ? null : out;
    }
    group = value === DIGIT_GROUPS ? null : value;
    if (group === null) out.push(GROUP_SEPARATOR);
  }
};

/** Where runs of characters start in the two sets of text, as the first value of each and what it stands for. */
const TEXT_SETS: ReadonlyArray<
  ReadonlyArray<readonly [from: number, code: number]>
> = [
  [
    [36, 0x61],
    [10, 0x41],
    [0, 0x30]
  ],
  [
    [57, 0x7b],
    [51, 0x5b],
    [44, 0x3a],
    [28, 0x20],
    [0, 0]
  ]
];
const TEXT_SWITCH = 62;
const TEXT_END = 63;

const readText = (reader: BitReader): number[] | null => {
  const out: number[] = [];
  let set = 0;
  for (;;) {
    const value = reader.read(6);
    if (value === null) return null;
    if (value === TEXT_END) return out;
    if (value === TEXT_SWITCH) {
      set = 1 - set;
      continue;
    }
    const [from, code] = TEXT_SETS[set].find(([first]) => value >= first) ?? [
      0, 0
    ];
    out.push(code + value - from);
  }
};

const readBinary = (reader: BitReader): number[] | null => {
  const count = reader.read(13);
  if (count === null || count * 8 > reader.remaining) return null;
  return Array.from({ length: count }, () => reader.read(8) ?? 0);
};

/** Cells of a row of GB 2312, the first of which is this byte. */
const CELLS = 94;
const FIRST_CELL = 0xa1;

const REGION_SWITCH = 4094;
const REGION_END = 4095;

/** The two bytes of a character in either region of GB 2312, or `null` if there is none. */
const regionBytes = (value: number, region: 1 | 2): number[] | null => {
  const at = (row: number, rest: number): number[] => [
    row + Math.trunc(rest / CELLS),
    FIRST_CELL + (rest % CELLS)
  ];
  // Rows of common characters: 72 in the first, and what is left of them up to 0xF7 in the second.
  const rows = region === 1 ? 40 : 32;
  if (value < rows * CELLS) return at(region === 1 ? 0xb0 : 0xd8, value);
  if (region === 2) return null;
  // Then three rows of signs, and the part of another that has the vowels of Pinyin.
  const signs = value - rows * CELLS;
  if (signs < 3 * CELLS) return at(0xa1, signs);
  const vowels = signs - 3 * CELLS;
  return vowels < 32 ? at(0xa8, vowels) : null;
};

/** Characters of one region up to where it ends, and whether the other one follows without saying so. */
const readRegion = (
  reader: BitReader,
  region: 1 | 2
): { bytes: number[]; isSwitched: boolean } | null => {
  const bytes: number[] = [];
  for (;;) {
    const value = reader.read(12);
    if (value === null) return null;
    if (value >= REGION_SWITCH) {
      return { bytes, isSwitched: value !== REGION_END };
    }
    const character = regionBytes(value, region);
    if (character === null) return null;
    bytes.push(...character);
  }
};

/** Second bytes there are for each first one, which are those from 0x40 to 0xFE without 0x7F. */
const TRAILS = 190;
const DOUBLE_BYTE_END = 32_767;

const readDoubleByte = (reader: BitReader): number[] | null => {
  const out: number[] = [];
  for (;;) {
    const value = reader.read(15);
    if (value === null) return null;
    if (value === DOUBLE_BYTE_END) return out;
    const lead = 0x81 + Math.trunc(value / TRAILS);
    if (lead > 0xfe) return null;
    const trail = 0x40 + (value % TRAILS);
    out.push(lead, trail < 0x7f ? trail : trail + 1);
  }
};

/** One character of four bytes, of which the second and fourth are digits. The next one would be a segment of its own. */
const readFourByte = (reader: BitReader): number[] | null => {
  const value = reader.read(21);
  if (value === null) return null;
  const lead = 0x81 + Math.trunc(value / 12_600);
  if (lead > 0xfe) return null;
  return [
    lead,
    0x30 + (Math.trunc(value / 1260) % 10),
    0x81 + (Math.trunc(value / 10) % 126),
    0x30 + (value % 10)
  ];
};

/** The number of a character set, whose leading bits give its own length of one to three bytes. */
const readEci = (reader: BitReader): number | null => {
  const first = reader.read(8);
  if (first === null) return null;
  if (first < 0x80) return first;
  if (first < 0xc0) {
    const rest = reader.read(8);
    return rest === null ? null : ((first & 0x3f) << 8) | rest;
  }
  const rest = reader.read(16);
  if (rest === null || first >= 0xe0) return null;
  const eci = ((first & 0x1f) << 16) | rest;
  return eci > 999_999 ? null : eci;
};

/** Whether nothing but filling is left. */
const isFilling = (reader: BitReader): boolean => {
  while (reader.remaining > 0) {
    if (reader.read(Math.min(reader.remaining, 24)) !== 0) return false;
  }
  return true;
};

/** Walk the bits, collecting segments. `null` if any of it is malformed. */
const parse = (
  reader: BitReader
): { segments: RawSegment[]; isGs1: boolean } | null => {
  const segments: RawSegment[] = [];
  let eci: number | undefined;
  let isGs1 = false;
  let mode = 0;

  /** Keep a segment. No encoder writes one without anything in it. */
  const keep = (name: HanXinMode, bytes: number[] | null): boolean => {
    if (bytes === null || bytes.length === 0) return false;
    const previous = segments.at(-1);
    if (
      name === `four_byte` &&
      previous?.mode === name &&
      previous.eci === eci
    ) {
      // Each of these characters says anew how it is packed.
      segments.pop();
      bytes.unshift(...previous.bytes);
    }
    segments.push({ mode: name, bytes: Uint8Array.from(bytes), eci });
    return true;
  };

  // Fewer bits left than it takes to say how they are packed are filling.
  while (reader.remaining >= 4) {
    mode = reader.read(4) ?? 0;
    if (mode === 0) break;

    if (isGs1 && mode === 15) {
      // It ends with as many again, and only filling can follow.
      if (reader.read(4) !== 15) return null;
      break;
    }
    // GS1 is in digits and text. One encoder writes what is short as bytes, which cannot be taken for anything else.
    if (isGs1 && mode > MODE.binary) return null;

    if (mode === MODE.numeric) {
      if (!keep(`numeric`, readNumeric(reader, isGs1))) return null;
    } else if (mode === MODE.text) {
      if (!keep(`text`, readText(reader))) return null;
    } else if (mode === MODE.binary) {
      if (!keep(`binary`, readBinary(reader))) return null;
    } else if (mode === MODE.region1 || mode === MODE.region2) {
      let region: 1 | 2 = mode === MODE.region1 ? 1 : 2;
      for (;;) {
        const read = readRegion(reader, region);
        if (!keep(`region${region}`, read?.bytes ?? null)) return null;
        if (read?.isSwitched !== true) break;
        region = region === 1 ? 2 : 1;
      }
    } else if (mode === MODE.doubleByte) {
      if (!keep(`double_byte`, readDoubleByte(reader))) return null;
    } else if (mode === MODE.fourByte) {
      if (!keep(`four_byte`, readFourByte(reader))) return null;
    } else if (mode === MODE.eci) {
      const assignment = readEci(reader);
      if (assignment === null) return null;
      eci = assignment;
    } else if (mode === MODE.long && reader.read(4) === LONG_GS1) {
      // It is about the whole message.
      if (segments.length > 0 || eci !== undefined) return null;
      isGs1 = true;
    } else {
      return null;
    }
  }
  // GS1 has to end where it says.
  if (isGs1 && mode !== 15) return null;
  return isFilling(reader) && segments.length > 0 ? { segments, isGs1 } : null;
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

/** Bytes of one character, for the ways of packing that have a fixed number. */
const WIDTHS: Readonly<Partial<Record<HanXinMode, number>>> = {
  region1: 2,
  region2: 2,
  double_byte: 2,
  four_byte: 4
};

/** Neighbouring segments with one ECI. They are decoded as one, because encoders split a character of a declared set between them. */
const runsOf = (segments: readonly RawSegment[]): RawSegment[][] => {
  const runs: RawSegment[][] = [];
  for (const segment of segments) {
    const run = runs.at(-1);
    if (run !== undefined && run[0].eci === segment.eci) run.push(segment);
    else runs.push([segment]);
  }
  return runs;
};

const bytesOf = (run: readonly RawSegment[]): Uint8Array =>
  concat(run.map(({ bytes }) => bytes));

const isWithin = (byte: number, low: number, high: number): boolean =>
  byte >= low && byte <= high;

/** Whether bytes are put together as GB 18030 is: characters of one, two or four bytes, and none cut short. */
const isGb18030 = (bytes: Uint8Array): boolean => {
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] <= 0x80) continue;
    if (bytes[i] === 0xff) return false;
    // A byte that is missing reads as `undefined`, which fails all of these.
    const next = bytes[++i];
    if (isWithin(next, 0x30, 0x39)) {
      if (!isWithin(bytes[++i], 0x81, 0xfe)) return false;
      if (!isWithin(bytes[++i], 0x30, 0x39)) return false;
    } else if (!isWithin(next, 0x40, 0xfe) || next === 0x7f) {
      return false;
    }
  }
  return true;
};

/**
 * Choose a character set for the text that declares none: UTF-8 if all of it is valid UTF-8, or else GB 18030 if it is valid as that, or else ISO-8859-1, which accepts any byte.
 *
 * The other readers go by `utf8OrLatin1`. This one does not, on purpose, because GB 18030 is this symbology's own character set and encoders write it without saying so. Accented letters in ISO-8859-1 are often valid GB 18030 too, and nothing in the symbol tells which is meant. A caller who knows can say so, and that is `told`.
 *
 * What is packed as Chinese is in GB 18030 whatever anybody says, and the rest of such a message with it, because encoders pack a lone character of it as plain bytes.
 */
const charsetFor = (
  runs: ReadonlyArray<readonly RawSegment[]>,
  told: UndeclaredCharset | undefined
): UndeclaredCharset => {
  const isPacked = runs.some((run) =>
    run.some(({ mode }) => WIDTHS[mode] !== undefined)
  );
  if (isPacked) return `gb18030`;
  if (told !== undefined) return told;
  const all = runs.map(bytesOf);
  if (all.every((bytes) => decodeText(bytes, `utf-8`) !== null)) return `utf-8`;
  // Where there is a GB 18030 decoder it has the last word; where there is none, the answer is the same and the text is reported as incomplete.
  const isChinese =
    all.every(isGb18030) &&
    (strictDecoder(`gb18030`) === null ||
      all.every((bytes) => decodeText(bytes, `gb18030`) !== null));
  return isChinese ? `gb18030` : `iso-8859-1`;
};

/**
 * Decode the data bits of a symbol.
 *
 * `undeclared` is the character set of bytes that declare none, if the caller knows it.
 *
 * Returns `null` for anything malformed, as QR's `readBitstream` does.
 */
export const readHanXinBitstream = (
  bits: Uint8Array,
  undeclared?: UndeclaredCharset
): HanXinPayload | null => {
  const parsed = parse(new BitReader(bits));
  if (parsed === null) return null;

  const runs = runsOf(parsed.segments);
  const chosen = charsetFor(
    runs.filter(([{ eci }]) => eci === undefined),
    undeclared
  );
  const charsetOf = ({ eci }: RawSegment): string | undefined =>
    eci === undefined ? chosen : eciCharset(eci);

  let value = ``;
  let textComplete = true;
  for (const run of runs) {
    const charset = charsetOf(run[0]);
    const whole = decodeText(bytesOf(run), charset);
    if (whole !== null) {
      value += whole;
      continue;
    }
    textComplete = false;
    for (const { mode, bytes } of run) {
      const width = WIDTHS[mode];
      value +=
        decodeText(bytes, charset) ??
        `\uFFFD`.repeat(width === undefined ? 1 : bytes.length / width);
    }
  }

  const bytes = concat(parsed.segments.map((segment) => segment.bytes));
  let offset = 0;
  const segments = parsed.segments.map((segment): HanXinSegment => {
    const start = offset;
    offset += segment.bytes.length;
    const charset = charsetOf(segment);
    return {
      mode: segment.mode,
      bytes: bytes.subarray(start, offset),
      ...(segment.eci === undefined ? {} : { eci: segment.eci }),
      ...(charset === undefined ? {} : { charset })
    };
  });

  return {
    value,
    bytes,
    segments,
    textComplete,
    ...(parsed.isGs1 ? { fnc1: { position: 1 } } : {})
  };
};
