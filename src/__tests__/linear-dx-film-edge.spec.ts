import { describe, expect, it } from "vite-plus/test";
import { composeLinearDecoder } from "../linear/compose.js";
import { createLinearDecoder } from "../linear/index.js";
import {
  createRowBuffer,
  reverseRow,
  rowOfBits,
  type RowSource
} from "../linear/rows.js";
import {
  clocksIn,
  dataBeside,
  dxFilmEdge,
  textOf
} from "../linear/symbologies/dx-film-edge.js";
import type { ScanRow } from "../linear/symbology.js";
import type { DecodedSymbol, GrayImage } from "../types.js";
import { encodeFilmEdge, type FilmEdge } from "./helpers/dx-film-edge.js";
import {
  crop,
  noise,
  place,
  randoms,
  renderModules,
  rotate
} from "./helpers/linear.js";

// Lines first, with no picture and no agreement between them: what one line through the clock and one through the data say. Pictures come after.

/** What zint draws for these, from its test vectors: the clock and then the data. */
const ZINT = {
  "79-7": `1111101010101010101011110101010011110011100101`,
  "1-0": `1111101010101010101011110101000000010000010101`,
  "127-15/63A": `11111010101010101010101010101111010101111111011111111111000101`,
  "79-7/1": `11111010101010101010101010101111010101001111001110000010010101`,
  "79-7/1A": `11111010101010101010101010101111010101001111001110000011000101`,
  "79-7/62": `11111010101010101010101010101111010101001111001111111100010101`,
  "79-7/62A": `11111010101010101010101010101111010101001111001111111101000101`,
  "79-7/63": `11111010101010101010101010101111010101001111001111111110000101`,
  "79-7/0": `11111010101010101010101010101111010101001111001110000000000101`,
  "79-7/0A": `11111010101010101010101010101111010101001111001110000001010101`
};

/** And what BWIPP does, which took these from printed examples. */
const BWIPP = {
  "80-14": `1111101010101010101011110101010100000111010101`,
  "80-14/2": `11111010101010101010101010101111010101010000011100000100000101`,
  "8-13/5": `11111010101010101010101010101111010100001000011010001010000101`,
  "95-14/5": `11111010101010101010101010101111010101011111011100001010010101`,
  "79-15/23": `11111010101010101010101010101111010101001111011110101110010101`
};

const DRAWN = Object.entries({ ...ZINT, ...BWIPP }).map(
  ([text, modules]) =>
    [
      text,
      {
        clock: modules.slice(0, modules.length / 2),
        data: modules.slice(modules.length / 2)
      }
    ] as const
);

/** A line across modules, three pixels to each, with clear film beside them. */
const lineOf = (modules: string, before = 4, after = 4): ScanRow => {
  const line = `${`0`.repeat(before)}${modules}${`0`.repeat(after)}`;
  const pixels = Array.from(line, (module) => module.repeat(3)).join(``);
  return rowOfBits(Uint8Array.from(pixels, Number), 0, pixels.length);
};

const reversed = (row: ScanRow): ScanRow =>
  reverseRow(row, createRowBuffer(row.edges[row.count]));

const flipped = (modules: string): string =>
  Array.from(modules).toReversed().join(``);

const readLines = (clock: ScanRow, data: ScanRow): string | undefined =>
  clocksIn(clock)
    .map((found) => dataBeside(data, found)?.value)
    .at(0);

const readTracks = ({ clock, data }: FilmEdge): string | undefined =>
  readLines(lineOf(clock), lineOf(data));

/** Every text there is without a picture number, and some with. */
const texts = (): string[] => {
  const all: string[] = [];
  const next = randoms(5);
  for (let product = 1; product < 128; product++) {
    for (let generation = 0; generation < 16; generation++) {
      const film = `${product}-${generation}`;
      all.push(film);
      all.push(`${film}/${Math.floor(next() * 64)}${next() < 0.5 ? `A` : ``}`);
    }
  }
  return all;
};

/** Where a module is when the middle of the symbol is most of a module further along. */
const bent = (module: number): number =>
  module + (0.7 * 4 * module * (31 - module)) / 31 ** 2;

/** Every module this much further along. */
const along = (by: number) => (module: number) => module + by;

