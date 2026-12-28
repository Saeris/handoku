import {
  encodeCode128,
  encodeCode39,
  encodeCode93,
  encodeGS1DataBarExpanded,
  encodeGS1DataBarLimited,
  encodeGS1DataBarOmni
} from "etiket";
import { describe, expect, it } from "vite-plus/test";
import {
  G_CODES,
  L_CODES,
  PARITY_PATTERNS,
  R_CODES,
  checkDigit
} from "../linear/patterns.js";
import { codabar } from "../linear/symbologies/codabar.js";
import { code128 } from "../linear/symbologies/code-128.js";
import { code39 } from "../linear/symbologies/code-39.js";
import { code93 } from "../linear/symbologies/code-93.js";
import { databar } from "../linear/symbologies/databar.js";
import { databarExpanded } from "../linear/symbologies/databar-expanded.js";
import { databarLimited } from "../linear/symbologies/databar-limited.js";
import { eanUpc } from "../linear/symbologies/ean-upc.js";
import { itf } from "../linear/symbologies/itf.js";
import type { ScanRow } from "../linear/symbology.js";
import { randoms, widthsOf } from "./helpers/linear.js";

/** Clear space on either side of every symbol here, in modules. */
const QUIET = 10;

/** A row from the widths of its runs, the first of them light. */
const rowOf = (widths: readonly number[]): ScanRow => {
  const edges = [0];
  for (const width of widths) edges.push((edges.at(-1) ?? 0) + width);
  return {
    count: widths.length,
    widths: Int32Array.from(widths),
    edges: Int32Array.from(edges)
  };
};

/**
 * The row a camera sees of a symbol `scale` pixels to the module, its bars wider than drawn by `growth` modules, every edge on a whole pixel.
 */
const photographed = (
  modules: readonly number[],
  scale: number,
  growth: number
): ScanRow => {
  const edges = [0];
  let position = QUIET;
  for (let i = 0; i <= modules.length; i++) {
    const shift = (i % 2 === 0 ? -growth : growth) / 2;
    edges.push(Math.round((position + shift) * scale));
    position += modules[i] ?? 0;
  }
  edges.push(Math.round((position + QUIET) * scale));
  return rowOf(edges.slice(1).map((edge, i) => edge - edges[i]));
};

const ean13 = (code: string): number[] => {
  const digits = Array.from(code, Number);
  const parity = PARITY_PATTERNS[digits[0]];
  const left = digits
    .slice(1, 7)
    .flatMap((digit, i) => (parity[i] === 1 ? G_CODES : L_CODES)[digit]);
  const right = digits.slice(7).flatMap((digit) => R_CODES[digit]);
  return widthsOf(`101${left.join(``)}01010${right.join(``)}101`);
};

const ean8 = (code: string): number[] => {
  const digits = Array.from(code, Number);
  const left = digits.slice(0, 4).flatMap((digit) => L_CODES[digit]);
  const right = digits.slice(4).flatMap((digit) => R_CODES[digit]);
  return widthsOf(`101${left.join(``)}01010${right.join(``)}101`);
};

const { read } = eanUpc();

