/**
 * Symbols printed on several rows, one above the other.
 *
 * No line across the image crosses all of such a symbol, so each printed row is read by itself, followed to where it starts and ends, and then put together with the ones above and below it. That is geometry and the same whatever the bars say, so it is here, and the symbology says how to read one row and which rows make a symbol.
 *
 * A row says little for itself: the checksum is over all of them. So it is only taken where as many lines through it agree as a whole symbol of its kind needs, and rows are only put together where they are printed as one symbol prints them: close to each other, starting at the same place, with modules of one size, and with nothing else read in the same place. What stands beside it on a sheet of labels is all just as sound.
 *
 * `compose.ts` does not import this. A symbology that is printed on several rows brings it along, so a reader without one does not carry it.
 */

import { createRowBuffer, reverseRow } from "./rows.js";
import type {
  ScanRow,
  StackedMatch,
  StackReader,
  SymbologyMatch
} from "./symbology.js";

/** One printed row, as one line across the image saw it. */
export interface StackedRow {
  /** Everything that was read, as numbers. Two lines through the same printed row read the same. */
  readonly contents: readonly number[];
  /** Where it starts and ends, in pixels. */
  readonly start: number;
  readonly end: number;
  /** Pixels in a module. */
  readonly unit: number;
}

/** One of the rows of a symbol, held the right way up and in order from the top. */
export interface PlacedRow {
  readonly contents: readonly number[];
  /** Whether it is printed from right to left, as some are. */
  readonly backwards: boolean;
}

/** What a symbology says about its symbols on several rows. */
export interface Stackable {
  /** The fewest runs a row can have. */
  readonly minimumRuns: number;
  /** The first printed row in this line that goes from left to right. A line can be as long as the image, so where the work in one is more than a look at each run it asks whether time is up, and then there is none. */
  readonly read: (row: ScanRow, spent: () => boolean) => StackedRow | null;
  /** What these rows together say, or `null` where they are not a whole symbol. */
  readonly join: (
    rows: readonly PlacedRow[]
  ) => Pick<SymbologyMatch, `value` | `format` | `symbologyIdentifier`> | null;
  /** As in {@link SymbologyMatch}, for each printed row. */
  readonly caution: number;
}

/** Where a line crossed a printed row. */
interface Place {
  readonly index: number;
  readonly start: number;
  readonly end: number;
}

/** A printed row, from the first line that crossed it to the last. */
interface Strip {
  /** The contents in one word, to compare. */
  readonly key: string;
  readonly contents: readonly number[];
  readonly backwards: boolean;
  readonly unit: number;
  readonly first: Place;
  readonly last: Place;
}

/** Lines that may fail before a printed row is taken to have ended. */
const GAP = 4;

/** Printed rows to remember. The largest symbol has eleven, and a picture that has many more than that is not of one. */
const MOST = 64;

/** Modules between two rows of a symbol at the most. It is one to three, and lines near the edge of a row are often lost. */
const BETWEEN = 8;

/** How much the module size may differ from one row to the next. */
const UNEVEN = 0.15;

const isSame = (a: Strip, b: Strip): boolean =>
  a.backwards === b.backwards && a.key === b.key;

/** Whether two different things were read in the same place. One of them is wrong, and nothing says which. */
const isClash = (a: Strip, b: Strip): boolean =>
  a.first.index <= b.last.index &&
  b.first.index <= a.last.index &&
  a.first.start < b.first.end &&
  b.first.start < a.first.end &&
  !isSame(a, b);

/** How far a line moves along the row for each one down: the tangent of the tilt, less the pixel that rounding is worth. */
const tiltOf = ({ first, last }: Strip): number =>
  Math.min(
    0.5,
    Math.max(0, Math.abs(last.start - first.start) - 1) /
      Math.max(1, last.index - first.index)
  );

/** Whether `below` is where the next row of the symbol that `above` belongs to would be. */
const isNext = (above: Strip, below: Strip, side: `start` | `end`): boolean => {
  const unit = Math.max(above.unit, below.unit);
  const widths = [above, below].map(({ first }) => first.end - first.start);
  const gap = below.first.index - above.last.index;
  // A tilted line leaves one row before it is all in the next.
  const tilt = Math.max(tiltOf(above), tiltOf(below)) * Math.max(...widths);
  return (
    gap > 0 &&
    gap <= BETWEEN * unit + tilt + 1 &&
    Math.min(above.unit, below.unit) >= (1 - UNEVEN) * unit &&
    Math.abs(above.last[side] - below.first[side]) <= Math.min(...widths) / 4
  );
};

