import { describe, expect, it } from "vite-plus/test";
import { decodeMicroPdf417 } from "../micropdf417/index.js";
import { decodeSized } from "../micropdf417/decode-codewords.js";
import {
  ADDRESS_PATTERNS,
  SIZES,
  addressIn,
  sizeOf,
  type Size
} from "../micropdf417/sizes.js";
import { randoms } from "./helpers/linear.js";
import {
  encodeWithBwip,
  encodeWithEtiket,
  sizeIn,
  symbolOf,
  withChecks,
  wordsIn
} from "./helpers/micro-pdf417.js";

/**
 * Verified by round trip against two encoders that share no code, bwip-js and etiket.
 *
 * One would not do: an encoder and a decoder that misread the standard in the same way agree with each other perfectly.
 */

const never = (): boolean => false;
const nameOf = ({ rows, columns }: Size): string => `${rows}x${columns}`;
const NAMED = SIZES.map((size) => [nameOf(size), size] as const);
const sizeNamed = (name: string): Size => {
  const found = SIZES.find((size) => nameOf(size) === name);
  if (found === undefined) throw new Error(`There is no ${name}`);
  return found;
};

const TEXT_MODE = 900;
const BYTES = 901;
const DIGITS = 902;
/** `AB`, as text. */
const AB = 1;

/** What a symbol says whose data codewords are these, filled up the way encoders do it. */
const payloadOf = (
  ...data: readonly number[]
): ReturnType<typeof decodeMicroPdf417> => {
  const { rows, columns, checks } = sizeNamed(`26x3`);
  const filled = [...data];
  while (filled.length < rows * columns - checks) filled.push(TEXT_MODE);
  return decodeMicroPdf417(withChecks(filled, checks), columns);
};

/** Full symbols of a size, each with other letters. */
const lettersFor = (
  { rows, columns, checks }: Size,
  random: () => number
): number[] => {
  const count = rows * columns - checks - 1;
  const words = Array.from(
    { length: count },
    () => 30 * Math.floor(26 * random()) + Math.floor(26 * random())
  );
  return withChecks([TEXT_MODE, ...words], checks);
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
  while (places.size < count) {
    places.add(Math.floor(random() * damaged.length));
  }
  for (const at of places) {
    damaged[at] = isGap
      ? -1
      : (damaged[at] + 1 + Math.floor(random() * 928)) % 929;
  }
  return damaged;
};

/** So many codewords that nobody has read. */
const gaps = (count: number): number[] =>
  Array.from({ length: count }, () => -1);

/** Where a pattern changes from dark to light or back. */
const edgesOf = (modules: readonly number[]): number[] =>
  modules.flatMap((module, i) =>
    i > 0 && module !== modules[i - 1] ? [i] : []
  );