describe(`a product code too small to be sure of`, () => {
  it(`is not another product, in the photograph that was`, () => {
    // WHY: 5029730074254 on a sandwich label, 1.2 pixels to the module, came back as 6122238072254. Seven rows of the picture had these very widths, so they agreed. From the DEAL set (T. Do and D. Kim, CC BY 4.0).
    const label =
      `24 1 1 2 3 2 2 1 2 3 1 2 2 2 1 3 2 3 1 3 1 5 1 1 1 2 2 4 1 1 1 1 2 3 3 1 1 1 4 1 2 2 1 3 3 2 1 3 2 1 3 3 2 1 1 4 2 1 2 1 24`
        .split(` `)
        .map(Number);
    expect(read(rowOf(label))).toBeNull();
  });

  it(`is read as what it says or not at all, down to a pixel to the module`, () => {
    // WHY: the digits that pass the check digit by chance are somebody's product. One symbol in two thousand at these sizes used to.
    const next = randoms(1);
    const wrong: string[] = [];
    let right = 0;
    for (let trial = 0; trial < 20_000; trial++) {
      const digits = Array.from({ length: 12 }, () => Math.floor(next() * 10));
      digits[0] ||= 9;
      const code = [...digits, checkDigit(digits)].join(``);
      const scale = 1 + next() * 1.5;
      const growth = (next() - 0.5) / 2;
      const match = read(photographed(ean13(code), scale, growth));
      if (match?.value === code) right++;
      else if (match) wrong.push(`${code} read as ${match.value}`);
    }
    expect(wrong).toEqual([]);
    // Refusing them all would pass as well.
    expect(right).toBeGreaterThan(8000);
  });

  it.each([
    [`8671197077070`, 1.98, 0.2, `8611197011070`],
    [`8883737388496`, 1.98, 0.22, `8823737322496`],
    [`9783452023933`, 2.12, 0.19, `6783172023933`]
  ])(
    `does not take a 7 for a 1 or an 8 for a 2 because the ink has spread: %s`,
    (code, scale, growth, mistaken) => {
      // WHY: the two of a pair have their edges in the same places and differ only in how thick the bars are, which is what ink changes. Each of these was read as the other number, whose check digit is right.
      const value = read(photographed(ean13(code), scale, growth))?.value;
      expect(value).not.toBe(mistaken);
      expect([code, undefined]).toContain(value);
    }
  );

  it(`measures the ink by the guards when nearly every digit is a 1, 2, 7 or 8`, () => {
    // WHY: those digits say nothing about the ink, and with only the others to go by this was 1880222122785.
    const row = photographed(ean13(`1820228122785`), 1.69, -0.24);
    expect(read(row)).toBeNull();
  });

  it(`is refused when the next number fits nearly as well, though it would be right this time`, () => {
    // WHY: it is right this time by luck. Two digits decide it, since one wrong digit alone fails the check.
    expect(read(photographed(ean13(`8671197077070`), 1.98, 0.2))).toBeNull();
    const clearer = photographed(ean13(`8883737388496`), 1.98, 0.22);
    expect(read(clearer)?.value).toBe(`8883737388496`);
  });

  it(`is not read under one and a half pixels to the module, where a rounded edge is most of one`, () => {
    // WHY: with no such limit the short ones still come back wrong: these as 96907887, 10020678 and 00193887.
    for (const [code, growth] of [
      [`96907221`, 0.09],
      [`10080672`, -0.06],
      [`00193221`, 0.06]
    ] as const) {
      expect(read(photographed(ean8(code), 1.28, growth))).toBeNull();
    }
    expect(read(photographed(ean13(`2242087358744`), 1.45, 0.22))).toBeNull();
    expect(read(photographed(ean13(`1402284621046`), 1.52, 0.01))?.value).toBe(
      `1402284621046`
    );
  });
});

describe(`a stretch of a Code 128 that passes the check digit`, () => {
  it.each([
    [`digits that fit badly`, `47188846`, 2.18, -0.08],
    [`digits that fit badly`, `TX:O`, 3.06, -0.04],
    [`guards that fit badly`, `52272915`, 2.3, 0.2],
    [`digits of uneven width`, `29538762`, 2.09, 0.03]
  ])(`is given away by %s: %s`, (_, text, scale, growth) => {
    // WHY: any four runs are nearest to some digit, so being nearest is no evidence. Each of these came back as a product with one of the limits off.
    expect(read(photographed(encodeCode128(text), scale, growth))).toBeNull();
  });
});

/** What each format opted into is drawn and read by. */
const OPTED_INTO = {
  code_128: { encode: encodeCode128, reader: code128() },
  code_39: { encode: encodeCode39, reader: code39() },
  code_93: { encode: encodeCode93, reader: code93() },
  databar: { encode: encodeGS1DataBarOmni, reader: databar() },
  databar_expanded: {
    // A weighed article, whose identifiers are always the same two.
    encode: (text: string) =>
      encodeGS1DataBarExpanded(
        `(01)${text.slice(2, 16)}(3103)${text.slice(20)}`
      ),
    reader: databarExpanded()
  },
  databar_limited: { encode: encodeGS1DataBarLimited, reader: databarLimited() }
};
type OptedInto = keyof typeof OPTED_INTO;

const readSmall = (
  format: OptedInto,
  text: string,
  scale: number,
  growth: number
): string | undefined => {
  const { encode, reader } = OPTED_INTO[format];
  return reader.read(photographed(encode(text), scale, growth))?.value;
};

