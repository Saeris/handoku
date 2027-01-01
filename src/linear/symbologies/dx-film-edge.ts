/**
 * The DX film edge code, which is along the edge of 35 mm film, below the holes.
 *
 * It says which film it is, and since about 1990 which picture it is beside. It is two tracks that touch, both about three modules high. The one towards the holes is a clock: a bar of five modules, bars of one, and a bar of three. The other has the data, one bit to a module, with no characters, and one parity bit for all of it.
 *
 * So the data alone says very little. It is right with any two bits wrong, and from the other end it is another symbol one time in four with the number of a picture, and one in nine without. The clock settles nearly all of that. It says where the symbol starts and stops and that nothing is missing, which end is the first, whether the bars are dark or light, how long the symbol is, and where every module lies. That is why nothing is read without it, and why this is written as a symbol on two rows, with the clock looked for first.
 *
 * Film is scanned from either side, and as it is or as the picture on it. Which end of the clock has the wide bar and which colour its bars have are seen and not guessed, so a mirrored symbol and one with light bars say the same as any other.
 *
 * Written from public descriptions and from encoders. The standard was not consulted.
 */

import { isInked, lightOf, type Light, type Stretch } from "../light.js";
import { isApart } from "../quiet-zone.js";
import { createRowBuffer, reverseRow, type RowSource } from "../rows.js";
import type {
  ScanRow,
  StackedMatch,
  Symbology,
  SymbologyMatch
} from "../symbology.js";

/**
 * The two lengths of a symbol, by the clock: with the number of the picture and without. Its first bar has five modules, its last three, and all between have one.
 *
 * `clear` is how much clear film the clock has to have on each side, in modules. There is hardly more beside a long one, because the number of the picture is printed there. A speck on a long one can close the space that makes it a short one, and then the space after that is one module wide, so a short one has to show more.
 */
const LENGTHS = [
  { modules: 31, runs: 25, clear: 0.5 },
  { modules: 23, runs: 17, clear: 2 }
];
const FIRST = 5;
const LAST = 3;
const SHORTEST = 17;

/** What opens the data, and what closes it after the parity bit. */
const START = `101010`;
const STOP = `0101`;

/** Clear film on each side of the data, in modules. */
const QUIET = 0.5;
/** How far an edge may be from where it should be, in modules. Half of one is the next place it could be. */
const LOOSE = 0.4;
/** How far the ends of the data may be from those of the clock, in modules. They are printed level, and the rest is for a strip that is not quite straight. */
const BESIDE = 0.6;
/** Pixels to a module, at the least. */
const SMALLEST = 1.5;
/** How far the ink in a bar and the space after it may be from what they are taken for, in modules. A bar or a space too faint to have been seen is a whole one. */
const INK_MISFIT = 0.3;
/** How far the light in the middle of a wide bar or space may be from that of the others, as a share of the way from film to bar. */
const UNEVEN = 0.3;

/** How far from the line that saw a clock the symbol is looked for, in modules. Both tracks together have been seen up to seven high. */
const REACH = 8;
/** How much there may be between the last line of the clock and the first of the data, in modules, because lines along the border are of both. */
const BORDER = 1.5;
/** Lines of data that have to agree for each that `agreement` asks for. */
const CAUTION = 2;
/** How many lines that agree one that says something else stands against, as in `compose.ts`. */
const DOUBT = 2;
/** Clocks to remember. A picture with many more than this is not of film. */
const MOST = 64;

/**
 * Modules from the start of one symbol to the start of the next, half a picture on, at the least and at the most.
 *
 * Half a picture is four holes, 19 mm, on every film. A module is not as wide on every film, and the code is not printed quite evenly either: on photographs it was 45 to 49, and 40 on one film.
 */
const HALF_PICTURE = [38, 50];
/** How many half pictures apart two symbols may be to confirm each other. Five at the least are fewer modules than four at the most, so from there on the distance no longer says how many there are. */
const FARTHEST = 4;
/** What the numbers of half pictures start again after: 63A is followed by 0. */
const NUMBERS = 128;
/** How far one clock may be above or below the other, for each module between them, and how far at any distance. */
const SLANT = 0.1;
const LEVEL = 1.5;

/** A clock in a line across the image. */
export interface Clock {
  /** The run it starts with. Its bars are dark if that is odd. */
  readonly at: number;
  /** Where it starts and ends, in pixels. */
  readonly start: number;
  readonly end: number;
  readonly modules: number;
  readonly runs: number;
  /** Clear film it has to have on each side, in modules. */
  readonly clear: number;
  /** Pixels in a module. */
  readonly unit: number;
  /** Where every module starts, and where the last one ends, in pixels from the start. */
  readonly ruler: readonly number[];
}

