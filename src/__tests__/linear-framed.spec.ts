import { encodeCode11, encodeMSI } from "etiket";
import { describe, expect, it } from "vite-plus/test";
import { composeLinearDecoder } from "../linear/compose.js";
import {
  createLinearDecoder,
  type LinearDecoderOptions
} from "../linear/decoder.js";
import { createRowBuffer, reverseRow, rowOfBits } from "../linear/rows.js";
import { code11 } from "../linear/symbologies/code-11.js";
import { msi, type MsiCheck } from "../linear/symbologies/msi.js";
import { telepen } from "../linear/symbologies/telepen.js";
import type {
  ScanRow,
  Symbology,
  SymbologyMatch
} from "../linear/symbology.js";
import type { GrayImage } from "../types.js";
import { encodeLinear } from "./helpers/bwip.js";
import { photograph, randoms, renderWidths } from "./helpers/linear.js";

// Widths to text first, with no picture and no agreement between rows: what one line says. What the light says of it comes last.

/** A line across widths, bar first, with clear space beside them, in modules. */
const lineOf = (
  widths: readonly number[] | string,
  [before, after]: readonly [number, number] = [12, 12]
): ScanRow => {
  const bars = Array.from(widths, Number).map((width, i) =>
    String(1 - (i % 2)).repeat(width)
  );
  const line = `${`0`.repeat(before)}${bars.join(``)}${`0`.repeat(after)}`;
  return rowOfBits(Uint8Array.from(line, Number), 0, line.length);
};

const read = (
  symbology: Symbology,
  widths: readonly number[] | string,
  clear?: readonly [number, number]
): SymbologyMatch | null => symbology.read(lineOf(widths, clear));

const valueOf = (
  symbology: Symbology,
  widths: readonly number[] | string
): string | undefined => read(symbology, widths)?.value;

const digitsFrom = (next: () => number, length: number): string =>
  Array.from({ length }, () => Math.floor(next() * 10)).join(``);

/** A symbol read from either end of the line, as the decoder asks for it. */
const readBackwards = (
  symbology: Symbology,
  widths: readonly number[] | string
): SymbologyMatch | null => {
  const row = lineOf(widths);
  const buffer = createRowBuffer(row.edges[row.count]);
  return symbology.read(reverseRow(row, buffer));
};

/** The same widths with some of them replaced. */
const withRuns = (widths: string, at: number, runs: string): string =>
  widths.slice(0, at) + runs + widths.slice(at + runs.length);

const CHECKED = { includecheck: true };