describe(`a symbol of another format too small to be sure of`, () => {
  it.each([
    [`code_128`, `IPCH`, 1.14, 0.01, `IP%+`],
    [`code_128`, ` bKO`, 1.31, -0.02, `Db?O`],
    [`code_128`, `IeGG`, 1.32, 0.01, `FeGG`],
    // A character and the check are enough to be wrong together, so it is two and not three that count.
    [`code_128`, `TKQ+`, 1.36, -0.09, `TKQ@`],
    [`code_93`, `+1RU`, 1.08, -0.02, `+2RU`],
    [`code_93`, `CXG-`, 1.09, 0, `BXJY`],
    [`databar`, `04398307274627`, 1.16, 0.06, `39303038792568`],
    [`databar`, `07467823033791`, 1.32, -0.24, `09134336786664`],
    [
      `databar_expanded`,
      `01964640980033863103021574`,
      1.62,
      -0.15,
      `01964313931246653103013382`
    ],
    [
      `databar_expanded`,
      `01992655458797483103001132`,
      1.24,
      -0.22,
      `01992443174397483103001132`
    ],
    [`databar_limited`, `19722051676543`, 1.21, -0.17, `19300942096481`],
    [`databar_limited`, `00579777373841`, 1.12, 0.02, `07710748635107`]
  ] as const)(
    `is not another one that passes the check: %s %s`,
    (format, text, scale, growth, mistaken) => {
      // WHY: each came back as the other, check characters and all, because the characters were rounded to one at a time and the next one along was as near.
      const value = readSmall(format, text, scale, growth);
      expect(value).not.toBe(mistaken);
      expect([text, undefined]).toContain(value);
    }
  );

  it.each([
    [`4%J`, 1.22, -0.02, `47J`],
    [`I+1`, 1.22, -0.05, `I-1`],
    [`8%X`, 1.22, -0.04, `87X`]
  ])(
    `does not take a narrow bar for a wide one because its own character has none to compare: Code 39 %s`,
    (text, scale, growth, mistaken) => {
      // WHY: `%`, `+`, `$` and `/` have no wide bars, so bars of one and two pixels looked like the two sizes, and there is no check character to object.
      const value = readSmall(`code_39`, text, scale, growth);
      expect(value).not.toBe(mistaken);
      expect([text, undefined]).toContain(value);
    }
  );

  it.each([
    [`code_128`, `07GG`, 1.64, 0.22],
    [`code_93`, `RJV1`, 1.62, 0.08],
    // Two wrong characters cannot pass both checks of a short Code 93, so it may be less clear than a Code 128.
    [`code_93`, `UJ 9`, 1.78, 0.12],
    // Read only since the ink is measured over the whole symbol.
    [`code_128`, `FDGE`, 1.54, 0.24],
    [`code_93`, `J2TO`, 1.79, -0.15],
    [`databar`, `05556405911380`, 1.65, 0.19],
    [`databar_expanded`, `01964640980033863103021574`, 1.9, 0],
    [`databar_limited`, `19722051676543`, 1.9, -0.17],
    // The next three are lost when the ink is not measured and taken off.
    [`databar`, `09959702311628`, 1.77, -0.22],
    [`databar_expanded`, `01919061481912233103021486`, 1.9, -0.23],
    [`databar_limited`, `17939779032243`, 2.1, 0.23],
    // And these when a finder may not be out by a module, which is a pixel here.
    [`databar`, `00422472924040`, 1.95, -0.18],
    [`databar_expanded`, `01955677230695573103020147`, 2.2, -0.15],
    [`code_39`, `XVS`, 1.01, -0.02],
    [`code_39`, `C C`, 1.53, 0.11]
  ] as const)(
    `is still read where it is clear enough, or refusing everything would pass: %s %s`,
    (format, text, scale, growth) => {
      expect(readSmall(format, text, scale, growth)).toBe(text);
    }
  );

  it.each([
    [`code_128`, 1500],
    [`code_39`, 1500],
    [`code_93`, 1500],
    [`databar`, 500],
    [`databar_expanded`, 500],
    [`databar_limited`, 500]
  ] as const)(
    `is read as what it says or not at all, down to a pixel to the module: %s`,
    (format, least) => {
      // WHY: nobody notices a tracking number that is off by two characters.
      const next = randoms(3);
      const wrong: string[] = [];
      let right = 0;
      for (let trial = 0; trial < 4000; trial++) {
        const digits = Array.from({ length: 13 }, () =>
          Math.floor(next() * 10)
        );
        digits[0] = 0;
        if (format === `databar_expanded`) digits[0] = 9;
        const gtin = [...digits, checkDigit(digits)].join(``);
        const text =
          format === `databar` || format === `databar_limited`
            ? gtin
            : format === `databar_expanded`
              ? `01${gtin}31030${trial + 10_000}`
              : digits.slice(0, 6).join(``);
        const scale = 1 + next() * 1.5;
        const value = readSmall(format, text, scale, (next() - 0.5) / 2);
        if (value === text) right++;
        else if (value !== undefined) wrong.push(`${text} read as ${value}`);
      }
      expect(wrong).toEqual([]);
      expect(right).toBeGreaterThan(least);
    }
  );
});

