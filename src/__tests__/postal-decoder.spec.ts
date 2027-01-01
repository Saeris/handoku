import { describe, expect, it } from "vite-plus/test";
import { invertGray } from "../binarize.js";
import type { PostalFormat } from "../postal/decode-bars.js";
import { createPostalDecoder, type PostalSymbol } from "../postal/index.js";
import { NEARLY_EVERY, readBars, type Layout } from "../postal/layout.js";
import type { BitMatrix, GrayImage } from "../types.js";
import {
  drawBars,
  encodeWithEtiket,
  type DrawingOptions
} from "./helpers/postal.js";

/** A symbol of each format, and how high its rows are as the post offices print them. */
const SYMBOLS: Readonly<
  Record<
    PostalFormat,
    { readonly text: string; readonly strip: number; readonly band: number }
  >
> = {
  usps_imb: { text: `0123456709498765432101234567891`, strip: 1.1, band: 1.05 },
  postnet: { text: `12345678901`, strip: 1.1, band: 1.65 },
  planet: { text: `40123456789`, strip: 1.1, band: 1.65 },
  rm4scc: { text: `SN34RD1A`, strip: 1.1, band: 1.55 },
  australia_post: { text: `1139549554`, strip: 1.15, band: 1.6 },
  japan_post: { text: `15400233-16-4-205`, strip: 1, band: 1 }
};
const FORMATS = Object.keys(SYMBOLS) as PostalFormat[];

const barsOf = (format: PostalFormat): string =>
  encodeWithEtiket(format, SYMBOLS[format].text);

const draw = (
  format: PostalFormat,
  options: DrawingOptions = {},
  bars = barsOf(format)
): ReturnType<typeof drawBars> => {
  const { strip, band } = SYMBOLS[format];
  return drawBars(bars, { strip, band, ...options });
};

const decoder = createPostalDecoder({ timeBudgetMs: 0, formats: FORMATS });
const read = (
  format: PostalFormat,
  options: DrawingOptions = {}
): PostalSymbol | null => decoder.decode(draw(format, options).image);

/** Keep the part of an image between two columns of pixels. */
const between = (
  { data, width, height }: GrayImage,
  from: number,
  to: number
): GrayImage => ({
  data: data.filter((_, i) => i % width >= from && i % width < to),
  width: to - from,
  height
});