describe(`code 11`, () => {
  /** As zint draws them. */
  const DRAWN = {
    /** `123-45` and one check. */
    one: `11221121112112112122111111211111212121211121211111221`,
    /** `123-45` and two checks, which is also `123-455` and one. */
    two: `11221121112112112122111111211111212121211121211112112111221`
  };

  it(`reads what three encoders draw, whose wide elements are twice and three times the narrow ones`, () => {
    const next = randoms(3);
    const reader = code11();
    for (const value of [`0123456`, `123-45`, `12345678901`, `0123456789-`]) {
      expect(valueOf(reader, encodeLinear(`code11`, value, CHECKED))).toBe(
        value
      );
    }
    expect(read(reader, DRAWN.one)).toMatchObject({
      value: `123-45`,
      format: `code_11`
    });
    for (let trial = 0; trial < 40; trial++) {
      const value = digitsFrom(next, 11 + (trial % 15));
      expect(valueOf(reader, encodeCode11(value))).toBe(value);
    }
  });

  it(`takes one check character up to ten of data and two after that, which is how encoders choose`, () => {
    // WHY: with the other number of them the value has a check on its end, or a digit too few.
    const reader = code11();
    for (const value of [`123456789`, `1234567890`]) {
      expect(valueOf(reader, encodeLinear(`code11`, value, CHECKED))).toBe(
        value
      );
    }
    // Ten of data and one check is as many characters as it goes to.
    expect(valueOf(reader, encodeCode11(`1234567890`))).toBe(`1234567890`);
  });

  it(`does not read a short symbol that is right with one check and with two until it is told which, because the same bars say two things`, () => {
    expect(read(code11(), DRAWN.two)).toBeNull();
    expect(valueOf(code11({ checkCharacters: 2 }), DRAWN.two)).toBe(`123-45`);
    expect(valueOf(code11({ checkCharacters: 1 }), DRAWN.two)).toBe(`123-455`);
    expect(read(code11({ checkCharacters: 2 }), DRAWN.one)).toBeNull();
  });

  it.each([
    [`the one of a short symbol`, `12345`, [1]],
    [`the first of two`, `12345678901`, [2]],
    [`the second of two`, `12345678901`, [1]]
  ])(
    `refuses a symbol with any other character for %s, because one run misjudged makes another digit`,
    (_, value, [fromEnd]) => {
      const good = encodeLinear(`code11`, value, CHECKED).join(``);
      const at = good.length - 5 - 6 * fromEnd;
      const passing = Array.from(`0123456789-`, (character) =>
        encodeLinear(`code11`, character).slice(6, 11).join(``)
      ).filter((character) => read(code11(), withRuns(good, at, character)));
      expect(passing).toEqual([good.slice(at, at + 5)]);
    }
  );

  it(`refuses a wide gap between characters and an end that is not one, though the check would be right`, () => {
    const good = encodeLinear(`code11`, `123456789`, CHECKED).join(``);
    expect(valueOf(code11(), good)).toBe(`123456789`);
    expect(read(code11(), withRuns(good, 11, `3`))).toBeNull();
    // A 6, which is the same elements from the other end.
    expect(read(code11(), withRuns(good, good.length - 5, `13311`))).toBeNull();
  });

  it(`reads four characters or more with the check, because fewer are what artwork spells`, () => {
    for (const checkCharacters of [undefined, 1] as const) {
      const reader = code11({ checkCharacters });
      expect(read(reader, encodeLinear(`code11`, `12`, CHECKED))).toBeNull();
      expect(valueOf(reader, encodeLinear(`code11`, `123`, CHECKED))).toBe(
        `123`
      );
    }
  });

  it(`reads the lengths it was given and no other, because a label covered at one end is a shorter one`, () => {
    // WHY: under a reflection 9796 came back as 979. Its last digit is the check that 979 would have.
    const covered = encodeLinear(`code11`, `9796`).join(``);
    expect(valueOf(code11(), covered)).toBe(`979`);
    expect(read(code11({ lengths: [4] }), covered)).toBeNull();
    const reader = code11({ lengths: [2, 4, 12] });
    for (const value of [`12`, `9795`, `123456789012`]) {
      expect(valueOf(reader, encodeLinear(`code11`, value, CHECKED))).toBe(
        value
      );
    }
    expect(read(reader, encodeLinear(`code11`, `12345`, CHECKED))).toBeNull();
    for (const lengths of [[], [0], [2.5]]) {
      expect(() => code11({ lengths })).toThrow(/handoku: code11 lengths/);
    }
  });

  it(`takes nothing but 1 or 2 for the number of checks, because without one a wrong digit is as good as a right one`, () => {
    // @ts-expect-error -- what a caller without types could pass
    expect(() => code11({ checkCharacters: 0 })).toThrow(
      /handoku: code11 checkCharacters/
    );
  });
});

/** Every length there is a test with. */
const LENGTHS = Array.from({ length: 60 }, (_, i) => i + 4);

/** An MSI as it is when nothing is said about its check digit. */
const drawMsi = (value: string): number[] =>
  encodeLinear(`msi`, value, { ...CHECKED, checktype: `mod10` });

