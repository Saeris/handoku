import { describe, expect, it } from "vite-plus/test";
import { PDF417_FIELD } from "../pdf417/field.js";
import { decodePdf417 } from "../pdf417/index.js";
import { Votes, decodeVotes } from "../pdf417/votes.js";
import { encode as addChecks } from "../qr/reed-solomon.js";
import type { Pdf417Mode } from "../types.js";
import { randoms } from "./helpers/linear.js";
import {
  encodeWithBwip,
  encodeWithEtiket,
  writtenIn,
  type Written
} from "./helpers/pdf417.js";

/**
 * Verified by round trip against two encoders that share no code.
 *
 * One would not do: an encoder and a decoder that misread the standard in the same way agree with each other perfectly.
 */

const LEVELS = [0, 1, 2, 3, 4, 5, 6, 7, 8] as const;

const below = (random: () => number, limit: number): number =>
  Math.floor(random() * limit);

/** The symbol for data codewords that are given one by one. bwip-js adds the length, what fills it up, and the error correction. */
const symbolOf = (
  codewords: readonly number[],
  level = 2,
  columns = 6
): Written =>
  writtenIn(
    encodeWithBwip(
      codewords.map((one) => `^${String(one).padStart(3, `0`)}`).join(``),
      { raw: true, eclevel: level, fixedeclevel: true, columns }
    )
  );

const never = (): boolean => false;

/** Two codes of text as the codeword that holds them. */
const pair = (first: number, second: number): number => first * 30 + second;

/** A number as codewords, the way digits and sixes of bytes are written. */
const inBase900 = (value: number): number[] => {
  const digits: number[] = [];
  for (let rest = value; rest > 0; rest = Math.trunc(rest / 900)) {
    digits.unshift(rest % 900);
  }
  return digits;
};

/** A number as its digits are written, with a 1 in front. */
const numberOf = (value: number): number[] => inBase900(Number(`1${value}`));

/** What data codewords say. */
const payloadOf = (
  ...codewords: readonly number[]
): ReturnType<typeof decodePdf417> => {
  const { codewords: all, level } = symbolOf(codewords);
  return decodePdf417(all, level);
};

/** So many codewords that are sound: the length, text in capitals, and as many check codewords as asked for, which need not be a number that a level has. */
const soundOf = (length: number, checks: number): number[] => {
  const dataLength = length - checks;
  return addChecks(
    Array.from({ length: dataLength }, (_, i) =>
      i === 0 ? dataLength : (i * 31) % 780
    ),
    checks,
    PDF417_FIELD
  );
};

/** Change so many codewords to something else, or leave them out. */
const damage = (
  codewords: readonly number[],
  count: number,
  random: () => number,
  isGap = false
): number[] => {
  const damaged = [...codewords];
  const places = new Set<number>();
  while (places.size < count) places.add(below(random, damaged.length));
  for (const at of places) {
    damaged[at] = isGap ? -1 : (damaged[at] + 1 + below(random, 928)) % 929;
  }
  return damaged;
};

describe(`the patterns of codewords`, () => {
  it(`reads every value in every cluster as an encoder drew it, because the table is worked out from a few hundred characters and one wrong entry would be a wrong letter`, () => {
    // Every value there is, at three places in a row of ten so that each comes up in all three clusters.
    const seen = new Set<string>();
    for (const values of [
      Array.from({ length: 465 }, (_, i) => i),
      Array.from({ length: 464 }, (_, i) => i + 465)
    ]) {
      for (const before of [9, 19, 29]) {
        const stream = [
          ...Array.from({ length: before }, () => 900),
          ...values
        ];
        const { codewords, columns } = symbolOf(stream, 2, 10);
        expect(codewords.slice(1, stream.length + 1)).toStrictEqual(stream);
        for (const [i, value] of values.entries()) {
          const row = Math.trunc((i + before + 1) / columns);
          seen.add(`${value} ${row % 3}`);
        }
      }
    }
    expect(seen.size).toBe(3 * 929);
  });
});

