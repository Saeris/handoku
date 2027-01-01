/**
 * Where everything is in a Han Xin symbol, and which kinds of symbol there are.
 *
 * A symbol is a square of 23 to 189 modules. Each corner has a finder pattern, three of which have their own corner at that of the symbol and one of which is turned round. From the fourth size on, stepped lines cross the symbol from one side to the other. What kind it is stands twice beside the finders. All of it follows from the size.
 *
 * Nobody here has seen the standards, GB/T 21049 and ISO/IEC 20830. What is in this file is what encoders do: zint, bwip-js and etiket, which agree.
 */

import { BinaryField, type Field } from "../qr/galois.js";
import { encode } from "../qr/reed-solomon.js";

/** Error correction levels, from the least to the most. */
export type HanXinLevel = `L1` | `L2` | `L3` | `L4`;

export const LEVELS = [`L1`, `L2`, `L3`, `L4`] as const;

/** How many sizes there are. */
export const VERSIONS = 84;

/** Modules along a side. */
export const sizeOf = (version: number): number => 21 + 2 * version;

/**
 * Of every version, how far apart its stepped lines are and how many of these distances there are, and then for each level its blocks: how many of them, with how many codewords of data and of checks.
 */
const VERSION_TABLE: readonly string[] = [
  `0 0 1*21+4 1*17+8 1*13+12 1*9+16`,
  `0 0 1*31+6 1*25+12 1*19+18 1*15+22`,
  `0 0 1*42+8 1*34+16 1*26+24 1*20+30`,
  `14 1 1*46+8 1*38+16 1*30+24 1*22+32`,
  `16 1 1*57+12 1*49+20 1*37+32 1*14+20,1*13+22`,
  `16 1 1*70+14 1*58+26 1*24+20,1*22+18 1*16+24,1*18+26`,
  `17 1 1*84+16 1*70+30 1*26+22,1*28+24 2*14+20,1*12+20`,
  `18 1 1*99+18 1*40+18,1*41+18 1*31+26,1*32+28 2*16+24,1*15+22`,
  `19 1 1*114+22 2*48+20 2*24+20,1*26+22 2*18+28,1*18+26`,
  `20 1 1*131+24 1*52+22,1*57+24 2*27+24,1*29+24 2*21+32,1*19+30`,
  `14 2 1*135+26 1*56+24,1*57+24 2*28+24,1*31+26 2*22+32,1*21+32`,
  `15 2 1*153+28 1*62+26,1*65+28 2*32+28,1*33+28 3*17+26,1*22+30`,
  `16 2 1*86+16,1*85+16 1*71+30,1*72+30 2*37+32,1*35+30 3*20+30,1*21+32`,
  `16 2 1*94+18,1*95+18 2*51+22,1*55+24 3*30+26,1*31+26 4*18+28,1*17+24`,
  `17 2 1*104+20,1*105+20 2*57+24,1*61+26 3*33+28,1*36+30 4*20+30,1*19+30`,
  `17 2 1*115+22,1*114+22 2*65+28,1*61+26 3*38+32,1*33+30 5*19+28,1*14+24`,
  `18 2 1*126+24,1*125+24 2*70+30,1*69+30 4*33+28,1*29+26 5*20+30,1*19+30`,
  `19 2 1*136+26,1*137+26 3*56+24,1*59+26 5*35+30 6*18+28,1*21+28`,
  `20 2 1*148+28,1*149+28 3*61+26,1*64+28 7*24+20,1*23+22 6*20+30,1*21+32`,
  `20 2 3*107+20 3*65+28,1*72+30 7*26+22,1*23+22 7*19+28,1*20+32`,
  `21 2 3*115+22 4*56+24,1*63+28 7*28+24,1*25+22 8*18+28,1*21+22`,
  `16 3 2*116+22,1*122+24 4*56+24,1*72+30 7*28+24,1*32+26 8*18+28,1*24+30`,
  `17 3 3*127+24 5*51+22,1*62+26 7*30+26,1*35+26 8*20+30,1*21+32`,
  `17 3 2*135+26,1*137+26 5*56+24,1*59+26 7*33+28,1*30+28 11*16+24,1*19+26`,
  `18 3 3*105+20,1*121+22 5*61+26,1*57+26 9*28+24,1*28+22 10*19+28,1*18+30`,
  `18 3 2*157+30,1*150+28 5*65+28,1*61+26 8*33+28,1*34+30 10*19+28,2*15+26`,
  `19 3 3*126+24,1*115+22 7*51+22,1*54+22 8*35+30,1*37+30 15*15+22,1*10+22`,
  `19 3 4*105+20,1*103+20 7*56+24,1*45+18 10*31+26,1*27+26 10*17+26,3*20+28,1*21+28`,
  `20 3 3*139+26,1*137+28 6*66+28,1*66+30 9*36+30,1*34+32 13*19+28,1*17+32`,
  `20 3 6*84+16,1*82+16 6*70+30,1*68+30 7*35+30,3*33+28,1*32+28 13*20+30,1*20+28`,
  `21 3 5*105+20,1*94+18 6*74+32,1*71+30 11*33+28,1*34+32 13*19+28,3*16+26`,
  `17 4 4*127+24,1*126+24 7*66+28,1*66+30 12*30+24,1*24+28,1*24+30 15*19+28,1*17+32`,
  `17 4 7*84+16,1*78+16 7*70+30,1*66+28 12*33+28,1*32+30 14*21+32,1*24+28`,
  `18 4 5*117+22,1*117+24 8*66+28,1*58+26 11*38+32,1*34+32 15*20+30,2*17+26`,
  `18 4 4*148+28,1*146+28 8*68+30,1*70+24 10*36+32,3*38+28 16*19+28,3*16+26`,
  `19 4 4*126+24,2*135+26 8*70+28,2*43+26 13*32+28,2*41+30 17*19+28,3*15+26`,
  `19 4 5*136+26,1*132+24 5*67+30,4*68+28,1*69+28 14*35+30,1*32+24 18*18+26,3*16+28,1*14+28`,
  `19 4 3*142+26,3*141+28 8*70+30,1*73+32,1*74+32 12*34+30,3*34+26,1*35+28 18*21+32,1*27+30`,
  `20 4 5*116+22,2*103+20,1*102+20 9*74+32,1*74+30 14*34+28,2*32+32,1*32+30 19*21+32,1*25+26`,
  `20 4 7*116+22,1*117+22 11*65+28,1*58+24 15*38+32,1*27+28 20*20+30,1*20+32,1*21+32`,
  `17 5 6*136+26,1*130+24 11*66+28,1*62+30 14*34+28,3*34+32,1*30+30 18*20+30,3*20+28,2*15+26`,
  `17 5 5*105+20,2*115+22,2*116+22 10*75+32,1*73+32 16*38+32,1*27+28 22*19+28,2*16+30,1*19+30`,
  `18 5 6*147+28,1*146+28 11*66+28,2*65+30 18*33+28,2*33+30 22*21+32,1*28+30`,
  `18 5 6*116+22,3*125+24 11*75+32,1*68+30 13*35+28,6*34+32,1*30+30 23*21+32,1*26+30`,
  `18 5 7*105+20,4*95+18 12*67+28,1*63+30,1*62+32 21*31+26,2*33+32 23*21+32,2*24+30`,
  `19 5 10*116+22 12*74+32,1*78+30 18*37+32,1*39+30,1*41+28 25*21+32,1*27+28`,
  `19 5 5*126+24,4*115+22,1*114+22 12*67+28,2*66+32,1*68+30 21*35+30,1*39+30 26*21+32,1*28+28`,
  `19 5 9*126+24,1*117+22 13*75+32,1*68+30 20*35+30,3*35+28 27*21+32,1*28+30`,
  `17 6 9*126+24,1*137+26 13*71+30,2*68+32 20*37+32,1*39+28,1*38+28 24*20+32,5*25+28`,
  `17 6 8*147+28,1*141+28 10*73+32,4*74+30,1*73+30 16*36+32,6*39+30,1*37+30 27*21+32,3*20+26`,
  `18 6 9*137+26,1*135+26 12*70+30,4*75+32 24*35+30,1*40+28 23*20+32,8*24+30`,
  `18 6 14*95+18,1*86+18 13*73+32,3*77+30 24*35+30,2*35+28 26*21+32,5*21+30,1*23+30`,
  `18 6 9*147+28,1*142+28 10*73+30,6*70+32,1*71+32 25*35+30,2*34+26 29*21+32,4*22+30`,
  `18 6 11*126+24,1*131+24 16*74+32,1*79+30 25*38+32,1*25+30 33*21+32,1*28+28`,
  `19 6 14*105+20,1*99+18 19*65+28,1*72+28 24*37+32,2*40+30,1*41+30 31*21+32,4*24+32`,
  `19 6 10*147+28,1*151+28 15*71+30,3*71+32,1*73+32 24*37+32,3*38+30,1*39+30 36*19+30,3*29+26`,
  `19 6 15*105+20,1*99+18 19*70+30,1*64+28 27*38+32,2*25+26 38*20+30,2*18+28`,
  `17 7 14*105+20,1*113+22,1*114+22 17*67+30,3*92+32 30*35+30,1*41+30 36*21+32,1*26+30,1*27+30`,
  `17 7 11*146+28,1*146+26 20*70+30,1*60+26 29*38+32,1*24+32 40*20+30,2*17+26`,
  `18 7 3*137+26,1*136+26,10*126+24 22*65+28,1*75+30 30*37+32,1*51+30 42*20+30,1*21+30`,
  `18 7 12*126+24,2*118+22,1*116+22 19*74+32,1*74+30,1*72+28 30*38+32,2*29+30 39*20+32,2*37+26,1*38+26`,
  `18 7 12*126+24,3*136+26 21*70+30,2*65+28 34*35+30,1*44+32 42*20+30,2*19+28,2*18+28`,
  `18 7 12*126+24,3*117+22,1*116+22 25*61+26,2*62+28 34*35+30,1*40+32,1*41+32 45*20+30,1*20+32,1*21+32`,
  `19 7 15*105+20,2*115+22,2*116+22 25*65+28,1*72+28 18*35+30,17*37+32,1*50+32 42*20+30,6*19+28,1*15+28`,
  `19 7 19*105+20,1*101+20 33*51+22,1*65+22 40*33+28,1*28+28 49*20+30,1*18+28`,
  `17 8 18*105+20,2*117+22 26*65+28,1*80+30 35*35+30,3*35+28,1*36+28 52*18+28,2*38+30`,
  `17 8 26*84+16 26*70+30 45*31+26,1*9+26 52*20+30`,
  `17 8 16*126+24,1*114+22,1*115+22 23*70+30,3*65+28,1*66+28 40*35+30,1*43+30 46*20+30,7*19+28,1*16+28`,
  `18 8 19*116+22,1*105+22 20*70+30,7*66+28,1*63+28 40*35+30,1*42+32,1*43+32 54*20+30,1*19+30`,
  `18 8 17*126+24,2*115+22 24*70+30,4*74+32 48*31+26,2*18+26 54*19+28,6*15+26,1*14+26`,
  `18 8 29*84+16 29*70+30 6*34+30,3*36+30,38*33+28 58*20+30`,
  `18 8 16*147+28,1*149+28 31*66+28,1*37+26 48*33+28,1*23+26 53*20+30,6*19+28,1*17+28`,
  `19 8 20*115+22,2*134+24 29*66+28,2*56+26,2*57+26 45*36+30,2*15+28 59*20+30,2*21+32`,
  `19 8 17*147+28,1*134+26 26*70+30,5*75+32 47*35+30,1*48+32 64*18+28,2*33+30,1*35+30`,
  `17 9 22*115+22,1*133+24 33*65+28,1*74+28 43*36+30,5*27+28,1*30+28 57*20+30,5*21+32,1*24+32`,
  `17 9 18*136+26,2*142+26 33*66+28,2*49+26 48*35+30,2*38+28 64*20+30,1*20+32`,
  `17 9 19*126+24,2*135+26,1*136+26 32*66+28,2*55+26,2*56+26 49*36+30,2*18+32 65*18+28,5*27+30,1*29+30`,
  `18 9 20*137+26,1*130+26 30*75+32,2*71+32 46*35+30,6*39+32 3*12+30,70*19+28`,
  `18 9 20*147+28 35*70+30 49*35+30,5*35+28 70*20+30`,
  `18 9 21*136+26,1*155+28 34*70+30,1*64+28,1*65+28 54*35+30,1*45+30 68*20+30,3*18+28,1*19+28`,
  `18 9 19*126+24,5*115+22,1*114+22 33*70+30,3*65+28,1*64+28 52*35+30,3*41+32,1*40+32 67*20+30,5*21+32,1*24+32`,
  `18 9 2*150+28,21*136+26 32*70+30,6*65+28 52*38+32,2*27+32 73*20+30,2*22+32`,
  `17 10 21*126+24,4*136+26 30*74+32,6*73+30 54*35+30,4*40+32 75*20+30,1*20+28`,
  `17 10 30*105+20,1*114+22 3*45+22,55*47+20 2*26+26,62*33+28 79*18+28,4*33+30`
];