/** How much wider than drawn the bars are, from runs that have one module each. */
const growthOf = (
  { widths }: ScanRow,
  from: number,
  runs: readonly number[]
): number => {
  const sums = [0, 0];
  const counts = [0, 0];
  for (const run of runs) {
    sums[run % 2] += widths[from + run];
    counts[run % 2]++;
  }
  return (sums[0] / counts[0] - sums[1] / counts[1]) / 2;
};

/** The clock of this length that starts with the run `at`, or `null` if these runs are not one. */
const clockFrom = (
  row: ScanRow,
  at: number,
  { modules, runs, clear }: (typeof LENGTHS)[number]
): Clock | null => {
  const { edges, count } = row;
  if (at + runs >= count) return null;
  const inner = Array.from({ length: runs - 2 }, (_, i) => i + 1);
  const growth = growthOf(row, at, inner);
  const [start, end] = [edges[at], edges[at + runs]];
  const unit = (end - start - growth) / modules;
  if (unit < SMALLEST || !isApart(row, at, at + runs, clear * unit)) {
    return null;
  }

  // How far the edges are from where they would be if every module were as wide as the next, which they are not where the film is bent or turned away. What is left of that when it is taken to change evenly along the symbol is what one edge is out by.
  const bounds: Array<{ readonly module: number; readonly x: number }> = [];
  let module = 0;
  let [bent, weight] = [0, 0];
  for (let run = 0; run < runs - 1; run++) {
    module += run === 0 ? FIRST : 1;
    const x = edges[at + run + 1] - start - (run % 2 === 0 ? growth : 0);
    const arch = module * (modules - module);
    bounds.push({ module, x });
    bent += (x - module * unit) * arch;
    weight += arch ** 2;
  }
  const bend = bent / weight;
  const ruler = Array.from(
    { length: modules + 1 },
    (_, i) => i * unit + bend * i * (modules - i)
  );
  if (
    bounds.some(({ module: i, x }) => Math.abs(x - ruler[i]) > LOOSE * unit)
  ) {
    return null;
  }
  return { at, start, end, modules, runs, clear, unit, ruler };
};

/** Whether the runs of a clock that have one module can be that, which hardly any in the grain of a picture can, and it is asked of every one. */
const isEvenlySpaced = (
  { edges, widths, count }: ScanRow,
  at: number,
  { modules, runs }: (typeof LENGTHS)[number]
): boolean => {
  if (at + runs >= count) return false;
  // A bar and a space together are two modules, and between one and three however far their edges are out.
  const rough = (edges[at + runs] - edges[at]) / modules;
  for (let run = at + 1; run < at + runs - 2; run++) {
    const pair = widths[run] + widths[run + 1];
    if (pair < rough || pair > 3 * rough) return false;
  }
  return true;
};

/** Every clock in this line that is the right way round, from left to right, dark bars or light, or those before time ran out. */
export const clocksIn = (
  row: ScanRow,
  spent: () => boolean = () => false
): Clock[] => {
  const { widths, count } = row;
  const clocks: Clock[] = [];
  for (let at = 1; at + SHORTEST < count; at++) {
    // The first bar is two and a half times the two runs after it, however much the ink has spread, give or take. Nearly every run fails this.
    const pair = widths[at + 1] + widths[at + 2];
    if (widths[at] < 1.5 * pair || widths[at] > 3.5 * pair) continue;
    for (const length of LENGTHS) {
      if (!isEvenlySpaced(row, at, length)) continue;
      if (spent()) return clocks;
      const clock = clockFrom(row, at, length);
      if (clock !== null) clocks.push(clock);
    }
  }
  return clocks;
};

/** The run that starts a bar within `reach` pixels of `x`, or -1. `colour` is 1 for dark bars and 0 for light. */
const barAt = (
  { edges, count }: ScanRow,
  x: number,
  reach: number,
  colour: number
): number => {
  // A line can be as long as the image, and is asked once for each that is followed.
  let [low, high] = [0, count];
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (edges[middle] < x - reach) low = middle + 1;
    else high = middle;
  }
  let best = -1;
  for (let run = low; run < count && edges[run] <= x + reach; run++) {
    if (
      run % 2 === colour &&
      (best === -1 || Math.abs(edges[run] - x) < Math.abs(edges[best] - x))
    ) {
      best = run;
    }
  }
  return best;
};

