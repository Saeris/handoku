import { describe, expect, it } from "vite-plus/test";
import { decodeData, decodeRmqr } from "../rmqr/decode-matrix.js";
import {
  FIELD_MODULES,
  FORMATS,
  blocksOf,
  farFieldModules,
  planOf
} from "../rmqr/layout.js";
import type { BitMatrix } from "../types.js";
import { randoms } from "./helpers/linear.js";
import {
  EVERY,
  encodeWithBwip,
  encodeWithEtiket,
  firstBlockOf,
  flipAt,
  formatNamed,
  nameOf,
  scrambleData,
  withFormat
} from "./helpers/rmqr.js";

/**
 * Verified by round trip against two encoders that share no code.
 *
 * One would not do: an encoder and a decoder that misread the standard in the same way agree with each other perfectly.
 */

const below = (random: () => number, limit: number): number =>
  Math.floor(random() * limit);

const DIGITS = `0123456789`;
const ALPHABETS = [
  DIGITS,
  `${DIGITS}ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:`,
  `abcdefghijklmnopqrstuvwxyz,;!?()=`
] as const;
const MODES = [`numeric`, `alphanumeric`, `byte`] as const;

const textFrom = (
  alphabet: string,
  length: number,
  random: () => number
): string =>
  Array.from({ length }, () => alphabet[below(random, alphabet.length)]).join(
    ``
  );

/** The longest text of each kind that a symbol holds, by what both encoders accept: digits, letters and bytes. */
const CAPACITY: Readonly<Record<string, readonly [number, number, number]>> = {
  "R7x43-M": [12, 7, 5],
  "R7x43-H": [5, 3, 2],
  "R11x27-M": [14, 8, 6],
  "R17x139-M": [361, 219, 150],
  "R17x139-H": [178, 108, 74]
};

/** Digits that fit in anything. */
const SHORT = `40721`;

/** Every module of both format fields, by its place in the matrix. */
const fieldsOf = (
  { width: columns, height: rows }: BitMatrix,
  which: readonly (0 | 1)[] = [0, 1]
): number[] =>
  which.flatMap((field) =>
    (field === 0 ? FIELD_MODULES : farFieldModules({ rows, columns })).map(
      ([x, y]) => y * columns + x
    )
  );

const shuffled = <T>(values: readonly T[], random: () => number): T[] =>
  values
    .map((value) => ({ value, at: random() }))
    .toSorted((a, b) => a.at - b.at)
    .map(({ value }) => value);

/** A quarter turn. */
const quarter = (turned: BitMatrix): BitMatrix => ({
  width: turned.height,
  height: turned.width,
  bits: turned.bits.map((_, i) => {
    const x = i % turned.height;
    const y = Math.trunc(i / turned.height);
    return turned.bits[(turned.height - 1 - x) * turned.width + y];
  })
});

/** How dark each module is, where all are as sure as can be. */
const surely = ({ bits }: BitMatrix): Float32Array =>
  Float32Array.from(bits, (bit) => (bit === 1 ? 1 : -1));

/** Change some of these codewords by at least one module each. */
const damage = (
  matrix: BitMatrix,
  words: readonly (readonly number[])[],
  count: number,
  random: () => number
): { damaged: BitMatrix; mask: Uint8Array } => {
  const bits = matrix.bits.slice();
  const mask = new Uint8Array(bits.length);
  for (const modules of shuffled(words, random).slice(0, count)) {
    const change = 1 + below(random, 2 ** modules.length - 1);
    for (const [bit, module] of modules.entries()) {
      bits[module] ^= (change >> bit) & 1;
      mask[module] = 1;
    }
  }
  return { damaged: { ...matrix, bits }, mask };
};