describe(`the postal decoder`, () => {
  it.each(
    FORMATS.flatMap((format): [PostalFormat, string, DrawingOptions][] => [
      [format, `as it is printed`, {}],
      [format, `at three pixels to a bar`, { pitch: 3 }],
      [format, `large`, { pitch: 20 }],
      [format, `turned between two of the directions looked in`, { turn: 17 }],
      [format, `going up`, { turn: -90 }],
      [format, `seen from the side`, { yaw: 35 }],
      [format, `round a bottle`, { wrap: 30 }],
      [format, `bowed`, { bow: 1.5 }],
      [format, `a little out of focus`, { blur: 0.2 }],
      [format, `in a shadow, with grain`, { shade: 0.6, grain: 15 }]
    ])
  )(
    `reads %s %s, because mail is not photographed on a flatbed`,
    (format, _, options) => {
      expect(read(format, options)).toMatchObject({
        format,
        value: SYMBOLS[format].text
      });
    }
  );

  it.each<[string, PostalFormat, DrawingOptions]>([
    [`grain as strong as on a cheap sensor`, `rm4scc`, { pitch: 5, grain: 40 }],
    [`grain that only a wider square averages out`, `usps_imb`, { grain: 60 }],
    [
      `grain that is gone at half the size`,
      `usps_imb`,
      { pitch: 12, grain: 90 }
    ],
    [`less than three pixels to a bar`, `usps_imb`, { pitch: 2.6 }],
    [`that and faint ink`, `usps_imb`, { pitch: 2.6, light: 120, dark: 90 }],
    [
      `strong grain on a large photograph`,
      `usps_imb`,
      { pitch: 28, grain: 90, margin: 12 }
    ],
    [`a lean from every direction that is looked in`, `postnet`, { turn: 5.6 }],
    [
      `a view from above and from the side`,
      `postnet`,
      { yaw: 50, tip: 30, turn: 20 }
    ]
  ])(
    `reads through %s, because one look at an image finds only what is easy`,
    (_, format, options) => {
      expect(read(format, options)?.value).toBe(SYMBOLS[format].text);
    }
  );

  it.each(FORMATS)(
    `reads %s upside down as what it says, because letters come either way up`,
    (format) => {
      const { image, corners } = draw(format, { turn: 180 });
      const symbol = decoder.decode(image);
      expect(symbol).toMatchObject({ format, value: SYMBOLS[format].text });
      // And says so: its own top left is at the bottom right of the image.
      const [first] = symbol?.cornerPoints ?? [];
      expect(
        Math.hypot(first.x - corners[0].x, first.y - corners[0].y)
      ).toBeLessThan(8);
    }
  );

  it(`puts the corners round the bars, in pixels of the image it was given`, () => {
    for (const options of [{}, { turn: 30 }, { pitch: 25, margin: 12 }]) {
      const { image, corners } = draw(`usps_imb`, options);
      const symbol = decoder.decode(image);
      expect(symbol?.cornerPoints).toHaveLength(4);
      for (const [i, { x, y }] of (symbol?.cornerPoints ?? []).entries()) {
        const pitch = options.pitch ?? 8;
        expect(Math.hypot(x - corners[i].x, y - corners[i].y)).toBeLessThan(
          pitch * 0.6
        );
      }
    }
  });

  it(`hands on what the customer put into a longer Australia Post symbol, which only its bars are certain of`, () => {
    const { strip, band } = SYMBOLS.australia_post;
    const bars = encodeWithEtiket(`australia_post`, `5939549554ABC12`);
    const { image } = drawBars(bars, { strip, band });
    expect(decoder.decode(image)).toMatchObject({
      value: `5939549554`,
      customerInformation: { text: `ABC12` }
    });
    expect(read(`australia_post`)).not.toHaveProperty(`customerInformation`);
  });
});

describe(`a symbol that is not all there`, () => {
  it.each(FORMATS)(
    `of %s is not read when the image ends in it, because what is left could say something else`,
    (format) => {
      const { image } = draw(format, { margin: 3 });
      const pitch = 8;
      for (const bars of [1, 5, 6, 10, 20]) {
        const cut = (3 + bars) * pitch;
        for (const part of [
          between(image, cut, image.width),
          between(image, 0, image.width - cut)
        ]) {
          expect(decoder.decode(part)).toBeNull();
        }
      }
    }
  );

  it.each([`usps_imb`, `rm4scc`, `australia_post`, `japan_post`] as const)(
    `of %s is not read when something as light as paper lies over one end or both`,
    (format) => {
      for (const columns of [1, 4, 5, 8, 15]) {
        for (const covered of [
          [columns, 0],
          [0, columns],
          [columns, columns]
        ] as const) {
          expect(read(format, { covered })).toBeNull();
          // At its edge a reflection lets the last bar or two through.
          const [start, end] = covered.map((n) => (n === 0 ? 0 : n + 1));
          expect(read(format, { glare: [start, end] })).toBeNull();
        }
      }
    }
  );

  it(`is not read where something is printed right up against it, because that could be more of the symbol`, () => {
    const count = barsOf(`postnet`).length;
    const beside = (column: number, below: number): boolean =>
      column > count + 0.6 && column < count + 1.1 && Math.abs(below) < 2;
    expect(read(`postnet`)).not.toBeNull();
    expect(read(`postnet`, { beside })).toBeNull();
  });
});

