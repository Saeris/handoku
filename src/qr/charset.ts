/**
 * Turning payload bytes into text, using only what the platform already knows.
 *
 * There are no charset tables here. Every mapping comes from `TextDecoder`, apart from the three that are arithmetic: ASCII and ISO-8859-1 are the first 128 and 256 code points, and UTF-8 spells code points out. The rule throughout is that a character set this runtime cannot decode yields `null`, never an approximation from a neighbouring one: the caller still has the bytes, and a wrong string that looks right is the one outcome a reader must not produce.
 */

/**
 * The character set an ECI assignment number declares, as a `TextDecoder` label.
 *
 * Numbers follow the AIM ECI register as reproduced by ZXing's `CharacterSetECI` and ZXing-C++'s `ECI.h`. `undefined` covers both unassigned numbers and assignments that are not character sets, such as 899 (opaque binary).
 */
export const eciCharset = (eci: number): string | undefined => {
  // 3-18 are ISO-8859-1 to -16, offset by two. 14 would be ISO-8859-12, which does not exist.
  if (eci >= 3 && eci <= 18 && eci !== 14) return `iso-8859-${eci - 2}`;
  if (eci >= 21 && eci <= 24) {
    return `windows-${[1250, 1251, 1252, 1256][eci - 21]}`;
  }

  return {
    // 0 and 1 are obsolete spellings of 2 and 3 that are still in circulation.
    0: `ibm437`,
    1: `iso-8859-1`,
    2: `ibm437`,
    20: `shift_jis`,
    25: `utf-16be`,
    26: `utf-8`,
    27: `us-ascii`,
    28: `big5`,
    // GB 18030 is a superset of GB 2312 and GBK, so one decoder serves all three.
    29: `gb18030`,
    30: `euc-kr`,
    31: `gb18030`,
    32: `gb18030`,
    33: `utf-16le`,
    34: `utf-32be`,
    35: `utf-32le`,
    170: `us-ascii`
  }[eci];
};

/** One byte, one code point. This is ISO-8859-1 exactly, which `TextDecoder("iso-8859-1")` is not: the Encoding Standard makes that label mean windows-1252. */
export const latin1 = (bytes: Uint8Array): string =>
  Array.from(bytes, (byte) => String.fromCharCode(byte)).join(``);

/**
 * Whether bytes are well-formed UTF-8, by the table in RFC 3629.
 *
 * Checked here because some runtimes cannot: a Node built without ICU rejects `fatal`, and a decoder that is not strict turns anything at all into text.
 */
const isUtf8 = (bytes: Uint8Array): boolean => {
  let i = 0;
  while (i < bytes.length) {
    const lead = bytes[i++];
    if (lead < 0x80) continue;
    if (lead < 0xc2 || lead > 0xf4) return false;
    // The second byte is what rules out overlong forms, surrogates and code points past the last.
    const low = lead === 0xe0 ? 0xa0 : lead === 0xf0 ? 0x90 : 0x80;
    const high = lead === 0xed ? 0x9f : lead === 0xf4 ? 0x8f : 0xbf;
    if (!(bytes[i] >= low && bytes[i] <= high)) return false;
    i++;
    const more = lead < 0xe0 ? 0 : lead < 0xf0 ? 1 : 2;
    for (let n = 0; n < more; n++, i++) {
      if (!(bytes[i] >= 0x80 && bytes[i] <= 0xbf)) return false;
    }
  }
  return true;
};

/** Decode well-formed UTF-8, dropping a leading byte order mark as `TextDecoder` does. */
const utf8 = (bytes: Uint8Array): string => {
  let text = ``;
  for (let i = 0; i < bytes.length;) {
    const lead = bytes[i++];
    const more = lead < 0xc0 ? 0 : lead < 0xe0 ? 1 : lead < 0xf0 ? 2 : 3;
    let point = more === 0 ? lead : lead & (0x3f >> more);
    for (let n = 0; n < more; n++) point = (point << 6) | (bytes[i++] & 0x3f);
    text += String.fromCodePoint(point);
  }
  return text.startsWith(`\ufeff`) ? text.slice(1) : text;
};

const isC1 = (byte: number): boolean => byte >= 0x80 && byte <= 0x9f;

/**
 * A strict decoder for `label`, or `null` if this runtime has none that really works.
 *
 * Small-ICU and polyfilled runtimes differ in how they fail: some throw for the label, some accept it and decode as UTF-8 regardless. Both are caught here, and Shift JIS, which Kanji mode depends on, is also made to decode a known character.
 */
export const strictDecoder = (label: string): TextDecoder | null => {
  try {
    const decoder = new TextDecoder(label, { fatal: true });
    if (decoder.encoding === `utf-8`) return null;
    if (
      label === `shift_jis` &&
      decoder.decode(Uint8Array.of(0x93, 0xfa)) !== `日`
    ) {
      return null;
    }
    return decoder;
  } catch {
    return null;
  }
};

