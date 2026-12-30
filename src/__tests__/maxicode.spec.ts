import { describe, expect, it } from "vite-plus/test";
import { decodeMaxiCode, decodeModules } from "../maxicode/decode-matrix.js";
import {
  DATA_MODULES,
  MARKS,
  OUTER_RADIUS,
  placeOf
} from "../maxicode/layout.js";
import { Attempts, GUESSING } from "../patches.js";
import type { BitMatrix } from "../types.js";
import { randoms } from "./helpers/linear.js";
import {
  encodeWithBwip,
  encodeWithEtiket,
  scrambleFrom,
  withChecks,
  withWords,
  wordsOf
} from "./helpers/maxicode.js";

const below = (random: () => number, limit: number): number =>
  Math.floor(random() * limit);
const textFrom = (
  alphabet: string,
  length: number,
  random: () => number
): string =>
  Array.from({ length }, () => alphabet[below(random, alphabet.length)]).join(
    ``
  );
const characters = (from: number, to: number): string =>
  String.fromCharCode(
    ...Array.from({ length: to - from + 1 }, (_, i) => from + i)
  );
const bytesAsText = (symbol: { bytes: Uint8Array } | null): string =>
  String.fromCharCode(...(symbol?.bytes ?? []));

/** Text that each of the sets has to itself. */
const ALPHABETS = {
  a: characters(0x41, 0x5a),
  b: characters(0x61, 0x7a),
  c: characters(0xc0, 0xda),
  d: characters(0xe0, 0xfa),
  e: characters(0x00, 0x0c),
  numeric: `0123456789`
} as const;

const CARRIER = `[)>\u001E01\u001D96152382802\u001D840\u001D001\u001D1Z00004951\u001DUPSN`;
/** A symbol of every mode that holds text, with what it says. */
const SOUND: readonly (readonly [number, BitMatrix, string])[] = [
  [2, encodeWithBwip(CARRIER, { mode: 2 }), CARRIER],
  [
    3,
    encodeWithBwip(`B1050 \u001D056\u001D999\u001DHELLO THERE`, { mode: 3 }),
    `B1050 \u001D056\u001D999\u001DHELLO THERE`
  ],
  [4, encodeWithBwip(`Any text at all 42`, { mode: 4 }), `Any text at all 42`],
  [5, encodeWithBwip(`Less of it, safer`, { mode: 5 }), `Less of it, safer`]
];

/** The bits of some of a carrier's fields, numbered from 1, as public descriptions of the format have them. */
const COUNTRY = [53, 54, 43, 44, 45, 46, 47, 48, 37, 38];
const SERVICE = [55, 56, 57, 58, 59, 60, 49, 50, 51, 52];
const LENGTH = [39, 40, 41, 42, 31, 32];
const LAST_CHARACTER = [9, 10, 11, 12, 1, 2];

/** Change these codewords, each to some other one. */
const damage = (
  matrix: BitMatrix,
  places: readonly number[],
  random: () => number
): BitMatrix => {
  const words = wordsOf(matrix);
  for (const at of places) words[at] ^= 1 + below(random, 63);
  return withWords(matrix, words);
};
/** The first so many codewords of the primary message, or of one of the other two blocks. */
const inPrimary = (count: number): number[] =>
  Array.from({ length: count }, (_, i) => i);
const inSecondary = (first: 0 | 1, count: number): number[] =>
  Array.from({ length: count }, (_, i) => 20 + first + 2 * i);
/** The same from the bottom, which is as far from the primary message as it goes. */
const atBottom = (first: 0 | 1, count: number): number[] =>
  inSecondary(first, 62).slice(-count);
const markWords = (places: readonly number[]): Uint8Array => {
  const mask = new Uint8Array(990);
  for (const at of places) mask[DATA_MODULES[6 * at]] = 1;
  return mask;
};

/** The modules with something light over some of them, from a column and a row on. */
const covered = (
  { bits, width, height }: BitMatrix,
  left: number,
  top: number,
  across: number,
  down: number
): Uint8Array => {
  const seen = bits.slice();
  for (let y = top; y < Math.min(top + down, height); y++) {
    const start = y * width + left;
    seen.fill(0, start, start + Math.min(across, width - left));
  }
  return seen;
};