describe(`a symbol with spots on it`, () => {
  /** Where each is, by the column and the distance below the middle, half of how wide and how high it is, and whether it is of ink. */
  const spots = [
    { column: 10.9, below: -1, wide: 0.7, high: 0.5, isInk: false },
    { column: 9.4, below: -0.4, wide: 0.6, high: 0.7, isInk: true },
    { column: 11, below: 0.5, wide: 0.7, high: 0.8, isInk: true },
    { column: 11.8, below: -1.4, wide: 0.6, high: 1.2, isInk: true }
  ];
  const spotAt = (u: number, v: number): (typeof spots)[number] | undefined =>
    spots.find(
      ({ column, below, wide, high }) =>
        ((u - column) / wide) ** 2 + ((v - below) / high) ** 2 < 1
    );

  it(`of Japan Post is not read, because two characters that they change can have the same check character as before`, () => {
    const { image } = drawBars(encodeWithEtiket(`japan_post`, `4055668F`), {
      strip: 1,
      band: 1,
      hidden: (u, v) => spotAt(u, v) !== undefined,
      // Ink that lies on the columns and not between them, where it would be seen that something is wrong.
      beside: (u, v) =>
        spotAt(u, v)?.isInk === true && Math.abs((u % 1) - 0.5) < 0.3
    });
    // With six of nine places for a dark cell it says 4046668F.
    expect(decoder.decode(image)).toBeNull();
  });
});

describe(`what looks like a symbol and is none`, () => {
  it.each([
    [`a fence`, `F`.repeat(65)],
    [`a comb`, `A`.repeat(67)],
    [`a ruler`, `${`ATTTT`.repeat(10)}A`]
  ])(`%s gives nothing`, (_, bars) => {
    expect(decoder.decode(drawBars(bars).image)).toBeNull();
  });

  it(`bars that are printed so heavily that they touch are not taken apart`, () => {
    expect(read(`usps_imb`, { barWidth: 0.6 })).not.toBeNull();
    expect(read(`usps_imb`, { barWidth: 1 })).toBeNull();
  });
});

/** Three bars, each as high as it can be, with a hundred pixels from one to the next and to each row. */
const threeBars = (width = 600): { image: BitMatrix; layout: Layout } => {
  const [height, pitch] = [400, 100];
  const bits = new Uint8Array(width * height).map((_, i) => {
    const [x, y] = [i % width, Math.trunc(i / width)];
    const isBar = Math.abs(((x + 50) % pitch) - 50) <= 20;
    return x >= 130 && x < 470 && isBar && y >= 50 && y < 350 ? 1 : 0;
  });
  return {
    image: { bits, width, height },
    layout: {
      line: {
        middle: { x: 200, y: 200 },
        along: { x: 1, y: 0 },
        places: [0, pitch, 0, 0],
        beside: 0,
        curve: 0,
        centre: 0
      },
      pitch,
      first: 0,
      count: 3,
      strip: { from: -0.5, to: 0.5 },
      above: { from: -1.5, to: -0.5 },
      below: { from: 0.5, to: 1.5 }
    }
  };
};

describe(`what light bars there are between dark ones`, () => {
  it(`is not taken for a symbol in a ruler with a longer mark every five, which has two tall gaps of every five`, () => {
    const { image } = drawBars(`${`ATTTT`.repeat(10)}A`);
    const both = createPostalDecoder({
      formats: FORMATS,
      polarity: `both`,
      timeBudgetMs: 0
    });
    expect(both.decode(image)).toBeNull();
  });
});

describe(`the room round the bars`, () => {
  it(`has to be there between them, because bars that touch could be any`, () => {
    const { image, layout } = threeBars();
    for (let y = 150; y < 250; y++) {
      image.bits.fill(1, y * image.width + 200, y * image.width + 300);
    }
    expect(readBars(image, layout)).toBeNull();
  });

  it.each([
    [`above`, 100],
    [`in the middle`, 200],
    [`below`, 300]
  ])(
    `has to be there past the last one %s, because what is printed there could be a bar that goes only that way`,
    (_, y) => {
      const { image, layout } = threeBars();
      expect(readBars(image, layout)).toBe(`FFF`);
      for (let row = y - 20; row < y + 20; row++) {
        image.bits.fill(1, row * image.width + 490, row * image.width + 510);
      }
      expect(readBars(image, layout)).toBeNull();
    }
  );

  it(`has to be in the image, because there could be more bars past its edge`, () => {
    for (const [width, bars] of [
      [551, `FFF`],
      [549, null]
    ] as const) {
      const { image, layout } = threeBars(width);
      expect(readBars(image, layout)).toBe(bars);
    }
  });
});