describe.each(EVERY.map((format) => [nameOf(format), format] as const))(
  `the modules of an %s symbol`,
  (_name, format) => {
    const { size, level } = format;

    it.each([
      [`bwip-js`, encodeWithBwip],
      [`etiket`, encodeWithEtiket]
    ] as const)(
      `are read as %s writes them, in every mode, with the size and level that the symbol really has`,
      (_, encode) => {
        const random = randoms(format.index + 1);
        for (const [kind, alphabet] of ALPHABETS.entries()) {
          // Starting with what no other mode has, so that this is the mode it is written in.
          const text = `${[`7`, `A`, `a`][kind]}${textFrom(alphabet, 1, random)}`;
          expect(decodeRmqr(encode(text, format))).toMatchObject({
            value: text,
            version: size.version,
            rows: size.rows,
            columns: size.columns,
            errorCorrectionLevel: level,
            segments: [{ mode: MODES[kind] }],
            symbologyIdentifier: `]Q1`,
            textComplete: true
          });
        }
      }
    );

    it(`are repaired up to what can be vouched for, and beyond that give nothing instead of a guess`, () => {
      const random = randoms(format.index + 100);
      const matrix = encodeWithBwip(SHORT, format);
      const words = firstBlockOf(format);
      const { checks } = blocksOf(format);
      // Three check codewords in each block are kept to vouch for the result, and damage in a place that is not known costs two.
      const most = Math.trunc((checks - 3) / 2);
      for (let round = 0; round < 10; round++) {
        const { damaged } = damage(matrix, words, most, random);
        expect(decodeRmqr(damaged)?.value).toBe(SHORT);
      }
      for (let round = 0; round < 40; round++) {
        const count = most + 1 + below(random, 4);
        const { damaged } = damage(matrix, words, count, random);
        // The damage may be to nothing but filler, which cannot make it say anything else.
        expect([undefined, SHORT]).toContain(decodeRmqr(damaged)?.value);
      }
    });

    it(`give nothing when their data is random, though everything else is sound`, () => {
      const random = randoms(format.index + 200);
      const matrix = encodeWithBwip(SHORT, format);
      for (let round = 0; round < 40; round++) {
        expect(decodeRmqr(scrambleData(matrix, format, random))).toBeNull();
      }
    });
  }
);

