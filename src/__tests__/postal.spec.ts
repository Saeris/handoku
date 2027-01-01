import { describe, expect, it } from "vite-plus/test";
import {
  decodePostalBars,
  type PostalDecodeResult,
  type PostalFormat
} from "../postal/decode-bars.js";
import { groupsOf, turnOver } from "../postal/bars.js";
import { CHARACTERS, PLACES } from "../postal/intelligent-mail.js";
import { BinaryField } from "../qr/galois.js";
import { encode } from "../qr/reed-solomon.js";
import { randoms } from "./helpers/linear.js";
import { encodeWithBwip, encodeWithEtiket } from "./helpers/postal.js";

/**
 * Verified by round trip against two encoders that share no code, bwip-js and etiket, and by the examples that the post offices print in their specifications.
 *
 * One encoder would not do: it and a decoder that misread a specification in the same way agree with each other perfectly.
 */

const ALL: readonly PostalFormat[] = [
  `usps_imb`,
  `postnet`,
  `planet`,
  `rm4scc`,
  `australia_post`,
  `japan_post`
];
const decode = (bars: string): PostalDecodeResult | null =>
  decodePostalBars(bars, { formats: ALL, rm4scc: { anyText: true } });

const DIGITS = `0123456789`;
const CAPITALS = `ABCDEFGHIJKLMNOPQRSTUVWXYZ`;
const LETTERS = CAPITALS + CAPITALS.toLowerCase();

const random = randoms(1);
const below = (count: number): number => Math.floor(random() * count);
const pick = <T>(from: ArrayLike<T>): T => from[below(from.length)];
const some = (count: number, from: string): string =>
  Array.from({ length: count }, () => pick(from)).join(``);

/** An address of up to thirteen places, in which a letter takes two. */
const japaneseAddress = (): string => {
  let address = ``;
  let left = below(14);
  while (left > 0) {
    const character = pick(`${DIGITS}-${left > 1 ? CAPITALS : ``}`);
    address += character;
    left -= CAPITALS.includes(character) ? 2 : 1;
  }
  return address;
};

/** Text that each format can hold, of every length that it has. */
const TEXTS: Readonly<Record<PostalFormat, () => string>> = {
  usps_imb: () =>
    `${below(10)}${below(5)}${some(18 + pick([0, 5, 9, 11]), DIGITS)}`,
  postnet: () => some(pick([5, 9, 11]), DIGITS),
  planet: () => some(pick([11, 13]), DIGITS),
  rm4scc: () => some(3 + below(8), DIGITS + CAPITALS),
  australia_post: () => pick([`11`, `45`, `87`, `92`]) + some(8, DIGITS),
  japan_post: () => some(7, DIGITS) + japaneseAddress()
};

/** The bars of a text as each encoder writes them. bwip-js puts its start code where a check character of 0 belongs, so one in nineteen of its Japanese symbols is none, and those are left to etiket. */
const drawingsOf = (format: PostalFormat, text: string): string[] => {
  const bars = encodeWithEtiket(format, text);
  const isFaulty = format === `japan_post` && bars.endsWith(`FTTDF`);
  return isFaulty ? [bars] : [bars, encodeWithBwip(format, text)];
};

/** Change what one bar says: whether it goes up, or whether it goes down. */
const flip = (bars: string, at: number, half: "up" | "down"): string => {
  const pairs = half === `up` ? [`TA`, `DF`] : [`TD`, `AF`];
  const pair = pairs.find((letters) => letters.includes(bars[at])) ?? ``;
  const other = pair[1 - pair.indexOf(bars[at])];
  return bars.slice(0, at) + other + bars.slice(at + 1);
};