/** A line of 200,000 pixels with light bars near its end, and the grey of each pixel. */
const farAlong = (modules: string): ScanRow => {
  const light = modules.replaceAll(/[01]/g, (module) =>
    module === `1` ? `000` : `111`
  );
  const pixels = new Uint8Array(200_000).fill(1);
  // Grain before it, so that there are as many runs as the line has room for.
  for (let x = 0; x < 199_000; x += 2) pixels[x] = 0;
  pixels.set(Array.from(light, Number), 199_500);
  return {
    ...rowOfBits(pixels, 0, pixels.length),
    line: {
      data: Uint8ClampedArray.from(pixels, (dark) => (dark ? 40 : 200)),
      offset: 0,
      stride: 1
    }
  };
};

describe(`a clock line and a data line`, () => {
  it.each(DRAWN)(`read %s as other encoders draw it`, (text, tracks) => {
    expect(readTracks(tracks)).toBe(text);
    // The encoder the other tests are made with is ours, so it is held to the same.
    expect(encodeFilmEdge(text)).toEqual(tracks);
  });

  it(`read every film there is, with the number of the picture and without`, () => {
    for (const text of texts()) {
      expect(readTracks(encodeFilmEdge(text))).toBe(text);
    }
  });

  it(`say the same from the other end, where the data alone is often another film`, () => {
    // WHY: one symbol in four that has a picture number, and one in nine without, keeps every rule from either end.
    let others = 0;
    for (const text of texts()) {
      const { clock, data } = encodeFilmEdge(text);
      const other = textOf(flipped(data));
      if (other !== null && other !== text) others++;
      const [back, front] = [lineOf(flipped(clock)), lineOf(flipped(data))];
      expect(readLines(back, front)).toBeUndefined();
      expect(readLines(reversed(back), reversed(front))).toBe(text);
    }
    expect(others).toBeGreaterThan(500);
  });

  it(`read nothing with any one module changed, because one parity bit is all the check there is`, () => {
    for (const text of [`79-7`, `115-10/11A`]) {
      const { clock, data } = encodeFilmEdge(text);
      for (const [at, module] of Array.from(data).entries()) {
        const other = module === `1` ? `0` : `1`;
        const changed = data.slice(0, at) + other + data.slice(at + 1);
        expect(readTracks({ clock, data: changed })).toBeUndefined();
      }
    }
  });

  it.each([
    [`the one between the two numbers of the film`, 13],
    [`the one before the parity bit`, 25]
  ])(
    `read nothing where %s is not clear, though the parity is right`,
    (_, at) => {
      const { clock, data } = encodeFilmEdge(`115-10/11A`);
      const changed = Array.from(data);
      changed[at] = `1`;
      changed[26] = changed[26] === `1` ? `0` : `1`;
      expect(readTracks({ clock, data: changed.join(``) })).toBeUndefined();
    }
  );

  it(`read nothing of film number 0, which nobody makes and an empty track would be`, () => {
    expect(readTracks(encodeFilmEdge(`0-5`))).toBeUndefined();
    expect(readTracks(encodeFilmEdge(`0-0/0`))).toBeUndefined();
  });

  it(`read nothing where the clock is of the other length, or starts somewhere else, or is no clock`, () => {
    const [long, short] = [encodeFilmEdge(`79-7/1`), encodeFilmEdge(`79-7`)];
    expect(readLines(lineOf(long.clock), lineOf(short.data))).toBeUndefined();
    expect(readLines(lineOf(short.clock), lineOf(long.data))).toBeUndefined();
    expect(
      readLines(lineOf(long.clock), lineOf(long.data, 5, 3))
    ).toBeUndefined();
    for (const at of [0, 4, 9, 28, 30]) {
      const changed = Array.from(long.clock);
      changed[at] = changed[at] === `1` ? `0` : `1`;
      expect(clocksIn(lineOf(changed.join(``)))).toEqual([]);
    }
  });

  /** The same at twenty pixels to a module with three modules of clear film, and a bar from one pixel to another that is not in the symbol. */
  const LARGE = 20;
  const drawnLarge = (modules: string, from = 0, to = 0): ScanRow => {
    const pixels = Uint8Array.from(
      Array.from(`000${modules}000`, (module) => module.repeat(LARGE)).join(``),
      Number
    );
    pixels.fill(1, from, to);
    return rowOfBits(pixels, 0, pixels.length);
  };

  it(`read nothing where a bar ends nearly halfway to the next module, because it could be either`, () => {
    const { clock, data } = encodeFilmEdge(`115-10/11A`);
    // Where the bar before the module that is always clear ends.
    const end = (3 + 13) * LARGE;
    const longer = (by: number): ScanRow => drawnLarge(data, end, end + by);
    expect(data.slice(12, 14)).toBe(`10`);
    expect(readLines(drawnLarge(clock), longer(0.35 * LARGE))).toBe(
      `115-10/11A`
    );
    expect(readLines(drawnLarge(clock), longer(0.45 * LARGE))).toBeUndefined();
  });

  it(`want half a module of clear film at both ends of both tracks, because without it there may be more of the symbol`, () => {
    const { clock, data } = encodeFilmEdge(`115-10/11A`);
    const [start, end] = [3 * LARGE, (3 + data.length) * LARGE];
    for (const [modules, text] of [
      [0.6, `115-10/11A`],
      [0.4, undefined]
    ] as const) {
      const away = modules * LARGE;
      for (const bar of [
        [start - away - LARGE, start - away],
        [end + away, end + away + LARGE]
      ]) {
        expect(readLines(drawnLarge(clock, ...bar), drawnLarge(data))).toBe(
          text
        );
        expect(readLines(drawnLarge(clock), drawnLarge(data, ...bar))).toBe(
          text
        );
      }
    }
  });

  it(`do not take a long symbol for a short one where a speck closes one space of its clock, because its data can be right as both`, () => {
    // WHY: the speck makes the last bar of a short clock, and the first 23 modules of this data are all of film 10-5 without a picture.
    const { clock, data } = encodeFilmEdge(`10-5/10A`);
    expect(textOf(data.slice(0, 23))).toBe(`10-5`);
    const space = (3 + 21) * LARGE;
    expect(
      readLines(drawnLarge(clock, space, space + LARGE), drawnLarge(data))
    ).toBeUndefined();
    const short = encodeFilmEdge(`10-5`);
    expect(readLines(drawnLarge(short.clock), drawnLarge(short.data))).toBe(
      `10-5`
    );
  });

  /** The same line with every edge moved to where `to` says, in modules from the start of the symbol. */
  const moved = (
    modules: string,
    to: (module: number, isStart: boolean) => number
  ): ScanRow => {
    const pixels = new Uint8Array((modules.length + 6) * LARGE);
    for (const bar of modules.matchAll(/1+/g)) {
      const end = bar.index + bar[0].length;
      pixels.fill(
        1,
        Math.round((3 + to(bar.index, true)) * LARGE),
        Math.round((3 + to(end, false)) * LARGE)
      );
    }
    return rowOfBits(pixels, 0, pixels.length);
  };

  it(`read bars that are half a module wider or narrower than drawn, because light and ink spread`, () => {
    const { clock, data } = encodeFilmEdge(`115-10/11A`);
    for (const growth of [-0.5, 0.5]) {
      const spread = (module: number, isStart: boolean): number =>
        module + (isStart ? -growth / 2 : growth / 2);
      expect(readLines(moved(clock, spread), moved(data, spread))).toBe(
        `115-10/11A`
      );
    }
  });

  it(`read film that is not flat, where the middle is further along than modules of one width would put it`, () => {
    const { clock, data } = encodeFilmEdge(`115-10/11A`);
    expect(readLines(moved(clock, bent), moved(data, bent))).toBe(`115-10/11A`);
  });

  it(`want the data to start where the clock does, because something printed beside it starts anywhere`, () => {
    const { clock, data } = encodeFilmEdge(`115-10/11A`);
    expect(readLines(drawnLarge(clock), moved(data, along(0.4)))).toBe(
      `115-10/11A`
    );
    expect(
      readLines(drawnLarge(clock), moved(data, along(0.8)))
    ).toBeUndefined();
  });

  it(`find no clock at a pixel to a module, where grain has the same runs`, () => {
    const { clock } = encodeFilmEdge(`115-10/11A`);
    const line = (scale: number): ScanRow => {
      const pixels = Array.from(`000${clock}000`, (module) =>
        module.repeat(scale)
      ).join(``);
      return rowOfBits(Uint8Array.from(pixels, Number), 0, pixels.length);
    };
    expect(clocksIn(line(2))).toHaveLength(1);
    expect(clocksIn(line(1))).toEqual([]);
  });

  it(`read light bars in a line of any length, because a scan of a roll is longer than a call can have arguments`, () => {
    const { clock, data } = encodeFilmEdge(`115-10/11A`);
    const [found] = clocksIn(farAlong(clock));
    expect(dataBeside(farAlong(data), found)).toMatchObject({
      value: `115-10/11A`,
      refused: false
    });
  });

  it(`find light bars on dark as well as dark on light, and say which by the clock`, () => {
    const { clock, data } = encodeFilmEdge(`115-10/11A`);
    const negative = (modules: string): ScanRow =>
      lineOf(
        `1111${modules}1111`.replaceAll(/[01]/g, (module, at: number) =>
          at < 4 || at >= modules.length + 4 ? `1` : String(1 - Number(module))
        )
      );
    expect(readLines(negative(clock), negative(data))).toBe(`115-10/11A`);
    expect(readLines(negative(clock), lineOf(data, 8, 8))).toBeUndefined();
  });
});

