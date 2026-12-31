/**
 * Reading the data codewords back into text.
 *
 * There are three ways of packing, called compaction modes: text takes two characters to a codeword, bytes six to five, and digits 44 to 15. Codewords from 900 up are never data. They change the mode, or say something about what follows.
 *
 * Text has four sets of 30 codes, and which one is in use depends on everything before it. One wrong turn makes other text that looks as good, and nothing in the message shows it. That is for error correction to rule out (see `decode-codewords.ts`). What can be done here is to refuse whatever no encoder would write: anything that is not defined returns `null`, because these codewords have been through error correction, so a message that does not parse was never one.
 *
 * What the bytes mean is up to the character set, which is the platform's to decode, as for QR (see `qr/charset.ts`).
 */

import { decodeText, eciCharset, utf8OrLatin1 } from "../qr/charset.js";
import type {
  Pdf417Mode,
  Pdf417Payload,
  Pdf417Segment,
  Pdf417StructuredAppend
} from "../types.js";

/** The first codeword that is not data, and what goes to text. */
const TEXT = 900;
/** Bytes, of any number and in sixes. */
const BYTES = 901;
const NUMBERS = 902;
/** The next codeword alone is a byte. */
const ONE_BYTE = 913;
/** The end of the last symbol of a message in parts. */
const LAST_PART = 922;
/** Something more about that message. */
const FIELD = 923;
const SIXES_OF_BYTES = 924;
/** An ECI, by how its number is made. */
const ECI_OF_USER = 925;
const ECI_GENERAL = 926;
const ECI_CHARSET = 927;
/** The place of this symbol in a message in parts. */
const PART = 928;

const isEci = (codeword: number): boolean =>
  codeword >= ECI_OF_USER && codeword <= ECI_CHARSET;

/** The sets of characters in text. */
type CharacterSet = `upper` | `lower` | `mixed` | `punct`;

/** The characters of each set, in the order of their codes. The rest of the 30 codes are in `controlOf`. */
const SETS: Readonly<Record<CharacterSet, string>> = {
  upper: `ABCDEFGHIJKLMNOPQRSTUVWXYZ `,
  lower: `abcdefghijklmnopqrstuvwxyz `,
  // The gap is where this set goes to punctuation for good.
  mixed: `0123456789&\r\t,:#-.$/+%*=^\0 `,
  punct: `;<>@[\\]_\`~!\r\t,:\n-.$/"|*()?{}'`
};

/** What a code that is not a character does: go to another set, for good or for the next character alone. */
const controlOf = (
  set: CharacterSet,
  code: number
): readonly [set: CharacterSet, isOnce: boolean] => {
  if (set === `punct`) return [`upper`, false];
  if (code === 29) return [`punct`, true];
  if (code === 28) return [set === `mixed` ? `upper` : `mixed`, false];
  if (code === 27) return set === `lower` ? [`upper`, true] : [`lower`, false];
  return [`punct`, false];
};

/** Reads text, two codes to a codeword, and remembers which set it is in. */
class TextReader {
  #set: CharacterSet;
  /** The set of the next character alone. */
  #once: CharacterSet | undefined;

  constructor(set: CharacterSet = `upper`) {
    this.#set = set;
  }

  /** The characters of a codeword, of which there may be none, or `null` if a code is used where it means nothing. */
  read(codeword: number): string | null {
    let text = ``;
    for (const code of [Math.trunc(codeword / 30), codeword % 30]) {
      const set = this.#once ?? this.#set;
      const isShifted = this.#once !== undefined;
      this.#once = undefined;
      const character = SETS[set].charAt(code);
      if (character !== `` && character !== `\0`) {
        text += character;
        continue;
      }
      // After a shift, the code that leaves punctuation is the only one with a meaning.
      if (isShifted && set !== `punct`) return null;
      const [next, isOnce] = controlOf(set, code);
      if (isOnce) this.#once = next;
      else this.#set = next;
    }
    return text;
  }