describe(`postal barcodes of all kinds`, () => {
  it.each(ALL)(`reads %s as two encoders write it, either way up`, (format) => {
    for (let i = 0; i < 200; i++) {
      const text = TEXTS[format]();
      for (const bars of drawingsOf(format, text)) {
        const upright = decode(bars);
        expect(upright).toMatchObject({ format, value: text, isTurned: false });
        expect(decode(turnOver(bars))).toStrictEqual({
          ...upright,
          isTurned: true
        });
      }
    }
  });

  it.each(ALL)(
    `reads %s only if it was asked for, because what a caller does not expect is more likely to be a mistake`,
    (format) => {
      const bars = encodeWithEtiket(format, TEXTS[format]());
      expect(
        decodePostalBars(bars, {
          formats: [format],
          rm4scc: { anyText: true }
        })?.format
      ).toBe(format);
      const others = ALL.filter((other) => other !== format);
      expect(
        decodePostalBars(bars, {
          formats: others,
          rm4scc: { anyText: true }
        })
      ).toBeNull();
    }
  );

  it.each(ALL)(
    `refuses %s with any one bar that says something else, because a single bar that is printed badly must not make another address`,
    (format) => {
      for (let i = 0; i < 10; i++) {
        const bars = encodeWithEtiket(format, TEXTS[format]());
        for (let at = 0; at < bars.length; at++) {
          expect(decode(flip(bars, at, `up`))).toBeNull();
          expect(decode(flip(bars, at, `down`))).toBeNull();
        }
      }
    }
  );

  it.each([`usps_imb`, `australia_post`, `japan_post`] as const)(
    `refuses %s with any number of bars missing at either end, because what is left is no shorter symbol`,
    (format) => {
      for (let i = 0; i < 20; i++) {
        const bars = encodeWithEtiket(format, TEXTS[format]());
        for (let count = 1; count < bars.length; count++) {
          expect(decode(bars.slice(count))).toBeNull();
          expect(decode(bars.slice(0, -count))).toBeNull();
        }
      }
    }
  );
});

/** Put other bars in the place of some. */
const replace = (bars: string, at: number, by: string): string =>
  bars.slice(0, at) + by + bars.slice(at + by.length);

const CHECK_BITS = 11n;

/** What is left of a number of 102 bits divided by 0xF35, by long division and with its first eleven bits turned over, which is the same as starting with all bits set. */
const checkOf = (message: bigint): number => {
  let rest = (message ^ (0x7ffn << 91n)) << CHECK_BITS;
  for (let bit = 101n; bit >= 0n; bit--) {
    if (((rest >> (bit + CHECK_BITS)) & 1n) === 1n) rest ^= 0xf35n << bit;
  }
  return Number(rest);
};

/** An Intelligent Mail barcode of these ten codewords, before anything is added to the first and with the last as it is counted, by twos, and with the check bits that they need. */
const intelligentMail = (codewords: readonly number[]): string => {
  const last = codewords.length - 1;
  const message = codewords.reduce(
    (all, codeword, i) =>
      i === last
        ? all * 636n + BigInt(codeword / 2)
        : all * 1365n + BigInt(codeword),
    0n
  );
  const check = checkOf(message);
  const isSet = ({
    character,
    bit
  }: (typeof PLACES)[number][number]): boolean => {
    const more = character === 0 && check >= 1024 ? 659 : 0;
    const bits = CHARACTERS[codewords[character] + more];
    return ((bits >> bit) & 1) !== ((check >> character) & 1);
  };
  return PLACES.map(([down, up]) =>
    isSet(up) ? (isSet(down) ? `F` : `A`) : isSet(down) ? `D` : `T`
  ).join(``);
};

