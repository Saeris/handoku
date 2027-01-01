/**
 * Telepen.
 *
 * University and public libraries, mostly in the United Kingdom. It holds every ASCII character, each with a parity bit, and after the last one a check character that is always there. So it is well guarded for its age: a wrong character has to keep its parity and the sum of all of them modulo 127.
 *
 * Bits are spelled by pairs of a bar and a space, two narrow ones for a 1. Zeros come two at a time, with or without ones between them, and the pairs with a wide element say how. Every bit comes out two narrow elements wide.
 */

import type { ScanRow, Symbology, SymbologyMatch } from "../symbology.js";
import { isDoubted, readFramed } from "./framed.js";

/** What opens a symbol and what closes it. The last space of the closing one is clear space already. */
interface Frame {
  readonly start: string;
  readonly stop: string;
  readonly identifier: string;
  /** What the characters are before the first {@link SWITCH} and after it. Absent where the symbol does not say. */
  readonly parts?: readonly [Part, Part];
}

type Part = "ascii" | "numeric";

const FRAMES: readonly Frame[] = [
  { start: `111111111133`, stop: `33111111111`, identifier: `]B0` },
  {
    start: `111111113113`,
    stop: `31131111111`,
    identifier: `]B2`,
    parts: [`numeric`, `ascii`]
  },
  {
    start: `111111311113`,
    stop: `31111311111`,
    identifier: `]B4`,
    parts: [`ascii`, `numeric`]
  }
];

const START_RUNS = 12;
/** Narrow elements in any character. */
const MODULES = 16;
/** Start, one character, its check and stop. The shortest character has three pairs. */
const MINIMUM_RUNS = START_RUNS + 6 + 6 + 11;
/** More than any label holds: 140 characters, their check, start and stop, of eight pairs each at the most. Encoders stop at 69. */
const MAXIMUM_RUNS = (140 + 3) * MODULES;

/** DLE, the character that ends the first part of a symbol with two. */
const SWITCH = 16;

/** The characters in pairs of runs, as their codes, or `null` if they are not whole characters. */
const readCharacters = (runs: string): number[] | null => {
  const codes: number[] = [];
  let bits = ``;
  // Between two zeros, with ones still to come or the second zero.
  let open = false;
  for (let i = 0; i < runs.length; i += 2) {
    const pair = runs.slice(i, i + 2);
    if (pair === `11`) bits += `1`;
    else if (pair === `13`) {
      bits += open ? `10` : `01`;
      open = !open;
    } else if (open) return null;
    else bits += pair === `31` ? `00` : `010`;

    if (bits.length < 8) continue;
    if (bits.length > 8 || open) return null;
    // The least significant bit comes first. The last is for parity, which is right already, because a group has two zeros whatever it is and none is left open.
    let code = 0;
    for (let bit = 0; bit < 7; bit++) {
      if (bits[bit] === `1`) code += 2 ** bit;
    }
    codes.push(code);
    bits = ``;
  }
  return bits === `` ? codes : null;
};

/** Two digits to a character, or a digit and an X. */
const digitsOf = (codes: readonly number[]): string | null => {
  let text = ``;
  for (const code of codes) {
    // There are characters for 00 to 99, and the last there is comes after them.
    if (code <= SWITCH || code > 126) return null;
    text += code < 27 ? `${code - 17}X` : String(code - 27).padStart(2, `0`);
  }
  return text;
};

const textOf = (codes: readonly number[], part: Part): string | null =>
  part === `ascii` ? String.fromCharCode(...codes) : digitsOf(codes);

/** Options for {@link telepen}. */
export interface TelepenOptions {
  /**
   * Read two digits from every character, which is how Telepen Numeric packs a number.
   *
   * Turn it on where the codes are numbers. Nothing in the symbol says which was meant: without this `1234` comes back as `'=`, and with it text that is not a number comes back as digits it does not have, or not at all. Symbols with the start characters that do say it are read as they say, whatever this is.
   */
  numeric?: boolean;
}

/** Read Telepen. */
export const telepen = ({
  numeric = false
}: TelepenOptions = {}): Symbology => {
  const readFrom = (row: ScanRow, at: number): SymbologyMatch | null => {
    const symbol = readFramed(row, at, START_RUNS, MODULES, MAXIMUM_RUNS);
    if (symbol === null || symbol.runs.length < MINIMUM_RUNS) return null;
    const { runs, end } = symbol;
    const frame = FRAMES.find(
      ({ start, stop }) => runs.startsWith(start) && runs.endsWith(stop)
    );
    if (frame === undefined) return null;

    const codes = readCharacters(
      runs.slice(START_RUNS, runs.length - frame.stop.length)
    );
    if (codes === null || codes.length < 2) return null;
    const check = codes.pop();
    const sum = codes.reduce((total, code) => total + code, 0);
    if (check !== (127 - (sum % 127)) % 127) return null;

    // A symbol that does not say what its characters are can still change from digits to text, but not from text to digits, where DLE is one of the characters.
    const [first, second] =
      frame.parts ??
      (numeric ? ([`numeric`, `ascii`] as const) : ([`ascii`, null] as const));
    const change = second === null ? -1 : codes.indexOf(SWITCH);
    const before = textOf(
      change === -1 ? codes : codes.slice(0, change),
      first
    );
    const after =
      second === null || change === -1
        ? ``
        : textOf(codes.slice(change + 1), second);
    if (before === null || after === null || before === ``) return null;

    return {
      value: before + after,
      format: `telepen`,
      symbologyIdentifier:
        frame.parts === undefined && numeric ? `]B1` : frame.identifier,
      start: row.edges[at],
      end: row.edges[end],
      error: 1 / codes.length,
      caution: 2,
      wanted: true,
      refused: isDoubted(row, at, symbol, false)
    };
  };

  return {
    minimumRuns: MINIMUM_RUNS,
    read: (row) => {
      for (let at = 1; at + MINIMUM_RUNS <= row.count; at += 2) {
        const match = readFrom(row, at);
        if (match !== null) return match;
      }
      return null;
    }
  };
};
