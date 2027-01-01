/**
 * Reading linear barcodes from a photograph.
 *
 * The same shape as the QR decoder: pixels in, symbol out, no camera and no DOM. What differs is where the difficulty lives. A QR symbol carries its own geometry and its own error correction, so the work is finding it. A linear barcode has neither: one row either decodes or does not, there is no correction to recover a misread, and a check digit, where there is one at all, is the only thing standing between a wrong answer and a confident wrong answer. So this sweeps many rows and asks them to agree, rather than trying to read one row well.
 *
 * It knows nothing about any one symbology. Those are passed in, which is what lets a bundler leave out the ones a caller does not use.
 */

import { assertBudget, assertGrayImage } from "../guard.js";
import type { DecodedSymbol, GrayImage, Point } from "../types.js";
import {
  AVERAGED_ROWS,
  averagedDown,
  createRowBuffer,
  fixedRows,
  globalThreshold,
  localColumns,
  localRows,
  localThresholds,
  reverseRow,
  type LocalThresholds,
  type RowBuffer,
  type RowSource
} from "./rows.js";
import type { ScanRow, Symbology, SymbologyMatch } from "./symbology.js";

/** What every linear decoder takes, whichever symbologies it reads. */
export interface SweepOptions {
  /**
   * Milliseconds to spend before giving up, or `0` for no limit.
   *
   * It is checked after every row read and every eight rows of pixels prepared, so it can only be overrun by one of those, and a budget bounds the time taken, not just the work started. How long one takes depends on how wide the image is. On a desktop, pictures of twelve megapixels made up to be slow ran over by up to 4 milliseconds and lines of 120,000 pixels by up to 35. The first images a program decodes can take longer, by 14 in the worst case seen, and one run in 1,400 ran over by 56 for no reason that was found.
   */
  timeBudgetMs?: number;

  /**
   * How many rows to sample across the image.
   *
   * Not every row: a barcode is many pixels tall, so neighbouring rows carry almost the same signal. Rows are spread evenly rather than clustered, since a label can sit anywhere in frame.
   *
   * Two hundred and fifty-six, which is where the curve flattens. Measured on the ArTe-Lab corpus's no-autofocus half — blurry hand-held photographs, the hard case — recognition runs 18% at 24 rows, 26% at 64, 35% at 256 and 36% at 512, so the last doubling buys a point for half again the time. Blurring, downscaling and enlarging each moved it by nothing. (Those four were measured with two rows agreeing; asking for four lowers them all.)
   *
   * A blurry barcode has only a handful of rows where the runs resolve cleanly, so the answer is to look at more of them rather than to process any one of them harder. ZXing reaches the same conclusion from the other direction: its `tryHarder` mode drops the row step from height/32 to height/256.
   */
  rows?: number;

  /**
   * How many rows must agree before a reading is returned.
   *
   * Two by default. What refuses a wrong reading is mostly the row itself, because neighbouring rows of a compressed picture can be alike to the pixel and then agree on anything; the second row is there for the fault that only one has. It was four before the product codes could tell when they were unsure. The other symbologies ask for four or eight: see `caution`.
   *
   * Lower it only where a wrong answer is cheap.
   */
  agreement?: number;
}

/** Options for {@link composeLinearDecoder}. */
export interface ComposeOptions extends SweepOptions {
  /** The symbologies to read, each made by its own function. */
  symbologies: readonly Symbology[];
}

/** Whichever fits the bars better, or whichever exists. */
const better = (
  a: SymbologyMatch | null,
  b: SymbologyMatch | null
): SymbologyMatch | null =>
  a === null || (b !== null && b.error < a.error) ? b : a;

/** The best reading of one row by one symbology, in either direction. */
const readRow = (
  symbology: Symbology,
  row: ScanRow,
  reversed: ScanRow
): SymbologyMatch | null => {
  const forward = symbology.read(row);
  const backward = symbology.read(reversed);
  if (better(forward, backward) !== backward || backward === null) {
    return forward;
  }
  // Reported where it sits in the image, not where it sat in the reversed row.
  const length = row.edges[row.count];
  return {
    ...backward,
    start: length - backward.end,
    end: length - backward.start
  };
};

/** A reading, and which row it came from. */
interface Sighting {
  readonly match: SymbologyMatch;
  readonly index: number;
}

/** Whether two readings say different things and overlap along the line. Which row each is from is not asked, so they are of the same bars or of two symbols one above the other. */
const isContested = (a: SymbologyMatch, b: SymbologyMatch): boolean =>
  (a.value !== b.value || a.format !== b.format) &&
  a.start < b.end &&
  b.start < a.end;

/** How many rows that agree a refused one stands against. At one for one, more wrong numbers came back under a reflection. */
const DOUBT = 2;