describe(`the Intelligent Mail barcode`, () => {
  it.each([
    [``, `ATTFATTDTTADTAATTDTDTATTDAFDDFADFDFTFFFFFTATFAAAATDFFTDAADFTFDTDT`],
    [
      `01234`,
      `DTTAFADDTTFTDTFTFDTDDADADAFADFATDDFTAAAFDTTADFAAATDFDTDFADDDTDFFT`
    ],
    [
      `012345678`,
      `ADFTTAFDTTTTFATTADTAAATFTFTATDAAAFDDADATATDTDTTDFDTDATADADTDFFTFA`
    ],
    [
      `01234567891`,
      `AADTFFDFTDADTAADAATFDTDDAAADDTDTTDAFADADDDTFFFDDTTTADFAAADFTDAADA`
    ]
  ])(
    `reads the example of the specification with ZIP code "%s"`,
    (zip, bars) => {
      expect(decode(bars)?.value).toBe(`01234567094987654321${zip}`);
    }
  );

  it(`tells a ZIP code from a longer one that starts with zeros, because both are in one row of numbers`, () => {
    for (const zip of [
      ``,
      `00000`,
      `99999`,
      `000000000`,
      `999999999`,
      `00000000000`,
      `99999999999`
    ]) {
      const text = `94999999999999999999${zip}`;
      for (const bars of drawingsOf(`usps_imb`, text)) {
        expect(decode(bars)?.value).toBe(text);
      }
    }
  });

  it(`refuses what its eleven check bits do not fit, because two bars that are wrong in one character can make it another`, () => {
    const bars = encodeWithEtiket(
      `usps_imb`,
      `0123456709498765432101234567891`
    );
    const halves = Array.from(bars).flatMap((_, at) => [
      [at, `up`] as const,
      [at, `down`] as const
    ]);
    for (const [i, [at, half]] of halves.entries()) {
      const once = flip(bars, at, half);
      for (const [next, other] of halves.slice(i + 1)) {
        expect(decode(flip(once, next, other))).toBeNull();
      }
    }
  });
});

describe(`the codewords of an Intelligent Mail barcode`, () => {
  // Those of the last example in the specification.
  const sound = [14, 787, 607, 1022, 861, 19, 816, 1294, 35, 602];

  it(`refuses a last one that is too high, because it would be counted into the one before and read as another number`, () => {
    expect(decode(intelligentMail(sound))?.value).toBe(
      `0123456709498765432101234567891`
    );
    const highest = [...sound.slice(0, -1), 1270];
    expect(decode(intelligentMail(highest))).not.toBeNull();
    for (let high = 1272; high < 1365; high += 2) {
      const codewords = [...sound.slice(0, -1), high];
      expect(decode(intelligentMail(codewords))).toBeNull();
    }
  });

  it(`refuses a number past the last ZIP code, because there is more room than addresses`, () => {
    const highest = Array.from({ length: 10 }, (_, i) =>
      i === 9 ? 1270 : 1364
    );
    expect(decode(intelligentMail([658, ...highest.slice(1)]))).toBeNull();
    expect(decode(intelligentMail([657, ...highest.slice(1)]))).not.toBeNull();
  });
});