const EVERYTHING = `Straße Nr. 5; ORDER 0123456789012345678901234567890123456789012345678901 "x" {y} [z] ~é`;
const TEXTS = [
  `A`,
  `HANDOKU 7`,
  `000001`,
  `0`.repeat(45),
  `M1COSTA/D  ABCDEF SEAPDXAS 1234 123Y012A0001 100`,
  `@\n\rANSI 636000090002DL00410278ZV03190008DLDAQT64235789\nDCSSAMPLE\nDDEN`,
  `ñ and ß are two bytes`,
  EVERYTHING
];

describe.each([
  [
    `bwip-js`,
    (text: string, level: number, columns: number) =>
      encodeWithBwip(text, { eclevel: level, fixedeclevel: true, columns })
  ],
  [
    `etiket`,
    (text: string, ecLevel: number, columns: number) =>
      encodeWithEtiket(text, { ecLevel, columns })
  ]
] as const)(`what %s writes`, (_, encode) => {
  it.each(LEVELS)(
    `is read at error correction level %i, however wide it is made`,
    (level) => {
      for (const text of TEXTS) {
        for (const columns of [level === 8 ? 8 : 4, 13, 30]) {
          const { codewords, level: written } = writtenIn(
            encode(text, level, columns)
          );
          expect(written).toBe(level);
          expect(decodePdf417(codewords, level)).toMatchObject({
            value: text,
            errorCorrectionLevel: level,
            symbologyIdentifier: `]L2`,
            textComplete: true
          });
        }
      }
    }
  );

  it(`is read after every character of text, and from any of its sets into any other`, () => {
    // WHY: which of the four sets a code is in depends on all the ones before it, so one wrong turn makes other text that looks as good.
    const sets = [
      `ABCXYZ `,
      `abcxyz `,
      `0123456789&\r\t,:#-.$/+%*=^ `,
      `;<>@[\\]_\`~!\n"|*()?{}'`
    ];
    const random = randoms(11);
    for (let round = 0; round < 40; round++) {
      let text = ``;
      while (text.length < 60) {
        const set = sets[below(random, sets.length)];
        const run = 1 + below(random, 5);
        for (let i = 0; i < run; i++) text += set[below(random, set.length)];
      }
      const { codewords } = writtenIn(encode(text, 2, 6));
      expect(decodePdf417(codewords, 2)?.value).toBe(text);
    }
  });

  it(`is read when it is digits, of which 44 share a number too long for a double`, () => {
    const random = randoms(12);
    for (let length = 13; length < 100; length += 3) {
      const text = Array.from({ length }, () => below(random, 10)).join(``);
      const { codewords } = writtenIn(encode(text, 2, 6));
      expect(decodePdf417(codewords, 2)?.value).toBe(text);
    }
  });
});

/** Modes and how many bytes each, which is what a stream is to be taken apart into. */
const runsOf = (
  payload: ReturnType<typeof payloadOf>
): readonly (readonly [Pdf417Mode, number])[] | undefined =>
  payload?.segments.map(({ mode, bytes }) => [mode, bytes.length]);