  /** Forget a shift that nothing came after. It is how the second half of a last codeword is filled. */
  drop(): void {
    this.#once = undefined;
  }
}

const GROUP_SEPARATOR = 0x1d;

/** Digits to a full group, and codewords. */
const GROUP = 15;

/** The digits of up to 15 codewords, which are a number in base 900 with a 1 in front to keep the zeros. */
const digitsOf = (codewords: readonly number[]): string | null => {
  let value = 0n;
  for (const codeword of codewords) value = value * 900n + BigInt(codeword);
  const digits = String(value);
  return digits.startsWith(`1`) && digits.length > 1 ? digits.slice(1) : null;
};

/** The digits of any number of codewords. */
const allDigitsOf = (codewords: readonly number[]): string | null => {
  let all = ``;
  for (let i = 0; i < codewords.length; i += GROUP) {
    const digits = digitsOf(codewords.slice(i, i + GROUP));
    if (digits === null) return null;
    all += digits;
  }
  return all;
};

/** The six bytes of five codewords, or `null` for a number that six bytes cannot hold. */
const sixBytesOf = (codewords: readonly number[]): number[] | null => {
  // Less than 900 to the fifth power, which is exact in a double.
  let value = codewords.reduce((sum, codeword) => sum * 900 + codeword, 0);
  if (value >= 2 ** 48) return null;
  const bytes: number[] = [];
  for (let i = 0; i < 6; i++) {
    bytes.unshift(value % 256);
    value = Math.trunc(value / 256);
  }
  return bytes;
};

/** The codewords, and how far into them reading has got. */
class CodewordReader {
  readonly #codewords: ArrayLike<number>;
  readonly #end: number;
  #position: number;

  constructor(codewords: ArrayLike<number>, start: number, end: number) {
    this.#codewords = codewords;
    this.#position = start;
    this.#end = end;
  }

  get isDone(): boolean {
    return this.#position >= this.#end;
  }

  /** The codeword so far ahead, or -1 past the end. */
  peek(ahead = 0): number {
    const at = this.#position + ahead;
    return at < this.#end ? this.#codewords[at] : -1;
  }

  next(): number {
    const codeword = this.peek();
    this.#position++;
    return codeword;
  }

  /** The data codewords from here to the next that is not data. */
  data(most = Infinity): number[] {
    const found: number[] = [];
    while (found.length < most && this.peek() >= 0 && this.peek() < TEXT) {
      found.push(this.next());
    }
    return found;
  }
}

/** A segment as parsed, before any character set is applied. */
interface RawSegment {
  readonly mode: Pdf417Mode;
  readonly bytes: number[];
  readonly eci: number | undefined;
}

const asciiOf = (text: string): number[] =>
  Array.from(text, (character) => character.charCodeAt(0));

/** What is known of a message before its first codeword is read, where it does not start as text in capitals. MicroPDF417 has codewords that say so. */
export interface Opening {
  /** How codewords are packed until one says otherwise, or `null` if one has to before there is any data. */
  readonly mode: Pdf417Mode | null;
  /** The set of characters that text starts in. */
  readonly set?: CharacterSet;
  /** What goes before the text and after it, without being in the symbol. */
  readonly around?: readonly [before: string, after: string];
  /** Codewords that stand for a group separator, until a codeword says how what follows is packed. */
  readonly separators?: readonly number[];
}

const PLAIN: Opening = { mode: `text` };

/** Everything in a stream of codewords, in order. */
interface Parsed {
  readonly segments: readonly RawSegment[];
  readonly structuredAppend: Pdf417StructuredAppend | undefined;
}

/** The assignment number of an ECI whose first codeword has been read. */
const readEci = (reader: CodewordReader, kind: number): number | null => {
  const [first = -1, second = -1] = reader.data(kind === ECI_GENERAL ? 2 : 1);
  if (first < 0) return null;
  if (kind === ECI_CHARSET) return first;
  if (kind === ECI_OF_USER) return 810_900 + first;
  return second < 0 ? null : 900 + first * 900 + second;
};

