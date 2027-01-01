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
import { describe, expect, it, vi } from "vite-plus/test";
import { composeLinearDecoder } from "../linear/compose.js";
import { createLinearDecoder } from "../linear/decoder.js";
import {
  G_CODES,
  L_CODES,
  PARITY_PATTERNS,
  R_CODES,
  UPC_E_PARITY
} from "../linear/patterns.js";
import { code128 } from "../linear/symbologies/code-128.js";
import { eanUpc } from "../linear/symbologies/ean-upc.js";
import type { Symbology, SymbologyMatch } from "../linear/symbology.js";
import type { BarcodeFormat, GrayImage } from "../types.js";
import { encodeLinear } from "./helpers/bwip.js";
import {
  noise,
  place,
  renderWidths,
  rotate,
  widthsOf
} from "./helpers/linear.js";

/** An EAN-13 as widths. A UPC-A is one that starts with zero. */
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

/** The six digits of a UPC-E and the check digit its parity spells. */
const upcE = (digits: readonly number[], check: number): number[] =>
  widthsOf(
    `101${digits
      .flatMap(
        (digit, i) => (UPC_E_PARITY[check][i] === 1 ? G_CODES : L_CODES)[digit]
      )
      .join(``)}010101`
  );

const SAMPLES: readonly (readonly [BarcodeFormat, readonly number[]])[] = [
  [`ean_13`, ean13(`5901234123457`)],
  [`upc_a`, ean13(`0036000291452`)],
  [`ean_8`, ean8(`96385074`)],
  [`upc_e`, upcE([1, 2, 3, 4, 5, 6], 5)],
  [`code_128`, encodeCode128(`WHERE`)],
  [`itf`, encodeITF(`00012345678905`)],
  [`code_39`, encodeCode39(`WHERE`)],
  [`codabar`, encodeCodabar(`12345`)],
  [`code_93`, encodeCode93(`WHERE`)],
  [`databar`, encodeGS1DataBarOmni(`2001234567890`)],
  [`databar_expanded`, encodeGS1DataBarExpanded(`(10)WHERE`)],
  [`databar_limited`, encodeGS1DataBarLimited(`0950110153000`).slice(0, 45)],
  [`code_11`, encodeLinear(`code11`, `12345678901`, { includecheck: true })],
  [
    `msi`,
    encodeLinear(`msi`, `1234567`, { includecheck: true, checktype: `mod10` })
  ],
  [`telepen`, encodeLinear(`telepen`, `WHERE`)],
  [`code_32`, encodeLinear(`code32`, `12345678`)],
  [`pzn`, encodeLinear(`pzn`, `1234567`, { pzn8: true })]
];

/** The fastest of several attempts, so that a machine busy with something else does not fail a timing test. */
const fastest = (attempt: () => void): number => {
  let best = Infinity;
  for (let i = 0; i < 5; i++) {
    const started = performance.now();
    attempt();
    best = Math.min(best, performance.now() - started);
  }
  return best;
};

describe(`the time budget`, () => {
  it(`is honoured while a large frame is still being prepared, so a preview does not stall on the worst ones`, () => {
    // WHY: it used to be looked at only once thresholding had finished, and on twelve megapixels of grain that alone took a hundred milliseconds whatever the budget.
    const frame = noise(4000, 3000, 3);
    const decoder = createLinearDecoder({ timeBudgetMs: 20 });
    expect(fastest(() => decoder.decode(frame))).toBeLessThan(30);
  });

  it(`is looked at before every row, because each symbology asked for adds work to one`, () => {
    // WHY: a clock that only reading moves. On a real one this passed with the check taken out, because preparing the first pass had already used up the budget.
    let now = 0;
    const clock = vi.spyOn(performance, `now`).mockImplementation(() => now);
    const slow = (symbology: Symbology): Symbology => ({
      ...symbology,
      read: (row) => {
        now++;
        return symbology.read(row);
      }
    });
    try {
      const decoder = composeLinearDecoder({
        timeBudgetMs: 20,
        symbologies: [slow(eanUpc()), slow(code128())]
      });
      expect(decoder.decode(noise(640, 480, 7))).toBeNull();
      // Two symbologies in two directions, so a row takes four, and the budget can be passed by no more than one row.
      expect(now).toBeGreaterThan(20);
      expect(now).toBeLessThanOrEqual(24);
    } finally {
      clock.mockRestore();
    }
  });

  it(`refuses a budget that is not one, rather than treating it as no limit`, () => {
    for (const timeBudgetMs of [Number.NaN, -1]) {
      expect(() => createLinearDecoder({ timeBudgetMs })).toThrow(/handoku:/);
    }
  });
});