/** Make the part of a symbology that reads symbols on several rows. */
export const stackOf = ({
  minimumRuns,
  read,
  join,
  caution
}: Stackable): StackReader => {
  /** What the line `index` crosses in one of the two directions, where it is in the image. */
  const placeOf = (
    line: ScanRow,
    index: number,
    backwards: boolean,
    spent: () => boolean
  ): (Place & StackedRow) | null => {
    if (line.count < minimumRuns) return null;
    const found = read(line, spent);
    if (found === null || !backwards) return found && { ...found, index };
    const length = line.edges[line.count];
    return {
      ...found,
      index,
      start: length - found.end,
      end: length - found.start
    };
  };

  return {
    minimumRuns,
    begin: (source, agreement, spent) => {
      const needed = agreement * caution;
      const row = createRowBuffer(source.length);
      const reversed = createRowBuffer(source.length);
      const strips: Strip[] = [];

      /** Follow a printed row up and down from the line that saw it. `null` where too few agree. */
      const follow = (
        seen: Place & StackedRow,
        backwards: boolean
      ): Strip | null => {
        const { contents, unit } = seen;
        const key = contents.join(",");
        let agreed = 1;
        const walk = (direction: 1 | -1): Place => {
          let edge: Place = seen;
          let missed = 0;
          let { index } = seen;
          while (missed < GAP) {
            // Lines that share pixels are not evidence. Once there is enough of it, only the end is of interest.
            index +=
              direction *
              Math.max(source.blend, agreed < needed ? 1 : Math.floor(unit));
            if (index < 0 || index >= source.rows || spent()) break;
            source.read(index, row);
            const line = backwards ? reverseRow(row, reversed) : row;
            const place = placeOf(line, index, backwards, spent);
            if (place?.contents.join(",") === key) {
              edge = place;
              agreed++;
              missed = 0;
            } else missed++;
          }
          return edge;
        };
        const [first, last] = [walk(-1), walk(1)];
        return agreed < needed
          ? null
          : { key, contents, unit, backwards, first, last };
      };

      /** The rows from the top of the symbol down that follow on each other, with `strip` among them. */
      const chainOf = (strip: Strip, side: `start` | `end`): Strip[] | null => {
        const chain = [strip];
        for (const [towards, add] of [
          [-1, (next: Strip) => chain.unshift(next)],
          [1, (next: Strip) => chain.push(next)]
        ] as const) {
          let from: Strip | undefined = strip;
          while (from !== undefined) {
            const here: Strip = from;
            const next: Strip | undefined = strips
              .filter((other) =>
                towards === 1
                  ? isNext(here, other, side)
                  : isNext(other, here, side)
              )
              .toSorted((a, b) => towards * (a.first.index - b.first.index))
              .at(0);
            // One printed row can have been seen in two pieces.
            if (next !== undefined && !isSame(here, next)) add(next);
            from = next;
          }
        }
        return chain.some((one) => strips.some((other) => isClash(one, other)))
          ? null
          : chain;
      };

      /** A symbol that `strip` completes. */
      const complete = (strip: Strip): StackedMatch | null => {
        for (const isTurned of [false, true]) {
          const chain = chainOf(strip, isTurned ? `end` : `start`);
          if (chain === null) return null;
          // Held upright the top row is the first, and read down the columns the last.
          if (isTurned !== source.sideways) chain.reverse();

          const at = chain.indexOf(strip);
          for (let from = 0; from <= at; from++) {
            for (
              let to = Math.max(from + 2, at + 1);
              to <= chain.length;
              to++
            ) {
              const rows = chain.slice(from, to);
              const symbol = join(
                rows.map(({ contents, backwards }) => ({
                  contents,
                  backwards: backwards !== isTurned
                }))
              );
              if (symbol === null) continue;

              // The last row can be shorter than the rest, and the outline is that of the whole.
              const width = Math.max(
                ...rows.map(({ first }) => first.end - first.start)
              );
              const sighting = ({
                index,
                start,
                end
              }: Place): StackedMatch[`first`] => ({
                index,
                match: {
                  ...symbol,
                  start: isTurned ? Math.max(0, end - width) : start,
                  end: isTurned ? end : start + width,
                  error: 0,
                  caution,
                  wanted: true
                }
              });
              const ordered = rows.toSorted(
                (a, b) => a.first.index - b.first.index
              );
              const first = sighting(ordered[0].first);
              return {
                match: first.match,
                first,
                last: sighting((ordered.at(-1) ?? strip).last)
              };
            }
          }
        }
        return null;
      };

      return (index, line, turned) => {
        for (const backwards of [false, true]) {
          const seen = placeOf(
            backwards ? turned : line,
            index,
            backwards,
            spent
          );
          if (seen === null || strips.length >= MOST) continue;
          const key = seen.contents.join(",");
          if (
            strips.some(
              (strip) =>
                strip.backwards === backwards &&
                strip.first.index <= index &&
                index <= strip.last.index &&
                strip.key === key
            )
          ) {
            continue;
          }
          const strip = follow(seen, backwards);
          if (strip === null) continue;
          strips.push(strip);
          const found = complete(strip);
          if (found !== null) return found;
        }
        return null;
      };
    }
  };
};