/** Modules as one character each, `1` for a bar, and the run they start with. */
interface Track {
  readonly at: number;
  readonly runs: number;
  readonly bits: string;
}

/** The modules between where the clock starts and where it ends, in a line beside it, or `null` if the bars there do not keep to them. */
const trackBeside = (row: ScanRow, clock: Clock): Track | null => {
  const { edges } = row;
  const { unit, modules, ruler } = clock;
  const reach = BESIDE * unit;
  const at = barAt(row, clock.start, reach, clock.at % 2);
  // What comes after the last bar starts where the clock ends.
  const after = barAt(row, clock.end, reach, 1 - (clock.at % 2));
  const runs = after - at;
  if (at < 1 || runs < START.length + STOP.length - 2) return null;
  if (!isApart(row, at, after, QUIET * unit)) return null;

  const [start, span] = [edges[at], edges[after] - edges[at]];
  // The first five runs and the last three have one module each.
  const growth = growthOf(row, at, [
    0,
    1,
    2,
    3,
    4,
    runs - 3,
    runs - 2,
    runs - 1
  ]);
  const scale = ruler[modules] / (span - growth);

  let bits = ``;
  for (let run = 0; run < runs; run++) {
    // Where this run ends, with what the ink has gained taken off: half of it at the start, and half at the end of a bar.
    const spread = run % 2 === 0 ? growth : 0;
    const x = (edges[at + run + 1] - start - spread) * scale;
    let module = bits.length + 1;
    while (module < modules && ruler[module] < x - unit / 2) module++;
    if (Math.abs(ruler[module] - x) > LOOSE * unit) return null;
    bits = bits.padEnd(module, run % 2 === 0 ? `1` : `0`);
  }
  return bits.length === modules ? { at, runs, bits } : null;
};

const numberIn = (bits: string, from: number, length: number): number =>
  Number.parseInt(bits.slice(from, from + length), 2);

/**
 * What the modules of the data track say, from the start pattern to the stop pattern, or `null` if they are not one.
 *
 * Two numbers for the film, and behind a stroke the number of the picture, with an A for its second half, which is how other readers and encoders write it: `115-10/11A`. The pictures before the first are printed as X and 00 and numbered 62 and 63.
 */
export const textOf = (bits: string): string | null => {
  const parity = bits.length - STOP.length - 1;
  const ones = bits.slice(START.length, parity + 1).replaceAll(`0`, ``).length;
  const isLong = bits.length === LENGTHS[0].modules;
  if (
    !bits.startsWith(START) ||
    !bits.endsWith(STOP) ||
    ones % 2 !== 0 ||
    // Two modules that are always clear.
    bits[13] !== `0` ||
    (isLong && bits[25] !== `0`)
  ) {
    return null;
  }
  const product = numberIn(bits, 6, 7);
  // No film has the number 0.
  if (product === 0) return null;
  const film = `${product}-${numberIn(bits, 14, 4)}`;
  if (!isLong) return film;
  return `${film}/${numberIn(bits, 18, 6)}${bits[24] === `1` ? `A` : ``}`;
};

/** The runs from `at` up to `end`, and the one on each side, with the greys the other way round and the first of them a space, so that light bars are dark ones. */
const inverted = (
  { widths, edges, line }: ScanRow,
  at: number,
  end: number
): ScanRow => {
  const left = edges[at - 1];
  return {
    count: end - at + 2,
    widths: widths.subarray(at - 1, end + 1),
    edges: edges.subarray(at - 1, end + 2),
    line: line && {
      data: Uint8ClampedArray.from(
        { length: edges[end + 1] - left },
        (_, x) => 255 - line.data[line.offset + (left + x) * line.stride]
      ),
      offset: -left,
      stride: 1
    }
  };
};

/**
 * Whether every wide bar is as dark inside as bars are, and every wide space as light as the film.
 *
 * Something over the film, or a bar too faint to have been seen, leaves a place in one that is neither. Only what has a module between it and the nearest edge is looked at, because blur does not reach that far.
 */
const isEven = (
  { edges, widths }: ScanRow,
  { shade }: Light,
  from: number,
  to: number,
  unit: number
): boolean => {
  const size = Math.floor(unit);
  for (let run = from; run < to; run++) {
    const inside = Math.round(widths[run] / unit) - 2;
    for (let module = 1; module <= inside; module++) {
      const start = Math.round(edges[run] + module * unit);
      let sum = 0;
      for (let x = start; x < start + size; x++) sum += shade(x);
      if (Math.abs(sum / size - (run % 2)) > UNEVEN) return false;
    }
  }
  return true;
};