describe(`the layout of a MaxiCode symbol`, () => {
  it(`gives every bit a module of its own, clear of the rings and the marks`, () => {
    expect(DATA_MODULES).toHaveLength(864);
    const own = new Set([...DATA_MODULES, ...MARKS.map(([module]) => module)]);
    expect(own.size).toBe(864 + MARKS.length);
    for (const module of own) {
      const { x, y } = placeOf(module);
      expect(Math.hypot(x, y)).toBeGreaterThan(OUTER_RADIUS);
      // Odd rows are one short.
      expect(module % 60).not.toBe(59);
    }
  });

  it(`has the marks in the colours that encoders give them`, () => {
    for (const [, { bits }] of SOUND) {
      for (const [module, colour] of MARKS) expect(bits[module]).toBe(colour);
    }
  });
});

describe(`decodeMaxiCode`, () => {
  describe.each([
    [`bwip-js`, encodeWithBwip, { binarytext: true }],
    [`etiket`, encodeWithEtiket, {}]
  ] as const)(`with symbols from %s`, (_, encode, options) => {
    it.each(Object.entries(ALPHABETS))(
      `reads text of set %s of every length, in both levels of error correction`,
      (set, alphabet) => {
        const random = randoms(alphabet.length);
        const met = new Set<string>();
        for (let length = 1; length <= 60; length++) {
          const text = textFrom(alphabet, length, random);
          for (const mode of [4, 5] as const) {
            const symbol = decodeMaxiCode(encode(text, { ...options, mode }));
            expect(bytesAsText(symbol)).toBe(text);
            expect(symbol).toMatchObject({ mode, symbologyIdentifier: `]U0` });
            for (const segment of symbol?.segments ?? []) met.add(segment.mode);
          }
        }
        expect(met).toContain(set);
      }
    );

    it(`reads every byte there is, from every set into every other`, () => {
      // WHY: shifts and latches differ from set to set, and one read wrongly garbles whatever comes next. Only a message that goes on shows it.
      const random = randoms(42);
      const alphabets = [...Object.values(ALPHABETS), characters(0, 255)];
      const met = new Set<string>();
      for (let trial = 0; trial < 600; trial++) {
        const text = Array.from({ length: 2 + below(random, 4) }, () =>
          textFrom(
            alphabets[below(random, alphabets.length)],
            1 + below(random, 9),
            random
          )
        ).join(``);
        const symbol = decodeMaxiCode(encode(text, { ...options, mode: 4 }));
        expect(bytesAsText(symbol)).toBe(text);
        const modes = symbol?.segments.map(({ mode }) => mode) ?? [];
        for (const [i, mode] of modes.slice(1).entries()) {
          met.add(`${modes[i]} ${mode}`);
        }
      }
      for (const from of [`a`, `b`, `c`, `d`, `e`]) {
        for (const to of [`a`, `b`, `c`, `d`, `e`]) {
          if (from !== to) expect(met).toContain(`${from} ${to}`);
        }
      }
    });
  });

  it(`gives the fields a carrier sorts by, and puts them into the text where the label has them`, () => {
    // WHY: they are not part of the message in the symbol. What parses the text of a transport label looks for them after its header, and that is where ZXing puts them.
    const [[, numeric], [, alphanumeric]] = SOUND;
    expect(decodeMaxiCode(numeric)).toMatchObject({
      value: CARRIER,
      mode: 2,
      symbologyIdentifier: `]U1`,
      carrier: { postcode: `152382802`, country: `840`, serviceClass: `001` }
    });
    expect(decodeMaxiCode(alphanumeric)).toMatchObject({
      value: `B1050 \u001D056\u001D999\u001DHELLO THERE`,
      mode: 3,
      symbologyIdentifier: `]U1`,
      // Without the space that fills it up to six.
      carrier: { postcode: `B1050`, country: `056`, serviceClass: `999` }
    });
  });

  it(`reads a postcode of any length up to nine digits with the zeros it starts with, which are part of it`, () => {
    for (const postalCode of [`0`, `01234`, `00000000`, `999999999`]) {
      const symbol = encodeWithEtiket(`1Z00004951`, {
        mode: 2,
        postalCode,
        countryCode: 4,
        serviceClass: 66
      });
      expect(decodeMaxiCode(symbol)?.carrier).toStrictEqual({
        postcode: postalCode,
        country: `004`,
        serviceClass: `066`
      });
    }
  });

  it(`says which part of a message a symbol is, in modes that start it in different places`, () => {
    // WHY: in modes 2 and 3 the message starts after the primary one, which has no room for it.
    for (const [mode, , text] of SOUND) {
      const part = encodeWithBwip(text, { mode, sam: 37 });
      expect(decodeMaxiCode(part)).toMatchObject({
        value: text,
        structuredAppend: { index: 2, total: 7 }
      });
    }
    expect(decodeMaxiCode(SOUND[2][1])?.structuredAppend).toBeUndefined();
  });

  it(`reads text in the character set it declares`, () => {
    const symbol = encodeWithBwip(`A^ECI000026\u00C3\u00A9`, {
      mode: 4,
      binarytext: true,
      parsefnc: true
    });
    expect(decodeMaxiCode(symbol)).toMatchObject({
      value: `Aé`,
      segments: [{ mode: `a` }, { eci: 26, charset: `utf-8` }, { eci: 26 }]
    });
  });

  it(`gives no text for a symbol that holds settings for a scanner, nor for modes there are none of`, () => {
    const symbol = encodeWithBwip(`SETTINGS`, { mode: 4 });
    expect(decodeMaxiCode(symbol)?.value).toBe(`SETTINGS`);
    expect(decodeMaxiCode(encodeWithBwip(`SETTINGS`, { mode: 6 }))).toBeNull();
    const words = wordsOf(symbol);
    const withFirst = (first: number): BitMatrix =>
      withWords(symbol, [
        ...withChecks([first, ...words.slice(1, 10)], 10),
        ...words.slice(20)
      ]);
    expect(decodeMaxiCode(withFirst(4))?.value).toBe(`SETTINGS`);
    for (const mode of [0, 1, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]) {
      expect({ mode, symbol: decodeMaxiCode(withFirst(mode)) }).toStrictEqual({
        mode,
        symbol: null
      });
    }
  });

  it(`refuses text whose mode has something in front of it, where encoders leave two bits empty and only a carrier has a postcode`, () => {
    // WHY: of the primary messages that error correction makes up when the real one is lost, that turns down three in four.
    for (const mode of [4, 5] as const) {
      const symbol = SOUND.find(([own]) => own === mode)![1];
      const words = wordsOf(symbol);
      for (const front of [0, 1, 2, 3]) {
        const primary = withChecks(
          [(front << 4) | mode, ...words.slice(1, 10)],
          10
        );
        const found = decodeMaxiCode(
          withWords(symbol, [...primary, ...words.slice(20)])
        );
        expect({ mode, front, isRead: found !== null }).toStrictEqual({
          mode,
          front,
          isRead: front === 0
        });
      }
    }
  });

  it.each(SOUND)(
    `repairs a symbol of mode %i as far as there is something left to vouch for the result, and says nothing past that`,
    (mode, symbol, text) => {
      const random = randoms(mode);
      const most = mode === 5 ? 14 : 10;
      // One block at a time, because whole codewords that are wrong in several look like two labels.
      for (const places of [
        inPrimary(4),
        inSecondary(0, most),
        inSecondary(1, most)
      ]) {
        const within = damage(symbol, places, random);
        expect(decodeMaxiCode(within)?.value).toBe(text);
      }
      // The primary message could repair five, but would pass a random block too often.
      for (let trial = 0; trial < 20; trial++) {
        for (const places of [
          inPrimary(5),
          inSecondary(0, most + 1),
          inSecondary(1, most + 1)
        ]) {
          expect(decodeMaxiCode(damage(symbol, places, random))).toBeNull();
        }
      }
    }
  );

  it.each(SOUND)(
    `repairs more of a symbol of mode %i when told where the damage is, and stops short of using up what vouches for it`,
    (mode, symbol, text) => {
      const random = randoms(mode + 10);
      const checks = mode === 5 ? 28 : 20;
      // One block at a time here too, and at the bottom: whole codewords that are wrong all round a sound primary message look like the middle of another label.
      for (const places of [
        inPrimary(6),
        atBottom(0, checks - 3),
        atBottom(1, checks - 3)
      ]) {
        const damaged = damage(symbol, places, random);
        expect(decodeMaxiCode(damaged, markWords(places))?.value).toBe(text);
        expect(decodeMaxiCode(damaged)).toBeNull();
      }
      for (const beyond of [
        // With seven, one in 260,000 that are past repair would come out as those of another parcel.
        inPrimary(7),
        atBottom(0, checks - 2),
        atBottom(1, checks - 2)
      ]) {
        const spoilt = damage(symbol, beyond, random);
        expect(decodeMaxiCode(spoilt, markWords(beyond))).toBeNull();
      }
    }
  );

  it.each(SOUND)(
    `reads a symbol of mode %i whose mode is damaged into any other as what it is`,
    (mode, symbol, text) => {
      // WHY: the mode says how the rest is repaired and what its codewords mean, so one that is believed as it stands makes other text of a sound symbol.
      const random = randoms(mode + 20);
      const words = wordsOf(symbol);
      for (let other = 0; other < 16; other++) {
        if (other === mode) continue;
        const [first, ...rest] = words;
        const seen = withWords(symbol, [(first & 0x30) | other, ...rest]);
        expect(decodeMaxiCode(seen)?.value).toBe(text);
        expect(decodeMaxiCode(damage(seen, [5, 11, 17], random))?.value).toBe(
          text
        );
        for (let trial = 0; trial < 20; trial++) {
          const past = damage(seen, [3, 6, 9, 12, 15, 18], random);
          expect(decodeMaxiCode(past)?.value ?? text).toBe(text);
        }
      }
    }
  );

  it.each([
    [4, 5],
    [5, 4],
    [5, 2],
    [5, 3]
  ] as const)(
    `refuses a symbol of mode %i whose primary message is a sound one of mode %i, because the two have different levels of error correction`,
    (mode, other) => {
      // WHY: what satisfies all the check codewords of mode 5 satisfies the fewer of the others too, and the rest of them would come out as text after the real one. That is only seen when the message leaves no room for padding.
      const random = randoms(mode * 10 + other);
      const primary = wordsOf(SOUND.find(([own]) => own === other)![1]);
      for (let trial = 0; trial < 60; trial++) {
        const text = textFrom(ALPHABETS.a, mode === 5 ? 77 : 93, random);
        const symbol = encodeWithBwip(text, { mode });
        expect(decodeMaxiCode(symbol)?.value).toBe(text);
        const words = [...primary.slice(0, 20), ...wordsOf(symbol).slice(20)];
        expect(decodeMaxiCode(withWords(symbol, words))).toBeNull();
      }
    }
  );

  it.each(SOUND)(
    `gives nothing of a symbol of mode %i when only its primary message is sound, or only one block of the rest is missing`,
    (mode, symbol, text) => {
      expect(decodeMaxiCode(symbol)?.value).toBe(text);
      const random = randoms(mode + 30);
      for (let trial = 0; trial < 50; trial++) {
        expect(decodeMaxiCode(scrambleFrom(symbol, 20, random))).toBeNull();
      }
      for (const first of [0, 1] as const) {
        const lost = damage(symbol, inSecondary(first, 62), random);
        expect(decodeMaxiCode(lost)).toBeNull();
      }
    }
  );

  it.each(SOUND)(
    `gives nothing of a symbol of mode %i when all but the middle is covered in white or worn off, though that satisfies the error correction`,
    (_, symbol) => {
      // WHY: codewords of 0 are a sound block. In mode 5 there are no check codewords left over to give it away, and it came out as a run of carriage returns.
      const primary = wordsOf(symbol).slice(0, 20);
      for (const blank of [[0, 1], [0], [1]]) {
        const words = wordsOf(symbol).map((word, i) =>
          i >= primary.length && blank.includes(i % 2) ? 0 : word
        );
        expect(decodeMaxiCode(withWords(symbol, words))).toBeNull();
      }
    }
  );

  it.each([0, 1])(
    `gives nothing of a symbol of mode 5 when only block %i of the rest is blank, though every other character of its text is still there`,
    (blank) => {
      // WHY: the text of the other block would come out with a carriage return between any two of its characters. It has to be a long one, because padding with something after it is refused anyway.
      const text = textFrom(ALPHABETS.a, 77, randoms(blank));
      const symbol = encodeWithBwip(text, { mode: 5 });
      expect(decodeMaxiCode(symbol)?.value).toBe(text);
      const words = wordsOf(symbol).map((word, i) =>
        i >= 20 && i % 2 === blank ? 0 : word
      );
      expect(decodeMaxiCode(withWords(symbol, words))).toBeNull();
    }
  );

  it.each<[string, 2 | 3, readonly number[], number]>([
    [`a country past 999`, 2, COUNTRY, 1000],
    [`a service class past 999`, 2, SERVICE, 1000],
    [`a postcode of more than nine digits`, 2, LENGTH, 10],
    [`a postcode with more digits than it says`, 2, LENGTH, 8],
    [`a control character in its postcode`, 3, LAST_CHARACTER, 29],
    [`the code for padding in its postcode`, 3, LAST_CHARACTER, 33],
    [`a code in its postcode that is none`, 3, LAST_CHARACTER, 59]
  ])(
    `refuses a carrier with %s, because no label has it and the rest is then not to be trusted either`,
    (_, mode, places, value) => {
      const symbol = SOUND.find(([own]) => own === mode)![1];
      const words = wordsOf(symbol);
      const withField = (to: number): BitMatrix => {
        const data = words.slice(0, 10);
        for (const [i, place] of places.entries()) {
          const bit = 1 << (5 - ((place - 1) % 6));
          const at = Math.trunc((place - 1) / 6);
          data[at] &= ~bit;
          if ((to >> (places.length - 1 - i)) & 1) data[at] |= bit;
        }
        return withWords(symbol, [...withChecks(data, 10), ...words.slice(20)]);
      };
      // The same field with something in it that a label may have.
      expect(decodeMaxiCode(withField(9))?.mode).toBe(mode);
      expect(decodeMaxiCode(withField(value))).toBeNull();
    }
  );

  it.each([
    [`HANDOKU 7 ON SHELF 4`, `DOCK 9 IS CLOSED NOW`, 23],
    [`PARCEL 12 OF 24 OUT`, `THE LAST BOX OF TWO`, 24],
    [`PARCEL 12 OF 24 OUT`, `KEEP THIS SIDE UP`, 24],
    // Here it takes the limit that is as strict as after a guess.
    [`PARCEL 12 OF 24 OUT`, `THE LAST BOX OF TWO`, 25],
    [`DOCK 9 IS CLOSED NOW`, `PARCEL 12 OF 24 OUT`, 23]
  ])(
    `reads neither %j nor a mixture where %j lies over its first %i rows, because the start of the one with the end of the other is on no label`,
    (under, over, rows) => {
      // WHY: the first nine characters are in the primary message and the others are not, and each part by itself can be repaired. What gives it away is that whatever is wrong is wrong in whole codewords.
      const [symbol, other] = [under, over].map((text) =>
        encodeWithBwip(text, { mode: 4 })
      );
      const bits = symbol.bits.map((bit, module) =>
        module < rows * symbol.width ? other.bits[module] : bit
      );
      expect(decodeMaxiCode({ ...symbol, bits })).toBeNull();
    }
  );

  it.each([4, 5])(
    `reads neither of two symbols of mode %i where the middle of the one lies on the other, though its primary message is sound and so is the rest`,
    (mode) => {
      // WHY: nothing in a symbol says that the two belong together. What gives it away is that all is wrong round the primary message, where the edge of the upper one is, and nothing in it.
      const [symbol, other] = [
        `HANDOKU 7 ON A PARCEL THAT IS FULL TO THE BRIM OF TEXT AND THEN SOME MORE`,
        `THE LAST BOX OF TWO GOES TO DOCK 9 WHICH IS CLOSED NOW SO KEEP THIS SIDE UP`
      ].map((text) => encodeWithBwip(text, { mode }));
      const withMiddle = (radius: number): BitMatrix => ({
        ...symbol,
        bits: symbol.bits.map((bit, module) => {
          const { x, y } = placeOf(module);
          return Math.hypot(x, y) < radius ? other.bits[module] : bit;
        })
      });
      // No further out than the rings and the marks, and it is one symbol.
      expect(decodeMaxiCode(withMiddle(5))?.mode).toBe(mode);
      expect(decodeMaxiCode(withMiddle(9))).toBeNull();
    }
  );

  it.skipIf(!GUESSING.isOn)(
    `has to leave as much over as any other guess when a block is repaired by what was wrong beside it in the other, or every grid that is tried would add to the chance of a text that is not there`,
    () => {
      const text = `HANDOKU 7 on a parcel`;
      const bits = covered(encodeWithBwip(text, { mode: 4 }), 22, 16, 7, 14);
      const read = (cost: number): string | undefined =>
        decodeModules(bits, { cost }, () => false)?.value;
      expect(read(0)).toBe(text);
      expect(read(9)).toBeUndefined();
    }
  );

  it.skipIf(!GUESSING.isOn)(
    `has to leave the least that vouches for a repair over when something is taken to lie over the symbol as well, because that is found by trying hundreds of places`,
    () => {
      const text = `HANDOKU 7 on a parcel`;
      const symbol = encodeWithBwip(text, { mode: 4 });
      const read = (height: number): string | undefined =>
        decodeModules(
          covered(symbol, 0, 0, 9, height),
          { attempts: new Attempts() },
          () => false
        )?.value;
      expect(read(15)).toBe(text);
      // It can still be repaired, and to the right text, but no better than chance would have it.
      expect(read(16)).toBeUndefined();
    }
  );

  it.skipIf(!GUESSING.isOn).each([
    [`dark`, 1, 16, 22],
    [`dark`, 1, 2, 21],
    [`light`, 0, 18, 17]
  ])(
    `reads one with something %s stuck over it that is past repair in one block, by where the damage is in the other`,
    (_, shade, left, top) => {
      const text = `HANDOKU 7 on a parcel`;
      const symbol = encodeWithBwip(text, { mode: 4 });
      const bits = symbol.bits.slice();
      for (let y = top; y < Math.min(top + 11, symbol.height); y++) {
        const start = y * symbol.width + left;
        bits.fill(shade, start, start + 11);
      }
      expect(decodeMaxiCode({ ...symbol, bits })?.value).toBe(text);
    }
  );

  it(`reads nothing in random modules, however much of it is marked unreliable`, () => {
    const random = randoms(77);
    const symbol = SOUND[2][1];
    let reads = 0;
    for (let trial = 0; trial < 3000; trial++) {
      const matrix = scrambleFrom(symbol, 0, random);
      const marked = Array.from({ length: 144 }, (_, i) => i).filter(
        () => random() < 0.3
      );
      if (decodeMaxiCode(matrix) !== null) reads++;
      if (decodeMaxiCode(matrix, markWords(marked)) !== null) reads++;
    }
    expect(reads).toBe(0);
  });

  it(`does not let a mark on a good module cost anything`, () => {
    // WHY: the imaging layer marks whatever looks doubtful, and most of it was read correctly.
    for (const [, symbol, text] of SOUND) {
      const everything = new Uint8Array(990).fill(1);
      expect(decodeMaxiCode(symbol, everything)?.value).toBe(text);
    }
  });

  it(`returns null for grids of one colour, and for shapes no symbol has`, () => {
    const [, , [, { bits: own }]] = SOUND;
    const longer = new Uint8Array(30 * 34);
    longer.set(own);
    expect(decodeMaxiCode({ bits: longer, width: 30, height: 34 })).toBeNull();
    expect(decodeMaxiCode({ bits: longer, width: 31, height: 33 })).toBeNull();
    for (const [width, height] of [
      [30, 33],
      [33, 30],
      [30, 32],
      [0, 0],
      [31, 33]
    ]) {
      for (const colour of [0, 1]) {
        const bits = new Uint8Array(width * height).fill(colour);
        expect(decodeMaxiCode({ bits, width, height })).toBeNull();
      }
    }
  });
});