describe(`ways of packing`, () => {
  it(`starts with text in capitals, which nothing in the symbol says`, () => {
    // H is 7, I is 8, and the second pair goes to small letters.
    expect(payloadOf(pair(7, 8), pair(27, 0))?.value).toBe(`HIa`);
  });

  it(`shifts for one character and goes back, where a latch would stay`, () => {
    // Small letters, then a capital for one, then small ones again.
    expect(payloadOf(pair(27, 0), pair(27, 1), pair(2, 3))?.value).toBe(`aBcd`);
    // One of punctuation from each set that can ask for it.
    expect(payloadOf(pair(29, 10), pair(0, 1))?.value).toBe(`!AB`);
    expect(payloadOf(pair(28, 1), pair(29, 10), pair(2, 3))?.value).toBe(
      `1!23`
    );
    // And from there for good, and back to capitals.
    expect(payloadOf(pair(28, 25), pair(10, 10), pair(29, 0))?.value).toBe(
      `!!A`
    );
  });

  it(`takes one byte in the middle of text and goes on in the same set`, () => {
    const payload = payloadOf(pair(27, 0), 913, 233, pair(1, 2));
    expect(payload?.value).toBe(`aébc`);
    expect(runsOf(payload)).toStrictEqual([
      [`text`, 1],
      [`byte`, 1],
      [`text`, 2]
    ]);
  });

  it(`forgets a shift that fills up a last codeword, instead of shifting what comes next`, () => {
    // A and then a shift to punctuation, as padding. The byte that follows is no part of it, and neither is the text after.
    expect(payloadOf(pair(0, 29), 913, 45, pair(1, 2))?.value).toBe(`A-BC`);
  });

  it(`goes on in the same set of characters after an ECI, which says nothing of sets`, () => {
    // The first goes to small letters. Read as capitals, the rest would be other text that looks as good.
    expect(payloadOf(pair(27, 0), 927, 9, pair(1, 2))?.value).toBe(`abc`);
  });

  it(`starts text again in capitals after another mode`, () => {
    expect(payloadOf(pair(27, 0), 902, 15, 900, pair(1, 2))?.value).toBe(
      `a5BC`
    );
  });

  it(`takes the last five of bytes for one each after 901 and for six after 924, which is all that tells five bytes from six`, () => {
    const five = [104, 101, 108, 108, 111];
    expect(payloadOf(901, ...five)?.value).toBe(`hello`);
    const six = inBase900(
      [104, 97, 110, 100, 111, 107].reduce((n, byte) => n * 256 + byte, 0)
    );
    expect(payloadOf(924, ...six)?.value).toBe(`handok`);
    expect(payloadOf(901, ...six, 117)?.value).toBe(`handoku`);
  });

  it(`keeps zeros at the front of a number`, () => {
    // 1000005, whose first digit only holds the place of the others.
    expect(payloadOf(902, 1, 211, 105)?.value).toBe(`000005`);
  });
});

describe(`character sets`, () => {
  it.each([
    [`by its number`, [927, 7], 7, `я`],
    [`by a pair, for numbers over 899`, [926, 0, 100], 1000, undefined],
    [`of the user's own`, [925, 5], 810_905, undefined]
  ] as const)(`are told %s`, (_, declared, eci, text) => {
    const payload = payloadOf(...declared, 901, 0xef);
    expect(payload?.segments).toMatchObject([{ mode: `byte`, eci }]);
    expect([...(payload?.bytes ?? [])]).toStrictEqual([0xef]);
    expect(payload?.value).toBe(text ?? `\uFFFD`);
    expect(payload?.textComplete).toBe(text !== undefined);
  });

  it(`apply from the middle of a run of bytes, without upsetting which of them go by sixes`, () => {
    // Five bytes, which with the number of the character set would be six.
    const payload = payloadOf(901, 104, 101, 108, 108, 927, 9, 0xe1);
    expect(payload?.value).toBe(`hellα`);
  });

  it(`apply across a change of mode, because one can fall inside a character`, () => {
    // In Shift JIS the second byte of ア is that of the letter A, which is shorter written as text.
    const payload = payloadOf(927, 20, 913, 0x83, pair(0, 29));
    expect(payload?.value).toBe(`ア`);
    expect(runsOf(payload)).toStrictEqual([
      [`byte`, 1],
      [`text`, 1]
    ]);
  });

  it(`are guessed where none is declared, as UTF-8 if it can be that and as Latin-1 if not`, () => {
    expect(payloadOf(901, 0xc3, 0xa9)?.value).toBe(`é`);
    expect(payloadOf(901, 0xe9)?.value).toBe(`é`);
  });
});

/** "00000" with a 1 in front, in base 900, and the same for the second part. */
const FIRST_PLACE = [111, 100];
const SECOND_PLACE = [111, 101];