/** Take the ink from all but so many of the nine places looked at in the upper cell of the second bar. */
const wipe = ({ bits, width }: BitMatrix, left: number): void => {
  const places = [-15, 0, 15].flatMap((down) =>
    [-6, 0, 6].map((across) => [300 + across, 100 + down] as const)
  );
  for (const [x, y] of places.slice(left)) {
    for (let dy = -2; dy <= 2; dy++) {
      const row = (y + dy) * width;
      bits.fill(0, row + x - 2, row + x + 3);
    }
  }
};

describe(`a cell of a symbol`, () => {
  it.each([
    [9, `FFF`],
    [6, `FFF`],
    [5, `F?F`],
    [4, `F?F`],
    [3, `FDF`],
    [0, `FDF`]
  ])(
    `with ink at %i of the nine places looked at makes the bars %s, because a guess at one in between could be another address`,
    (inked, bars) => {
      const { image, layout } = threeBars();
      wipe(image, inked);
      expect(readBars(image, layout)).toBe(bars);
    }
  );

  it.each([
    [9, `FFF`],
    [8, `FFF`],
    [7, `F?F`],
    [2, `F?F`],
    [1, `FDF`],
    [0, `FDF`]
  ])(
    `with ink at %i of the nine makes them %s for a format that has one character to check it, because a spot could have put it there`,
    (inked, bars) => {
      const { image, layout } = threeBars();
      wipe(image, inked);
      expect(readBars(image, layout, NEARLY_EVERY)).toBe(bars);
    }
  );

  it(`without ink in the middle row is not read, because every bar there is goes through it`, () => {
    const { image, layout } = threeBars();
    for (let y = 150; y < 250; y++) {
      image.bits.fill(0, y * image.width + 270, y * image.width + 330);
    }
    expect(readBars(image, layout)).toBe(`F?F`);
  });
});

describe(`the options of the postal decoder`, () => {
  it.each([`postnet`, `planet`, `japan_post`] as const)(
    `leave %s out unless it is asked for, because one character is all that checks it`,
    (format) => {
      const { image } = draw(format);
      expect(createPostalDecoder().decode(image)).toBeNull();
      expect(
        createPostalDecoder({ formats: [format] }).decode(image)?.format
      ).toBe(format);
    }
  );

  it(`say which lengths of POSTNET to accept, so that a long one without its end is not taken for a short one`, () => {
    const { image } = draw(`postnet`);
    const decode = (lengths: readonly number[]): PostalSymbol | null =>
      createPostalDecoder({
        formats: [`postnet`],
        postnet: { lengths }
      }).decode(image);
    expect(decode([5, 9])).toBeNull();
    expect(decode([11])?.value).toBe(SYMBOLS.postnet.text);
  });

  it(`let rm4scc hold any text when told to, and otherwise only an address`, () => {
    const { strip, band } = SYMBOLS.rm4scc;
    const bars = encodeWithEtiket(`rm4scc`, `PARCEL42`);
    const { image } = drawBars(bars, { strip, band });
    expect(createPostalDecoder().decode(image)).toBeNull();
    expect(
      createPostalDecoder({ rm4scc: { anyText: true } }).decode(image)?.value
    ).toBe(`PARCEL42`);
  });

  it(`look for light bars on something dark when asked to, and not otherwise`, () => {
    const light = invertGray(draw(`usps_imb`).image);
    expect(createPostalDecoder({ timeBudgetMs: 0 }).decode(light)).toBeNull();
    for (const polarity of [`both`, `light-on-dark`] as const) {
      expect(
        createPostalDecoder({ polarity, timeBudgetMs: 0 }).decode(light)?.value
      ).toBe(SYMBOLS.usps_imb.text);
    }
  });
});