describe(`mSI`, () => {
  it.each([
    [`mod_10`, `mod10`],
    [`mod_10_10`, `mod1010`],
    [`mod_11`, `mod11`],
    [`mod_11_10`, `mod1110`],
    [`ncr_mod_11`, `ncrmod11`],
    [`ncr_mod_11_10`, `ncrmod1110`]
  ] as const)(
    `verifies and removes %s as an encoder adds it, and refuses every other digit in its place`,
    (checkDigits, checktype) => {
      const next = randoms(7);
      const reader = msi({ checkDigits, lengths: LENGTHS });
      const options = {
        ...CHECKED,
        checktype,
        badmod11: checktype.includes("11")
      };
      for (let trial = 0; trial < 60; trial++) {
        const value = digitsFrom(next, 4 + (trial % 12));
        const bars = encodeLinear(`msi`, value, options).join(``);
        // A check of ten is one digit longer, and is asked about below.
        const checks = /1[01]_10/.test(checkDigits) ? 2 : 1;
        if (bars.length !== 5 + 8 * (value.length + checks)) continue;
        expect(read(reader, bars)).toMatchObject({
          value,
          format: `msi`,
          symbologyIdentifier: `]M1`
        });

        for (let digit = 0; digit < 10; digit++) {
          const other = encodeLinear(`msi`, String(digit)).slice(2, 10);
          const changed = withRuns(bars, bars.length - 11, other.join(``));
          // A 1 and a 0 can be one check of ten.
          if (changed === bars || (digit === 0 && value.endsWith(`1`))) {
            continue;
          }
          expect(read(reader, changed)).toBeNull();
        }
      }
    }
  );

  it(`reads the symbols zint draws, and the one etiket does`, () => {
    const drawn: readonly (readonly [MsiCheck, string])[] = [
      [
        `mod_10`,
        `211212122112122112121221211221121212211221122121121221212121121212211212211212121212122121121`
      ],
      [
        `mod_10_10`,
        `21121212211212211212122121122112121221122112212112122121212112121221121221121212121212212112121221121`
      ],
      [
        `ncr_mod_11`,
        `211212122112122112121221211221121212211221122121121221212121121212211212211212121212121212121`
      ],
      [
        `ncr_mod_11_10`,
        `21121212211212211212122121122112121221122112212112122121212112121221121221121212121212121212212121121`
      ]
    ];
    for (const [checkDigits, bars] of drawn) {
      expect(valueOf(msi({ checkDigits, lengths: LENGTHS }), bars)).toBe(
        `1234567890`
      );
    }
    expect(valueOf(msi({ lengths: LENGTHS }), encodeMSI(`1234567`))).toBe(
      `1234567`
    );
  });

  it(`takes both digits of a modulo 11 check of ten off the value, and reads nothing where a last 0 could be a check of its own`, () => {
    const options = { ...CHECKED, checktype: `mod11`, badmod11: true };
    const reader = msi({ checkDigits: `mod_11`, lengths: LENGTHS });
    expect(valueOf(reader, encodeLinear(`msi`, `2211`, options))).toBe(`2211`);

    // WHY: 51 followed by a check of 0 and 5 followed by one of 10 are the same bars.
    let asked = 0;
    for (let number = 1000; number < 2000; number++) {
      const bars = encodeLinear(`msi`, String(number), options);
      // Ten digits of runs more than a check of one digit has.
      if (bars.length !== 5 + 8 * 6) continue;
      const longer = encodeLinear(`msi`, `${number}1`, options);
      const same = longer.join(``) === bars.join(``);
      if (same) asked++;
      expect(valueOf(reader, bars)).toBe(same ? undefined : String(number));
    }
    expect(asked).toBeGreaterThan(0);
  });

  it(`reads the longest number it was told of with every check digit a scheme can add, which is three`, () => {
    const options = { ...CHECKED, checktype: `mod1110`, badmod11: true };
    // 2211 has a modulo 11 check of ten, and a modulo 10 one after that.
    const reader = msi({ checkDigits: `mod_11_10`, lengths: [4] });
    expect(valueOf(reader, encodeLinear(`msi`, `2211`, options))).toBe(`2211`);
  });

  it(`reads the lengths it was given and no other, and has to be given some, because a piece of a number is a shorter number`, () => {
    const reader = msi({ lengths: [3, 8] });
    expect(valueOf(reader, drawMsi(`123`))).toBe(`123`);
    expect(valueOf(reader, drawMsi(`12345678`))).toBe(`12345678`);
    expect(read(reader, drawMsi(`1234`))).toBeNull();
    for (const lengths of [[], [0], [2.5]]) {
      expect(() => msi({ lengths })).toThrow(/handoku: msi needs lengths/);
    }
    // @ts-expect-error -- what a caller without types could pass
    expect(() => msi()).toThrow(/because a part of a longer one/);
    // @ts-expect-error -- the same
    expect(() => msi({ checkDigits: `mod_10` })).toThrow(/needs lengths/);
    expect(() => createLinearDecoder({ formats: [`ean_13`, `msi`] })).toThrow(
      /handoku: msi needs lengths/
    );
  });

  it(`refuses bars that are no digit and an end that is not one, though the check would be right`, () => {
    // 12345 and its check digit, which is 5.
    const good = drawMsi(`12345`).join(``);
    const reader = msi({ lengths: [5] });
    expect(valueOf(reader, good)).toBe(`12345`);
    // The last of the four bits of the 2, which is a 0, as two narrow runs.
    expect(read(reader, withRuns(good, 2 + 8 + 6, `11`))).toBeNull();
    // 1011 for the 2, which is eleven, and that adds up to the same.
    expect(read(reader, withRuns(good, 2 + 8, `21122121`))).toBeNull();
    // The first bar and space, which open the symbol, as the two of a 0.
    expect(read(reader, withRuns(good, 0, `12`))).toBeNull();
    // The last bar, which closes the symbol, as wide as the first.
    expect(read(reader, `${good.slice(0, -1)}2`)).toBeNull();
  });

  it(`requires a check digit, because every row of narrow and wide pairs is some number`, () => {
    expect(
      read(msi({ lengths: LENGTHS }), encodeLinear(`msi`, `1234567`))
    ).toBeNull();
    // @ts-expect-error -- what a caller without types could pass
    expect(() => msi({ checkDigits: `none`, lengths: [8] })).toThrow(
      /handoku: msi checkDigits/
    );
  });
});