const rowOf = (modules: string): boolean[] =>
  Array.from(modules, (module) => module === `1`);

/** The same three pixels wide, for lines one pixel high. */
const wide = (modules: string): boolean[] =>
  rowOf(modules).flatMap((dark) => [dark, dark, dark]);

/** A strip of film with one symbol: as many lines of modules of each track as given. */
const draw = (
  { clock, data }: FilmEdge,
  { scale = 4, high = [3, 3] }: { scale?: number; high?: number[] } = {}
): GrayImage =>
  renderModules(
    [
      ...Array.from({ length: high[0] }, () => rowOf(clock)),
      ...Array.from({ length: high[1] }, () => rowOf(data))
    ],
    { scale }
  );

const negativeOf = ({ data, ...size }: GrayImage): GrayImage => ({
  ...size,
  data: data.map((value) => 255 - value)
});

const mirrored = ({ data, width, height }: GrayImage): GrayImage => ({
  data: data.map(
    (_, at) => data[at - (at % width) + (width - 1 - (at % width))]
  ),
  width,
  height
});

/** With a symbol that stands alone returned, because most pictures here have one. */
const decode = (
  image: GrayImage,
  options: { agreement?: number; alone?: boolean } = {}
): DecodedSymbol | null => {
  const { agreement, alone = true } = options;
  return createLinearDecoder({
    formats: [`dx_film_edge`],
    dxFilmEdge: { alone },
    timeBudgetMs: 0,
    agreement
  }).decode(image);
};