/** Codewords of one block. */
export interface Block {
  readonly data: number;
  readonly checks: number;
}

/** The blocks of a symbol, in the order their codewords come. `level` counts from 0. */
export const blocksOf = (version: number, level: number): Block[] =>
  VERSION_TABLE[version - 1]
    .split(` `)
    [level + 2].split(`,`)
    .flatMap((group) => {
      const [count, data, checks] = group.split(/[*+]/).map(Number);
      return Array.from({ length: count }, () => ({ data, checks }));
    });

/** The field of the codewords, x^8 + x^6 + x^5 + x + 1, with roots from the first power. */
export const FIELD: Field = new BinaryField(0x163, 1);

/** How far apart the stepped lines of a version are, and how many of these distances fit. */
interface Lines {
  readonly step: number;
  readonly count: number;
}

const LINES: readonly Lines[] = VERSION_TABLE.map((row) => {
  const [step, count] = row.split(` `).map(Number);
  return { step, count };
});

/** The stepped lines of a version. Both numbers are 0 in one without any. */
export const linesOf = (version: number): Lines => LINES[version - 1];

/**
 * Whether a module on the stepped lines is dark, as seen from the top right corner: `along` and `across` it.
 *
 * The symbol is cut into squares from that corner, and what is left over makes a last row and column that is wider. Of the sides of these squares every other one is drawn, so that they join up as steps. This is about one along which `across` stays the same.
 */