describe(`a message in parts`, () => {
  it(`says which part a symbol is and which message it belongs to, and does not take that for text`, () => {
    expect(payloadOf(pair(7, 8), 928, ...FIRST_PLACE, 17, 53)).toMatchObject({
      value: `HI`,
      structuredAppend: { index: 0, id: `017053`, isLast: false }
    });
  });

  it(`knows how many parts there are from the last one, which is marked`, () => {
    const place = payloadOf(pair(7, 8), 928, ...SECOND_PLACE, 17, 53, 922);
    expect(place?.structuredAppend).toStrictEqual({
      index: 1,
      id: `017053`,
      isLast: true,
      total: 2
    });
  });

  it(`reads what else may be said of it`, () => {
    const place = payloadOf(
      pair(7, 8),
      928,
      ...FIRST_PLACE,
      17,
      923,
      0,
      pair(7, 8),
      923,
      1,
      ...numberOf(3),
      923,
      2,
      ...numberOf(1_700_000_000),
      923,
      3,
      pair(0, 1),
      923,
      4,
      pair(2, 3),
      923,
      5,
      ...numberOf(4096),
      923,
      6,
      ...numberOf(65_000)
    );
    expect(place?.structuredAppend).toStrictEqual({
      index: 0,
      id: `017`,
      isLast: false,
      total: 3,
      fileName: `HI`,
      timestamp: 1_700_000_000,
      sender: `AB`,
      addressee: `CD`,
      fileSize: 4096,
      checksum: 65_000
    });
  });

  it(`takes a name that is written as text, as some encoders do, for the name and not for text of the message`, () => {
    expect(
      payloadOf(pair(7, 8), 928, ...FIRST_PLACE, 900, pair(0, 1), pair(2, 3))
    ).toMatchObject({
      value: `HI`,
      structuredAppend: { index: 0, id: `ABCD`, isLast: false }
    });
  });

  it(`is a symbol like any other even when its part of the message is empty`, () => {
    expect(payloadOf(928, ...FIRST_PLACE, 17)).toMatchObject({
      value: ``,
      structuredAppend: { index: 0 }
    });
  });
});

describe(`what no encoder would write`, () => {
  it.each<[string, readonly number[]]>([
    [`nothing at all`, [900]],
    [`a codeword kept for later use`, [pair(7, 8), 903]],
    [`settings for a scanner`, [921, pair(7, 8)]],
    [`the part of a symbol that goes with a linear one`, [920, pair(7, 8)]],
    [`a byte over 255`, [901, 256]],
    [`a byte over 255 on its own`, [913, 256]],
    [`six bytes over what six can hold`, [924, 899, 899, 899, 899, 899]],
    [`sixes of bytes with some left over`, [924, 1, 2, 3, 4, 5, 6]],
    [
      `five codewords for six bytes with an ECI among them, which would make other bytes of what is left`,
      [901, 189, 97, 372, 927, 9, 55, 23, 117]
    ],
    [`a byte on its own among bytes`, [901, 104, 913, 105]],
    [`digits without the 1 in front`, [902, 300, 5]],
    [`an ECI without its number`, [pair(7, 8), 927, 900]],
    [`a code that means nothing after a shift`, [pair(27, 0), pair(27, 28)]],
    [`a part of a message that is not numbered`, [928, 17]],
    [`a part of a message whose number has four digits`, [928, 11, 100, 17]],
    [`a part of a message that has no name`, [928, 111, 100, 922]],
    [`a field there is none of`, [928, 111, 100, 17, 923, 9, 5]],
    [`text after the end of the last part`, [928, 111, 100, 17, 922, 5]],
    [
      `bytes after the name of a message, where its end belongs`,
      [928, 111, 100, 17, 924]
    ]
  ])(
    `returns null for %s, because error correction vouched for the codewords and so there is no such message`,
    (_, codewords) => {
      expect(payloadOf(...codewords)).toBeNull();
    }
  );
});