/** The picture with the spaces of one bar filled in by a grey, in some lines of its data. */
const filledIn = (image: GrayImage, light: number, lines = 12): GrayImage => {
  const changed = { ...image, data: image.data.slice() };
  for (let y = 48 - lines; y < 48; y++) {
    const line = y * image.width;
    changed.data.fill(light, line + (6 + 9) * 4, line + (6 + 11) * 4);
  }
  return changed;
};

/** The picture with one bar of two modules in its data lighter than the others. */
const lighter = (image: GrayImage, light: number): GrayImage => {
  const changed = { ...image, data: image.data.slice() };
  for (let y = 36; y < 48; y++) {
    const line = y * image.width;
    changed.data.fill(light, line + (6 + 11) * 4, line + (6 + 13) * 4);
  }
  return changed;
};

describe(`a picture of one symbol, when it may stand alone`, () => {
  const TEXT = `115-10/11A`;
  const strip = draw(encodeFilmEdge(TEXT));

  it(`is read from either end, from either side of the film, down the picture, and as a negative of itself`, () => {
    // WHY: film is scanned every one of these ways, and the data alone would be another film in some of them.
    // From the other end the data of the first is a right symbol too, of film 116-10.
    expect(textOf(flipped(encodeFilmEdge(TEXT).data))).toBe(`116-10/51A`);
    for (const text of [TEXT, `10-3`]) {
      const upright = draw(encodeFilmEdge(text));
      for (const colours of [upright, negativeOf(upright)]) {
        for (const side of [colours, mirrored(colours)]) {
          let image = side;
          for (let turn = 0; turn < 4; turn++) {
            expect(decode(image)).toMatchObject({
              value: text,
              format: `dx_film_edge`
            });
            image = rotate(image);
          }
        }
      }
    }
  });

  it(`gives the outline of both tracks`, () => {
    // Six modules of clear film, 31 of symbol and two tracks of three, at four pixels each.
    const outline = [
      { x: 24, y: 24 },
      { x: 148, y: 24 },
      { x: 148, y: 48 },
      { x: 24, y: 48 }
    ];
    expect(decode(strip)?.cornerPoints).toEqual(outline);
    expect(decode(mirrored(strip))?.cornerPoints).toEqual(outline);
    expect(decode(rotate(rotate(strip)))?.cornerPoints).toEqual(outline);
  });

  it(`is not read by a decoder that was not asked for it`, () => {
    expect(createLinearDecoder().decode(strip)).toBeNull();
    expect(
      composeLinearDecoder({
        symbologies: [dxFilmEdge({ alone: true })]
      }).decode(strip)?.value
    ).toBe(TEXT);
  });

  it(`is not read without the clock, or without the data, or with clear film between the two`, () => {
    const { clock, data } = encodeFilmEdge(TEXT);
    expect(decode(draw({ clock, data: clock }))).toBeNull();
    expect(decode(draw({ clock: data, data }))).toBeNull();
    const apart = renderModules([
      ...Array.from({ length: 3 }, () => rowOf(clock)),
      ...Array.from({ length: 3 }, () => []),
      ...Array.from({ length: 3 }, () => rowOf(data))
    ]);
    expect(decode(apart)).toBeNull();
  });

  it(`is not read as anything when the frame cuts it at either end`, () => {
    for (const text of [TEXT, `10-3`]) {
      const whole = draw(encodeFilmEdge(text));
      const modules = encodeFilmEdge(text).data.length;
      for (let gone = 1; gone < modules; gone++) {
        const width = whole.width - (6 + gone) * 4;
        expect(decode(crop(whole, 0, 0, width, whole.height))).toBeNull();
        expect(
          decode(crop(whole, whole.width - width, 0, width, whole.height))
        ).toBeNull();
      }
    }
  });

  it(`is not read where its lines say two things, because nothing says which are right`, () => {
    const { clock, data } = encodeFilmEdge(TEXT);
    const other = encodeFilmEdge(`115-10/8A`);
    const torn = (right: number, wrong: number): GrayImage =>
      renderModules(
        [
          ...Array.from({ length: 12 }, () => rowOf(clock)),
          ...Array.from({ length: right }, () => rowOf(data)),
          ...Array.from({ length: wrong }, () => rowOf(other.data))
        ].map((row) => row.flatMap((dark) => [dark, dark, dark, dark])),
        { scale: 1, quiet: 24 }
      );
    expect(decode(torn(12, 0))?.value).toBe(TEXT);
    expect(decode(torn(8, 6))).toBeNull();
    // A scratch along the film is outvoted.
    expect(decode(torn(10, 2))?.value).toBe(TEXT);
  });

  it(`takes as many lines of data as are asked for, two for each row that has to agree`, () => {
    const lines = draw(encodeFilmEdge(TEXT), { scale: 3, high: [4, 2] });
    expect(decode(lines, { agreement: 3 })?.value).toBe(TEXT);
    expect(decode(lines, { agreement: 4 })).toBeNull();
  });

  it(`takes as many lines of the clock as are asked for, because one line is what chance makes`, () => {
    const { clock, data } = encodeFilmEdge(TEXT);
    const lines = (clocks: number): GrayImage =>
      renderModules(
        [
          ...Array.from({ length: clocks }, () => wide(clock)),
          ...Array.from({ length: 12 }, () => wide(data))
        ],
        { scale: 1, quiet: 18 }
      );
    expect(decode(lines(4), { agreement: 4 })?.value).toBe(TEXT);
    expect(decode(lines(3), { agreement: 4 })).toBeNull();
  });

  it(`is not read where a bar or a space is too faint to have been seen, though the parity is right`, () => {
    // WHY: a space that blur has filled in is a dark module to the threshold in every line alike, and so is its neighbour.
    const { clock, data } = encodeFilmEdge(TEXT);
    const faint = draw({ clock, data });
    for (const [from, to, light] of [
      // Two spaces between the bars of 1110011, filled in.
      [9, 11, 90],
      // And the two bars after them, washed out.
      [11, 13, 165]
    ]) {
      const image = { ...faint, data: faint.data.slice() };
      expect(data.slice(from, to)).toBe(light === 90 ? `00` : `11`);
      for (let y = 36; y < 48; y++) {
        const line = y * image.width;
        image.data.fill(light, line + (6 + from) * 4, line + (6 + to) * 4);
      }
      expect(decode(image)).toBeNull();
    }
  });

  it(`is not found in grain, or in the picture on the film`, () => {
    for (let seed = 1; seed < 6; seed++) {
      expect(decode(noise(300, 200, seed))).toBeNull();
    }
  });

  /** Lines of pixels, each twelve to a module, with clear film around. */
  const drawnTall = (clocks: number, rows: number): GrayImage => {
    const { clock, data } = encodeFilmEdge(TEXT);
    return renderModules(
      [
        ...Array.from({ length: clocks }, () => clock),
        ...Array.from({ length: rows }, () => data)
      ].map((row) =>
        rowOf(row).flatMap((dark) => Array.from({ length: 12 }, () => dark))
      ),
      { scale: 1, quiet: 72 }
    );
  };

  it(`takes a module of lines that agree however large it is, because what is a few lines high in a large picture is a scratch`, () => {
    expect(decode(drawnTall(36, 14))?.value).toBe(TEXT);
    expect(decode(drawnTall(36, 7))).toBeNull();
  });

  it(`is read with one bar a sixth lighter than the rest and not with one a quarter lighter, because the ink it lacks is then a good part of a module`, () => {
    expect(decode(lighter(strip, 42))?.value).toBe(TEXT);
    expect(decode(lighter(strip, 62))).toBeNull();
  });

  it(`is not read where light bars have lost a space between them, as for dark ones`, () => {
    expect(decode(negativeOf(strip))?.value).toBe(TEXT);
    expect(decode(negativeOf(filledIn(strip, 90)))).toBeNull();
  });

  it(`counts lines the light is against as lines that say something else, because what hides a part of some lines may hide it in the others`, () => {
    expect(decode(filledIn(strip, 90, 2))?.value).toBe(TEXT);
    expect(decode(filledIn(strip, 90, 5))).toBeNull();
  });

  it(`is read with another symbol right below it, whose clock is not its own`, () => {
    const [above, below] = [TEXT, `10-3/5`].map(encodeFilmEdge);
    const both = renderModules(
      [above.clock, above.data, below.clock, below.data].flatMap((track) =>
        Array.from({ length: 3 }, () => rowOf(track))
      ),
      { scale: 4 }
    );
    expect(decode(both)?.value).toBe(TEXT);
  });

  it(`throws on a picture that is not one, as for every other format`, () => {
    expect(() =>
      decode({ data: new Uint8ClampedArray(3), width: 2, height: 2 })
    ).toThrow(/handoku/);
  });
});

