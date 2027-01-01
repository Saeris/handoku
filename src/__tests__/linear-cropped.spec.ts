import {
  encodeCodabar,
  encodeCode128,
  encodeCode39,
  encodeCode93,
  encodeGS1DataBarExpanded,
  encodeGS1DataBarLimited,
  encodeGS1DataBarOmni,
  encodeITF
} from "etiket";
import { describe, expect, it } from "vite-plus/test";
import { createLinearDecoder } from "../linear/decoder.js";
import {
  G_CODES,
  L_CODES,
  PARITY_PATTERNS,
  R_CODES,
  UPC_E_PARITY,
  checkDigit,
  expandUpcE
} from "../linear/patterns.js";
import type { PostalFormat } from "../postal/decode-bars.js";
import type { BarcodeFormat, GrayImage } from "../types.js";
import { encodeLinear } from "./helpers/bwip.js";
import { randoms, renderWidths, widthsOf } from "./helpers/linear.js";

/** Clear space on either side of every picture here, in modules. */
const QUIET = 10;
const HEIGHT = 10;

/** The columns of a picture that a frame `width` wide sees from `left`. */
const frame = (
  { data, width: full, height }: GrayImage,
  left: number,
  width: number
): GrayImage => {
  const seen = new Uint8ClampedArray(width * height);
  for (let y = 0; y < height; y++) {
    seen.set(
      data.subarray(y * full + left, y * full + left + width),
      y * width
    );
  }
  return { data: seen, width, height };
};

const withCheck = (digits: readonly number[]): number[] => [
  ...digits,
  checkDigit(digits)
];

const ean13 = (digits: readonly number[]): number[] => {
  const parity = PARITY_PATTERNS[digits[0]];
  const left = digits
    .slice(1, 7)
    .flatMap((digit, i) => (parity[i] === 1 ? G_CODES : L_CODES)[digit]);
  const right = digits.slice(7).flatMap((digit) => R_CODES[digit]);
  return widthsOf(`101${left.join(``)}01010${right.join(``)}101`);
};

const upcA = (code: string): number[] => ean13(Array.from(`0${code}`, Number));

const numbers = (next: () => number, length: number): number[] =>
  Array.from({ length }, () => Math.floor(next() * 10));

const letters = (
  next: () => number,
  length: number,
  count: number,
  from = 32
): string =>
  Array.from({ length }, () =>
    String.fromCharCode(from + Math.floor(next() * count))
  ).join(``);

/** A symbol of each format from a source of random numbers, and what it says. */
const SOURCES: Readonly<
  Record<
    Exclude<
      BarcodeFormat,
      | "qr_code"
      | "micro_qr_code"
      | "rm_qr_code"
      | "data_matrix"
      | "aztec"
      | "pdf417"
      | "maxi_code"
      | "micro_pdf417"
      | "han_xin"
      | "dx_film_edge"
      | PostalFormat
    >,
    (next: () => number) => readonly [readonly number[], string]
  >