describe(`the codes POSTNET and PLANET`, () => {
  it.each([`postnet`, `planet`] as const)(
    `refuses %s with a digit that the check digit does not fit`,
    (format) => {
      const text = `12345678901`;
      const bars = encodeWithEtiket(format, text);
      for (let place = 0; place < text.length; place++) {
        for (const digit of DIGITS) {
          if (digit === text[place]) continue;
          const other = encodeWithEtiket(format, digit.repeat(text.length));
          const changed = replace(bars, 1 + 5 * place, other.slice(1, 6));
          expect(decode(changed)).toBeNull();
        }
      }
    }
  );

  it(`refuses POSTNET of lengths that the post office does not use, because such a symbol is more likely a part of a longer one`, () => {
    const read: number[] = [];
    for (let count = 1; count <= 12; count++) {
      const digits = some(count, DIGITS);
      const sum = Array.from(digits).reduce((all, digit) => all + +digit, 0);
      const groups = Array.from(`${digits}${(10 - (sum % 10)) % 10}`, (digit) =>
        encodeWithEtiket(`postnet`, digit.repeat(5)).slice(1, 6)
      );
      if (decode(`A${groups.join(``)}A`)?.value === digits) read.push(count);
    }
    expect(read).toStrictEqual([5, 9, 11]);
  });

  it.each([
    [`postnet`, `777777777`],
    [`postnet`, `00000`],
    [`planet`, `55555555555`]
  ] as const)(
    `refuses %s of one digit over and over, %s, because the marks of a ruler repeat every five as well`,
    (format, text) => {
      expect(decode(encodeWithEtiket(format, text))).toBeNull();
      const other = `${text.slice(0, -1)}1`;
      expect(decode(encodeWithEtiket(format, other))?.value).toBe(other);
    }
  );

  it.each([
    [`postnet`, [5], `12345`, `123456789`],
    [`planet`, [13], `1234567890123`, `12345678901`]
  ] as const)(
    `accepts %s of the lengths that a caller expects and no others, because a symbol that lost whole digits can be a sound shorter one`,
    (format, lengths, expected, other) => {
      const read = (text: string): string | undefined =>
        decodePostalBars(encodeWithEtiket(format, text), {
          formats: [format],
          [format]: { lengths }
        })?.value;
      expect(read(expected)).toBe(expected);
      expect(read(other)).toBeUndefined();
      expect(decode(encodeWithEtiket(format, other))?.value).toBe(other);
    }
  );
});

describe(`the Royal Mail code`, () => {
  it(`refuses a character that the check character does not fit`, () => {
    const text = `SN34RD1A`;
    const bars = encodeWithEtiket(`rm4scc`, text);
    for (let place = 0; place < text.length; place++) {
      for (const character of DIGITS + CAPITALS) {
        if (character === text[place]) continue;
        const other = encodeWithEtiket(`rm4scc`, character.repeat(3));
        const changed = replace(bars, 1 + 4 * place, other.slice(1, 5));
        expect(decode(changed)).toBeNull();
      }
    }
  });

  it(`refuses a symbol of one or two characters, because chance draws those too often`, () => {
    expect(decode(encodeWithEtiket(`rm4scc`, `A`))).toBeNull();
    expect(decode(encodeWithEtiket(`rm4scc`, `AB`))).toBeNull();
    expect(decode(encodeWithEtiket(`rm4scc`, `ABC`))?.value).toBe(`ABC`);
  });

  it.each([
    [`SN34RD1A`, true],
    [`M11AE9Z`, true],
    [`EC1A1BB2D`, true],
    [`CR26XH1A`, true],
    [`SN34RD1`, false],
    [`SN34RDA1`, false],
    [`N34RD1A`, true],
    [`34RD1A`, false],
    [`SN34R1A`, false],
    [`SN34RC1A`, false],
    [`SN34RD1O`, false],
    [`PARCEL42`, false],
    [`12345678`, false]
  ])(
    `takes %s for an address: %s, because text of that shape alone is hardly ever what is left of a symbol with an end covered`,
    (text, isAddress) => {
      const bars = encodeWithEtiket(`rm4scc`, text);
      const strict = decodePostalBars(bars, { formats: [`rm4scc`] });
      expect(strict?.value).toBe(isAddress ? text : undefined);
      expect(decode(bars)?.value).toBe(text);
    }
  );
});

/** The characters of Japan Post by what they count for: the digits, a hyphen and eight control codes. */
const JAPANESE =
  `FTT FFT FDA DFA FAD FTF DAF AFD ADF TFF TFT DAT DTA ADT TDA ATD TAD TTF FFF`.split(
    ` `
  );
const HYPHEN = 10;
const [CC1, , CC3, CC4, CC5] = [11, 12, 13, 14, 15];

/** A symbol of these characters, filled up and with the check character that they need. */
const japanese = (...characters: readonly number[]): string => {
  const values = [...characters];
  while (values.length < 20) values.push(CC4);
  const sum = values.reduce((total, value) => total + value, 0);
  values.push((19 - (sum % 19)) % 19);
  return `FD${values.map((value) => JAPANESE[value]).join(``)}DF`;
};