describe(`an rMQR symbol`, () => {
  it.each(Object.entries(CAPACITY))(
    `is read up to the last character that fits in an %s, which is where a count of the wrong width shows`,
    (name, capacity) => {
      const format = EVERY.find((one) => nameOf(one) === name) ?? EVERY[0];
      const random = randoms(format.index + 400);
      for (const [kind, most] of capacity.entries()) {
        const rest = textFrom(ALPHABETS[kind], most, random);
        const text = `${[``, `A`, `a`][kind]}${rest}`.slice(0, most);
        for (const encode of [encodeWithBwip, encodeWithEtiket]) {
          expect(decodeRmqr(encode(text, format))?.value).toBe(text);
          expect(() => encode(`${text}${text.at(-1)}`, format)).toThrow();
        }
      }
    }
  );

  it.each([`R7x43`, `R11x27`, `R17x139`] as const)(
    `is read whichever way it is turned, and in a mirror, when it is an %s, because only its finder says which way is up`,
    (version) => {
      const matrix = encodeWithBwip(SHORT, formatNamed(version, `M`));
      const { bits, width, height } = matrix;
      const mirror = {
        width,
        height,
        bits: bits.map(
          (_, i) => bits[i - (i % width) + width - 1 - (i % width)]
        )
      };
      for (const start of [matrix, mirror]) {
        let turned: BitMatrix = start;
        for (let turns = 0; turns < 4; turns++) {
          expect(decodeRmqr(turned)?.value).toBe(SHORT);
          turned = quarter(turned);
        }
      }
    }
  );

  it(`is nothing in a rectangle of any other size`, () => {
    const { bits } = encodeWithBwip(SHORT, formatNamed(`R7x43`, `M`));
    expect(
      decodeRmqr({ width: 43, height: 6, bits: bits.slice(43) })
    ).toBeNull();
  });

  it(`is nothing when more than a quarter of the modules that are the same in all of its size are wrong, though its data is sound`, () => {
    // WHY: in what is no symbol at all half of them are, and there is nothing else to say so before the check codewords.
    const random = randoms(23);
    const matrix = encodeWithBwip(SHORT, formatNamed(`R13x77`, `M`));
    const known = Array.from(
      planOf(formatNamed(`R13x77`, `M`).size).known.entries()
    )
      .filter(([, colour]) => colour !== 2)
      .map(([place]) => place);
    const some = (share: number): number[] =>
      shuffled(known, random).slice(0, share * known.length);
    expect(decodeRmqr(flipAt(matrix, some(0.28)))).toBeNull();
    expect(decodeRmqr(flipAt(matrix, some(0.2)))?.value).toBe(SHORT);
  });

  it(`holds Kanji, two bytes of Shift JIS to a character`, () => {
    const text = Buffer.from([0x93, 0x5f, 0xe4, 0xaa, 0x93, 0x5f, 0xe4, 0xaa]);
    const matrix = encodeWithBwip(
      text.toString(`latin1`),
      formatNamed(`R17x77`, `M`),
      { suppresskanjimode: false, binarytext: true }
    );
    expect(decodeRmqr(matrix)).toMatchObject({
      value: `点茗点茗`,
      segments: [{ mode: `kanji` }]
    });
  });

  it(`holds a character of Kanji in every size and level, each of which counts them with a number of bits of its own`, () => {
    const character = Buffer.from([0x93, 0x5f]).toString(`latin1`);
    for (const format of EVERY) {
      const matrix = encodeWithBwip(character, format, {
        suppresskanjimode: false,
        binarytext: true
      });
      const { value, segments } = decodeRmqr(matrix) ?? {};
      expect({ name: nameOf(format), value, segments }).toMatchObject({
        name: nameOf(format),
        value: `点`,
        segments: [{ mode: `kanji` }]
      });
    }
  });

  it(`changes mode in the middle, as encoders do to make a text fit`, () => {
    const text = `1234567890ABCDEFGHabcdefgh1234567890`;
    const matrix = encodeWithBwip(text, formatNamed(`R17x77`, `M`));
    expect(decodeRmqr(matrix)).toMatchObject({
      value: text,
      segments: MODES.concat(`numeric`).map((mode) => ({ mode }))
    });
  });

  it(`says in which character set its bytes are, by either encoder`, () => {
    const format = formatNamed(`R17x77`, `M`);
    const greek = encodeWithBwip(`^ECI000009\xcf\xea`, format, {
      parsefnc: true,
      binarytext: true
    });
    expect(decodeRmqr(greek)).toMatchObject({
      value: `Οκ`,
      segments: [{ mode: `byte`, eci: 9 }],
      symbologyIdentifier: `]Q2`
    });
    const utf8 = encodeWithEtiket(`Οκ, naïve`, format, 26);
    expect(decodeRmqr(utf8)).toMatchObject({
      value: `Οκ, naïve`,
      segments: [{ eci: 26 }]
    });
  });

  it(`is marked as GS1 when it starts with FNC1, which is how a scanner knows to split it into fields`, () => {
    const matrix = encodeWithBwip(
      `^FNC1010123456789012815271231`,
      formatNamed(`R17x77`, `M`),
      { parsefnc: true }
    );
    expect(decodeRmqr(matrix)).toMatchObject({
      value: `010123456789012815271231`,
      fnc1: { position: 1 },
      symbologyIdentifier: `]Q3`
    });
  });
});