/** Symbols beside each other, each so many modules after the one before. */
const stripOf = (printed: string[], pitch = 46): GrayImage => {
  const tracks = printed.map(encodeFilmEdge);
  const rows = ([`clock`, `data`] as const).map((name) =>
    rowOf(tracks.map((track) => track[name].padEnd(pitch, `0`)).join(``))
  );
  return renderModules(
    rows.flatMap((row) => Array.from({ length: 3 }, () => row)),
    { scale: 4 }
  );
};

const decodeStrip = (printed: string[], pitch?: number): string | undefined =>
  decode(stripOf(printed, pitch), { alone: false })?.value;

describe(`a strip of film`, () => {
  it(`gives no symbol that stands alone unless told to, because one parity bit lets half of what damage leaves through`, () => {
    for (const text of [`115-10/11A`, `115-10`]) {
      expect(decodeStrip([text])).toBeUndefined();
      expect(
        createLinearDecoder({ formats: [`dx_film_edge`] }).decode(
          stripOf([text])
        )
      ).toBeNull();
      expect(decode(stripOf([text]), { alone: true })?.value).toBe(text);
    }
  });

  it(`gives the first symbol that another confirms, with an outline of its own`, () => {
    const image = stripOf([`115-10/11A`, `115-10/12`]);
    for (const seen of [image, negativeOf(image), mirrored(image)]) {
      const symbol = decode(seen, { alone: false });
      const printed = [`115-10/11A`, `115-10/12`];
      expect(printed).toContain(symbol?.value);
      const corners = symbol?.cornerPoints.map(({ x }) => x) ?? [];
      expect(Math.max(...corners) - Math.min(...corners)).toBe(31 * 4);
    }
    expect(decode(image, { alone: false })).toMatchObject({
      value: `115-10/11A`,
      cornerPoints: [
        { x: 24, y: 24 },
        { x: 148, y: 24 },
        { x: 148, y: 48 },
        { x: 24, y: 48 }
      ]
    });
    expect(decodeStrip([`115-10`, `115-10`])).toBe(`115-10`);
  });

  it(`goes on from picture 63A to picture 0, as film does after the pictures before the first`, () => {
    expect(decodeStrip([`115-10/63A`, `115-10/0`])).toBe(`115-10/63A`);
  });

  it(`gives the two that agree when a third says something else`, () => {
    expect(decodeStrip([`115-10/3`, `115-10/12`, `115-10/12A`])).toBe(
      `115-10/12`
    );
    // The one between them is damaged, and they are twice as far apart.
    expect(decodeStrip([`115-10/11`, `99-10/11A`, `115-10/12`])).toBe(
      `115-10/11`
    );
  });

  it.each([
    [`another film`, [`115-10/11A`, `114-10/12`]],
    [`another generation of it`, [`115-10/11A`, `115-9/12`]],
    [`the same picture`, [`115-10/11A`, `115-10/11A`]],
    [`the picture before`, [`115-10/12`, `115-10/11A`]],
    [`a picture that belongs further along`, [`115-10/11A`, `115-10/12A`]],
    [`no picture`, [`115-10/11A`, `115-10`]]
  ])(
    `gives nothing when the next symbol is of %s, because one of the two is wrong`,
    (_, printed) => {
      expect(decodeStrip(printed)).toBeUndefined();
    }
  );

  it(`gives nothing when the next symbol is nearer or further than half a picture, because then it is not the next`, () => {
    const printed = [`115-10/11A`, `115-10/12`];
    expect(decodeStrip(printed, 40)).toBe(`115-10/11A`);
    expect(decodeStrip(printed, 49)).toBe(`115-10/11A`);
    expect(decodeStrip(printed, 36)).toBeUndefined();
    expect(decodeStrip(printed, 54)).toBeUndefined();
  });

  it(`gives nothing when the other symbol is five half pictures on, because that distance does not say how many there are`, () => {
    expect(decodeStrip([`115-10/11`, `115-10/13`], 4 * 46)).toBe(`115-10/11`);
    expect(decodeStrip([`115-10/11`, `115-10/13A`], 5 * 46)).toBeUndefined();
  });

  it(`does not take a symbol for the next one when it comes to it a second time`, () => {
    const tall = draw(encodeFilmEdge(`115-10`), { high: [7, 3] });
    expect(decode(tall, { alone: true })?.value).toBe(`115-10`);
    expect(decode(tall, { alone: false })).toBeNull();
  });

  it.each([
    [`lies the other way round`, (image: GrayImage) => rotate(rotate(image))],
    [`is a negative`, negativeOf]
  ])(
    `gives nothing when the other symbol %s, because it is on another piece of film`,
    (_, change) => {
      const one = draw(encodeFilmEdge(`115-10`));
      const sheet = place(one, 0, 0, 4 * one.width, one.height);
      const both = { ...sheet, data: sheet.data.slice() };
      const other = change(one);
      for (let y = 0; y < one.height; y++) {
        both.data.set(
          other.data.subarray(y * one.width, (y + 1) * one.width),
          (4 * y + 1) * one.width
        );
      }
      expect(decode(both, { alone: true })?.value).toBe(`115-10`);
      expect(decode(both, { alone: false })).toBeNull();
    }
  );

  it(`gives nothing when the other symbol is on another strip below this one, which says nothing about it`, () => {
    const [first, next] = [`115-10/11A`, `115-10/12`].map((text) =>
      draw(encodeFilmEdge(text))
    );
    const sheet = place(first, 0, 0, 400, 200);
    const both = { ...sheet, data: sheet.data.slice() };
    const other = place(next, 46 * 4, 60, 400, 200);
    for (const [at, value] of other.data.entries()) {
      both.data[at] = Math.min(both.data[at], value);
    }
    expect(decode(both, { alone: true })).not.toBeNull();
    expect(decode(both, { alone: false })).toBeNull();
  });
});