describe(`the sizes of a MicroPDF417 symbol`, () => {
  it.each(NAMED)(
    `reads %s as an encoder drew it, down to the last module of its address patterns`,
    (name, size) => {
      const matrix = encodeWithBwip(`HI`, { version: name });
      const words = wordsIn(matrix);
      expect(decodeMicroPdf417(words, size.columns)?.value).toBe(`HI`);
      // The helper draws from the tables of the decoder, so this holds the two against each other.
      expect(symbolOf(words, size)).toStrictEqual(matrix);
    }
  );

  it(`reads as many codewords as each size has and no other number, because the number of check codewords follows from it alone`, () => {
    for (let columns = 0; columns <= 5; columns++) {
      const known = SIZES.filter((size) => size.columns === columns).map(
        ({ rows }) => rows * columns
      );
      for (let count = 0; count <= 200; count++) {
        const size = sizeOf(count, columns);
        expect(size !== undefined).toBe(known.includes(count));
      }
    }
    const { columns, checks } = sizeNamed(`14x2`);
    const words = lettersFor(sizeNamed(`14x2`), randoms(1));
    expect(checks).toBe(9);
    expect(decodeMicroPdf417(words, columns)).not.toBeNull();
    expect(decodeMicroPdf417(words.slice(0, -1), columns)).toBeNull();
    // There is a size of one column with as many codewords, but none of three.
    expect(decodeMicroPdf417(words, 3)).toBeNull();
  });

  it(`has no size whose rows are all among those of another by their address patterns, because the codewords of a small symbol with nothing after them are sound in a large one with as many to check them, and make other text`, () => {
    const roles = [`left`, `middle`, `right`] as const;
    /** Which row of one size the first row of another has the patterns of, if all three say the same. */
    const rowIn = (one: Size, other: Size): number | null => {
      const rows = roles.map(
        (role) => (other.first[role] - one.first[role] + 52) % 52
      );
      return new Set(rows).size === 1 ? rows[0] : null;
    };
    let shared = 0;
    for (const size of SIZES) {
      const words = lettersFor(size, randoms(size.rows));
      for (const other of SIZES) {
        if (other === size || other.columns !== size.columns) continue;
        const from = rowIn(other, size);
        if (from === null) continue;
        shared++;
        expect(from + size.rows).toBeGreaterThan(other.rows);
        // What a grid of the wrong size would read, with the rows where the patterns say they are.
        const seen = Array.from(
          { length: other.rows * other.columns },
          (_, i) => words[i - from * size.columns] ?? -1
        );
        expect(decodeMicroPdf417(seen, other.columns)).toBeNull();
      }
    }
    expect(shared).toBeGreaterThan(20);
    // This is what would happen.
    const [small, large] = [sizeNamed(`11x1`), sizeNamed(`14x1`)];
    expect(small.checks).toBe(large.checks);
    const words = lettersFor(small, randoms(1));
    const longer = [...words, -1, -1, -1];
    expect(decodeSized(longer, large, never, 0)?.value).not.toBe(
      decodeMicroPdf417(words, 1)?.value
    );
  });

  it(`has address patterns of which neighbours differ by one edge that moves one module, because a line that runs from one row into the next must see one of the two`, () => {
    for (const table of Object.values(ADDRESS_PATTERNS)) {
      for (const [i, modules] of table.entries()) {
        const edges = edgesOf(modules);
        const next = edgesOf(table[(i + 1) % table.length]);
        expect(edges).toHaveLength(5);
        const moved = edges.map((edge, at) => Math.abs(edge - next[at]));
        expect(moved.toSorted((a, b) => a - b)).toStrictEqual([0, 0, 0, 0, 1]);
      }
    }
  });

  it(`never have the patterns of another size of as many columns at both sides of a first row`, () => {
    for (const columns of [1, 2, 3, 4]) {
      const starts = SIZES.filter((size) => size.columns === columns).map(
        (size) =>
          ([`left`, `right`] as const)
            .map((role) => addressIn(size, role, 0).join(``))
            .join(` `)
      );
      expect(new Set(starts).size).toBe(starts.length);
    }
  });
});

describe(`the codewords of a small symbol that are handed over as those of a larger one`, () => {
  /** Sizes that a symbol can be filled up to without its repair running out of check codewords. */
  const pairs = SIZES.flatMap((size) =>
    SIZES.filter((other) => {
      const missing = other.columns * other.rows - size.columns * size.rows;
      return missing > 0 && missing <= other.checks - 2;
    }).map((other) => [size, other] as const)
  );

  /** Fill up a symbol of each pair in some way, and count how often a repair alone would have it say something. Nothing may come out of any. */
  const countMadeUp = (
    fill: (words: number[], missing: number, random: () => number) => number[]
  ): number => {
    let madeUp = 0;
    for (const [size, other] of pairs) {
      const random = randoms(size.rows * other.rows);
      const words = lettersFor(size, random);
      const missing = other.columns * other.rows - words.length;
      const filled = fill(words, missing, random);
      expect(filled).toHaveLength(other.columns * other.rows);
      if (decodeSized(filled, other, never, 0) !== null) madeUp++;
      expect(decodeMicroPdf417(filled, other.columns)).toBeNull();
    }
    return madeUp;
  };
  it(`are refused if the rest is said to be unread, because what checks the small one would come out as text behind its own`, () => {
    expect(
      countMadeUp((words, missing) => [...words, ...gaps(missing)])
    ).toBeGreaterThan(5);
  });

  it(`are refused if a wrong codeword stands among the unread ones, because a repair takes that for damage`, () => {
    expect(
      countMadeUp((words, missing, random) => {
        const rest = gaps(missing);
        rest[Math.floor(random() * missing)] = 1 + Math.floor(random() * 928);
        return [...words, ...rest];
      })
    ).toBeGreaterThan(5);
  });

  it(`are refused if they are damaged themselves, because they are still whole after a repair`, () => {
    expect(
      countMadeUp((words, missing, random) => [
        ...damage(words, 1, random),
        ...gaps(missing)
      ])
    ).toBeGreaterThan(3);
  });

  it(`are read if the rest was read as zeros, because a larger symbol can end in them`, () => {
    const [small, large] = [sizeNamed(`11x1`), sizeNamed(`14x1`)];
    const words = [...lettersFor(small, randoms(1)), 0, 0, 0];
    expect(words).toStrictEqual(
      withChecks(words.slice(0, 14 - large.checks), large.checks)
    );
    expect(decodeMicroPdf417(words, 1)).not.toBeNull();
  });

  it(`are refused where the larger size has one more to check them, because once in 929 times that is satisfied as well`, () => {
    const [small, large] = [sizeNamed(`17x2`), sizeNamed(`20x2`)];
    expect(large.checks).toBe(small.checks + 1);
    const count = 2 * small.rows - large.checks;
    // Made to satisfy one more than the small one has.
    const words = withChecks(
      [TEXT_MODE, ...Array.from({ length: count - 1 }, () => AB)],
      large.checks
    );
    expect(decodeMicroPdf417(words, 2)).not.toBeNull();
    const filled = [...words, ...gaps(6)];
    expect(decodeSized(filled, large, never, 0)).not.toBeNull();
    expect(decodeMicroPdf417(filled, 2)).toBeNull();
  });

  it(`leave a symbol alone whose own last rows are unread, because its zeros are not what fills them`, () => {
    for (const size of SIZES) {
      const words = lettersFor(size, randoms(size.columns));
      const whole = decodeMicroPdf417(words, size.columns);
      expect(whole).not.toBeNull();
      const missing = size.checks - 2;
      const cut = [...words.slice(0, -missing), ...gaps(missing)];
      expect(decodeMicroPdf417(cut, size.columns)).toStrictEqual(whole);
    }
  });
});