/** What a run of codewords spells in text. */
const textOf = (codewords: readonly number[]): string | null => {
  const reader = new TextReader();
  let text = ``;
  for (const codeword of codewords) {
    const more = reader.read(codeword);
    if (more === null) return null;
    text += more;
  }
  return text;
};

/** The fields there may be about a message in parts, by the number that marks each. */
const TEXT_FIELDS: ReadonlyMap<number, "fileName" | "sender" | "addressee"> =
  new Map([
    [0, `fileName`],
    [3, `sender`],
    [4, `addressee`]
  ] as const);
const NUMBER_FIELDS: ReadonlyMap<
  number,
  "total" | "timestamp" | "fileSize" | "checksum"
> = new Map([
  [1, `total`],
  [2, `timestamp`],
  [5, `fileSize`],
  [6, `checksum`]
] as const);

/** Read where in a message this symbol belongs, which goes on to the end of the data. `null` if it is malformed. */
const readPart = (reader: CodewordReader): Pdf417StructuredAppend | null => {
  const place = reader.data(2);
  const digits = place.length === 2 ? digitsOf(place) : null;
  if (digits?.length !== 5) return null;

  // Some encoders write the name as text, after going to that mode, and not as numbers.
  const name = reader.data();
  let id: string | null = name
    .map((codeword) => String(codeword).padStart(3, `0`))
    .join(``);
  if (name.length === 0) {
    if (reader.next() !== TEXT) return null;
    id = textOf(reader.data());
  }
  if (id === null || id === ``) return null;

  const fields: {
    -readonly [
      Name in keyof Pdf417StructuredAppend
    ]?: Pdf417StructuredAppend[Name];
  } = {};
  while (reader.peek() === FIELD) {
    reader.next();
    const tag = reader.next();
    const codewords = reader.data();
    const textField = TEXT_FIELDS.get(tag);
    const numberField = NUMBER_FIELDS.get(tag);
    if (textField !== undefined) {
      const text = textOf(codewords);
      if (text === null) return null;
      fields[textField] = text;
      continue;
    }
    const number = allDigitsOf(codewords);
    if (numberField === undefined || number === null || number === ``) {
      return null;
    }
    fields[numberField] = Number(number);
  }
  const isLast = reader.peek() === LAST_PART;
  if (isLast) reader.next();
  // Some encoders fill up the symbol after this and not before.
  while (reader.peek() === TEXT) reader.next();
  if (!reader.isDone) return null;

  const index = Number(digits);
  return {
    ...(isLast ? { total: index + 1 } : {}),
    ...fields,
    index,
    id,
    isLast
  };
};