/** How many rows contest a reading, however often each was looked at, and with rows that share pixels counted as one, as those that agree are. */
const countContesting = (
  match: SymbologyMatch,
  refused: readonly Sighting[],
  blend: number
): number =>
  new Set(
    refused
      .filter((other) => isContested(match, other.match))
      .map(({ index }) => Math.floor(index / blend))
  ).size;

/** The outermost rows a symbol was read on, first and last. */
interface Extent {
  readonly first: Sighting;
  readonly last: Sighting;
}

/**
 * The symbol's outline in the image, clockwise from the corner nearest the top left of the IMAGE.
 *
 * Whichever way the symbol was turned, and whichever pass read it: a caller drawing an overlay has the image, not the pass. A slanted symbol gives a slanted outline, because its first and last rows start in different places.
 */
const cornersOf = ({ first, last }: Extent, sideways: boolean): Point[] => {
  const [a, b] = [first.match, last.match];
  const [near, far] = [first.index, last.index + 1];
  return sideways
    ? [
        { x: near, y: a.start },
        { x: far, y: b.start },
        { x: far, y: b.end },
        { x: near, y: a.end }
      ]
    : [
        { x: a.start, y: near },
        { x: a.end, y: near },
        { x: b.end, y: far },
        { x: b.start, y: far }
      ];
};

/** How many rows in a row may fail to read before the symbol is taken to have ended. A scratch or a glare line crosses a few. */
const GAP = 8;

/** Throw on a count that no sweep could honour. */
const assertCount = (name: string, value: number): void => {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new RangeError(
      `handoku: ${name} must be a positive integer, got ${String(value)}`
    );
  }
};

/**
 * Create a decoder for exactly the symbologies passed in.
 *
 * Stateless and reusable: one instance can decode any number of frames, and holding onto it lets V8 keep the hot paths optimised across them.
 *
 * @example
 * ```ts
 * const decoder = composeLinearDecoder({
 *   symbologies: [eanUpc(), code128()]
 * });
 * ```
 */
