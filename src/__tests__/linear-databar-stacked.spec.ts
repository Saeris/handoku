import {
  encodeGS1DataBarExpanded,
  encodeGS1DataBarExpandedStacked,
  encodeGS1DataBarOmni,
  encodeGS1DataBarStacked,
  encodeGS1DataBarStackedOmni
} from "etiket";
import { describe, expect, it, vi } from "vite-plus/test";
import { composeLinearDecoder } from "../linear/compose.js";
import { createLinearDecoder } from "../linear/decoder.js";
import { databarExpanded } from "../linear/symbologies/databar-expanded.js";
import { databar } from "../linear/symbologies/databar.js";
import type { DecodedSymbol, GrayImage } from "../types.js";
import {
  randoms,
  renderModules,
  renderWidths,
  rotate,
  widthsOf
} from "./helpers/linear.js";

const decoder = createLinearDecoder({
  timeBudgetMs: 0,
  formats: [`databar`, `databar_expanded`]
});

type Row = readonly boolean[];

const read = (
  rows: readonly Row[],
  options?: { scale?: number; quiet?: number }
): DecodedSymbol | null => decoder.decode(renderModules(rows, options));

const times = (count: number, row: Row): Row[] =>
  Array.from({ length: count }, () => row);
const clear = (count: number): Row =>
  Array.from({ length: count }, () => false);

/** The same bars with so many pixels to the module, or further to the right. */
const wider = (row: Row, by: number): Row =>
  row.flatMap((dark) => Array.from({ length: by }, () => dark));
const aside = (row: Row): Row => [...clear(150), ...row];

const GTIN = `09501101530003`;
const OTHER = `00012345678905`;

/** The two rows of bars in a stacked symbol. */
const halves = (gtin: string): [top: Row, bottom: Row] => {
  const rows = encodeGS1DataBarStacked(gtin);
  return [rows[0], rows.at(-1) ?? []];
};

/** The bars and spaces of a row from its first bar to its last, and the row they make, with a module of paper before it. */
const runsOf = (row: Row): number[] =>
  widthsOf(
    row
      .slice(row.indexOf(true), row.lastIndexOf(true) + 1)
      .map(Number)
      .join(``)
  );
const modulesOf = (runs: readonly number[]): Row => [
  false,
  ...runs.flatMap((width, i) =>
    Array.from({ length: width }, () => i % 2 === 0)
  )
];

/** Four rows of two pairs, the last of one, of which it is the first character alone. */
const MESSAGE = `(01)09501101530003(17)261228(10)ABC123(21)4567`;
const TEXT = `01095011015300031726122810ABC123\u001D214567`;
/** What there is of bars in it, a line for each row. A row is thirty-four modules high, and three rows of dots are between two of them. */
const linesOf = (message: string, segments = 4): Row[] =>
  encodeGS1DataBarExpandedStacked(message, { segments }).filter(
    (_, y) => y % 37 === 0
  );
/** Rows of bars, one above the other as they are printed, with paper where the dots would be. */
const stack = (lines: readonly Row[], height = 8): Row[] =>
  lines.flatMap((line) => [...times(height, line), ...times(3, [])]);

const turned = (image: GrayImage, turns: number): GrayImage =>
  turns === 0 ? image : turned(rotate(image), turns - 1);

/** Rows given one line of the picture each, three pixels to the module, for what depends on single lines. */
const readLines = (rows: readonly Row[]): DecodedSymbol | null =>
  read(
    rows.map((row) => row.flatMap((dark) => [dark, dark, dark])),
    { scale: 1, quiet: 20 }
  );

const print = (rows: readonly (readonly number[])[]): Row[] =>
  stack(rows.map(modulesOf));