describe(`a DataBar Expanded whose check character is one of two that fit as well`, () => {
  it(`is refused though it would be right this time, because the check character says how the others are to be read`, () => {
    expect(
      readSmall(`databar_expanded`, `01921502921583903103025801`, 1.65, 0.01)
    ).toBeUndefined();
  });
});

describe(`a DataBar Limited with a module taken from some elements and given to others`, () => {
  it.each([
    [
      `12697722590824`,
      `24 4 4 4 6 9 10 6 3 3 3 4 2 2 3 2 3 2 3 7 3 2 2 2 6 2 5 1 3 2 2 10 3 2 7 2 8 2 5 5 3 4 5 4 3 2 23`
    ],
    [
      `18380984145478`,
      `18 2 2 4 1 2 7 3 2 3 2 9 2 2 4 4 3 1 2 4 2 1 3 1 4 1 4 3 3 1 2 2 9 1 12 3 2 2 4 1 3 1 2 3 2 2 17`
    ]
  ])(`is refused where the checksum cannot see it: %s`, (code, label) => {
    // WHY: the weights of some elements add up to those of others modulo 89, so a single character can be wrong and the check still agree. These rows came back as 14703219171112 and 12850590579715.
    const row = rowOf(label.split(` `).map(Number));
    expect([code, undefined]).toContain(databarLimited().read(row)?.value);
  });
});

describe(`a DataBar Limited whose edges are out by different amounts`, () => {
  it(`is refused when two characters are nearly as good another way`, () => {
    // WHY: two wrong characters pass the check one time in 89. This one came back as 03113942893320.
    const row = rowOf(
      `19 2 6 2 4 2 5 2 2 1 4 3 7 2 1 4 3 1 2 2 1 2 3 4 3 2 4 2 2 2 1 6 1 8 3 2 1 6 1 2 6 3 1 4 3 1 17`
        .split(` `)
        .map(Number)
    );
    expect([`03113935523272`, undefined]).toContain(
      databarLimited().read(row)?.value
    );
  });
});

describe(`an ITF two pixels to the module`, () => {
  it(`is not found to hold a DataBar Limited, because there is an end to what rounding explains`, () => {
    // WHY: a pixel is half a module here, so nearly any bars would fit if all of it were allowed. In this whole one of 22 digits the row read as 14055337246037.
    const row = rowOf(
      `23 2 2 7 7 2 2 3 7 6 3 6 3 2 2 2 3 7 2 2 7 2 7 7 2 3 7 2 2 2 7 7 2 7 2 3 7 2 7 2 2 7 2 7 3 2 2 2 7 7 2 2 7 7 3 6 7 2 3 2 2 7 7 2 7 2 3 2 2 7 2 7 7 2 3 2 7 6 7 7 3 2 2 2 7 7 7 7 2 2 3 2 2 2 3 2 2 7 7 2 3 2 7 6 7 2 7 3 2 2 3 6 3 6 3 2 2 2 24`
        .split(` `)
        .map(Number)
    );
    expect(databarLimited().read(row)).toBeNull();
  });
});

describe(`a Code 93 of more than fourteen characters`, () => {
  it(`has to be as clear as a Code 128, because two wrong characters can pass both its checks`, () => {
    // WHY: the weights of the two checks start again at different places, and from fifteen characters on there are pairs that satisfy both.
    const text = `KGLFAIMSFAX2FT55`;
    expect(readSmall(`code_93`, text, 1.69, -0.21)).toBeUndefined();
    expect(readSmall(`code_93`, text, 3, 0)).toBe(text);
  });
});

describe(`characters of whole modules that spell something in narrow and wide`, () => {
  const sixDigits = itf({ lengths: [6], checkDigit: false });

  it.each([
    [`codabar`, `YZF/Z`, 1.18, -0.23, codabar()],
    [`codabar`, `JNLJC`, 1.25, -0.11, codabar()],
    [`itf`, `ML`, 1.06, 0.02, sixDigits],
    [`itf`, `8S`, 1.45, 0.23, sixDigits]
  ])(
    `are not %s, because their runs are not two sizes: Code 93 %s`,
    (_, text, scale, growth, reader) => {
      // WHY: neither format has a check character, so nothing else would object. Each came back as a number.
      const row = photographed(encodeCode93(text), scale, growth);
      expect(reader.read(row)).toBeNull();
    }
  );
});