describe(`composing a decoder`, () => {
  it(`reads exactly the symbologies it was given`, () => {
    const parcel = renderWidths(encodeCode128(`PARCEL-1`));
    const product = renderWidths(ean13(`5901234123457`));

    const both = composeLinearDecoder({ symbologies: [eanUpc(), code128()] });
    expect(both.decode(parcel)?.value).toBe(`PARCEL-1`);
    expect(both.decode(product)?.value).toBe(`5901234123457`);

    const parcels = composeLinearDecoder({ symbologies: [code128()] });
    expect(parcels.decode(parcel)?.value).toBe(`PARCEL-1`);
    expect(parcels.decode(product)).toBeNull();
  });

  it(`offers a line to what joins several rows only where no whole symbol was read in it, so that formats on one row see what they saw before`, () => {
    const product = renderWidths(ean13(`5901234123457`), { height: 8 });
    const match: SymbologyMatch = {
      value: `joined`,
      format: `databar`,
      start: 0,
      end: 1,
      error: 0,
      caution: 1,
      wanted: true
    };
    const stacking = (symbology: Symbology): Symbology => ({
      ...symbology,
      stack: {
        minimumRuns: 1,
        begin: () => (index) => ({
          match,
          first: { match, index },
          last: { match, index }
        })
      }
    });
    const decoder = composeLinearDecoder({ symbologies: [stacking(eanUpc())] });
    expect(decoder.decode(product)?.value).toBe(`5901234123457`);
    // It is there, and what it says is taken as soon as nothing else is read.
    const parcel = renderWidths(encodeCode128(`PARCEL-1`), { height: 8 });
    expect(decoder.decode(parcel)?.value).toBe(`joined`);
  });

  it(`refuses an image whose size does not match its data, as every entry point does`, () => {
    const decoder = composeLinearDecoder({ symbologies: [code128()] });
    expect(() =>
      decoder.decode({ data: new Uint8ClampedArray(10), width: 4, height: 4 })
    ).toThrow(/handoku:/);
  });
});

/** A picture forty rows tall in which `height` of them cross the bars. */
const glimpsed = (widths: readonly number[], height: number): GrayImage => {
  const symbol = renderWidths(widths, { height });
  return place(symbol, 0, 5, symbol.width, 40);
};

describe(`agreement`, () => {
  /** How many times the usual agreement each format needs. */
  const NEEDS = new Map<BarcodeFormat, number>([
    [`ean_13`, 1],
    [`upc_a`, 1],
    [`ean_8`, 2],
    [`upc_e`, 2],
    [`code_128`, 2],
    [`code_93`, 2],
    [`databar`, 2],
    [`databar_expanded`, 2],
    [`databar_limited`, 2],
    [`itf`, 4],
    [`code_39`, 4],
    [`codabar`, 4],
    [`code_11`, 4],
    [`msi`, 4],
    [`telepen`, 2],
    [`code_32`, 4],
    [`pzn`, 4]
  ]);

  it.each(SAMPLES)(
    `asks more rows of the formats with less to vouch for them: %s`,
    (format, widths) => {
      // WHY: only a full product code has been measured to need no more than two. At two rows a Code 93 of 1.2 pixels per module once came back as another one.
      const rows = 5 * (NEEDS.get(format) ?? 0);
      const decoder = createLinearDecoder({
        timeBudgetMs: 0,
        agreement: 5,
        formats: [format],
        msi: { lengths: [7] }
      });
      expect(decoder.decode(glimpsed(widths, rows))?.format).toBe(format);
      expect(decoder.decode(glimpsed(widths, rows - 1))).toBeNull();
    }
  );
});