const isOnStep = (
  along: number,
  across: number,
  last: number,
  { step, count }: Lines
): boolean => {
  const line = across === last ? count + 1 : across / step;
  if (across !== last && !(Number.isInteger(line) && line <= count)) {
    return false;
  }
  const square = Math.min(Math.trunc(along / step), count);
  // The finder is where the first two would meet.
  if (line === 0 && square === 0) return false;
  return (
    (square + line) % 2 === 0 || (along % step === 0 && along < count * step)
  );
};

/** Whether a module says which kind of symbol this is, by its distance from the nearest side across and down. */
const isInfo = (across: number, down: number): boolean =>
  Math.max(across, down) === 8;

/** The colour of a module that every symbol of this version has: 1 for dark, 0 for light, and 2 for those that differ. What stands beside the finders is among the last. */
export const colourOf = (x: number, y: number, version: number): number => {
  const last = sizeOf(version) - 1;
  // From the nearest side, across and down.
  const [across, down] = [Math.min(x, last - x), Math.min(y, last - y)];
  if (across <= 7 && down <= 7) {
    if (across === 7 || down === 7) return 0;
    // The one at the bottom left is the same seen from its inner corner.
    const isTurned = x < 8 && y > 8;
    const ring = isTurned
      ? Math.min(6 - across, 6 - down)
      : Math.min(across, down);
    return ring === 1 || ring === 3 ? 0 : 1;
  }
  if (isInfo(across, down)) return 2;

  const lines = linesOf(version);
  if (lines.count === 0) return 2;
  const [u, v] = [last - x, y];
  // Where a line ends at the edge of the symbol it has light all round it.
  for (const [edge, along] of [
    [u, v],
    [v, u]
  ]) {
    const line = Math.round(along / lines.step);
    const off = Math.abs(along - line * lines.step);
    if (line < 1 || line > lines.count || off > 1) continue;
    const ends =
      edge <= 1
        ? line % 2 === 1
        : edge >= last - 1 && (lines.count + line) % 2 === 1;
    if (ends) return off === 0 && (edge === 0 || edge === last) ? 1 : 0;
  }
  const isDark = (a: number, b: number): boolean =>
    isOnStep(a, b, last, lines) || isOnStep(b, a, last, lines);
  if (isDark(u, v)) return 1;
  // A light line goes with every dark one, a module further from the corner.
  return u > 0 && v > 0 && isDark(u - 1, v - 1) ? 0 : 2;
};