/** Walk the codewords, collecting segments. `null` if any of it is malformed. */
const parse = (
  reader: CodewordReader,
  { mode: first, set, separators = [] }: Opening
): Parsed | null => {
  const segments: RawSegment[] = [];
  let structuredAppend: Pdf417StructuredAppend | undefined;
  let eci: number | undefined;
  let mode = first;
  let text = new TextReader(set);
  let isOpening = true;
  /** Fives of codewords still to come that are six bytes each. The rest are a byte each. */
  let groups = 0;

  const push = (as: Pdf417Mode, bytes: readonly number[]): void => {
    if (bytes.length === 0) return;
    const last = segments.at(-1);
    if (last?.mode === as && last.eci === eci) last.bytes.push(...bytes);
    else segments.push({ mode: as, bytes: [...bytes], eci });
  };
  const pushText = (as: Pdf417Mode, characters: string): void => {
    push(as, asciiOf(characters));
  };

  while (!reader.isDone) {
    if (reader.peek() < TEXT) {
      if (mode === `text`) {
        const characters = text.read(reader.next());
        if (characters === null) return null;
        pushText(`text`, characters);
      } else if (mode === `numeric`) {
        const digits = digitsOf(reader.data(GROUP));
        if (digits === null) return null;
        pushText(`numeric`, digits);
      } else if (groups > 0) {
        groups--;
        const five = reader.data(5);
        const bytes = five.length < 5 ? null : sixBytesOf(five);
        if (bytes === null) return null;
        push(`byte`, bytes);
      } else {
        const byte = reader.next();
        if (mode === null || byte > 255) return null;
        push(`byte`, [byte]);
      }
      continue;
    }

    const codeword = reader.next();
    if (isEci(codeword)) {
      const assignment = readEci(reader, codeword);
      if (assignment === null) return null;
      eci = assignment;
      continue;
    }
    text.drop();
    if (isOpening && separators.includes(codeword)) {
      // Like a byte among text, it leaves the set as it was.
      push(`text`, [GROUP_SEPARATOR]);
      continue;
    }
    if (codeword !== ONE_BYTE) isOpening = false;
    if (codeword === TEXT) {
      mode = `text`;
      text = new TextReader();
    } else if (codeword === NUMBERS) {
      mode = `numeric`;
    } else if (codeword === BYTES || codeword === SIXES_OF_BYTES) {
      mode = `byte`;
      let count = 0;
      for (let ahead = 0; ; ahead++) {
        const next = reader.peek(ahead);
        if (isEci(next)) ahead += next === ECI_GENERAL ? 2 : 1;
        else if (next >= 0 && next < TEXT) count++;
        else break;
      }
      // After the one, a last five are a byte each, because six bytes in a row would have been written after the other.
      const isAny = codeword === BYTES;
      if (!isAny && count % 5 !== 0) return null;
      groups = Math.trunc(Math.max(0, count - (isAny ? 1 : 0)) / 5);
    } else if (codeword === ONE_BYTE && mode === `text`) {
      const byte = reader.next();
      if (byte < 0 || byte > 255) return null;
      push(`byte`, [byte]);
    } else if (codeword === PART) {
      const part = readPart(reader);
      if (part === null) return null;
      structuredAppend = part;
    } else {
      // Among the rest are the marks of a symbol that programs a reader, and of one that belongs to a linear barcode and is packed in a way of its own.
      return null;
    }
  }

  return { segments, structuredAppend };
};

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
 * Decode the data codewords from `start` up to `end` into text and bytes.
 *
 * Returns `null` for anything it cannot read, including a symbol that holds nothing, unless that is a part of a longer message. A character set the runtime cannot decode is different: the symbol was read correctly and its bytes are good, so it is returned with `textComplete: false`.
 */
export const readMessage = (
  codewords: ArrayLike<number>,
  start = 0,
  end = codewords.length,
  opening = PLAIN
): Pdf417Payload | null => {
  const parsed = parse(new CodewordReader(codewords, start, end), opening);
  if (parsed === null) return null;

  const { structuredAppend } = parsed;
  const runs = groupRuns(parsed.segments).map((segments) => ({
    segments,
    eci: segments[0].eci,
    bytes: Uint8Array.from(segments.flatMap((segment) => segment.bytes))
  }));
  if (runs.length === 0 && structuredAppend === undefined) return null;

  const guessed = utf8OrLatin1(
    runs.filter((run) => run.eci === undefined).map((run) => run.bytes)
  );
  const [before, after] = opening.around ?? [``, ``];
  const bytes = Uint8Array.from([
    ...asciiOf(before),
    ...parsed.segments.flatMap((segment) => segment.bytes),
    ...asciiOf(after)
  ]);

  let value = before;
  let textComplete = true;
  let offset = before.length;
  const segments: Pdf417Segment[] = [];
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
    value: value + after,
    bytes,
    segments,
    textComplete,
    ...(structuredAppend === undefined ? {} : { structuredAppend })
  };
};