/** Each character of a symbol, which are all sixteen modules wide. */
const charactersOf = (text: string): string[] => {
  const characters = [``];
  let modules = 0;
  for (const width of encodeLinear(`telepen`, text)) {
    if (modules === 16) {
      characters.push(``);
      modules = 0;
    }
    characters[characters.length - 1] += String(width);
    modules += width;
  }
  return characters;
};

describe(`telepen`, () => {
  const ALL = Array.from({ length: 128 }, (_, code) =>
    String.fromCharCode(code)
  );

  it(`reads every ASCII character, control characters included, because it has a pattern for each`, () => {
    const reader = telepen();
    for (const character of ALL) {
      const text = `a${character}B`;
      // Written out, or bwip-js takes some for escapes.
      const bars = encodeLinear(`telepen`, text);
      expect(valueOf(reader, bars)).toBe(text);
    }
    expect(
      valueOf(reader, encodeLinear(`telepen`, ALL.slice(0, 64).join(``)))
    ).toBe(ALL.slice(0, 64).join(``));
  });

  it(`reads digits in pairs only when told to, because nothing in the symbol says they are digits`, () => {
    const bars = encodeLinear(`telepennumeric`, `1234`);
    expect(read(telepen(), bars)).toMatchObject({
      value: `'=`,
      symbologyIdentifier: `]B0`
    });
    expect(read(telepen({ numeric: true }), bars)).toMatchObject({
      value: `1234`,
      symbologyIdentifier: `]B1`
    });
    for (const value of [`00`, `123X`, `1X3X`, `0123456789`, `9999`]) {
      expect(
        valueOf(
          telepen({ numeric: true }),
          encodeLinear(`telepennumeric`, value)
        )
      ).toBe(value);
    }
    // Text that could not have been digits.
    expect(
      read(telepen({ numeric: true }), encodeLinear(`telepen`, `A\tB`))
    ).toBeNull();
  });

  it.each([
    [`1A`, `1111111111331131131311113131331113133111331111111111`],
    [`ABC`, `111111111133113131333331331111313111113113111311331111111111`],
    [`RST`, `111111111133333311111111311133311133111111333131331111111111`],
    [`?@`, `11111111113311111111111131313131111131313131331111111111`],
    [`\0`, `1111111111333131313131313131331111111111`]
  ])(`reads %j as zint draws it`, (value, bars) => {
    expect(valueOf(telepen(), bars)).toBe(value);
  });

  it.each([
    [
      `1234567890`,
      `1111111111331111113111311113111113111111311133113111131311331111111111111131111111331111111111`
    ],
    [
      `0123456789`,
      `1111111111333111111131113313131131333313111113111131111311131133113111331111111111`
    ],
    [`123X`, `1111111111331111113111313111333131113133331111111111`],
    [`1X3X`, `111111111133333331311133311131111133331111111111`],
    [`3637`, `11111111113311111111111131313131111131313131331111111111`],
    [
      `123`,
      `11111111113311111131113131311131111111311111311133113111331111111111`
    ]
  ])(
    `reads the digits %s as zint draws them, the last one with text after the digits`,
    (value, bars) => {
      expect(valueOf(telepen({ numeric: true }), bars)).toBe(value);
    }
  );

  it.each([
    [
      `AB1234`,
      `111111311113113131333331333131113111111111311131111311111311111111313111311113111111`
    ],
    [
      `AB0123`,
      `111111311113113131333331333131113111311111113111331313111113111331311113111111`
    ],
    [`AB`, `111111311113113131333331333131113111111133111111311113111111`],
    [`AB`, `11111131111311313133333133111113111113311113111111`]
  ])(
    `reads %s with the start that says digits follow the text, whatever it was told, because this one does say it`,
    (value, bars) => {
      for (const numeric of [false, true]) {
        expect(read(telepen({ numeric }), bars)).toMatchObject({
          value,
          symbologyIdentifier: `]B4`
        });
      }
    }
  );

  it(`reads text after digits where the start says so`, () => {
    // No encoder here draws this one, so it is the characters of a numeric symbol between the other start and stop.
    const inner = encodeLinear(`telepennumeric`, `1234`).slice(12, -11);
    const bars = `111111113113${inner.join(``)}311311111111`;
    expect(read(telepen(), bars)).toMatchObject({
      value: `1234`,
      symbologyIdentifier: `]B2`
    });
  });

  it(`reads no digits from the last character there is, because they come in pairs and the pairs end with 99`, () => {
    const reader = telepen({ numeric: true });
    for (const text of [`\u007F`, `AB\u007F`]) {
      expect(valueOf(telepen(), encodeLinear(`telepen`, text))).toBe(text);
      expect(read(reader, encodeLinear(`telepen`, text))).toBeNull();
    }
    expect(valueOf(reader, encodeLinear(`telepen`, `~`))).toBe(`99`);
  });

  it(`refuses a symbol that changes from digits to text before it has any, because its value would be empty or half of what is there`, () => {
    const reader = telepen({ numeric: true });
    for (const text of [`\u0010`, `\u0010AB`]) {
      expect(read(reader, encodeLinear(`telepen`, text))).toBeNull();
    }
    expect(valueOf(reader, encodeLinear(`telepen`, `~\u0010AB`))).toBe(`99AB`);
  });

  it(`refuses pairs that spell no character, and ends that do not belong together, because the sum can be right all the same`, () => {
    const [start, stop] = [`111111111133`, `33111111111`];
    // An R and the check it has.
    const [letter, check] = [`33331111`, `1113131131`];
    expect(valueOf(telepen(), start + letter + check + stop)).toBe(`R`);
    // The bits of an R, with a wide bar where only narrow ones can be.
    expect(read(telepen(), `${start}1331131111${check}${stop}`)).toBeNull();
    // Two zeros that belong together, one in each of two characters.
    expect(
      read(
        telepen(),
        `${start}${`11`.repeat(6)}1313${`11`.repeat(6)}333133${stop}`
      )
    ).toBeNull();
    // The end of a symbol that starts with digits.
    expect(read(telepen(), `${start}${letter}${check}31131111111`)).toBeNull();
  });

  it(`refuses a symbol with any one character replaced, because the check is over all of them`, () => {
    const good = charactersOf(`Tp-07`);
    expect(valueOf(telepen(), good.join(``))).toBe(`Tp-07`);
    const alphabet = ALL.map((character) => charactersOf(character)[1]);
    expect(new Set(alphabet).size).toBe(128);
    for (let at = 1; at < good.length - 1; at++) {
      const passing = alphabet.filter(
        (character) =>
          read(telepen(), good.with(at, character).join(``)) !== null
      );
      // NUL and DEL are 0 and 127, which are the same to the check, and neither is in this text.
      expect(passing).toEqual([good[at]]);
    }
  });
});