describe(`gS1 DataBar on two rows`, () => {
  it.each([
    [`Stacked`, encodeGS1DataBarStacked],
    [`Stacked Omnidirectional`, encodeGS1DataBarStackedOmni]
  ])(
    `reads %s whichever way it is turned, because no line across the image crosses all of it`,
    (_, encode) => {
      const next = randoms(11);
      for (let trial = 0; trial < 12; trial++) {
        const digits = Array.from({ length: 12 }, () =>
          Math.floor(next() * 10)
        ).join(``);
        const image = renderModules(encode(`0${digits}`));
        for (let turns = 0; turns < 4; turns++) {
          const symbol = decoder.decode(turned(image, turns));
          expect(symbol?.value.slice(0, 13)).toBe(`0${digits}`);
          expect(symbol?.format).toBe(`databar`);
          expect(symbol?.symbologyIdentifier).toBe(`]e0`);
        }
      }
    }
  );

  it(`outlines both rows, because that is what an overlay is drawn around`, () => {
    // Fifty modules by thirteen at two pixels, six modules in. The left guard bar of the first row is one module in, and so is the last bar of it.
    const symbol = read(encodeGS1DataBarStacked(GTIN));
    const [topLeft, , bottomRight] = symbol?.cornerPoints ?? [];
    expect(topLeft.y).toBe(12);
    expect(bottomRight.y).toBe(38);
    expect(topLeft.x).toBeGreaterThanOrEqual(12);
    expect(topLeft.x).toBeLessThanOrEqual(14);
    expect(bottomRight.x).toBeGreaterThanOrEqual(108);
    expect(bottomRight.x).toBeLessThanOrEqual(112);
  });

  it(`refuses halves of two symbols, which only the checksum can tell`, () => {
    // WHY: on a sheet of stickers every row is sound, and this is the only thing the two rows of one have in common.
    const [top, bottom] = halves(GTIN);
    const [, others] = halves(OTHER);
    expect(read(stack([top, bottom]))?.value).toBe(GTIN);
    expect(read(stack([top, others]))).toBeNull();
  });

  it(`refuses the right half above the left one, because that is one sticker above another`, () => {
    // WHY: two halves in the wrong places add up one time in seventy-nine, so it takes some hundreds to see it.
    for (let number = 0; number < 400; number++) {
      const [top, bottom] = halves(
        `0950110${String(number * 7919).padStart(7, `0`)}`.slice(0, 13)
      );
      expect(read(stack([bottom, top], 4))).toBeNull();
    }
  });

  it(`reads it right under half of another, as on a sheet of stickers cut through the middle`, () => {
    const [top, bottom] = halves(GTIN);
    const [, others] = halves(OTHER);
    // The half is the highest, so that it is found before the rest is.
    const sheet = [
      ...times(20, others),
      ...times(3, []),
      ...stack([top, bottom])
    ];
    expect(read(sheet)?.value).toBe(GTIN);
  });

  it(`refuses a guard as wide as a bar of data, because a row does not start or end there`, () => {
    const rows = halves(GTIN).map(runsOf);
    expect(read(print(rows))?.value).toBe(GTIN);
    for (const [row, runs] of rows.entries()) {
      // The bars at the ends, and in the second row the spaces beside them.
      for (const at of row === 0
        ? [0, runs.length - 1]
        : [0, 1, runs.length - 2, runs.length - 1]) {
        const other = rows.with(row, runs.with(at, 4));
        expect(read(print(other))).toBeNull();
      }
    }
  });

  it(`refuses halves that are not printed as one symbol, though they add up`, () => {
    // WHY: one pair in seventy-nine adds up. What is left to tell them apart is where they are.
    const [top, bottom] = halves(GTIN);
    const apart = (gap: number): Row[] => [
      ...times(8, top),
      ...times(gap, []),
      ...times(8, bottom)
    ];
    expect(read(apart(6))?.value).toBe(GTIN);
    expect(read(apart(12))).toBeNull();

    const beside = (shift: number): Row[] =>
      stack([top, [...clear(shift), ...bottom]]);
    expect(read(beside(4))?.value).toBe(GTIN);
    expect(read(beside(20))).toBeNull();

    const wide = bottom.flatMap((dark) => [dark, dark, dark]);
    const narrow = top.flatMap((dark) => [dark, dark]);
    expect(read(stack([narrow, wide], 12), { scale: 1 })).toBeNull();
  });

  it(`refuses rows with something else read in the same place, because one of the two is wrong`, () => {
    const [top, bottom] = halves(GTIN);
    const [others] = halves(OTHER);
    const mixed = Array.from({ length: 16 }, (_, y) =>
      y % 2 === 1 ? top : others
    );
    expect(readLines([...mixed, [], ...times(8, bottom)])).toBeNull();
    const plain = Array.from({ length: 16 }, (_, y) =>
      y % 2 === 1 ? top : []
    );
    expect(readLines([...plain, [], ...times(8, bottom)])?.value).toBe(GTIN);
  });

  it(`asks for as many lines through each row as through a whole symbol`, () => {
    // WHY: only both rows together have a checksum, and one line can be wrong by itself.
    const [top, bottom] = halves(GTIN);
    const lines = (count: number): Row[] => [
      ...times(count, top),
      [],
      ...times(12, bottom)
    ];
    expect(readLines(lines(4))?.value).toBe(GTIN);
    expect(readLines(lines(3))).toBeNull();
    // A caller who asks for more agreement asks for it here as well.
    const strict = createLinearDecoder({
      timeBudgetMs: 0,
      agreement: 5,
      formats: [`databar`]
    });
    const picture = (count: number): GrayImage =>
      renderModules(
        lines(count).map((row) => row.flatMap((dark) => [dark, dark, dark])),
        { scale: 1, quiet: 20 }
      );
    expect(strict.decode(picture(10))?.value).toBe(GTIN);
    expect(strict.decode(picture(9))).toBeNull();
  });

  it(`reads two of the same symbol one above the other, as on a sheet of one product's stickers`, () => {
    // WHY: their rows read the same, and a row that was followed across another one into its double would be in the same place as that one.
    const rows = halves(GTIN);
    expect(read(stack([...rows, ...rows], 4))?.value).toBe(GTIN);
  });

  it(`reads two symbols side by side, though each is only seen where the other one is not`, () => {
    // WHY: a line gives one row, the first in it. Two rows at the same height are a contradiction in the same place only.
    const [top, bottom] = halves(GTIN);
    const [others] = halves(OTHER);
    const beside: Row = [...clear(60), ...others];
    const rows = Array.from({ length: 16 }, (_, y) =>
      y % 2 === 1 ? top : beside
    );
    expect(readLines([...rows, [], ...times(8, bottom)])?.value).toBe(GTIN);
  });

  it(`takes the next row and not the one after it, which is of the next symbol`, () => {
    // WHY: small stickers are printed so close that a row and the one after it are both near enough.
    const [top, bottom] = halves(GTIN);
    const [others] = halves(OTHER);
    // The first row is the last to be found, because the search starts in the middle.
    const sheet = [
      ...times(4, top),
      [],
      ...times(3, bottom),
      [],
      ...times(16, others)
    ];
    expect(read(sheet)?.value).toBe(GTIN);
  });

  it(`reads it from an angle, where the lower row is nearer and so a little larger`, () => {
    const [top, bottom] = halves(GTIN);
    const rows = [
      ...times(40, wider(top, 10)),
      ...times(8, []),
      ...times(40, wider(bottom, 11))
    ];
    expect(read(rows, { scale: 1, quiet: 60 })?.value).toBe(GTIN);
  });

  it(`does not take two of the same row, one beside and below the other, for one that leans too far to be read`, () => {
    // WHY: how far apart two rows may be grows with how much they lean. Two copies of a row look like one that leans by any amount, and then a row anywhere below would be the next.
    const [top, bottom] = halves(GTIN);
    const rows = (gap: number): Row[] => [
      ...times(4, top),
      ...times(4, aside(top)),
      ...times(gap, []),
      ...times(4, aside(bottom))
    ];
    expect(read(rows(2))?.value).toBe(GTIN);
    expect(read(rows(60))).toBeNull();
  });

  it(`stops at sixty-four rows, because every new one is compared with all of them and a picture can be made of nothing else`, () => {
    const rows = (count: number): Row[] => [
      ...Array.from({ length: count }, (_, i) =>
        times(4, halves(String(i * 7_919_000_003).padStart(13, `0`))[0])
      ).flat(),
      // The search starts in the middle, so this one is among the last.
      ...stack(halves(GTIN))
    ];
    expect(read(rows(40))?.value).toBe(GTIN);
    expect(read(rows(80))).toBeNull();
  });

  it(`looks at the clock on every line it follows a row along, because a row can be as high as the picture`, () => {
    // WHY: a clock that only reading a line moves, and a budget of twenty lines.
    let now = 0;
    const clock = vi.spyOn(performance, `now`).mockImplementation(() => now);
    const { stack: reader, ...symbology } = databar();
    try {
      const slow = composeLinearDecoder({
        timeBudgetMs: 20,
        symbologies: [
          {
            ...symbology,
            stack: reader && {
              ...reader,
              begin: (source, ...rest) =>
                reader.begin(
                  {
                    ...source,
                    read: (index, row) => {
                      now++;
                      return source.read(index, row);
                    }
                  },
                  ...rest
                )
            }
          }
        ]
      });
      const [top] = halves(GTIN);
      expect(slow.decode(renderModules(times(300, top)))).toBeNull();
      expect(now).toBeGreaterThan(20);
      expect(now).toBeLessThan(24);
    } finally {
      clock.mockRestore();
    }
  });

  it(`asks for paper on both sides of each row or the edge of the frame, because half of a symbol on one row looks the same`, () => {
    const [top, bottom] = halves(GTIN);
    const beside = (left: number, right: number): Row[] =>
      stack(
        [top, bottom].map((row) => [
          true,
          ...clear(left),
          // It ends with a guard bar in one row, and with a space more in the other.
          ...row.slice(row.indexOf(true), row.lastIndexOf(true) + 1),
          ...clear(right),
          true
        ])
      );
    expect(read(beside(3, 3))?.value).toBe(GTIN);
    expect(read(beside(2, 3))).toBeNull();
    expect(read(beside(3, 2))).toBeNull();
    expect(read(stack([top, bottom]), { quiet: 0 })?.value).toBe(GTIN);
  });

  it(`reads it leaning, though no line then leaves one row where it enters the next`, () => {
    const { data, width, height } = renderModules(
      encodeGS1DataBarStackedOmni(GTIN)
    );
    const leaning = new Uint8ClampedArray(data.length).fill(255);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const down = y + Math.round((x - width / 2) / 4);
        const across = x - Math.round((y - height / 2) / 4);
        if (across < 0 || across >= width || down < 0 || down >= height) {
          continue;
        }
        leaning[y * width + x] = data[down * width + across];
      }
    }
    expect(decoder.decode({ data: leaning, width, height })?.value).toBe(GTIN);
  });

  it(`still reads the symbol on one row as such`, () => {
    const image = renderWidths(encodeGS1DataBarOmni(GTIN), { height: 12 });
    const symbol = decoder.decode(image);
    expect(symbol?.value).toBe(GTIN);
    expect(symbol?.cornerPoints[1].x).toBeGreaterThan(280);
  });
});

