import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import {
  createMaxiCodeDecoder,
  type MaxiCodeDecoderOptions
} from "../maxicode/index.js";
import { SHAPES } from "../shapes.js";
import type { GrayImage } from "../types.js";
import { randoms } from "./helpers/linear.js";
import { draw, encodeWithBwip, scrambleFrom } from "./helpers/maxicode.js";

/** What happens while an image is decoded: the names of the steps in the order they end, and the looks at the clock in between. */
const { events, record } = vi.hoisted(() => {
  const happened: string[] = [];
  return {
    events: happened,
    /** The module as it is, but for these of its functions, which now leave their name when they are done. */
    record: async <T extends object>(
      original: () => Promise<T>,
      names: readonly (keyof T & string)[]
    ): Promise<T> => {
      const actual = await original();
      const recorded = names.map((name) => {
        const step = actual[name] as (...args: unknown[]) => unknown;
        return [
          name,
          (...args: unknown[]): unknown => {
            const result = step(...args);
            happened.push(name);
            return result;
          }
        ];
      });
      return { ...actual, ...(Object.fromEntries(recorded) as Partial<T>) };
    }
  };
});

// The steps that take long enough to overrun.
vi.mock(import("../binarize.js"), async (original) =>
  record(original, [
    `binarize`,
    `binarizeNarrow`,
    `downscale`,
    `enlarge`,
    `invertGray`,
    `invertMatrix`
  ])
);
vi.mock(import("../maxicode/finder.js"), async (original) =>
  record(original, [`findBullseyes`])
);
vi.mock(import("../maxicode/rings.js"), async (original) =>
  record(original, [`followRings`])
);
vi.mock(import("../maxicode/soft-modules.js"), async (original) =>
  record(original, [`sharpen`])
);
vi.mock(import("../maxicode/decode-matrix.js"), async (original) =>
  record(original, [`decodeModules`, `hasPrimary`])
);
// What each surface of the list ends with once it is laid.
vi.mock(import("../shapes.js"), async (original) =>
  record(original, [`settle`])
);

const LOOK = `look`;
/** What a decoder does with an image if time runs out at the look of this number. */
const eventsOf = (
  image: GrayImage,
  options: MaxiCodeDecoderOptions,
  stopAt = Infinity
): string[] => {
  events.length = 0;
  let looks = 0;
  vi.spyOn(performance, `now`).mockImplementation(() => {
    events.push(LOOK);
    return ++looks >= stopAt ? 1e9 : 0;
  });
  expect(createMaxiCodeDecoder(options).decode(image)).toBeNull();
  vi.restoreAllMocks();
  return [...events];
};

/** A symbol with sound rings, marks and primary message and nothing else to read. */
const { image: SPOILT } = draw(
  scrambleFrom(encodeWithBwip(`HANDOKU 7`, { mode: 4 }), 20, randoms(8)),
  { module: 6.5 }
);
/** The same twice, so that there is another to go on to. */
const TWO: GrayImage = {
  width: SPOILT.width,
  height: 2 * SPOILT.height,
  data: Uint8ClampedArray.from([...SPOILT.data, ...SPOILT.data])
};
const IMAGES: readonly (readonly [
  string,
  GrayImage,
  MaxiCodeDecoderOptions
])[] = [
  [`two symbols that cannot be read`, TWO, {}],
  [
    `a light one, looking for both`,
    { ...SPOILT, data: SPOILT.data.map((value) => 255 - value) },
    { polarity: `both` }
  ]
];

/** Steps that look at the clock themselves, so they end after time has run out in the middle of them. */
const WATCHFUL = [`findBullseyes`, `decodeModules`, `hasPrimary`];

/**
 * A viewfinder calls the decoder between frames, so running over its budget is a frozen preview.
 *
 * It can overrun by what it does between two looks at the clock. So there may be one step there and no more, whatever the image and wherever it is by then.
 */
describe(`the clock of the MaxiCode decoder`, () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each(IMAGES)(
    `is looked at between any two steps that take long, for %s`,
    (_, image, options) => {
      const all = eventsOf(image, options);
      const unwatched = all
        .slice(1)
        .map((name, i) => [all[i], name])
        .filter((pair) => !pair.includes(LOOK));
      // Following the rings of one bullseye takes next to nothing. It is here because there can be thousands of them.
      expect(
        new Set(unwatched.map((pair) => pair.join(` and then `)))
      ).toStrictEqual(new Set([`followRings and then downscale`]));
    }
  );

  it(`is asked of every step there is, so that the test above says something of each`, () => {
    const met = IMAGES.flatMap(([, image, options]) =>
      eventsOf(image, options)
    );
    expect(new Set(met)).toStrictEqual(
      new Set([
        LOOK,
        `binarize`,
        `binarizeNarrow`,
        `downscale`,
        `enlarge`,
        `invertGray`,
        `invertMatrix`,
        `findBullseyes`,
        `followRings`,
        `hasPrimary`,
        `sharpen`,
        `decodeModules`,
        ...(SHAPES.isOn ? [`settle`] : [])
      ])
    );
  });

  it.each(IMAGES)(
    `stops everything as soon as time is up, whatever it is in the middle of, for %s`,
    (_, image, options) => {
      const { length } = eventsOf(image, options).filter(
        (name) => name === LOOK
      );
      // Every one of the first, and then so many that are spread evenly over the rest.
      const step = Math.ceil(length / 15);
      for (let stopAt = 2; stopAt < length; stopAt += stopAt < 10 ? 1 : step) {
        const all = eventsOf(image, options, stopAt);
        let looks = 0;
        const last = all.findIndex(
          (name) => name === LOOK && ++looks === stopAt
        );
        const late = all
          .slice(last)
          .filter((name) => name !== LOOK && !WATCHFUL.includes(name));
        expect({ stopAt, late }).toStrictEqual({ stopAt, late: [] });
      }
    }
  );
});