describe(`symbols between clear spaces`, () => {
  const next = randoms(29);
  const SYMBOLS: readonly (readonly [
    string,
    Symbology,
    (length: number) => number[]
  ])[] = [
    [
      `code 11`,
      code11(),
      (length) => encodeLinear(`code11`, digitsFrom(next, length), CHECKED)
    ],
    [
      `MSI`,
      msi({ lengths: LENGTHS }),
      (length) => drawMsi(digitsFrom(next, length))
    ],
    [
      `Telepen`,
      telepen(),
      (length) => encodeLinear(`telepen`, digitsFrom(next, length))
    ]
  ];

  it.each(SYMBOLS)(
    `reads a %s only between clear spaces of six narrow elements, because anything less is beside other bars`,
    (_, symbology, encode) => {
      // Ten digits, or a code 11 may be one that says two things.
      const bars = encode(10);
      expect(read(symbology, bars, [7, 7])).not.toBeNull();
      expect(read(symbology, bars, [5, 7])).toBeNull();
      expect(read(symbology, bars, [7, 5])).toBeNull();
    }
  );

  it.each(SYMBOLS)(
    `reads a %s only if its bars and spaces are of two sizes, because artwork is of any`,
    (_, symbology, encode) => {
      const bars = encode(10).map((width) => 10 * width);
      expect(read(symbology, bars, [120, 120])).not.toBeNull();
      // Every second pair is nearer to the middle, though on the right side of it.
      const [narrow, wide] = [Math.min(...bars), Math.max(...bars)];
      const off = (wide - narrow) * 0.4;
      const scattered = bars.map((width, i) =>
        i % 4 < 2 ? width : width + (width === narrow ? off : -off)
      );
      expect(read(symbology, scattered, [120, 120])).toBeNull();
    }
  );

  it.each(SYMBOLS)(
    `returns nothing for a %s that the frame cuts off at either end, because what is left can be a shorter one`,
    (_, symbology, encode) => {
      for (let trial = 0; trial < 20; trial++) {
        const bars = encode(10 + trial);
        for (let cut = 1; cut < bars.length; cut++) {
          // The line goes on to the edge of the frame, in the middle of a run or at its end.
          expect(read(symbology, bars.slice(0, cut), [12, 0])).toBeNull();
          const rest = cut % 2 === 0 ? bars.slice(cut) : bars.slice(cut + 1);
          expect(
            read(symbology, rest, [cut % 2 === 0 ? 0 : bars[cut], 12])
          ).toBeNull();
        }
      }
    }
  );

  it.each(SYMBOLS)(
    `reads a %s from one end only, so that it is not another number from the other`,
    (_, symbology, encode) => {
      for (let trial = 0; trial < 200; trial++) {
        expect(readBackwards(symbology, encode(4 + (trial % 16)))).toBeNull();
      }
    }
  );
});