describe(`the format of an rMQR symbol`, () => {
  const formats = [`R7x43`, `R13x77`, `R17x139`] as const;

  it.each(formats)(
    `is read from either field when the other is gone altogether, which is what an %s has two of them for`,
    (version) => {
      const random = randoms(5);
      for (const level of [`M`, `H`] as const) {
        const matrix = encodeWithBwip(SHORT, formatNamed(version, level));
        for (const which of [0, 1] as const) {
          const lost = fieldsOf(matrix, [which]).filter(() => random() < 0.5);
          const left = shuffled(
            fieldsOf(matrix, [which === 0 ? 1 : 0]),
            random
          ).slice(0, 2);
          expect(decodeRmqr(flipAt(matrix, [...lost, ...left]))).toMatchObject({
            value: SHORT,
            errorCorrectionLevel: level
          });
        }
      }
    }
  );

  it.each(formats)(
    `is not guessed at when the two fields of an %s say different things, and neither looks damaged`,
    (version) => {
      const format = formatNamed(version, `M`);
      const other = format.index + FORMATS / 2;
      const matrix = encodeWithBwip(SHORT, format);
      for (const which of [0, 1] as const) {
        expect(decodeRmqr(withFormat(matrix, other, [which]))).toBeNull();
      }
    }
  );

  it.each([
    [`R7x43`, `FOZ`, `FOZ63`],
    [`R7x43`, `Bq`, `Bq29750`],
    [
      `R17x59`,
      `98735447076908915000737329466460985014114`,
      `98735447076908915000737329466487741218077`
    ]
  ] as const)(
    `does not make a full %s-H symbol of %s read as %s when both of its fields say M, though nothing in it looks damaged`,
    (version, text, _wrong) => {
      // WHY: in 11 of the 32 sizes the check codewords of level M are among those of level H. Read as M, such a symbol is sound, and its last data are really checks. Without a rule for it 728 of 300,000 full and half full symbols read as something else.
      const format = formatNamed(version, `H`);
      const matrix = encodeWithBwip(text, format);
      expect(decodeRmqr(matrix)?.value).toBe(text);
      const swapped = withFormat(matrix, format.index - FORMATS / 2);
      expect(decodeRmqr(swapped)).toBeNull();
      // Nor when a codeword is damaged, which level M repairs before anybody can see what the symbol was.
      const random = randoms(31);
      const words = firstBlockOf(formatNamed(version, `M`));
      for (let round = 0; round < 20; round++) {
        const { damaged } = damage(swapped, words, 1, random);
        expect(decodeRmqr(damaged)).toBeNull();
      }
    }
  );

  it(`is not taken from two fields that are both far from every format, though one is always the nearest`, () => {
    const matrix = encodeWithBwip(SHORT, formatNamed(`R13x77`, `M`));
    const damaged = [0, 1].flatMap((which) =>
      fieldsOf(matrix, [which as 0 | 1]).slice(0, 4)
    );
    expect(decodeRmqr(flipAt(matrix, damaged))).toBeNull();
    expect(decodeRmqr(flipAt(matrix, damaged.slice(1)))?.value).toBe(SHORT);
  });
});