describe(`codewords that are handed over with the number of columns of another size`, () => {
  /** Sizes with as many codewords in other columns. */
  const pairs = SIZES.flatMap((size) =>
    SIZES.filter(
      (other) =>
        other.columns !== size.columns &&
        other.columns * other.rows === size.columns * size.rows
    ).map((other) => [size, other] as const)
  );

  it(`never come out as other text if the right size has more check codewords, because what those check would be read as data`, () => {
    let refused = 0;
    for (const [size, other] of pairs) {
      if (size.checks <= other.checks) continue;
      const random = randoms(size.rows);
      for (let i = 0; i < 20; i++) {
        const words = lettersFor(size, random);
        const worn = damage(words, 2, random);
        expect(decodeMicroPdf417(words, other.columns)).toBeNull();
        expect(decodeMicroPdf417(worn, other.columns)).toBeNull();
        // This is what they would say. The sizes that are known from address patterns are not asked twice.
        if (decodeSized(words, other, never, 0) !== null) refused++;
      }
    }
    expect(refused).toBeGreaterThan(80);
  });

  it(`say the same if both sizes have as many to check them`, () => {
    const [small, large] = [sizeNamed(`8x2`), sizeNamed(`4x4`)];
    const words = lettersFor(small, randoms(1));
    expect(decodeMicroPdf417(words, large.columns)).toStrictEqual(
      decodeMicroPdf417(words, small.columns)
    );
  });

  it(`are refused with their own columns only where another size has a single check codeword more, once in 929 times`, () => {
    let read = 0;
    for (const size of new Set(pairs.flat())) {
      const random = randoms(size.columns);
      for (let i = 0; i < 100; i++) {
        const words = lettersFor(size, random);
        if (decodeMicroPdf417(words, size.columns) !== null) read++;
      }
    }
    expect(read).toBeGreaterThanOrEqual(100 * new Set(pairs.flat()).size - 1);
  });
});