describe(`a line made to keep a reader busy`, () => {
  it.each([
    [`code 11`, code11(), 5, 9],
    [`MSI`, msi({ lengths: [8] }), 2, 4],
    [`Telepen`, telepen(), 12, 16]
  ])(
    `is not walked to its end by %s from every place that could open a symbol, because nothing looks at the clock on the way`,
    (_, symbology, length, modules) => {
      // Openings beside clear spaces that are smaller each time, so that none of them ends the symbol before it. After them comes no clear space at all.
      const line = Array.from({ length: 100 }, (__, i) => {
        const narrow = 100 - i;
        return [
          6 * narrow,
          modules * narrow - length + 1,
          // The rest of the opening, and where that ends with a space a bar before the next one.
          ...Array.from({ length: length - (length % 2) }, () => 1)
        ];
      }).flat();
      for (let i = 0; i < 40_001; i++) line.push(1);
      const edges = new Int32Array(line.length + 1);
      for (const [i, width] of line.entries()) edges[i + 1] = edges[i] + width;

      let looks = 0;
      const widths = new Proxy(Int32Array.from(line), {
        get: (target, key) => {
          looks++;
          return Reflect.get(target, key) as unknown;
        }
      });
      const row = { count: line.length, widths, edges };
      expect(symbology.read(row)).toBeNull();
      expect(looks / line.length).toBeLessThan(6);
    }
  );
});

const decode = (symbology: Symbology, image: GrayImage): string | undefined =>
  composeLinearDecoder({ timeBudgetMs: 0, symbologies: [symbology] }).decode(
    image
  )?.value;

/** A symbol with three thin bars beside it that are `tone`, two modules apart. */
const withBarsBeside = (
  bars: readonly number[],
  side: "before" | "after",
  tone: number
): GrayImage => {
  const image = renderWidths(bars, { scale: 3, quiet: 12 });
  const end = 12 + bars.reduce((sum, width) => sum + width, 0);
  for (let y = 0; y < image.height; y++) {
    for (let bar = 1; bar <= 3; bar++) {
      const module = side === `after` ? end + 3 * bar - 1 : 12 - 3 * bar;
      const from = y * image.width + module * 3;
      image.data.fill(tone, from, from + 3);
    }
  }
  return image;
};

