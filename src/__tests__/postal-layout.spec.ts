import { describe, expect, it, vi } from "vite-plus/test";
import { findStretches, type Stretch } from "../postal/finder.js";
import { cornersOf, layOut, readBars, type Layout } from "../postal/layout.js";
import { turnOver } from "../postal/bars.js";
import type { BitMatrix } from "../types.js";
import { randoms } from "./helpers/linear.js";
import {
  drawBars,
  encodeWithEtiket,
  type DrawingOptions
} from "./helpers/postal.js";

const ROYAL_MAIL = encodeWithEtiket(`rm4scc`, `SN34RD1A`);
const INTELLIGENT_MAIL = encodeWithEtiket(
  `usps_imb`,
  `0123456709498765432101234567891`
);

const never = (): boolean => false;

/** Draw bars with nothing but ink and paper. */
const inked = (bars: string, options: DrawingOptions = {}): BitMatrix => {
  const { data, width, height } = drawBars(bars, options).image;
  return {
    bits: Uint8Array.from(data, (grey) => (grey < 128 ? 1 : 0)),
    width,
    height
  };
};

const SPACING = 4;
const along = (image: BitMatrix): Stretch[] =>
  findStretches(image, 0, SPACING, never);

/** What is made out from each place that the lines along the rows of pixels find. */
const layoutsOf = (image: BitMatrix): (Layout | null)[] =>
  along(image).map((stretch) => layOut(image, stretch, never));
const readingsOf = (image: BitMatrix): (string | null)[] =>
  layoutsOf(image).map((layout) => layout && readBars(image, layout));

/** A stretch in the middle of an image, along its rows. */
const stretchIn = (
  { width, height }: BitMatrix,
  pitch: number,
  first: number,
  last: number
): Stretch => ({
  middle: { x: width / 2, y: height / 2 },
  step: { x: pitch, y: 0 },
  growth: 0,
  first,
  last,
  score: 1
});

/** An image just high enough for one line, with strokes across it at some places. */
const strokesAt = (places: readonly number[], height = SPACING): BitMatrix => {
  const width = Math.max(...places) + 9;
  const bits = new Uint8Array(width * height);
  for (const place of places) {
    for (let y = 0; y < height; y++) bits[y * width + place + 4] = 1;
  }
  return { bits, width, height };
};
const upTo = (count: number): number[] =>
  Array.from({ length: count }, (_, i) => i);

describe(`where a postal barcode is looked for`, () => {
  it(`is also where the pitch changes along the line, because a short symbol seen from the side has no other place`, () => {
    expect(
      along(inked(ROYAL_MAIL, { yaw: 45 })).map(({ growth }) => growth !== 0)
    ).toContain(true);
  });

  it(`is not where things are far apart for their pitch, because chance finds a pitch for those`, () => {
    expect(along(strokesAt(upTo(16).map((i) => 20 * i)))).toHaveLength(1);
    // Every third is there, and two that say what the pitch is.
    const few = upTo(16).map((i) => (i < 5 ? i : 3 * i - 8));
    expect(few.at(-1)).toBeLessThan(40);
    expect(along(strokesAt(few.map((i) => 20 * i)))).toHaveLength(1);
    const fewer = upTo(16).map((i) => (i < 5 ? i : 5 * i - 16));
    expect(fewer.at(-1)).toBeGreaterThan(40);
    expect(along(strokesAt(fewer.map((i) => 20 * i)))).toHaveLength(0);
  });

  it(`is hardly anywhere in noise, because each place that is found is gone into`, () => {
    const random = randoms(3);
    const places = [0];
    while (places.length < 8000) {
      places.push((places.at(-1) ?? 0) + 2 + Math.floor(random() * 20));
    }
    // One sum of arrows for each pitch that is tried.
    const sums = vi.spyOn(Math, `hypot`);
    const found = along(strokesAt(places)).length;
    const tried = sums.mock.calls.length;
    sums.mockRestore();
    // There are 1,600 stretches of sixteen, and 45 pitches for each that looks at all even.
    expect(found).toBeLessThan(20);
    expect(tried).toBeLessThan((1600 * 45) / 4);
  });
});