/** Whether a row of twelve is one of the first five looked at. */
const isMiddle = (index: number): boolean => index > 3 && index < 9;

describe(`a reading that its symbology refused`, () => {
  const [width, height] = [120, 12];
  /** Light on dark and dark on light all the way, so that every row and every column has something in it. */
  const sheet = (tall: number): GrayImage => ({
    data: Uint8ClampedArray.from({ length: width * tall }, (_, i) =>
      ((i % width) + Math.floor(i / width)) % 4 < 2 ? 30 : 220
    ),
    width,
    height: tall
  });

  interface Said {
    readonly value: string;
    readonly format?: BarcodeFormat;
    readonly refused?: boolean;
    readonly start?: number;
    readonly error?: number;
  }

  /** Decode with a symbology that is told what to read: in a row by its place and how many times it was read before, in every column, in every row read backwards, and in the rows of the last pass, which are averaged. */
  const decode = (
    say: (index: number, pass: number) => Said,
    {
      column,
      backwards,
      averaged,
      tall = height
    }: {
      column?: Said;
      backwards?: Said;
      averaged?: Said;
      tall?: number;
    } = {}
  ) => {
    const image = sheet(tall);
    const times = new Map<number, number>();
    const told: Symbology = {
      minimumRuns: 1,
      read: ({ line }) => {
        if (line === undefined) return null;
        const index = line.offset / width;
        // Averaged rows are another picture.
        const isAveraged = line.data !== image.data;
        const pass = times.get(index) ?? 0;
        if (line.stride === 1) times.set(index, pass + 1);
        const said = {
          1: () => (isAveraged ? averaged : say(index, pass)),
          [-1]: () => backwards,
          [width]: () => column
        }[line.stride]?.();
        return said === undefined
          ? null
          : {
              format: `ean_13`,
              start: 10,
              end: (said.start ?? 10) + 40,
              error: 0,
              caution: 1,
              wanted: true,
              ...said
            };
      }
    };
    return composeLinearDecoder({
      timeBudgetMs: 0,
      symbologies: [told]
    }).decode(image);
  };

  /** What comes of it when some rows say `1` and are refused, and the others say `2`. */
  const against = (refusing: (index: number) => boolean) =>
    decode((index) =>
      refusing(index) ? { value: `1`, refused: true } : { value: `2` }
    )?.value;

  it(`is never returned, however many rows say it, and is not one of the rows that agree`, () => {
    // WHY: what makes a row refuse a number is the same in every row of a blurred picture, so how many say it means nothing.
    expect(decode(() => ({ value: `1`, refused: true }))).toBeNull();
    expect(
      decode((index) => ({ value: `1`, refused: index !== 6 }))
    ).toBeNull();
  });

  it(`stops those bars from being read as something else, on another row or by a later threshold`, () => {
    // WHY: under a reflection most rows were refused for the right number, and two that were not said a wrong one.
    expect(against((index) => index > 1)).toBeUndefined();
    expect(
      decode((_, pass) =>
        pass === 0 ? { value: `1`, refused: true } : { value: `2` }
      )
    ).toBeNull();
  });

  it(`is outvoted by more than twice as many rows that agree on something else, because one row with a scratch in it is not a reason to doubt the rest`, () => {
    // WHY: one thin bar rubbed out in one row of an EAN-13 leaves something like a UPC-E there, which was refused and then stood against the right number on every other row.
    expect(against((index) => index === 6)).toBe(`2`);
    expect(against((index) => index > 4 && index < 8)).toBe(`2`);
    // Four rows against eight.
    expect(against((index) => index > 4 && index < 9)).toBeUndefined();
  });

  it(`counts a row once, however many thresholds it was refused at`, () => {
    // WHY: two bad rows in five passes are two bad rows. Counted ten times over they would outweigh all the good ones.
    const symbol = decode((index, pass) => {
      if (index === 6 || index === 7) return { value: `1`, refused: true };
      return pass < 4 ? { value: `${index + 10}` } : { value: `2` };
    });
    expect(symbol?.value).toBe(`2`);
  });

  it(`is of another symbology if it names one, though it says the same`, () => {
    // WHY: a UPC-A and an EAN-13 with a zero before it are different answers to a caller.
    const refused = { value: `1`, format: `upc_a`, refused: true } as const;
    expect(
      decode((index) => (index > 2 ? refused : { value: `1` }))
    ).toBeNull();
  });

  it(`stands against averaged rows too, which count for as many as share no pixels`, () => {
    // WHY: the last pass is of the same rows of the same picture. Three rows next to each other are in the same averaged one, so against three of those they are one.
    const averaged = { value: `2` };
    const refused = { value: `1`, refused: true };
    expect(decode(() => refused, { averaged, tall: 28 })).toBeNull();
    const few = decode(
      (index, pass) =>
        index > 13 && index < 17 ? refused : { value: `${index} ${pass}` },
      { averaged, tall: 28 }
    );
    expect(few?.value).toBe(`2`);
  });

  it(`is all that its row has to say, though the row reads worse as something else the other way round`, () => {
    // WHY: which of two readings a row stands for is decided by its widths. The light would decide it if refusing the one let the other through.
    const backwards = { value: `2`, error: 1 };
    expect(decode(() => ({ value: `1` }), { backwards })?.value).toBe(`1`);
    expect(
      decode(() => ({ value: `1`, refused: true }), { backwards })
    ).toBeNull();
  });

  it(`does not stop the same number from rows whose light agrees`, () => {
    // WHY: most photographs with a refused row have better ones, and those are all that makes them readable. The outline is of the better ones only.
    const symbol = decode((index) => ({
      value: `1`,
      refused: index < 2 || isMiddle(index)
    }));
    expect(symbol?.value).toBe(`1`);
    const rows = symbol?.cornerPoints.map(({ y }) => y) ?? [];
    expect([Math.min(...rows), Math.max(...rows)]).toEqual([2, height]);
  });

  it(`says nothing about other bars, beside it or across it`, () => {
    // WHY: two barcodes in a picture are two barcodes, and a place along a column is not that place along a row.
    expect(
      decode((index) =>
        isMiddle(index)
          ? { value: `1`, refused: true }
          : { value: `2`, start: 60 }
      )?.value
    ).toBe(`2`);
    expect(
      decode(() => ({ value: `1`, refused: true }), {
        column: { value: `2` }
      })?.value
    ).toBe(`2`);
  });
});

