import { encodeQR } from "etiket/qr";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi
} from "vite-plus/test";
import { binarize } from "../binarize.js";
import { detectFinders } from "../qr/finders.js";
import { createProgressiveScanner } from "../qr/progressive.js";
import type { GrayImage } from "../types.js";

/** Render a symbol to a greyscale image, as a camera frame would arrive. */
const render = (text: string, scale = 6): GrayImage => {
  const matrix = encodeQR(text, { ecLevel: `M` });
  const size = matrix.length;
  const quiet = 4;
  const width = (size + quiet * 2) * scale;
  const data = new Uint8ClampedArray(width * width).fill(255);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (!matrix[y][x]) continue;
      for (let py = 0; py < scale; py++) {
        for (let px = 0; px < scale; px++) {
          data[((y + quiet) * scale + py) * width + (x + quiet) * scale + px] =
            0;
        }
      }
    }
  }

  return { data, width, height: width };
};

const blank = (width: number): GrayImage => ({
  data: new Uint8ClampedArray(width * width).fill(200),
  width,
  height: width
});

const CORNERS = [
  [40, 40],
  [160, 40],
  [40, 160]
] as const;

/** Finder patterns and no data: a symbol in view that cannot be read. `round` draws circles instead, as a logo or a camera icon does, which have a finder's proportions without its corners. */
const unreadable = ({
  inverted = false,
  finders = 3,
  round = false
} = {}): GrayImage => {
  // Too small to be searched at half size too, where a circle this small has lost what tells it from a square.
  const width = 198;
  const [paper, ink] = inverted ? [0, 255] : [255, 0];
  const data = new Uint8ClampedArray(width * width).fill(paper);
  for (const [cx, cy] of CORNERS.slice(0, finders)) {
    for (let y = -21; y < 21; y++) {
      for (let x = -21; x < 21; x++) {
        const ring = round
          ? Math.hypot(x + 0.5, y + 0.5) / 6
          : Math.max(Math.abs(x + 0.5), Math.abs(y + 0.5)) / 6;
        const [core, inner, outer] = round ? [1.2, 2.6, 3.2] : [1.5, 2.5, 3.5];
        if (ring < core || (ring > inner && ring < outer)) {
          data[(cy + y) * width + cx + x] = ink;
        }
      }
    }
  }
  return { data, width, height: width };
};

/**
 * A hard symbol costs more than one frame can afford, and a camera is not a still image, so effort can be spread across frames instead of crammed into one.
 */