describe(`error correction`, () => {
  const TEXT = `ERROR CORRECTION 12345`;
  const symbols = LEVELS.map((level) =>
    writtenIn(encodeWithEtiket(TEXT, { ecLevel: level, columns: 12 }))
  );

  it.each([1, 2, 3, 4, 5, 6, 7, 8])(
    `at level %i repairs all it can and still have two check codewords left to vouch for the result`,
    (level) => {
      const random = randoms(level);
      const { codewords } = symbols[level];
      const spare = 2 ** (level + 1) - 2;
      for (const errors of [0, 1, spare / 2]) {
        const spoilt = damage(codewords, errors, random);
        expect(decodePdf417(spoilt, level)?.value).toBe(TEXT);
      }
      const gaps = Math.min(spare, codewords.length);
      const torn = damage(codewords, gaps, random, true);
      expect(decodePdf417(torn, level)?.value).toBe(TEXT);
    }
  );

  it.each([1, 2, 5])(
    `at level %i refuses a symbol with so many gaps that one check codeword is left, because that lets one wrong text in 929 pass`,
    (level) => {
      const random = randoms(level);
      const { codewords } = symbols[level];
      const torn = damage(codewords, 2 ** (level + 1) - 1, random, true);
      expect(decodePdf417(torn, level)).toBeNull();
    }
  );

  it(`refuses two errors at level 1, though its four check codewords could repair them, because then nothing says that it was repaired right`, () => {
    const { codewords } = symbols[1];
    const random = randoms(3);
    for (let i = 0; i < 20; i++) {
      expect(decodePdf417(damage(codewords, 2, random), 1)).toBeNull();
    }
  });

  it.each([
    [2, 3, 2, 2, 3],
    [3, 9, 3, 10, 3]
  ])(
    `at level %i reads 40 codewords with %i missing and %i wrong, and refuses them with %i and %i, though those can be repaired too`,
    (level, gaps, errors, moreGaps, moreErrors) => {
      // WHY: the more places a repair chose from, the likelier it is that some repair fits whatever was read. Random codewords pass once in 260,000 with 18 bits, and here it is 16.5 and 17.6.
      const checks = 2 ** (level + 1);
      const codewords = soundOf(40, checks);
      const spoil = (missing: number, wrong: number): number[] =>
        codewords.map((codeword, i) => {
          if (i > 0 && i <= missing) return -1;
          return i > missing && i <= missing + wrong
            ? (codeword + 7 * i) % 929
            : codeword;
        });
      expect(decodePdf417(spoil(gaps, errors), level)).not.toBeNull();
      expect(moreGaps + 2 * moreErrors).toBeLessThanOrEqual(checks);
      expect(decodePdf417(spoil(moreGaps, moreErrors), level)).toBeNull();
    }
  );

  it.each([929, 1e6, 3.7, Number.NaN])(
    `takes %d for a codeword that was not read, because as a wrong one it would use up two check codewords, or come out as another`,
    (codeword) => {
      const codewords = soundOf(40, 8);
      const text = decodePdf417(codewords, 2)?.value;
      expect(text).toBeDefined();
      const spoilt = codewords.map((one, i) =>
        i > 0 && i <= 6 ? codeword : one
      );
      expect(decodePdf417(spoilt, 2)?.value).toBe(text);
      expect(decodePdf417(codewords.fill(codeword), 2)).toBeNull();
    }
  );

  it(`reads level 0 only if nothing is wrong with it, because its two check codewords can repair or vouch and not both`, () => {
    const { codewords } = symbols[0];
    expect(decodePdf417(codewords, 0)?.value).toBe(TEXT);
    const random = randoms(1);
    for (let i = 0; i < 20; i++) {
      expect(decodePdf417(damage(codewords, 1, random), 0)).toBeNull();
      expect(decodePdf417(damage(codewords, 1, random, true), 0)).toBeNull();
    }
  });

  it(`gives no other text for a symbol damaged past repair`, () => {
    const random = randoms(2);
    for (const level of [0, 1, 2]) {
      for (let i = 0; i < 2000; i++) {
        const count = 2 ** level + 1 + below(random, 6);
        const spoilt = damage(symbols[level].codewords, count, random);
        expect(decodePdf417(spoilt, level)).toBeNull();
      }
    }
  });
});