describe(`agreement between averaged rows`, () => {
  it(`counts only rows that share no pixels, because one row of the picture is otherwise in seven of them`, () => {
    // WHY: the last pass blends each row with the three above and below it, so a single stray row that reads would agree with itself seven times.
    const widths = ean13(`5901234123457`);
    const read = (height: number): string | undefined =>
      createLinearDecoder({ timeBudgetMs: 0, agreement: 2 }).decode(
        glimpsed(widths, height)
      )?.value;
    expect(read(1)).toBeUndefined();
    // Two rows are two rows, and need no averaging.
    expect(read(2)).toBe(`5901234123457`);
    // Clear enough once averaged to be read at all, or the first of these would prove nothing.
    const once = createLinearDecoder({ timeBudgetMs: 0, agreement: 1 });
    expect(once.decode(glimpsed(widths, 1))?.value).toBe(`5901234123457`);
  });
});

describe(`where a symbol is`, () => {
  const [left, top, height] = [70, 45, 60];

  it.each(SAMPLES)(
    `is reported in the caller's image for %s, whichever way up it is, so an overlay lands on the bars`,
    (format, widths) => {
      // Off-centre in a sheet that is not square, so that a swapped axis or a wrong origin shows.
      const symbol = renderWidths(widths, { scale: 2, height, quiet: 10 });
      let image: GrayImage = place(symbol, left, top, symbol.width + 110, 150);
      let box = {
        x0: left + 20,
        x1: left + symbol.width - 20,
        y0: top,
        y1: top + height
      };
      const decoder = createLinearDecoder({
        timeBudgetMs: 0,
        formats: [format],
        msi: { lengths: [7] }
      });

      for (const turn of [0, 90, 180, 270]) {
        const corners = decoder.decode(image)?.cornerPoints ?? [];
        // Clockwise from the image's top left, not the symbol's.
        const outline = [
          [box.x0, box.y0],
          [box.x1, box.y0],
          [box.x1, box.y1],
          [box.x0, box.y1]
        ];
        expect(corners, `turned ${turn}`).toHaveLength(4);
        for (const [i, { x, y }] of corners.entries()) {
          // A DataBar's outermost modules are light, so its edge is a module off the bars.
          expect(Math.abs(x - outline[i][0]), `turned ${turn}`).toBeLessThan(5);
          expect(Math.abs(y - outline[i][1]), `turned ${turn}`).toBeLessThan(5);
        }

        box = {
          x0: image.height - box.y1,
          x1: image.height - box.y0,
          y0: box.x0,
          y1: box.x1
        };
        image = rotate(image);
      }
    }
  );
});