/** Modules of either place that says what kind of symbol this is. Encoders do not agree on six more after them, which say nothing. */
export const INFO_BITS = 28;

/**
 * Where the modules of both places are, highest bit first, each round one finder and then round the next: the first from the top left to the top right, and the second from the bottom right to the bottom left.
 */
export const infoModules = (
  version: number
): ReadonlyArray<readonly [first: number, second: number]> => {
  const size = sizeOf(version);
  return Array.from({ length: INFO_BITS }, (_, bit) => {
    const [x, y] =
      bit <= 8
        ? [bit, 8]
        : bit <= 16
          ? [8, 16 - bit]
          : bit <= 25
            ? [size - 9, bit - 17]
            : [size + bit - 34, 8];
    const place = y * size + x;
    // The second is the first with the symbol turned by half.
    return [place, size * size - 1 - place];
  });
};

/** The field that what is said there is checked in. */
const INFO_FIELD: Field = new BinaryField(0x13, 1);

/** Checks of what is said there, four bits each. */
const INFO_CHECKS = 4;

/** The 28 bits that say the version, the level and the mask, the last two counted from 0. */
export const infoOf = (
  version: number,
  level: number,
  mask: number
): number => {
  const said = ((version + 20) << 4) | (level << 2) | mask;
  const data = [said >> 8, (said >> 4) & 15, said & 15];
  return encode(data, INFO_CHECKS, INFO_FIELD).reduce(
    (bits, word) => (bits << 4) | word,
    0
  );
};