describe(`the barcode of Japan Post`, () => {
  const postcode = [1, 0, 0, 0, 0, 1, 3];

  it(`reads the example of the manual, whose check digit is 9`, () => {
    const address = [1, HYPHEN, 3, HYPHEN, 2, HYPHEN, 5, 0, 3];
    const bars = japanese(...postcode, ...address);
    expect(bars.slice(-5, -2)).toBe(JAPANESE[9]);
    expect(decode(bars)?.value).toBe(`10000131-3-2-503`);
  });

  it(`refuses a character that the check character does not fit`, () => {
    const bars = encodeWithEtiket(`japan_post`, `10000131-3-2-503`);
    for (let place = 0; place < 21; place++) {
      const at = 2 + 3 * place;
      for (const group of JAPANESE) {
        if (group === bars.slice(at, at + 3)) continue;
        expect(decode(replace(bars, at, group))).toBeNull();
      }
    }
  });

  it(`leaves out a letter of which only the first half fitted, because nothing says which letter it was`, () => {
    const twelve = [1, 2, 3, 4, 5, 6, 7, 8, 9, 0, 1, 2];
    expect(decode(japanese(...postcode, ...twelve, CC1))?.value).toBe(
      `1000013123456789012`
    );
  });

  it.each([
    [`a postcode that is not all digits`, [1, 0, 0, HYPHEN, 0, 1, 3]],
    [`an address after the filler`, [...postcode, 1, CC4, 2]],
    [`a control code that has no meaning`, [...postcode, 1, CC5, 2]],
    [`a letter past Z`, [...postcode, CC3, 6]],
    [`a control code where a letter needs a digit`, [...postcode, CC1, HYPHEN]]
  ])(`refuses %s, because it was never an address`, (_, characters) => {
    expect(decode(japanese(...characters))).toBeNull();
  });
});

const AUSTRALIAN = `FADT`;
const FIELD = new BinaryField(0x43, 1);

/** A symbol with these values for its bars, which are followed by the checks that they need. */
const australian = (values: string): string => {
  const codewords = groupsOf(values, 3).map((group) =>
    Number.parseInt(group, 4)
  );
  const all = encode(codewords, 4, FIELD)
    .map((codeword) => codeword.toString(4).padStart(3, `0`))
    .join(``);
  return `AT${Array.from(all, (value) => AUSTRALIAN[Number(value)]).join(``)}AT`;
};
/** Digits as values of two bars each. */
const inPairs = (digits: string): string =>
  Array.from(
    digits,
    (digit) => `${Math.trunc(Number(digit) / 3)}${Number(digit) % 3}`
  ).join(``);