/**
 * Whether the light says that the modules are not to be believed.
 *
 * In a picture that is out of focus, a bar or a space of one module can be too faint to cross the threshold, and something that lies over the film hides several. Two modules that are wrong keep the parity. So every bar with the space after it is asked for the ink it should hold.
 */
const isDoubted = (
  row: ScanRow,
  { at, runs, bits }: Track,
  unit: number
): boolean => {
  const isLight = at % 2 === 0;
  const seen = isLight ? inverted(row, at, at + runs) : row;
  const from = isLight ? 1 : at;
  const light = lightOf(seen, from, from + runs);
  // A row of bits never had any.
  if (light === null) return false;
  if (!isEven(seen, light, from, from + runs, unit)) return true;
  const pairs = bits.match(/1+0+/g) ?? [];
  return !isInked(
    seen,
    light,
    from,
    from + runs,
    unit,
    pairs.map((pair, i): Stretch => ({
      from: from + 2 * i,
      runs: 2,
      modules: pair.length,
      dark: pair.indexOf(`0`),
      sure: true,
      limit: INK_MISFIT
    }))
  );
};

/** What a line beside a clock says. */
export interface Data {
  readonly value: string;
  readonly start: number;
  readonly end: number;
  /** Whether the light is against it. */
  readonly refused: boolean;
}

/** The data in a line beside one that has the clock, or `null` if there is none. */
export const dataBeside = (row: ScanRow, clock: Clock): Data | null => {
  const track = trackBeside(row, clock);
  const value = track && textOf(track.bits);
  if (track === null || value === null) return null;
  return {
    value,
    start: row.edges[track.at],
    end: row.edges[track.at + track.runs],
    refused: isDoubted(row, track, clock.unit)
  };
};

/** Where a line crossed one of the tracks. */
interface Place {
  readonly index: number;
  readonly start: number;
  readonly end: number;
}

/** A symbol that was found, and where. */
interface Found {
  readonly value: string;
  readonly clock: Clock;
  readonly backwards: boolean;
  /** The middle line of its clock. */
  readonly level: number;
  /** Where lines crossed it, from the first to the last. */
  readonly places: readonly Place[];
}

/** The film a text names, and which half picture counted from the first, or `null` if it does not say. */
const partsOf = (value: string): { film: string; half: number | null } => {
  const [film, picture = null] = value.split(`/`);
  if (picture === null) return { film, half: null };
  const second = picture.endsWith(`A`) ? 1 : 0;
  return { film, half: 2 * Number.parseInt(picture, 10) + second };
};

/**
 * Whether two symbols are two of the same strip of film, by where they are and what they say.
 *
 * The code is printed again beside every half picture, with the same film and a number that goes up from where a symbol starts to where it ends. What hides a part of one leaves a right symbol of something else as often as the one parity bit allows, but not the one that belongs in that place.
 */
const areOfOneStrip = (a: Found, b: Found): boolean => {
  const [first, second] = a.clock.start < b.clock.start ? [a, b] : [b, a];
  const unit = (first.clock.unit + second.clock.unit) / 2;
  const apart = (second.clock.start - first.clock.start) / unit;
  if (
    a.backwards !== b.backwards ||
    a.clock.at % 2 !== b.clock.at % 2 ||
    a.clock.modules !== b.clock.modules ||
    // The same symbol, seen twice.
    apart < a.clock.modules ||
    Math.abs(a.level - b.level) > (LEVEL + SLANT * apart) * unit
  ) {
    return false;
  }
  const [before, after] = [partsOf(first.value), partsOf(second.value)];
  if (before.film !== after.film) return false;
  if (before.half === null || after.half === null) return true;
  const halves = (after.half - before.half + NUMBERS) % NUMBERS;
  // Two with the same number would have to be in the same place.
  const [least, most] = HALF_PICTURE;
  return (
    halves <= FARTHEST && apart >= least * halves && apart <= most * halves
  );
};