/** Whether a mask turns a module over. */
export const isMasked = (mask: number, x: number, y: number): boolean => {
  // They count from 1.
  const [i, j] = [y + 1, x + 1];
  if (mask === 0) return false;
  if (mask === 1) return (i + j) % 2 === 0;
  if (mask === 2) return (((i + j) % 3) + (j % 3)) % 2 === 0;
  return ((i % j) + (j % i) + (i % 3) + (j % 3)) % 2 === 0;
};

/** Codewords that are this far apart in the symbol follow each other in the blocks, so that a stain does not hit neighbours. */
const PICKETS = 13;

/** What every symbol of a version has in common. */
export interface Plan {
  readonly version: number;
  readonly size: number;
  /** {@link colourOf} for every module. */
  readonly known: Uint8Array;
  /** The modules that hold data: eight for each codeword, highest bit first, and codewords in the order the blocks have them. */
  readonly data: Uint16Array;
}

const makePlan = (version: number): Plan => {
  const size = sizeOf(version);
  const known = new Uint8Array(size * size);
  const free: number[] = [];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const place = y * size + x;
      known[place] = colourOf(x, y, version);
      const across = Math.min(x, size - 1 - x);
      const down = Math.min(y, size - 1 - y);
      if (known[place] === 2 && !isInfo(across, down)) free.push(place);
    }
  }
  const words = free.length >> 3;
  const data = new Uint16Array(words * 8);
  let next = 0;
  for (let start = 0; start < PICKETS; start++) {
    for (let word = start; word < words; word += PICKETS) {
      // This one of the blocks is the next one in the symbol.
      for (let bit = 0; bit < 8; bit++) data[word * 8 + bit] = free[next++];
    }
  }
  return { version, size, known, data };
};

const PLANS = new Map<number, Plan>();

/** The plan for a version, made when it is first asked for. */
export const planOf = (version: number): Plan => {
  const made = PLANS.get(version) ?? makePlan(version);
  PLANS.set(version, made);
  return made;
};