describe(`how a postal barcode is laid out`, () => {
  it(`is found from any place on a symbol that the line there leans from, because lines are followed in sixteen directions and symbols lie in any`, () => {
    const readings = readingsOf(inked(ROYAL_MAIL, { turn: 4 }));
    expect(readings.length).toBeGreaterThan(5);
    expect(new Set(readings)).toEqual(new Set([ROYAL_MAIL]));
  });

  it.each([5, 10, 20])(
    `mostly lies along the symbol to a fifth of a degree with %i pixels from bar to bar, because a trial turn is the same part of a pitch in a picture of any size`,
    (pitch) => {
      const turn = 1.5;
      const errors = layoutsOf(
        inked(INTELLIGENT_MAIL, { turn, pitch })
      ).flatMap((layout) => {
        if (layout === null) return [];
        const [a, b] = cornersOf(layout);
        const lean = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
        return [Math.abs(lean - turn)];
      });
      expect(errors.length).toBeGreaterThan(5);
      const median = errors.toSorted((a, b) => a - b)[errors.length >> 1];
      expect(median).toBeLessThan(0.2);
    }
  );

  it(`takes the change of pitch over from the place that was found, because from there on columns would be missed`, () => {
    const readings = readingsOf(inked(INTELLIGENT_MAIL, { yaw: 45 }));
    expect(readings.length).toBeGreaterThan(20);
    expect(new Set(readings)).toEqual(new Set([INTELLIGENT_MAIL]));
  });

  it.each([
    [`most go up and down`, `FFFFT`],
    [`few do`, `TTFTT`]
  ])(
    `tells the rows apart where %s, because addresses can be like that`,
    (_, some) => {
      const bars = some.repeat(10);
      expect(readingsOf(inked(bars))).toContain(bars);
    }
  );

  it(`gives nothing where the ink goes on past the rows, because then there is no telling where a bar ends`, () => {
    const bars = `FADT`.repeat(12);
    const isLaidOut = (band: number): boolean =>
      layoutsOf(inked(bars, { band })).some((layout) => layout !== null);
    expect(isLaidOut(3)).toBe(true);
    expect(isLaidOut(6)).toBe(false);
  });

  it(`goes past one bar that is not there, because Australia Post can do without it`, () => {
    const image = inked(INTELLIGENT_MAIL, {
      hidden: (column) => column > 20 && column < 21
    });
    const bars = `${INTELLIGENT_MAIL.slice(0, 20)}?${INTELLIGENT_MAIL.slice(21)}`;
    expect(readingsOf(image)).toContain(bars);
  });

  it(`ends where two bars are not there, because what comes after them is another symbol`, () => {
    const image = inked(`${ROYAL_MAIL}TT${ROYAL_MAIL}`, {
      hidden: (column) =>
        column > ROYAL_MAIL.length && column < ROYAL_MAIL.length + 2
    });
    expect(readingsOf(image)).toContain(ROYAL_MAIL);
  });

  it(`reads the same upside down, letter for letter`, () => {
    expect(readingsOf(inked(ROYAL_MAIL, { turn: 180 }))).toContain(
      turnOver(ROYAL_MAIL)
    );
  });
});

/** Lay out a place while counting how often the clock and the pixels are looked at. */
const workOf = (
  image: BitMatrix,
  stretch: Stretch,
  onLook: (looks: number) => void = (): void => {}
): { looks: number; pixels: number; layout: Layout | null } => {
  const work = { looks: 0, pixels: 0 };
  const layout = layOut(
    {
      bits: image.bits,
      height: image.height,
      get width(): number {
        work.pixels++;
        return image.width;
      }
    },
    stretch,
    () => {
      onLook(++work.looks);
      return false;
    }
  );
  return { ...work, layout };
};

/** With no time limit, nothing but these bounds the work on an image that was made to take long. */
describe(`the work that goes into one place`, () => {
  it(`ends once there are more bars than any symbol has, because a fence can go on across the image`, () => {
    const fence = strokesAt(
      upTo(4001).map((i) => 4 * i),
      40
    );
    const { looks, layout } = workOf(fence, stretchIn(fence, 4, -8, 8));
    expect(layout).toBeNull();
    // From 17 bars to more than 150, with a quarter more at each end every time.
    expect(looks).toBeGreaterThan(3);
    expect(looks).toBeLessThanOrEqual(7);
  });

  it(`ends when hardly any bars are left of it, because nothing can be followed from those`, () => {
    const image = inked(`F`.repeat(9), { margin: 12 });
    expect(workOf(image, stretchIn(image, 8, -8, 8)).looks).toBe(1);
  });

  it(`ends after so many rounds if a bar at the end comes and goes, because ends that never settle could go on for ever`, () => {
    const bars = 41;
    const image = inked(`F`.repeat(bars));
    const without = inked(`F`.repeat(bars), { covered: [0, 1] });
    const both = [image.bits, without.bits].map((bits) => bits.slice());
    const { looks } = workOf(image, stretchIn(image, 8, -8, 8), (look) => {
      if (look > 50) throw new Error(`It does not end`);
      image.bits.set(both[look % 2]);
    });
    expect(looks).toBeGreaterThan(8);
    expect(looks).toBeLessThan(20);
  });

  it(`does not grow with how far apart the bars are, because a fit that went wrong can put them anywhere`, () => {
    const image = inked(`F`.repeat(41));
    const { pixels } = workOf(image, stretchIn(image, 1e6, -8, 8));
    expect(pixels).toBeGreaterThan(8000);
    expect(pixels).toBeLessThan(200_000);
  });
});