describe(`progressive scanner`, () => {
  beforeEach(() => {
    // The clock stands still unless a test moves it, so that what a budget buys does not depend on the machine.
    vi.spyOn(performance, `now`).mockReturnValue(0);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it(`reads a clear symbol on the first frame`, () => {
    // WHY: the ramp must not delay the easy case. Most scans are of a code
    // held reasonably still in decent light, and making those wait several
    // frames to save effort on hard ones would be a bad trade.
    const url = `https://example.com/link?user_code=TFKS`;
    const scanner = createProgressiveScanner();

    expect(scanner.scan(render(url))?.value).toBe(url);
  });

  it(`raises its budget while a symbol is in view and will not read`, () => {
    // WHY: this is the mechanism. A frame that shows a symbol but fails should buy the next one more time, so a symbol that needs more than one frame can afford still gets there within a second at 30fps.
    const scanner = createProgressiveScanner({ initialBudgetMs: 10 });

    scanner.scan(unreadable());

    expect(scanner.budgetMs).toBeGreaterThan(10);
  });

  it(`raises it for two clear finders, because the third is often the one lost to glare`, () => {
    const scanner = createProgressiveScanner({ initialBudgetMs: 10 });

    scanner.scan(unreadable({ finders: 2 }));

    expect(scanner.budgetMs).toBeGreaterThan(10);
  });

  it.each([
    [`one clear finder`, { finders: 1 }, 9, Infinity],
    [`one weak finder`, { finders: 1, round: true }, 0, 9],
    [`several weak finders`, { finders: 3, round: true }, 0, 9]
  ])(
    `stays cheap for %s, which nearly every printed thing seems to have`,
    (_name, options, least, most) => {
      // WHY: ramping on these puts a camera aimed at a cereal box or a page of text at its ceiling, and the preview with it.
      const frame = unreadable(options);
      const found = detectFinders(binarize(frame));
      expect(found.length).toBeGreaterThanOrEqual(options.finders);
      for (const { quality } of found) {
        expect(quality).toBeGreaterThan(least);
        expect(quality).toBeLessThan(most);
      }
      const scanner = createProgressiveScanner({ initialBudgetMs: 10 });

      scanner.scan(frame);

      expect(scanner.budgetMs).toBe(10);
    }
  );

  it(`counts an inverted symbol as in view, since it decodes both polarities`, () => {
    // WHY: a light-on-dark screen is a supported case. Judging evidence in one polarity would leave those symbols at the cheap budget forever.
    const scanner = createProgressiveScanner({ initialBudgetMs: 10 });

    scanner.scan(unreadable({ inverted: true }));

    expect(scanner.budgetMs).toBeGreaterThan(10);
  });

  it(`looks for finders again only where the decoder had no time to, and then only for half the budget`, () => {
    // WHY: this runs on the calling thread after the budget is already spent. Searching the frame again from the start, with no limit, took 150ms at a 40ms budget on a frame of grain.
    let now = 0;
    let looks = 0;
    let lateAt = Infinity;
    vi.spyOn(performance, `now`).mockImplementation(() => {
      looks++;
      if (looks === lateAt) now += 1000;
      return now;
    });

    // With time to spare the decoder sees both polarities itself, so one deadline is all there is to set and nothing is looked at twice.
    const scanner = createProgressiveScanner({ initialBudgetMs: 40 });
    scanner.scan(blank(200));
    const whole = looks;
    looks = 0;
    scanner.scan(blank(200));
    expect(looks).toBe(whole);

    // Out of time from the second look, before the first scale was made: there is nothing to look at, so it says no.
    looks = 0;
    lateAt = 2;
    scanner.scan(unreadable());
    expect(looks).toBeLessThanOrEqual(3);
    expect(scanner.budgetMs).toBe(40);

    // Out of time while looking for finders: what is left is looked at, with half the budget to do it in.
    looks = 0;
    lateAt = 5;
    scanner.scan(unreadable());
    expect(scanner.budgetMs).toBeGreaterThan(40);

    // And if that runs out as well, the frame counts as empty.
    scanner.reset();
    looks = 0;
    vi.spyOn(performance, `now`).mockImplementation(() => 25 * looks++);
    scanner.scan(unreadable());
    expect(scanner.budgetMs).toBe(40);
  });

  it(`keeps an empty viewfinder at the cheap budget`, () => {
    // WHY: a camera pointed at a wall delivers this thirty times a second. Ramping on it parks the preview at the ceiling, with every later frame costing ten times what it should.
    const scanner = createProgressiveScanner({ initialBudgetMs: 10 });

    for (let frame = 0; frame < 10; frame++) scanner.scan(blank(200));

    expect(scanner.budgetMs).toBe(10);
  });

  it(`drops back to the cheap budget when the symbol leaves the frame`, () => {
    // WHY: effort earned by a symbol belongs to that symbol. Keeping it once the camera has moved away is the same stall by another route.
    const scanner = createProgressiveScanner({ initialBudgetMs: 10 });
    scanner.scan(unreadable());
    scanner.scan(unreadable());

    scanner.scan(blank(200));

    expect(scanner.budgetMs).toBe(10);
  });

  it.each([
    { initialBudgetMs: 0 },
    { initialBudgetMs: 0.4 },
    { initialBudgetMs: Number.NaN },
    { maxBudgetMs: 10 },
    { growth: 0.5 },
    { growth: Number.NaN }
  ])(
    `rejects %o, which would mean an unlimited, shrinking or meaningless budget`,
    (options) => {
      // WHY: the decoder reads 0 as "no limit", so a budget that rounds to 0 turns the cheapest setting into the most expensive one.
      expect(() => createProgressiveScanner(options)).toThrow(/^handoku:/u);
    }
  );

  it(`stops raising the budget at its ceiling`, () => {
    // WHY: unbounded growth would eventually stall the preview for seconds on
    // a camera pointed at nothing. The ceiling is what keeps the worst case
    // bounded no matter how long a scan runs.
    const scanner = createProgressiveScanner({
      initialBudgetMs: 10,
      maxBudgetMs: 50
    });

    for (let frame = 0; frame < 20; frame++) scanner.scan(unreadable());
    expect(scanner.budgetMs).toBe(50);
  });

  it(`returns to the cheap budget after a successful read`, () => {
    // WHY: effort is earned by a symbol that is present and hard to read.
    // Once it IS read, the next frames are a different scan — usually of
    // nothing, while the user lowers the phone — and should be cheap again.
    const scanner = createProgressiveScanner({ initialBudgetMs: 10 });
    const url = `https://example.com/link?user_code=TFKS`;

    scanner.scan(unreadable());
    scanner.scan(unreadable());
    expect(scanner.budgetMs).toBeGreaterThan(10);

    expect(scanner.scan(render(url))?.value).toBe(url);
    expect(scanner.budgetMs).toBe(10);
  });

  it(`resets on request`, () => {
    // WHY: the caller knows things the scanner cannot — that the user moved
    // to a different code, or reopened the scanner. Without this, effort
    // earned by one symbol would carry over to an unrelated scene.
    const scanner = createProgressiveScanner({ initialBudgetMs: 10 });

    scanner.scan(unreadable());
    scanner.scan(unreadable());
    expect(scanner.budgetMs).toBeGreaterThan(10);

    scanner.reset();
    expect(scanner.budgetMs).toBe(10);
  });
});