describe(`the barcodes of Australia Post`, () => {
  it(`reads the example of the specification`, () => {
    const values = `1301011030121130121211331210131132213`;
    const bars = Array.from(values, (value) => AUSTRALIAN[Number(value)]);
    expect(decode(bars.join(``))).toStrictEqual({
      format: `australia_post`,
      value: `1139549554`,
      isTurned: false
    });
  });

  it.each([
    [`59`, `numeric`, 8],
    [`62`, `numeric`, 15],
    [`59`, `character`, 5],
    [`62`, `character`, 10]
  ] as const)(
    `reads what the customer put into format %s by the %s table`,
    (format, table, longest) => {
      const isNumeric = table === `numeric`;
      const characters = isNumeric ? DIGITS : `${DIGITS}${LETTERS} #`;
      for (let i = 0; i < 100; i++) {
        const sorting = some(8, DIGITS);
        const own = some(1 + below(longest), characters);
        const text = format + sorting + own;
        for (const bars of [
          encodeWithEtiket(`australia_post`, text, table),
          encodeWithBwip(`australia_post`, text, { custinfoenc: table })
        ]) {
          const read = decode(bars);
          expect(read?.value).toBe(format + sorting);
          const { digits, text: letters } = read?.customerInformation ?? {};
          // Filler looks like the letter z.
          expect(isNumeric ? digits : letters).toBe(own.replace(/z+$/, ``));
        }
      }
    }
  );

  it(`hands over what the customer put in by both tables and as it is, because the symbol does not say which was used`, () => {
    const text = `593221132412345678`;
    const bars = encodeWithEtiket(`australia_post`, text, `numeric`);
    expect(decode(bars)).toMatchObject({
      value: `5932211324`,
      customerInformation: { bars: `0102101112202122`, digits: `12345678` }
    });
    const letters = encodeWithEtiket(
      `australia_post`,
      `6212345678DEGHJKLMNO`,
      `character`
    );
    expect(decode(letters)?.customerInformation).toStrictEqual({
      bars: `0100110200211001011021101111123`,
      digits: `104207311373445`,
      text: `DEGHJKLMNO`
    });
  });

  it(`gives no digits or characters that the tables do not have, because customers may write in a way of their own`, () => {
    const fields: readonly (readonly [string, object])[] = [
      // A pair of 3 and 1 is no digit, and neither is half of one before the filler.
      [`3133333333333333`, { text: `u` }],
      [`0333333333333333`, { text: `e` }],
      // The last bar is over if the others are characters.
      [`0102101112202120`, { digits: `12345676` }],
      [`3131313131313130`, {}]
    ];
    for (const [bars, readings] of fields) {
      const symbol = australian(inPairs(`5939549554`) + bars);
      expect(decode(symbol)?.customerInformation).toStrictEqual({
        bars,
        ...readings
      });
    }
  });

  it(`does without one group of bars that could not be read and not without two, because four codewords of checks would have too little left to vouch for the rest`, () => {
    const text = `1139549554`;
    const bars = encodeWithEtiket(`australia_post`, text);
    for (let group = 0; group < 11; group++) {
      const once = replace(bars, 2 + 3 * group, `???`);
      expect(decode(once)?.value).toBe(text);
      const next = 2 + 3 * ((group + 1) % 11);
      expect(decode(replace(once, next, `?`))).toBeNull();
    }
  });

  it(`refuses a group of bars that is wrong, though it could be repaired, because damage that is worse would be repaired into another address`, () => {
    const bars = encodeWithEtiket(`australia_post`, `1139549554`);
    for (let group = 0; group < 11; group++) {
      const at = 2 + 3 * group;
      for (let value = 0; value < 64; value++) {
        const other = Array.from(
          value.toString(4).padStart(3, `0`),
          (digit) => AUSTRALIAN[Number(digit)]
        ).join(``);
        if (other === bars.slice(at, at + 3)) continue;
        expect(decode(replace(bars, at, other))).toBeNull();
      }
    }
  });

  it(`refuses format 00, because a row of full bars would be one`, () => {
    const bars = australian(`0`.repeat(21));
    expect(bars).toBe(`AT${`F`.repeat(33)}AT`);
    expect(decode(bars)).toBeNull();
    expect(decode(australian(`${inPairs(`0000000000`)}3`))).toBeNull();
  });

  it(`refuses a format that is not in use, one of another length and a bar over that is no filler`, () => {
    const sorting = `39549554`;
    const empty = `3`.repeat(16);
    expect(decode(australian(`${inPairs(`11${sorting}`)}3`))).not.toBeNull();
    expect(decode(australian(`${inPairs(`12${sorting}`)}3`))).toBeNull();
    expect(decode(australian(`${inPairs(`11${sorting}`)}0`))).toBeNull();
    expect(decode(australian(inPairs(`59${sorting}`) + empty))).not.toBeNull();
    expect(decode(australian(inPairs(`11${sorting}`) + empty))).toBeNull();
    expect(decode(australian(`${inPairs(`59${sorting}`)}3`))).toBeNull();
  });
});