describe(`what a MicroPDF417 symbol says`, () => {
  const TEXTS = [
    `A`,
    `Hello, World 1234567890123`,
    `lower UPPER 12;34 "x" {y}`,
    `0012345678901234567890123456789012345678901234567890123456789`,
    `Straße é £`
  ];

  it.each(TEXTS)(`is the same as both encoders were given: %s`, (text) => {
    for (const matrix of [encodeWithBwip(text), encodeWithEtiket(text)]) {
      const { columns } = sizeIn(matrix);
      expect(decodeMicroPdf417(wordsIn(matrix), columns)).toMatchObject({
        value: text,
        textComplete: true,
        isLinked: false,
        symbologyIdentifier: `]L2`
      });
    }
  });

  it(`is refused where the data does not say how it is packed, because encoders and readers do not agree on what it starts as`, () => {
    expect(payloadOf(AB, AB)).toBeNull();
    expect(payloadOf(TEXT_MODE, AB, AB)?.value).toBe(`ABAB`);
    expect(payloadOf(BYTES, 65, 66)?.value).toBe(`AB`);
  });

  it(`takes the character set that is declared, before a way of packing or after it`, () => {
    // 927 and then 7 is Cyrillic.
    expect(payloadOf(927, 7, BYTES, 0xb0, 0xb1)?.value).toBe(`АБ`);
    expect(payloadOf(BYTES, 927, 7, 0xb0, 0xb1)?.value).toBe(`АБ`);
  });

  it(`says which part of a message it is, which PDF417 has the same codewords for`, () => {
    expect(payloadOf(TEXT_MODE, AB, 928, 111, 100, 17, 53, 922)).toMatchObject({
      value: `AB`,
      structuredAppend: { index: 0, isLast: true }
    });
  });

  // The digits 1 and 2 with a 1 in front of them, which is how numbers are written.
  const TWELVE = 112;
  it.each([
    [903, [AB], `AB`, `]L3`, { position: 1 }, false],
    [904, [TWELVE], `12`, `]L3`, { position: 1 }, false],
    [906, [AB], `AB`, `]L3`, { position: 1 }, true],
    [907, [TWELVE], `12`, `]L3`, { position: 1 }, true],
    [908, [AB], `AB`, `]L4`, { position: 2, applicationIndicator: `A` }, false],
    [
      909,
      [TWELVE],
      `12`,
      `]L4`,
      { position: 2, applicationIndicator: `12` },
      false
    ],
    [910, [AB], `AB`, `]L5`, undefined, false],
    [911, [TWELVE], `12`, `]L5`, undefined, false]
  ] as const)(
    `stands in for a linear barcode if it starts with %i, and says for which kind, because a scanner has to announce it as that`,
    (first, data, value, symbologyIdentifier, fnc1, isLinked) => {
      const payload = payloadOf(first, ...data);
      expect(payload).toMatchObject({ value, symbologyIdentifier, isLinked });
      expect(payload?.fnc1).toStrictEqual(fnc1);
    }
  );

  it(`is refused if FNC1 is to be in the second position and neither a letter nor two digits come before it`, () => {
    expect(payloadOf(909, 11)).toBeNull();
    // A semicolon, which is in the set for punctuation.
    expect(payloadOf(908, 28 * 30 + 25, 0)).toBeNull();
  });

  it(`has the header and the end put back that 916 and 917 stand for, because software looks for them`, () => {
    const five = payloadOf(916, TWELVE);
    expect(five?.value).toBe(`[)>\u001E05\u001D12\u001E\u0004`);
    expect(new TextDecoder().decode(five?.bytes)).toBe(five?.value);
    // They are in the text and in the bytes, and in no segment, because the symbol does not hold them.
    expect(five?.segments).toMatchObject([
      { mode: `numeric`, bytes: Uint8Array.of(49, 50) }
    ]);
    // Codes for digits, because it starts in the set that has them.
    const six = payloadOf(917, 1 * 30 + 2, 903, 3 * 30 + 4);
    expect(six?.value).toBe(`[)>\u001E06\u001D12\u001D34\u001E\u0004`);
    expect(six?.symbologyIdentifier).toBe(`]L2`);
  });

  it(`takes 903 to 905 for separators in format 06 only until another codeword says how it is packed, because the one reader that knows them refuses them after that`, () => {
    const [text, byte] = [1 * 30 + 2, 65];
    expect(payloadOf(917, text, 913, byte, 905, text)?.value).toBe(
      `[)>\u001E06\u001D12A\u001D12\u001E\u0004`
    );
    for (const separator of [903, 904, 905]) {
      expect(payloadOf(917, separator, text)).not.toBeNull();
      for (const latch of [TEXT_MODE, BYTES, DIGITS]) {
        expect(payloadOf(917, text, latch, TWELVE, separator)).toBeNull();
      }
      // Going back to text does not make them separators again.
      expect(
        payloadOf(917, text, DIGITS, TWELVE, TEXT_MODE, text, separator, text)
      ).toBeNull();
    }
  });

  it(`is refused as a part of a longer message if it has a header and an end to put back, because nobody says which parts have them`, () => {
    const part = [928, 111, 100, 17, 53, 922];
    for (const first of [916, 917]) {
      expect(payloadOf(first, TWELVE)).not.toBeNull();
      expect(payloadOf(first, TWELVE, ...part)).toBeNull();
      expect(payloadOf(first, ...part)).toBeNull();
    }
  });

  it.each([905, 912, 914, 915, 918, 920, 921])(
    `is refused if it starts with %i, whose data is packed in a way that would come out as other text`,
    (first) => {
      expect(payloadOf(first, AB, AB)).toBeNull();
      expect(payloadOf(first, TEXT_MODE, AB)).toBeNull();
      expect(payloadOf(first, DIGITS, TWELVE)).toBeNull();
    }
  );

  it(`leaves GS1 separators alone outside of format 06, where 903 in the middle means nothing`, () => {
    expect(payloadOf(TEXT_MODE, AB, 903, AB)).toBeNull();
  });
});