describe(`gS1 DataBar Expanded on several rows`, () => {
  it.each([2, 4, 6, 8, 10])(
    `reads it %i characters to a row whichever way it is turned, because every other row may be printed from right to left`,
    (segments) => {
      for (const [text, value] of [
        [MESSAGE, TEXT],
        // An odd number of characters less, so that last rows of every kind come up.
        [`(01)09501101530003(10)ABC`, `010950110153000310ABC`],
        [`(01)09501101530003(10)ABCDEFGH`, `010950110153000310ABCDEFGH`],
        [
          `(01)09501101530003(17)261228(10)ABC123(21)4567890`,
          `01095011015300031726122810ABC123\u001D214567890`
        ]
      ]) {
        const image = renderModules(
          encodeGS1DataBarExpandedStacked(text, { segments })
        );
        for (let turns = 0; turns < 4; turns++) {
          const symbol = decoder.decode(turned(image, turns));
          expect(symbol?.value).toBe(value);
          expect(symbol?.format).toBe(`databar_expanded`);
        }
      }
    }
  );

  it(`outlines the whole symbol though the last row is shorter`, () => {
    const rows = encodeGS1DataBarExpandedStacked(MESSAGE, { segments: 4 });
    const last = rows.at(-1) ?? [];
    expect(last.lastIndexOf(true)).toBeLessThan(80);
    const image = renderModules(rows);
    for (const [turns, corner] of [
      [0, 2],
      [2, 0]
    ]) {
      const point = decoder.decode(turned(image, turns))?.cornerPoints[corner];
      const edge = turns === 0 ? 12 + 2 * rows[0].length : 12;
      expect(Math.abs((point?.x ?? 0) - edge)).toBeLessThanOrEqual(4);
    }
  });

  it(`refuses it with a row missing, because the first character says how many there are`, () => {
    const lines = linesOf(MESSAGE);
    expect(read(stack(lines))?.value).toBe(TEXT);
    for (let missing = 0; missing < lines.length; missing++) {
      expect(read(stack(lines.toSpliced(missing, 1)))).toBeNull();
    }
  });

  it(`refuses a row of another symbol, which only the checksum can tell`, () => {
    const lines = linesOf(MESSAGE);
    const others = linesOf(MESSAGE.replace(`ABC123`, `XYZ987`));
    expect(others).toHaveLength(lines.length);
    let swapped = 0;
    for (const [i, line] of others.entries()) {
      if (line.join(",") === lines[i].join(",")) continue;
      const mixed = lines.with(i, line);
      if (mixed.every((one, at) => one.join(",") === others[at].join(","))) {
        continue;
      }
      swapped++;
      expect(read(stack(mixed))).toBeNull();
    }
    expect(swapped).toBeGreaterThan(1);
  });

  it(`refuses rows in another order, because the text would be in another order as well`, () => {
    // WHY: the checksum adds the rows up and does not care which comes first. The finders say.
    const lines = linesOf(MESSAGE, 2);
    expect(read(stack(lines))?.value).toBe(TEXT);
    const other = [...lines];
    [other[1], other[3]] = [other[3], other[1]];
    expect(read(stack(other))).toBeNull();
  });

  it(`refuses a row printed the other way round, which no symbol has`, () => {
    const lines = linesOf(MESSAGE);
    const other = lines.with(1, lines[1].toReversed());
    expect(read(stack(other))).toBeNull();
  });

  it(`asks for guards of one module and for paper or the edge of the frame beside them, because a row does not say how long it is`, () => {
    const rows = linesOf(MESSAGE).map(runsOf);
    expect(read(print(rows))?.value).toBe(TEXT);
    for (const [row, runs] of rows.entries()) {
      for (const at of [0, runs.length - 1]) {
        expect(read(print(rows.with(row, runs.with(at, 4))))).toBeNull();
      }
      const beside = (space: number): Row[] =>
        print(rows.with(row, [...runs, space, 1]));
      expect(read(beside(3))?.value).toBe(TEXT);
      expect(read(beside(2))).toBeNull();
    }
    expect(read(print(rows), { quiet: 0 })?.value).toBe(TEXT);
  });

  it(`asks for one module between a guard and a pair that starts dark`, () => {
    // One pair to a row, so every other row is such a pair by itself.
    const rows = linesOf(MESSAGE, 2).map(runsOf);
    expect(read(print(rows))?.value).toBe(TEXT);
    for (const row of [1, 3]) {
      for (const at of [1, rows[row].length - 2]) {
        expect(rows[row][at]).toBe(1);
        const other = rows.with(row, rows[row].with(at, 4));
        expect(read(print(other))).toBeNull();
      }
    }
  });

  it.each([
    [
      `whose checksum says there is one character more`,
      `0144897488263645`,
      `11131442118411222131421 1133211223114632241421111 123312411364111`
    ],
    [
      `whose checksum says there is one character less`,
      `0110426619078228553`,
      `16111411218411123411231 1133232211114631111233511 13113121536411211451121`
    ],
    [
      `with a row that starts with a bar where a space should be`,
      `0119575175290733`,
      `13162112118411125131221 13311111636411321221151 131244111364111`
    ],
    [
      `with a value past twelve bits left of a finder`,
      `0104161959856448`,
      `12271112118411122411511 1114121215114632411511211 114211422364111`
    ],
    [
      `with a value past twelve bits right of a finder`,
      `0100113600182219`,
      `15211214118411222411411 1113523111114631141513111 171123111364111`
    ]
  ])(
    `refuses one %s, because no encoder makes that and it would spell %s`,
    (_, text, bars) => {
      // WHY: the checksum holds in each of these, and the bits do spell a text.
      const rows = bars.split(` `).map((row) => Array.from(row, Number));
      expect(read(print(rows))?.value).not.toBe(text);
      expect(read(print(rows))).toBeNull();
    }
  );

  it(`reads one of a pair to a row drawn by hand like those, or refusing all of them would pass`, () => {
    const rows =
      `13271111118411522121221 1124134111114631332114211 111432411364111`
        .split(` `)
        .map((row) => Array.from(row, Number));
    expect(read(print(rows))?.value).toBe(`0113546482459485`);
  });

  it(`stops within its time on a line of pairs without an end, because a line is as long as the picture`, () => {
    // WHY: each pair could be the first of a row, and each was once followed to the end of the line. This took five seconds.
    const pairs = encodeGS1DataBarExpanded(`(10)12345678901234567890`).slice(
      22,
      64
    );
    const line = [1, 1, ...Array.from({ length: 900 }, () => pairs).flat()];
    const image = renderWidths(line, { scale: 1, height: 16 });
    expect(image.width).toBeGreaterThan(50_000);
    const quick = createLinearDecoder({
      timeBudgetMs: 20,
      formats: [`databar_expanded`]
    });
    let best = Infinity;
    for (let i = 0; i < 5; i++) {
      const started = performance.now();
      expect(quick.decode(image)).toBeNull();
      best = Math.min(best, performance.now() - started);
    }
    expect(best).toBeLessThan(40);
  });

  it(`takes time in step with the length of such a line and no more, because with no budget nothing else stops it`, () => {
    // WHY: a symbol has eleven pairs at the most, and following each start further than that took 38 seconds for a line of 16,000 pixels.
    const pairs = encodeGS1DataBarExpanded(`(10)12345678901234567890`).slice(
      22,
      64
    );
    const lookedAt = (length: number): number => {
      const runs = [10, 1, 1, ...times(length, []).flatMap(() => pairs), 10];
      const edges = [0];
      for (const run of runs) edges.push((edges.at(-1) ?? 0) + 2 * run);
      const line = {
        count: runs.length,
        edges: Int32Array.from(edges),
        widths: Int32Array.from(runs, (run) => 2 * run)
      };
      const nothing = { ...line, count: 0 };
      let finders = 0;
      const offer = databarExpanded().stack?.begin(
        {
          rows: 1,
          length: edges.at(-1) ?? 0,
          sideways: false,
          blend: 1,
          read: () => line
        },
        2,
        () => {
          finders++;
          return false;
        }
      );
      expect(offer?.(0, line, nothing)).toBeNull();
      return finders;
    };
    expect(lookedAt(50)).toBeGreaterThan(100);
    expect(lookedAt(200)).toBeLessThan(5 * lookedAt(50));
  });

  it(`reads it with a scratch along a row, which is then seen as two`, () => {
    const lines = linesOf(MESSAGE);
    const rows = lines.flatMap((line, i) => [
      ...times(8, line),
      ...(i === 1 ? [...times(4, []), ...times(8, line)] : []),
      ...times(3, [])
    ]);
    expect(read(rows)?.value).toBe(TEXT);
  });
});

