/**
 * What zint writes, from the expectations of its own tests (backend/tests/test_hanxin.c, BSD-3-Clause).
 *
 * It is the only encoder of these that packs text and Chinese, and that names character sets.
 */

/** A text and how zint packs it. */
interface ZintMessage {
  readonly codewords: string;
  readonly value: string;
  readonly modes: readonly string[];
  readonly eci?: number;
}

/** The first codewords of data for a text, in hexadecimal. The rest of them are 0. */
export const ZINT_MESSAGES: readonly ZintMessage[] = [
  { codewords: `11 EF FF`, value: `123`, modes: [`numeric`] },
  { codewords: `11 EC 2D FF 80`, value: `12345`, modes: [`numeric`] },
  { codewords: `22 A4 FA 18 3E 2E 52 7F`, value: `Aa%$Bb9`, modes: [`text`] },
  { codewords: `2F BD F7 DF C0`, value: `\u007F\u007F\u007F`, modes: [`text`] },
  {
    codewords: `2F 80 31 B7 1F AF E0 05 27 EB 2E CB E2 96 8F F0`,
    value: `\u0000\f\u001B #/059:<@AMZ`,
    modes: [`text`]
  },
  {
    codewords: `28 FE CF 4E 3E 92 FF 7E E7 CF 7F`,
    value: `Z[\\\`alz{~\u007F`,
    modes: [`text`]
  },
  { codewords: `30 00 F4 80`, value: `é`, modes: [`binary`] },
  { codewords: `30 01 FF FF FF 80`, value: `ÿÿÿ`, modes: [`binary`] },
  { codewords: `30 01 61 D4 80`, value: `é`, modes: [`binary`] },
  { codewords: `4E BC FF F0`, value: `…`, modes: [`region1`] },
  { codewords: `5B BF FF F0`, value: `齄`, modes: [`region2`] },
  {
    codewords: `40 00 00 00 00 FF E0 00 FF F0`,
    value: `啊啊啊亍`,
    modes: [`region1`, `region2`]
  },
  {
    codewords: `50 00 00 00 00 00 0F FE 00 00 00 FF E0 00 FF F0`,
    value: `亍亍亍亍啊啊亍`,
    modes: [`region2`, `region1`, `region2`]
  },
  {
    codewords: `64 68 50 3C AC 28 80 00 FF FE E0`,
    value: `啊亍齄丂\u0080`,
    modes: [`double_byte`, `four_byte`]
  },
  { codewords: `70 01 16 80`, value: `˘`, modes: [`four_byte`] },
  { codewords: `70 2B 5E 80`, value: `가`, modes: [`four_byte`] },
  { codewords: `30 01 7E C9 80`, value: `龘`, modes: [`binary`] },
  { codewords: `80 33 00 0F 48`, value: `é`, modes: [`binary`], eci: 3 },
  { codewords: `80 93 00 0F 10`, value: `β`, modes: [`binary`], eci: 9 },
  { codewords: `81 A3 00 16 1D 48`, value: `é`, modes: [`binary`], eci: 26 },
  { codewords: `81 A4 70 2F FF`, value: `é`, modes: [`region1`], eci: 26 },
  { codewords: `82 04 FC FF FF`, value: `é`, modes: [`region1`], eci: 32 },
  { codewords: `81 43 00 14 1B 28`, value: `テ`, modes: [`binary`], eci: 20 },
  { codewords: `81 92 F9 00 3F`, value: `က`, modes: [`text`], eci: 25 },
  { codewords: `81 C3 00 17 CE A8`, value: `龘`, modes: [`binary`], eci: 28 },
  {
    codewords: `81 D5 BB FB BF FF F0`,
    value: `齄齄`,
    modes: [`region2`],
    eci: 29
  },
  { codewords: `88 08 02 2B F0`, value: `\uFFFD`, modes: [`text`], eci: 128 },
  {
    codewords: `8C 04 00 03 00 16 1D 48`,
    value: `\uFFFD`,
    modes: [`binary`],
    eci: 16_384
  }
];

/** Whole symbols: a `¶` and then a `Ж` in a character set of its own, and the two bytes of an `é` in UTF-8 packed as if they were a Chinese character. */
export const ZINT_SYMBOLS = {
  segments: `
    11111110101100101111111
    10000000010110000000001
    10111110110000001111101
    10100000110101000000101
    10101110001010101110101
    10101110111110101110101
    10101110001100001110101
    00000000101110100000000
    00010101111111001000000
    11111101010110101111001
    00111010100000101010110
    10000101011001001100101
    11001000111111101010100
    00010100101000101011001
    00000010011010110101000
    00000000101011100000000
    11111110000000001110101
    00000010110111101110101
    11111010110101001110101
    00001010001000100000101
    11101010000110101111101
    11101010010110000000001
    11101010101010101111111`,
  region: `
    11111110100010101111111
    10000000001010000000001
    10111110111010001111101
    10100000100101000000101
    10101110001111101110101
    10101110110100101110101
    10101110011101001110101
    00000000101010100000000
    00010101101101001000000
    00001011010010000111010
    10100010010010101010010
    10110101010101100010110
    10101000010110101010100
    10011111000110000101000
    00000010000001110101000
    00000000101001100000000
    11111110001000001110101
    00000010110000101110101
    11111010110001001110101
    00001010010000100000101
    11101010010100101111101
    11101010001001000000001
    11101010101010101111111`
} as const;