describe(`the options of a decoder that takes names`, () => {
  it.each([
    [
      `code_11`,
      encodeLinear(`code11`, `123-45`, CHECKED),
      { code11: { checkCharacters: 2 } }
    ],
    [
      `msi`,
      encodeLinear(`msi`, `12345`, { ...CHECKED, checktype: `mod10` }),
      { msi: { checkDigits: `mod_10_10`, lengths: [5] } }
    ],
    [
      `telepen`,
      encodeLinear(`telepennumeric`, `1234`),
      { telepen: { numeric: true } }
    ]
  ] as const)(
    `reach the reader of %s, or a caller who says what the labels are is not heard`,
    (format, bars, options) => {
      const readWith = (given: LinearDecoderOptions): string | undefined =>
        createLinearDecoder({
          timeBudgetMs: 0,
          formats: [format],
          ...given
        }).decode(renderWidths(bars))?.value;
      const usual = { msi: { lengths: [5] } };
      expect(readWith(usual)).toBeDefined();
      expect(readWith(options)).not.toBe(readWith(usual));
    }
  );
});

describe(`what the light says of a symbol between clear spaces`, () => {
  it.each([
    [`MSI`, msi({ lengths: LENGTHS }), drawMsi(`12345`), `12345`],
    [`Telepen`, telepen(), encodeLinear(`telepen`, `AB-1`), `AB-1`]
  ])(
    `is that %s does not start or end beside bars too faint for the threshold, because a blurred symbol would be read as its first half`,
    (_, symbology, bars, value) => {
      // WHY: 2924580 came back as 29245. Its last digits are thin bars between wide spaces, and in a blurred picture those are hardly grey.
      for (const side of [`before`, `after`] as const) {
        const faint = withBarsBeside(bars, side, 150);
        expect(decode(symbology, faint)).toBeUndefined();
        // Marks on the paper are not bars.
        const marks = withBarsBeside(bars, side, 230);
        expect(decode(symbology, marks)).toBe(value);
      }
    }
  );

  it(`is that one faint bar close to its end is enough, because the next one may be lighter still`, () => {
    const bars = encodeLinear(`telepen`, `AB-1`);
    const image = renderWidths(bars, { scale: 4, quiet: 12 });
    const end = 4 * (12 + bars.reduce((sum, width) => sum + width, 0));
    expect(decode(telepen(), image)).toBe(`AB-1`);
    for (let y = 0; y < image.height; y++) {
      const from = y * image.width + end + 7;
      image.data.fill(150, from, from + 4);
    }
    expect(decode(telepen(), image)).toBeUndefined();
  });

  it(`is not whether the ink of a Telepen adds up, because its check has no need of that and small ones would be lost`, () => {
    const bars = encodeLinear(`telepen`, `AB-1`);
    const image = photograph(bars, { scale: 1.6, soft: 2.6 });
    expect(decode(telepen(), image)).toBe(`AB-1`);
  });

  it.each([
    [`4279055`, `427905-`, code11(), `code11`, 2.1, 2.3],
    [`11204879`, `9120-879`, code11(), `code11`, 2.7, 3.3],
    [`718813`, `718993`, msi({ lengths: LENGTHS }), `msi`, 3, 4]
  ] as const)(
    `is that %s is not %s, whose check digit is right as well, because the bars do not hold the ink it would have`,
    (value, mistaken, symbology, encoder, scale, soft) => {
      // WHY: where edges are this soft a run comes out a pixel wider or narrower in every row, and two such runs make two other digits.
      const options =
        encoder === `msi` ? { ...CHECKED, checktype: `mod10` } : CHECKED;
      const bars = encodeLinear(encoder, value, options);
      const narrow = bars.map((width) => Math.min(width, 2));
      const image = photograph(narrow, { scale, soft });
      const believing: Symbology = {
        ...symbology,
        read: (row) => {
          const match = symbology.read(row);
          return match && { ...match, refused: false };
        }
      };
      expect(decode(believing, image)).toBe(mistaken);
      expect(decode(symbology, image)).toBeUndefined();
      // In focus it is read.
      expect(decode(symbology, photograph(narrow, { scale, soft: 1 }))).toBe(
        value
      );
    }
  );
});