export const composeLinearDecoder = ({
  symbologies,
  timeBudgetMs = 120,
  rows = 256,
  agreement = 2
}: ComposeOptions): {
  decode(image: GrayImage): DecodedSymbol | null;
} => {
  assertBudget(timeBudgetMs);
  assertCount(`rows`, rows);
  assertCount(`agreement`, agreement);
  if (symbologies.length === 0) {
    throw new RangeError(`handoku: a linear decoder needs something to read`);
  }

  const minimumRuns = Math.min(
    ...symbologies.flatMap((symbology) => [
      symbology.minimumRuns,
      symbology.stack?.minimumRuns ?? Infinity
    ])
  );

  /**
   * Follow a symbol from the row that settled it to the rows where it ends.
   *
   * Only done once there is an answer, and only by the symbology that gave it, so it costs a frame without a barcode nothing.
   */
  const trace = (
    source: RowSource,
    symbology: Symbology,
    found: Sighting,
    row: RowBuffer,
    reversed: RowBuffer,
    spent: () => boolean
  ): Extent => {
    const step = Math.max(1, Math.floor(source.rows / rows));
    const follow = (direction: 1 | -1): Sighting => {
      let edge = found;
      let missed = 0;
      let index = found.index + step * direction;
      while (index >= 0 && index < source.rows && missed < GAP && !spent()) {
        source.read(index, row);
        const match = readRow(symbology, row, reverseRow(row, reversed));
        if (
          match?.value === found.match.value &&
          match.format === found.match.format &&
          !match.refused
        ) {
          edge = { match, index };
          missed = 0;
        } else missed++;
        index += step * direction;
      }
      return edge;
    };
    return { first: follow(-1), last: follow(1) };
  };

  const sweep = (
    source: RowSource,
    row: RowBuffer,
    reversed: RowBuffer,
    refused: Sighting[],
    spent: () => boolean
  ): (Extent & { readonly match: SymbologyMatch }) | null => {
    const step = Math.max(1, Math.floor(source.rows / rows));

    // The same reading has to appear on more than one row.
    //
    // These carry no error correction, so a misread is indistinguishable from a read. Measured against the QR corpus, which contains no linear barcodes at all, single-row acceptance produced a confident EAN-8 on 3 of 51 photographs: dense QR modules are alternating runs, and occasionally eight of them satisfy both the pattern match and the check.
    //
    // A real barcode is many pixels tall and reads identically on every row through it. A coincidence rarely survives being asked again, so agreement costs a few more rows of work and removes most of the failure mode.
    //
    // Asked again of other pixels, that is. Averaged rows closer together than what was averaged are one observation seen twice, so only rows that share nothing count.
    const seen = new Map<string, number[]>();
    const stacks = symbologies.map((symbology) =>
      symbology.stack?.begin(source, agreement, spent)
    );

    const middle = Math.floor(source.rows / 2);
    // From the middle outwards: a label photographed deliberately sits near the centre of frame, so the rows most likely to decode are tried first.
    for (let offset = 0; offset < source.rows; offset += step) {
      // At offset 0 both expressions are the middle row. Visiting it twice would let a row corroborate ITSELF, which is exactly the agreement the guard is supposed to require from a second row.
      const candidates =
        offset === 0 ? [middle] : [middle + offset, middle - offset];

      for (const index of candidates) {
        if (index < 0 || index >= source.rows) continue;
        if (spent()) return null;

        source.read(index, row);
        if (row.count < minimumRuns) continue;
        reverseRow(row, reversed);

        for (const [i, symbology] of symbologies.entries()) {
          const match =
            row.count < symbology.minimumRuns
              ? null
              : readRow(symbology, row, reversed);
          if (match === null) {
            // One row of several is not a match, and what it is part of settles the agreement by itself.
            const stacked = stacks[i]?.(index, row, reversed);
            if (stacked) return stacked;
            continue;
          }
          if (match.refused) {
            refused.push({ match, index });
            continue;
          }

          const key = `${match.format} ${match.value}`;
          const rowsAgreeing = seen.get(key) ?? [];
          seen.set(key, rowsAgreeing);
          if (
            rowsAgreeing.some((other) => Math.abs(other - index) < source.blend)
          ) {
            continue;
          }
          rowsAgreeing.push(index);
          if (rowsAgreeing.length < agreement * match.caution) continue;
          // Most rows can be refused for saying what is there, where the light is bad, and a few of the others then agree on something else. What was refused does not say which is right, only that this stretch of the line can be read in two ways. So it takes more than twice as many rows as were refused. One row with a scratch in it is no reason to doubt all the others.
          if (
            rowsAgreeing.length <=
            DOUBT * countContesting(match, refused, source.blend)
          ) {
            continue;
          }
          const extent = trace(
            source,
            symbology,
            { match, index },
            row,
            reversed,
            spent
          );
          return { ...extent, match };
        }
      }
    }

    return null;
  };

  return {
    decode: (image: GrayImage): DecodedSymbol | null => {
      assertGrayImage(image);
      const started = performance.now();
      const spent = (): boolean =>
        timeBudgetMs > 0 && performance.now() - started > timeBudgetMs;

      const longest = Math.max(image.width, image.height);
      const row = createRowBuffer(longest);
      const reversed = createRowBuffer(longest);

      let thresholds: LocalThresholds | null = null;

      // The same ladder the QR decoder uses, for the same reasons: local thresholding follows uneven lighting across a curved can, global is more faithful on a flat printed label, and a swept threshold covers the images where neither is right. Ordered cheapest first.
      const passes = [
        (): RowSource | null => {
          thresholds = localThresholds(image, spent);
          return thresholds && localRows(image, thresholds);
        },
        (): RowSource | null => {
          const threshold = globalThreshold(image, spent);
          return threshold === null ? null : fixedRows(image, threshold);
        },
        (): RowSource => fixedRows(image, 100),
        (): RowSource => fixedRows(image, 140),
        (): RowSource => fixedRows(image, 180),
        // Sideways, late. Someone photographing a bottle holds it whichever way is comfortable, and a barcode running down the frame has no horizontal row crossing all of it.
        //
        // Worth 2 points on the corpus's focused half and nothing on the blurry one, which understates it: these are photographs taken to BE a barcode dataset, so they are almost all upright. A phone in a shop is not so tidy.
        (): RowSource | null => thresholds && localColumns(image, thresholds),
        // Averaged down its columns, which is the one filter that helps a defocused barcode. A barcode is constant vertically, so this averages repeated measurements of the same bar rather than smearing neighbouring ones together. Worth 3 points on the corpus's blurry half; last because it is a full extra pass.
        (): RowSource | null => {
          const averaged = averagedDown(image, spent);
          const surface = averaged && localThresholds(averaged, spent);
          return (
            averaged && surface && localRows(averaged, surface, AVERAGED_ROWS)
          );
        }
      ];

      // For all the passes together, because a threshold that suits a symbol less can be the one that hides what is wrong with it. Rows and columns apart: a place along one is not a place along the other.
      const inRows: Sighting[] = [];
      const inColumns: Sighting[] = [];
      for (const prepare of passes) {
        const source = prepare();
        // Out of time, the only reason a pass cannot be prepared.
        if (source === null) return null;

        const found = sweep(
          source,
          row,
          reversed,
          source.sideways ? inColumns : inRows,
          spent
        );
        if (found === null || !found.match.wanted) continue;

        const { value, format, symbologyIdentifier } = found.match;
        return {
          value,
          format,
          ...(symbologyIdentifier === undefined ? {} : { symbologyIdentifier }),
          cornerPoints: cornersOf(found, source.sideways)
        };
      }

      return null;
    }
  };
};