describe(`a product code inside another`, () => {
  it(`is not an EAN-8, though eight digits in the middle of this UPC-A pass every other test`, () => {
    // WHY: read off real packaging, in six photographs of ZXing's UPC-A set. The digits either side of the middle eight look like guards, and 39424310 has a valid check digit.
    const image = renderWidths(ean13(`0023942431015`));
    expect(
      createLinearDecoder({ timeBudgetMs: 0, formats: [`ean_8`] }).decode(image)
    ).toBeNull();
    const inner = composeLinearDecoder({
      timeBudgetMs: 0,
      symbologies: [eanUpc({ formats: [`ean_8`] })]
    });
    // The first digit spoilt, so that the UPC-A itself does not read and nothing stands in the way.
    const spoilt = ean13(`0023942431015`);
    spoilt[3] += 6;
    expect(inner.decode(renderWidths(spoilt))).toBeNull();
  });

  it(`needs clear space beside it in the picture, whether it is artwork or the edge of the frame that is too close`, () => {
    // WHY: the edge of the frame says nothing about what is behind it, and what is behind it may be the rest of a longer symbol.
    const decoder = createLinearDecoder({ timeBudgetMs: 0 });
    const widths = ean13(`0023942431015`);
    for (const surround of [0, 255]) {
      const read = (quiet: number): string | undefined =>
        decoder.decode(renderWidths(widths, { quiet, surround }))?.value;
      expect(read(1)).toBeUndefined();
      expect(read(4)).toBe(`023942431015`);
    }
  });

  it(`reads a 6 as a 6 when its bars have thinned, which run by run looks more like a 0`, () => {
    // WHY: the last misread the default formats had, 066721010995 read as 9000771010995 with a valid check digit.
    const decoder = createLinearDecoder({ timeBudgetMs: 0 });
    const widths = ean13(`0066721010995`).map((width) => width * 5);
    // Both sixes and the two, by six tenths of a module.
    for (const digit of [1, 2, 4]) {
      const at = 3 + digit * 4;
      widths[at] += 3;
      widths[at + 1] -= 3;
      widths[at + 2] += 3;
      widths[at + 3] -= 3;
    }
    const image = renderWidths(widths, { scale: 1, quiet: 50 });
    expect(decoder.decode(image)?.value).toBe(`066721010995`);
  });
});