/** Look for symbols on one pass over the image. Unless one may stand `alone`, it is returned once another confirms it. */
const beginOn = (
  alone: boolean,
  source: RowSource,
  agreement: number,
  spent: () => boolean
): ((
  index: number,
  row: ScanRow,
  reversed: ScanRow
) => StackedMatch | null) => {
  const row = createRowBuffer(source.length);
  const turned = createRowBuffer(source.length);
  /** The clocks that were followed, and in which lines. */
  const known: Array<
    Clock & {
      readonly backwards: boolean;
      readonly from: number;
      readonly to: number;
    }
  > = [];

  const found: Found[] = [];

  /** Follow a clock to where it ends on both sides, and the data from there. */
  const follow = (
    clock: Clock,
    index: number,
    backwards: boolean
  ): Found | null => {
    const needed = Math.max(agreement * CAUTION, clock.unit / source.blend);
    const reach = Math.ceil(REACH * clock.unit);
    const border = Math.ceil(BORDER * clock.unit);
    const places: Place[] = [{ index, start: clock.start, end: clock.end }];
    const beside: Array<{ readonly place: Place; readonly data: Data }> = [];

    for (const direction of [-1, 1]) {
      let last = clock;
      let missed = 0;
      let isPast = false;
      for (let away = source.blend; away <= reach; away += source.blend) {
        const here = index + direction * away;
        if (here < 0 || here >= source.rows || missed > border || spent()) {
          break;
        }
        source.read(here, row);
        const line = backwards ? reverseRow(row, turned) : row;
        const at = barAt(line, last.start, BESIDE * last.unit, last.at % 2);
        const next = isPast || at < 1 ? null : clockFrom(line, at, last);
        if (next) {
          last = next;
          missed = 0;
          places.push({ index: here, start: next.start, end: next.end });
          continue;
        }
        const data = dataBeside(line, last);
        if (data === null) missed += source.blend;
        else {
          isPast = true;
          missed = 0;
          beside.push({
            place: { index: here, start: data.start, end: data.end },
            data
          });
        }
      }
    }
    // All of them are of the clock so far.
    if (places.length < agreement) return null;
    const level =
      places.reduce((sum, place) => sum + place.index, 0) / places.length;

    const votes = new Map<string, number>();
    for (const { data } of beside) {
      if (data.refused) continue;
      votes.set(data.value, (votes.get(data.value) ?? 0) + 1);
    }
    for (const [value, count] of votes) {
      const against = beside.filter(({ data }) => data.value !== value).length;
      if (count < needed || count <= DOUBT * against) continue;
      for (const { data, place } of beside) {
        if (data.value === value) places.push(place);
      }
      places.sort((a, b) => a.index - b.index);
      return { value, clock, backwards, level, places };
    }
    return null;
  };

  const sighting = (
    { value, backwards }: Found,
    { index, start, end }: Place
  ): StackedMatch[`first`] => {
    const match: SymbologyMatch = {
      value,
      format: `dx_film_edge`,
      start: backwards ? source.length - end : start,
      end: backwards ? source.length - start : end,
      error: 0,
      caution: CAUTION,
      wanted: true
    };
    return { index, match };
  };

  const look = (
    line: ScanRow,
    index: number,
    backwards: boolean
  ): StackedMatch | null => {
    for (const clock of clocksIn(line, spent)) {
      if (
        known.length >= MOST ||
        known.some(
          (other) =>
            other.backwards === backwards &&
            other.from <= index &&
            index <= other.to &&
            Math.abs(other.start - clock.start) < other.unit
        )
      ) {
        continue;
      }
      // What is above and below a line is looked at from it, so the lines beside it have nothing to add.
      known.push({
        ...clock,
        backwards,
        from: index - LAST * clock.unit,
        to: index + LAST * clock.unit
      });
      const symbol = follow(clock, index, backwards);
      if (symbol === null) continue;
      const other = found.find((earlier) => areOfOneStrip(earlier, symbol));
      found.push(symbol);
      if (!alone && other === undefined) continue;

      const answer = other ?? symbol;
      const first = sighting(answer, answer.places[0]);
      const last = sighting(answer, answer.places.at(-1) ?? answer.places[0]);
      return { match: first.match, first, last };
    }
    return null;
  };

  return (index, line, reversed) =>
    look(line, index, false) ?? look(reversed, index, true);
};

/** Options for {@link dxFilmEdge}. */
export interface DxFilmEdgeOptions {
  /**
   * Return a symbol that no other one on the strip confirms. False by default.
   *
   * A symbol has one parity bit. Where dust or a scratch hides a part of its data, what is left is a right symbol of another film or picture about half the time. The next symbol on the strip says which it has to be. Set this for pictures that show one symbol, where a wrong answer does no harm or somebody compares it with the number printed beside it.
   */
  readonly alone?: boolean;
}

/** Read the DX film edge code. */
export const dxFilmEdge = ({
  alone = false
}: DxFilmEdgeOptions = {}): Symbology => ({
  minimumRuns: SHORTEST + 1,
  // No line across the image says all of it.
  read: () => null,
  stack: {
    minimumRuns: SHORTEST + 1,
    begin: (source, agreement, spent) =>
      beginOn(alone, source, agreement, spent)
  }
});