> = {
  ean_13: (next) => {
    const digits = withCheck([
      1 + Math.floor(next() * 9),
      ...numbers(next, 11)
    ]);
    return [ean13(digits), digits.join(``)];
  },
  upc_a: (next) => {
    const digits = withCheck(numbers(next, 11));
    return [ean13([0, ...digits]), digits.join(``)];
  },
  ean_8: (next) => {
    const digits = withCheck(numbers(next, 7));
    const left = digits.slice(0, 4).flatMap((digit) => L_CODES[digit]);
    const right = digits.slice(4).flatMap((digit) => R_CODES[digit]);
    return [
      widthsOf(`101${left.join(``)}01010${right.join(``)}101`),
      digits.join(``)
    ];
  },
  upc_e: (next) => {
    const digits = numbers(next, 6);
    const full = expandUpcE(digits, 0) ?? [];
    const parity = UPC_E_PARITY[full[11]];
    const bars = digits.flatMap(
      (digit, i) => (parity[i] === 1 ? G_CODES : L_CODES)[digit]
    );
    return [widthsOf(`101${bars.join(``)}010101`), full.join(``)];
  },
  code_128: (next) => {
    const text = letters(next, 3 + Math.floor(next() * 12), 95);
    return [encodeCode128(text), text];
  },
  code_39: (next) => {
    const text = letters(next, 2 + Math.floor(next() * 8), 26, 65);
    return [encodeCode39(text), text];
  },
  code_93: (next) => {
    const text = letters(next, 2 + Math.floor(next() * 8), 26, 65);
    return [encodeCode93(text), text];
  },
  codabar: (next) => {
    const text = numbers(next, 3 + Math.floor(next() * 10)).join(``);
    return [encodeCodabar(text), text];
  },
  itf: (next) => {
    const text = withCheck(numbers(next, 13)).join(``);
    return [encodeITF(text), text];
  },
  databar: (next) => {
    const text = withCheck([0, ...numbers(next, 12)]).join(``);
    return [encodeGS1DataBarOmni(text), text];
  },
  databar_expanded: (next) => {
    const batch = letters(next, 1 + Math.floor(next() * 12), 26, 65);
    return [encodeGS1DataBarExpanded(`(10)${batch}`), `10${batch}`];
  },
  databar_limited: (next) => {
    const digits = withCheck([Math.floor(next() * 2), ...numbers(next, 12)]);
    const text = digits.join(``);
    return [encodeGS1DataBarLimited(text).slice(0, 45), text];
  },
  code_11: (next) => {
    const text = numbers(next, 4 + Math.floor(next() * 12)).join(``);
    return [encodeLinear(`code11`, text, { includecheck: true }), text];
  },
  msi: (next) => {
    const text = numbers(next, 4 + Math.floor(next() * 12)).join(``);
    const options = { includecheck: true, checktype: `mod10` };
    return [encodeLinear(`msi`, text, options), text];
  },
  telepen: (next) => {
    const text = letters(next, 1 + Math.floor(next() * 12), 95);
    return [encodeLinear(`telepen`, text), text];
  },
  code_32: (next) => {
    const digits = numbers(next, 8);
    let sum = 0;
    for (const [i, digit] of digits.entries()) {
      sum += i % 2 === 0 ? digit : 2 * digit - (digit > 4 ? 9 : 0);
    }
    const text = digits.join(``);
    return [encodeLinear(`code32`, text), `A${text}${sum % 10}`];
  },
  pzn: (next) => {
    // The last digit for a check that is never ten.
    const digits = [...numbers(next, 6), 0];
    const weighed = digits.reduce((sum, digit, i) => sum + digit * (i + 1), 0);
    digits[6] = weighed % 11 === 10 ? 1 : 0;
    const text = digits.join(``);
    const check = (weighed + 7 * digits[6]) % 11;
    return [encodeLinear(`pzn`, text, { pzn8: true }), `${text}${check}`];
  }
};

const FORMATS = Object.keys(SOURCES) as (keyof typeof SOURCES)[];

/** Every length an MSI is drawn with here, which is the most a caller could let through. */
const MSI = { lengths: Array.from({ length: 12 }, (_, i) => i + 4) };

/** The decoder as it comes, one with everything, and one for each format on its own, which has nothing to outvote a wrong reading. */
const DECODERS = [
  [`the default formats`, createLinearDecoder({ timeBudgetMs: 0 })],
  [
    `every format`,
    createLinearDecoder({ timeBudgetMs: 0, formats: FORMATS, msi: MSI })
  ],
  ...FORMATS.map(
    (format) =>
      [
        `${format} alone`,
        createLinearDecoder({ timeBudgetMs: 0, formats: [format], msi: MSI })
      ] as const
  )
] as const;

/**
 * Each picked because the decoder got a frame of it wrong when the edge of the frame still counted as clear space.
 *
 * All but `upc_e`: in a hundred seeds nothing read a piece of one as something else, being the shortest symbol there is. The ones after `databar` are later than that, and theirs are any.
 */
const SEEDS: Readonly<Record<keyof typeof SOURCES, number>> = {
  ean_13: 2,
  upc_a: 2,
  ean_8: 76,
  upc_e: 1,
  code_128: 4,
  code_39: 297,
  code_93: 122,
  codabar: 16,
  itf: 212,
  databar: 42,
  databar_expanded: 1,
  databar_limited: 1,
  code_11: 1,
  msi: 1,
  telepen: 1,
  code_32: 1,
  pzn: 1
};