describe(`error correction in a MicroPDF417 symbol`, () => {
  it.each(NAMED)(
    `repairs half as many wrong codewords in %s as it has to check them, and all but two of them if they are only missing`,
    (_, size) => {
      const random = randoms(size.rows * size.columns);
      const { columns, checks } = size;
      const words = lettersFor(size, random);
      const text = decodeMicroPdf417(words, columns)?.value;
      expect(text).toBeDefined();
      const wrong = damage(words, checks >> 1, random);
      expect(decodeMicroPdf417(wrong, columns)?.value).toBe(text);
      const torn = damage(words, checks - 2, random, true);
      expect(decodeMicroPdf417(torn, columns)?.value).toBe(text);
      // One more, and random codewords would pass once in 929 tries.
      const more = damage(words, checks - 1, random, true);
      expect(decodeMicroPdf417(more, columns)).toBeNull();
    }
  );

  it(`has to leave over what a guess costs on top of that, in every size, and none is so small that a guess cannot be read`, () => {
    for (const size of SIZES) {
      const random = randoms(size.rows);
      const words = lettersFor(size, random);
      const readWith = (lost: number, cost: number): boolean =>
        decodeSized(damage(words, lost, random, true), size, never, cost) !==
        null;
      const { checks } = size;
      expect(readWith(checks - 2, 0)).toBe(true);
      expect(readWith(checks - 2, 6)).toBe(false);
      expect(readWith(checks - 3, 6)).toBe(true);
      expect(readWith(checks - 3, 12)).toBe(false);
    }
  });

  it(`counts what it has corrected against the text as well as what was missing, because with five gaps in the smallest size there is one correction for which nearly any codewords come out as text`, () => {
    // Were it not counted, one in 200 such sets of random codewords would come out as text, and this one as \`EVRPKA\`.
    const words = [900, 141, -1, 91, -1, 523, -1, 605, -1, -1, 101];
    expect(decodeMicroPdf417(words, 1)).toBeNull();
    // With the same gaps and nothing to correct, that is what it says.
    words[3] = 300;
    expect(decodeMicroPdf417(words, 1)?.value).toBe(`EVRPKA`);
  });

  it(`gives no text for random codewords, nor other text for what is damaged past repair`, () => {
    const random = randoms(9);
    for (let i = 0; i < 6000; i++) {
      const size = SIZES[i % SIZES.length];
      const { rows, columns, checks } = size;
      const noise = Array.from({ length: rows * columns }, () =>
        Math.floor(929 * random())
      );
      expect(decodeMicroPdf417(noise, columns)).toBeNull();
      const words = lettersFor(size, random);
      const spoilt = damage(words, (checks >> 1) + 1, random);
      expect(decodeMicroPdf417(spoilt, columns)).toBeNull();
    }
  });

  it(`cannot make one text of two symbols that lie over each other, because all codewords of a symbol check each other`, () => {
    const random = randoms(12);
    for (const size of SIZES) {
      const { rows, columns } = size;
      const [one, other] = [lettersFor(size, random), lettersFor(size, random)];
      const texts = [one, other].map(
        (words) => decodeMicroPdf417(words, columns)?.value
      );
      for (let from = 1; from < rows; from++) {
        const mixed = [
          ...one.slice(0, from * columns),
          ...other.slice(from * columns)
        ];
        const value = decodeMicroPdf417(mixed, columns)?.value;
        expect([...texts, undefined]).toContain(value);
      }
    }
  });

  it.each([929, 1e6, 3.7, Number.NaN])(
    `takes %d for a codeword that was not read, because as a wrong one it would use up two check codewords`,
    (codeword) => {
      const size = sizeNamed(`14x2`);
      const words = lettersFor(size, randoms(3));
      const spoilt = words.map((one, i) =>
        i < size.checks - 2 ? codeword : one
      );
      expect(decodeMicroPdf417(spoilt, 2)).toStrictEqual(
        decodeMicroPdf417(words, 2)
      );
    }
  );

  it(`stops when it is told that time is up`, () => {
    const size = sizeNamed(`44x4`);
    const random = randoms(2);
    const spoilt = damage(lettersFor(size, random), 20, random);
    expect(decodeMicroPdf417(spoilt, 4)).not.toBeNull();
    expect(decodeMicroPdf417(spoilt, 4, () => true)).toBeNull();
  });
});