const never = (): boolean => false;

describe(`the work in a picture that is clocks all over`, () => {
  const { clock, data } = encodeFilmEdge(`115-10/11A`);

  /** An image whose lines are all `beside`, seen from one that is `copies` clocks, and how many lines were read of it. */
  const imageOf = (
    copies: number,
    beside = clock
  ): {
    seen: { reads: number };
    source: RowSource;
    look: (spent: () => boolean, ...lines: number[]) => void;
  } => {
    const line = lineOf(`0${clock}0`.repeat(copies));
    const other = lineOf(`0${beside}0`.repeat(copies));
    const length = line.edges[line.count];
    const seen = { reads: 0 };
    const source: RowSource = {
      rows: 200,
      length,
      sideways: false,
      blend: 1,
      read: (_, into) => {
        seen.reads++;
        into.count = other.count;
        into.widths.set(other.widths);
        into.edges.set(other.edges);
        into.line = undefined;
        return into;
      }
    };
    const turned = reverseRow(line, createRowBuffer(length));
    return {
      seen,
      source,
      look: (spent, ...lines) => {
        const step = dxFilmEdge().stack?.begin(source, 2, spent);
        for (const index of lines) step?.(index, line, turned);
      }
    };
  };
  it(`stops in the middle of following a clock once the time is up`, () => {
    const { look, seen } = imageOf(5);
    look(() => seen.reads >= 7, 100);
    expect(seen.reads).toBe(7);
  });

  it(`stops in the middle of a line once the time is up, because a line can be a hundred thousand pixels long`, () => {
    const line = lineOf(`0${clock}0`.repeat(50));
    expect(clocksIn(line)).toHaveLength(50);
    let asked = 0;
    const some = clocksIn(line, () => ++asked > 20);
    expect(asked).toBe(21);
    expect(some.length).toBeLessThan(21);
  });

  it(`follows 64 clocks and no more, because a strip of film has a few`, () => {
    const [few, many] = [imageOf(64), imageOf(90)];
    const one = imageOf(1);
    one.look(never, 100);
    few.look(never, 100);
    many.look(never, 100);
    expect(few.seen.reads).toBe(64 * one.seen.reads);
    expect(many.seen.reads).toBe(few.seen.reads);
  });

  it(`follows a clock that led to nothing once, and not again from each line of it`, () => {
    const { look, seen } = imageOf(1);
    look(never, 100);
    const once = seen.reads;
    look(never, 100, 101, 102);
    expect(seen.reads).toBe(2 * once);
  });

  it(`looks eight modules up and down from a clock and no further, because both tracks are in that`, () => {
    const { look, seen } = imageOf(1, data);
    look(never, 100);
    expect(seen.reads).toBe(2 * 8 * 3);
  });

  it(`measures hardly any runs of a line of grain, because every line of every picture is asked`, () => {
    const next = randoms(9);
    const pixels = Uint8Array.from({ length: 50_000 }, () =>
      next() < 0.5 ? 1 : 0
    );
    let asked = 0;
    const found = clocksIn(rowOfBits(pixels, 0, pixels.length), () => {
      asked++;
      return false;
    });
    expect(found).toEqual([]);
    expect(asked).toBeLessThan(100);
  });
});