describe(`a symbol held too close to fit the frame`, () => {
  it.each([
    [`537927169164`, 5, 123, 349],
    [`335911641753`, 4, 94, 281],
    [`318420960362`, 4, 87, 274]
  ])(
    `does not turn the middle of UPC-A %s into a short code of its own`,
    (code, scale, left, width) => {
      const image = frame(renderWidths(upcA(code), { scale }), left, width);
      for (const [name, decoder] of DECODERS) {
        const symbol = decoder.decode(image);
        expect(symbol && `${name}: ${symbol.value}`).toBeNull();
      }
    }
  );

  it(`does not turn the README's own example into another product, wherever the frame cuts it`, () => {
    // WHY: an application looks up what it is given, and 60002914 is somebody's product.
    const scale = 4;
    const whole = renderWidths(upcA(`036000291452`), { scale, height: HEIGHT });
    const decoder = createLinearDecoder({ timeBudgetMs: 0 });
    const wrong = new Set<string>();
    for (let width = 60 * scale; width < 95 * scale; width += 4) {
      const last = (QUIET + 95) * scale - width;
      for (let left = QUIET * scale; left <= last; left += 2) {
        const symbol = decoder.decode(frame(whole, left, width));
        if (symbol !== null && symbol.value !== `036000291452`) {
          wrong.add(symbol.value);
        }
      }
    }
    expect([...wrong]).toEqual([]);
  });

  it.each(
    FORMATS.filter(
      (format) => format !== `databar` && format !== `databar_expanded`
    )
  )(
    `is not read when either end is at the edge of the frame, because the rest may be behind it: %s`,
    (format) => {
      const [widths, value] = SOURCES[format](randoms(3));
      const scale = 3;
      const whole = renderWidths(widths, { scale, height: 20 });
      const decoder = createLinearDecoder({
        timeBudgetMs: 0,
        formats: [format],
        msi: MSI
      });
      const cut = (QUIET - 1) * scale;
      expect(decoder.decode(whole)?.value).toBe(value);
      if (format !== `databar_limited`) {
        // That one has its clear space on the right alone, and does with a module of paper on its left.
        expect(decoder.decode(frame(whole, cut, whole.width - cut))).toBeNull();
      }
      expect(decoder.decode(frame(whole, 0, whole.width - cut))).toBeNull();
    }
  );

  it.each(FORMATS)(
    `is read as what it says or not at all, cut at one end or both: %s`,
    (format) => {
      // WHY: every row is cut in the same place, so rows agreeing says nothing here. Only what is in the row can tell a piece of a symbol from a symbol.
      const next = randoms(SEEDS[format]);
      const wrong: string[] = [];
      for (let trial = 0; trial < 60; trial++) {
        const [widths, value] = SOURCES[format](next);
        const scale = 2 + Math.floor(next() * 3);
        const whole = renderWidths(widths, { scale, height: HEIGHT });
        const [from, to] = [QUIET * scale, whole.width - QUIET * scale];
        const seen = Math.floor((to - from) * (0.4 + 0.55 * next()));
        const offset = Math.floor(next() * (to - from - seen));
        const cuts = [
          frame(whole, from + offset, seen),
          frame(whole, 0, from + seen),
          frame(whole, to - seen, from + seen)
        ];
        for (const image of cuts) {
          for (const [name, decoder] of DECODERS) {
            const symbol = decoder.decode(image);
            if (symbol !== null && symbol.value !== value) {
              wrong.push(
                `${value} by ${name}: ${symbol.format} ${symbol.value}`
              );
            }
          }
        }
      }
      expect(wrong).toEqual([]);
    },
    30_000
  );
});

describe(`a whole symbol of another kind`, () => {
  it(`is not a product code, though a stretch of it passes the check digit`, () => {
    // WHY: nothing is cut here, and a shipping label is in the frame as often as the product. Only the size of the digits gives it away, being seven modules each in the one and anything in the other.
    const parcels = [`42494727`, `47062825`].map((text) =>
      renderWidths(encodeCode128(text), { height: HEIGHT })
    );
    const fruit = renderWidths(encodeGS1DataBarOmni(`02523273973256`), {
      height: HEIGHT
    });
    for (const [name, decoder] of DECODERS) {
      for (const [image, own] of [
        [parcels[0], `42494727`],
        [parcels[1], `47062825`],
        [fruit, `02523273973256`]
      ] as const) {
        const read = decoder.decode(image)?.value ?? own;
        expect(`${name}: ${read}`).toBe(`${name}: ${own}`);
      }
    }
  });
});