/** Decode `bytes` as `label`, or `null` if they cannot be decoded faithfully here. */
export const decodeText = (
  bytes: Uint8Array,
  label: string | undefined
): string | null => {
  if (label === undefined) return null;
  if (label === `iso-8859-1`) return latin1(bytes);

  // Plain ASCII means the same in every set here except the wide Unicode forms, so it needs no decoder. This keeps ASCII readable under a declared set the runtime lacks.
  const asciiCompatible = !label.startsWith(`utf-`) || label === `utf-8`;
  if (asciiCompatible && bytes.every((byte) => byte < 0x80)) {
    return latin1(bytes);
  }
  if (label === `us-ascii`) return null;
  if (label === `utf-8`) return isUtf8(bytes) ? utf8(bytes) : null;

  const decoder = strictDecoder(label);
  if (decoder === null) return null;

  // The Encoding Standard aliases ISO-8859-9 and -11 to their windows supersets, which differ only in 0x80-0x9F. ISO puts control characters there, so those bytes are kept from the decoder and restored afterwards.
  const restoreControls = label === `iso-8859-9` || label === `iso-8859-11`;

  try {
    if (!restoreControls) {
      const text = decoder.decode(bytes);
      // What a decoder that ignores `fatal` writes where it should have thrown.
      return text.includes(`\uFFFD`) ? null : text;
    }

    const text = decoder.decode(
      bytes.map((byte) => (isC1(byte) ? 0x20 : byte))
    );
    return Array.from(bytes, (byte, index) =>
      isC1(byte) ? String.fromCharCode(byte) : text[index]
    ).join(``);
  } catch {
    return null;
  }
};

/** Half-width katakana in a row that settle it on their own. Three is what ZXing asks, and makes `ÄÖÜ` and `°±²` Japanese. */
const MIN_KANA = 5;

/** What a run of bytes offers as evidence that it is Shift JIS, or `null` if it cannot be. */
const shiftJisEvidence = (
  bytes: Uint8Array
): { pair: boolean; kana: boolean } | null => {
  let doubles = 0;
  let kanaRun: number[] = [];
  let pair = false;
  let kana = false;

  for (let i = 0; i < bytes.length; i++) {
    const lead = bytes[i];

    if ((lead >= 0x81 && lead <= 0x9f) || (lead >= 0xe0 && lead <= 0xfc)) {
      const trail = bytes[++i];
      // A missing trail byte reads as `undefined`, which fails this too.
      if (!(trail >= 0x40 && trail <= 0xfc && trail !== 0x7f)) return null;
      pair ||= ++doubles >= 2;
      kanaRun = [];
      continue;
    }
    if (lead === 0x80 || lead === 0xa0 || lead > 0xfc) return null;

    doubles = 0;
    // Half-width katakana letters. 0xA1-0xA5 are left out: they are Japanese punctuation, and in Latin-1 the likes of an inverted exclamation mark, which people repeat.
    if (lead >= 0xa6 && lead <= 0xdf) {
      kanaRun.push(lead);
      kana ||= kanaRun.length >= MIN_KANA && new Set(kanaRun).size > 2;
    } else {
      kanaRun = [];
    }
  }

  return { pair, kana };
};

/**
 * Choose a character set for byte data that declared none.
 *
 * The standard says ISO-8859-1 and nearly every encoder writes UTF-8, so the rule, in order, is:
 *
 * 1. UTF-8, if every run is strictly valid UTF-8. This includes pure ASCII.
 * 2. Shift JIS, if every run is valid Shift JIS and there is positive evidence of Japanese, either of:
 *    - a byte in 0x80-0x9F, where ISO-8859-1 has only control characters, together with two adjacent double-byte characters somewhere. Kana and common kanji lead with exactly those bytes, and requiring a pair keeps a stray windows-1252 apostrophe or quotation mark from being read as a kanji;
 *    - five half-width katakana in a row, three of them different. In Latin-1 that is five accented capitals or symbols together, which running text does not do. A shorter word in half-width katakana and nothing else reads as Latin-1, because it cannot be told from one.
 * 3. ISO-8859-1 otherwise. It accepts any byte, so it has to come last.
 *
 * The choice is made once over every undeclared run in a symbol, so one message is not read two ways. It is still a guess, and the bytes in the result are what to use when it matters.
 */
export const guessCharset = (runs: readonly Uint8Array[]): string => {
  if (runs.every((run) => decodeText(run, `utf-8`) !== null)) return `utf-8`;

  const evidence = runs.map(shiftJisEvidence).filter((found) => found !== null);
  const japanese =
    evidence.length === runs.length &&
    (evidence.some((found) => found.kana) ||
      (evidence.some((found) => found.pair) &&
        runs.some((run) => run.some(isC1)))) &&
    // Where there is a Shift JIS decoder it has the last word; where there is none, the answer is the same and the text is reported as incomplete.
    (strictDecoder(`shift_jis`) === null ||
      runs.every((run) => decodeText(run, `shift_jis`) !== null));

  return japanese ? `shift_jis` : `iso-8859-1`;
};

/**
 * Choose a character set for byte data that declared none, where the symbology has no mode for Japanese and its standard names ISO-8859-1: UTF-8 if every run is valid UTF-8 and some byte is above ASCII, because encoders write it without saying so, and ISO-8859-1 otherwise.
 *
 * Shift JIS is left out. Five accented capitals in a row are the same bytes as half-width katakana, and a guess at a third character set turns good text into other good text with nothing to show for it.
 */
export const utf8OrLatin1 = (runs: readonly Uint8Array[]): string =>
  runs.some((run) => run.some((byte) => byte > 0x7f)) &&
  runs.every((run) => decodeText(run, `utf-8`) !== null)
    ? `utf-8`
    : `iso-8859-1`;