describe(`what a symbol says of itself`, () => {
  const TEXT = `SAID TWICE 1234567`;

  it.each(LEVELS.slice(1))(
    `refuses level %i taken for the one below, whose checks all come out right`,
    (level) => {
      // WHY: what satisfies all check codewords satisfies the first few too, and the others would be read as text. Only the length at the front says that they are not.
      const { codewords } = writtenIn(
        encodeWithBwip(TEXT, {
          eclevel: level,
          fixedeclevel: true,
          columns: 20
        })
      );
      expect(decodePdf417(codewords, level)?.value).toBe(TEXT);
      expect(decodePdf417(codewords, level - 1)).toBeNull();
      if (level < 8) expect(decodePdf417(codewords, level + 1)).toBeNull();
    }
  );

  it(`refuses a symbol taken for one with a row or a column more or less`, () => {
    const { codewords, rows, columns } = writtenIn(
      encodeWithBwip(TEXT, { eclevel: 3, columns: 5 })
    );
    const as = (height: number, width: number): number[] =>
      Array.from({ length: height * width }, (_, i) => {
        const x = i % width;
        const y = Math.trunc(i / width);
        return x < columns && y < rows ? codewords[y * columns + x] : -1;
      });
    expect(decodePdf417(as(rows, columns), 3)?.value).toBe(TEXT);
    for (const [height, width] of [
      [rows - 1, columns],
      [rows + 1, columns],
      [rows, columns - 1],
      [rows, columns + 1]
    ]) {
      expect(decodePdf417(as(height, width), 3)).toBeNull();
    }
  });

  it.each([
    [`a level there is none of`, 9, soundOf(1100, 1024)],
    [`a level that is not whole`, Math.log2(3) - 1, soundOf(40, 3)],
    [`more codewords than error correction has places for`, 2, soundOf(929, 8)],
    [`nothing but check codewords`, 2, Array.from({ length: 8 }, () => 0)]
  ])(
    `returns null for %s, though the codewords fit together`,
    (_, level, codewords) => {
      const checks = 2 ** (level + 1);
      expect(codewords.length).toBeGreaterThanOrEqual(checks);
      expect(codewords[0]).toBe(codewords.length - checks);
      expect(decodePdf417(codewords, level)).toBeNull();
    }
  );

  it(`returns null for a level below 0, and for no codewords`, () => {
    expect(decodePdf417(soundOf(40, 1), -1)).toBeNull();
    expect(decodePdf417([], 0)).toBeNull();
  });

  it(`reads as many codewords as error correction does have places for`, () => {
    expect(decodePdf417(soundOf(928, 8), 2)).not.toBeNull();
  });
});

describe(`codewords that were read more than once`, () => {
  const { codewords, level } = writtenIn(
    encodeWithBwip(`READ OFTEN`, { eclevel: 3, columns: 6 })
  );
  it(`go by what was read most surely in all, and not last or most often`, () => {
    const votes = new Votes(1);
    votes.add(0, 5, 0.9);
    votes.add(0, 6, 0.3);
    votes.add(0, 6, 0.3);
    expect(votes.best(0)[0]).toBe(5);
    votes.add(0, 6, 0.4);
    expect(votes.best(0)[0]).toBe(6);
  });

  it(`leave out what is least sure, because a gap takes half of what an error does to repair`, () => {
    const random = randoms(5);
    const votes = new Votes(codewords.length);
    // As many as can be left out of 16 check codewords, two of which have to be over. Eight errors are already too many.
    const spoilt = damage(codewords, 14, random);
    for (const [i, value] of spoilt.entries()) {
      votes.add(i, value, value === codewords[i] ? 1 : 0.2);
    }
    expect(decodePdf417(spoilt, level)).toBeNull();
    const read = decodeVotes(votes, codewords.length, level, never);
    expect(read?.value).toBe(`READ OFTEN`);
  });

  it(`are the less sure the more there is to be said for another value, however surely both were read`, () => {
    // WHY: where two rows run into each other, both are read well. The one that has a little more to it is a guess all the same.
    const votes = new Votes(codewords.length);
    const spoilt = damage(codewords, 12, randoms(9));
    for (const [i, value] of spoilt.entries()) {
      const isRight = value === codewords[i];
      votes.add(i, value, isRight ? 0.5 : 2);
      if (!isRight) votes.add(i, codewords[i], 1.9);
    }
    const read = decodeVotes(votes, codewords.length, level, never);
    expect(read?.value).toBe(`READ OFTEN`);
  });

  it(`are given up on when time is up, because every try is a whole error correction`, () => {
    const votes = new Votes(codewords.length);
    for (const [i, value] of codewords.entries()) votes.add(i, value, 1);
    expect(decodeVotes(votes, codewords.length, level, () => true)).toBeNull();
  });
});