describe(`the damage an rMQR symbol survives`, () => {
  const format = formatNamed(`R13x77`, `H`);

  it(`is more when it is known where it is`, () => {
    const random = randoms(11);
    const matrix = encodeWithBwip(SHORT, format);
    const { checks } = blocksOf(format);
    let blind = 0;
    for (let round = 0; round < 40; round++) {
      const { damaged, mask } = damage(
        matrix,
        firstBlockOf(format),
        checks - 3,
        random
      );
      expect(decodeRmqr(damaged, mask)?.value).toBe(SHORT);
      if (decodeRmqr(damaged) !== null) blind++;
    }
    expect(blind).toBe(0);
  });

  it(`is never so much that nothing is left to vouch for the result, because with enough modules in doubt every block can be repaired`, () => {
    // WHY: a codeword that is known to be wrong costs one check codeword to repair. Without a limit, as many of them as there are checks would turn any noise into a text.
    const random = randoms(17);
    const matrix = encodeWithBwip(SHORT, formatNamed(`R7x43`, `H`));
    const small = formatNamed(`R7x43`, `H`);
    const { checks } = blocksOf(small);
    const mask = new Uint8Array(matrix.bits.length);
    for (const module of firstBlockOf(small).slice(0, checks).flat()) {
      mask[module] = 1;
    }
    for (let round = 0; round < 500; round++) {
      expect(decodeRmqr(scrambleData(matrix, small, random), mask)).toBeNull();
    }
  });

  describe(`is judged by what is left to vouch for the text`, () => {
    // One block of 13 codewords, 7 of them checks.
    const small = formatNamed(`R7x43`, `M`);
    const matrix = encodeWithBwip(SHORT, small);
    const words = firstBlockOf(small);

    it(`which takes 18 bits, because at 16 random modules would pass for a text once in 65,000 looks`, () => {
      const random = randoms(41);
      const known = (count: number): string | undefined => {
        const { damaged, mask } = damage(matrix, words, count, random);
        return decodeRmqr(damaged, mask)?.value;
      };
      // Each codeword in doubt takes 8 bits from the 56 of the checks.
      expect(known(4)).toBe(SHORT);
      expect(known(5)).toBeUndefined();
    });

    it(`and takes more of it with every try, because each is another chance for random modules to pass`, () => {
      // Two that are known and two that are not leave 18.2 bits, and that is only found out at the third try.
      const { damaged, mask } = damage(
        matrix,
        words.slice(0, 2),
        2,
        randoms(7)
      );
      const { damaged: more } = damage(
        damaged,
        words.slice(2, 4),
        2,
        randoms(8)
      );
      expect(decodeRmqr(more, mask)).toBeNull();
      // Four in known places leave 24, found out at the third try as well: enough, unless the symbol was read often before.
      const four = damage(matrix, words, 4, randoms(9));
      const soft = surely(four.damaged).map(
        (value, i) => value * (four.mask[i] === 1 ? 0.1 : 1)
      );
      expect(decodeData(soft, small, 20)?.value).toBe(SHORT);
      expect(decodeData(soft, small, 30)).toBeNull();
    });

    it(`by the least sure of its codewords first, because in glare or blur all of them are in doubt and most are right`, () => {
      const { damaged } = damage(matrix, words.slice(9), 4, randoms(12));
      const soft = surely(damaged);
      for (const [i, modules] of words.entries()) {
        // Three of the wrong ones are the least sure of all, and the fourth is no less sure than those that are right.
        for (const module of modules) soft[module] *= i < 10 ? 0.2 : 0.05;
      }
      expect(decodeData(soft, small)?.value).toBe(SHORT);
    });

    it(`and a module a fifth as dark as its surroundings get is in doubt, because blur seldom leaves any at nothing`, () => {
      const { damaged, mask } = damage(matrix, words, 4, randoms(13));
      const soft = (sure: number): Float32Array =>
        surely(damaged).map((value, i) => value * (mask[i] === 1 ? sure : 1));
      expect(decodeData(soft(0.2), small)?.value).toBe(SHORT);
      expect(decodeData(soft(0.6), small)).toBeNull();
    });

    it(`without what is in doubt if it can be, because that is only a guess at where the damage is`, () => {
      // WHY: these two differ in nine codewords. With four of the first changed to the second and the other five marked, believing the marks gives the second.
      const smallest = formatNamed(`R11x27`, `M`);
      const [first, second] = [`4207`, `0007`].map((text) =>
        encodeWithBwip(text, smallest)
      );
      const differing = firstBlockOf(smallest).filter((modules) =>
        modules.some((module) => first.bits[module] !== second.bits[module])
      );
      expect(differing).toHaveLength(9);
      const bits = first.bits.slice();
      const mask = new Uint8Array(bits.length);
      for (const module of differing.slice(0, 4).flat()) {
        bits[module] = second.bits[module];
      }
      for (const module of differing.slice(4).flat()) mask[module] = 1;
      expect(decodeRmqr({ ...first, bits }, mask)?.value).toBe(`4207`);
    });
  });
});