/** The picture that these runs of pixels were read in, light ones first, eight lines of it for each row of the symbol. */
const picture = (rows: readonly string[]): GrayImage =>
  renderModules(
    rows.flatMap((row) =>
      times(
        8,
        row
          .split(` `)
          .flatMap((width, i) =>
            Array.from({ length: Number(width) }, () => i % 2 === 1)
          )
      )
    ),
    { scale: 1, quiet: 2 }
  );

describe(`a stacked symbol too small to be sure of`, () => {
  it.each([
    [
      `09225215410616`,
      `09209743978046`,
      [
        `13 1 7 1 1 1 2 1 7 1 3 3 11 1 2 1 1 5 3 3 2 2 2 1 13`,
        `11 1 2 1 4 4 1 3 1 4 2 1 1 10 5 2 5 5 2 1 2 1 3 2 1 2 11`
      ]
    ],
    [
      `08661979070184`,
      `60710918077255`,
      [
        `11 1 5 2 3 1 4 1 2 2 3 4 8 2 1 2 3 2 1 1 2 3 4 1 12`,
        `10 2 1 1 2 3 1 1 1 4 5 1 1 11 4 1 1 2 3 3 3 2 4 1 1 1 11`
      ]
    ],
    [
      `01967718653219263103003807`,
      `01966918653205003103032749`,
      [
        `12 1 1 2 5 2 1 3 5 3 1 10 5 1 1 2 5 2 1 4 5 2 1 1 12`,
        `11 1 1 4 1 3 6 1 3 2 1 2 1 5 8 4 2 1 1 7 1 1 4 4 1 1 11`,
        `12 1 1 5 1 2 5 2 3 2 4 8 5 1 1 8 1 3 1 1 2 3 2 2 12`
      ]
    ]
  ])(`is not another one that adds up: %s`, (value, mistaken, rows) => {
    // WHY: each came back as the other when a row did not have to be clear by itself.
    const symbol = decoder.decode(picture(rows));
    expect(symbol?.value).not.toBe(mistaken);
    expect([value, undefined]).toContain(symbol?.value);
  });
});
