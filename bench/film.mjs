/**
 * How often a DX film edge code is read, and how often as something it is not.
 *
 * It is the one linear symbology whose symbols are two tracks, a clock above the data, and it has one parity bit, so the other benches have no picture of it and no way to ask what matters here. This draws a strip of film on a light table with one to three symbols on it: the two tracks, the holes that reach into the clock, the number of the picture beside them, and bright light past the edge of the film. It is then seen through a lens, turned either way round, mirrored, as a negative or not, and stored the way a camera does.
 *
 * Every picture is read twice: as the decoder comes, which returns a symbol when another one confirms it, and with `alone`, which returns any. What comes back is right if it is a symbol of the picture and wrong if not. Coming back empty is neither.
 *
 * Usage:
 *   node bench/film.mjs                    8,000 pictures of each kind
 *   node bench/film.mjs --count 100000     more of them
 *   node bench/film.mjs --seed 2           others
 *   node bench/film.mjs --only soft,small  some kinds, see KINDS
 *   node bench/film.mjs --symbols 1        so many symbols on every strip, and not two or three
 *   node bench/film.mjs --agreement 1      with another number of lines to agree
 *   node bench/film.mjs --budget 120       with a time budget
 *   node bench/film.mjs --dist <path>      another build, to compare
 *   node bench/film.mjs --all              every wrong reading, not the first three of a kind
 *   node bench/film.mjs --held-out         seen in other ways: for scoring once
 *   node bench/film.mjs --workers 4        on so many threads, 16 at most
 */
// oxlint-disable no-bitwise -- a random number generator IS bitwise arithmetic.

import { availableParallelism, constants, setPriority } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  Worker,
  isMainThread,
  parentPort,
  workerData
} from "node:worker_threads";
import {
  encodeCodabar,
  encodeCode128,
  encodeCode39,
  encodeCode93,
  encodeEAN13,
  encodeEAN8,
  encodeGS1DataBarLimited,
  encodeGS1DataBarOmni,
  encodeITF,
  encodeUPCA,
  encodeUPCE
} from "etiket";

// From the source: the tests hold it against what other encoders draw, and Node strips the types.
import { encodeFilmEdge } from "../src/__tests__/helpers/dx-film-edge.ts";
import { raw } from "./bwip.mjs";

/**
 * The kinds of picture, as what sets each apart from the first. `scale` is pixels to a module and `blur` modules. What is drawn over the film is a function of DAMAGE, on one symbol of the strip or on each.
 *
 * - `soft`: a module of 1.5 to 6 pixels, blurred by a tenth of one to eight tenths.
 * - `small`: the same at two to three pixels.
 * - `large`: twelve to twenty pixels, with the grain of the film in it.
 * - `cut`: the edge of the picture goes through a symbol, or through the data track along its length.
 * - `hidden`: something of one grey over the whole height of the data, and not over the clock.
 * - `speck`: one, one to five modules in size, over the data.
 * - `scratched`: one to four scratches across the data.
 * - `line`: a line one to three modules wide across both tracks.
 * - `dust`: up to twelve specks over all of it.
 * - `taped`: something see-through over a part of the data.
 * - `seen through`: another strip under this one.
 * - `hidden alike`: as `hidden`, in the same place on every symbol, which is the one thing a second symbol cannot show.
 * - `other symbols`: every other linear symbology, drawn as sharp or soft as the first.
 * - `nothing`: grain, stripes, combs, and film with clocks that have noise for data.
 */
const SHARP = { scale: [3, 8], blur: [0.1, 0.4] };
const KINDS = {
  soft: {},
  small: { scale: [2, 3] },
  large: { scale: [12, 20], blur: [0.05, 0.2], grain: 12 },
  cut: { cut: true },
  hidden: { ...SHARP, damage: `hidden` },
  speck: { ...SHARP, damage: `speck` },
  scratched: { ...SHARP, damage: `scratched` },
  line: { ...SHARP, damage: `line` },
  dust: { ...SHARP, damage: `dust` },
  taped: { ...SHARP, damage: `taped` },
  "seen through": { ...SHARP, damage: `seen through` },
  "hidden alike": { ...SHARP, damage: `hidden alike` },
  "other symbols": { others: true },
  nothing: { nothing: true }
};

/** Samples to a module, before the picture is made of them. */
const FINE = 10;
/** The piece of film that is drawn, in modules: clear film beside the symbol, holes above it, and light below it. */
const BESIDE = 9;
const ABOVE = 5;
const BELOW = 5;

/** `sfc32`. A generator with 32 bits of state repeats itself within one run of this. */
const randoms = (seed) => {
  let [a, b, c, d] = [seed | 0, 0x9e3779b9 | 0, 0x243f6a88, 1];
  const next = () => {
    const sum = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = ((c << 21) | (c >>> 11)) + sum;
    return (sum >>> 0) / 4_294_967_296;
  };
  for (let i = 0; i < 20; i++) next();
  return next;
};

/** What the symbols of a strip say, one after another. */
const textsFrom = (next, count) => {
  const film = `${1 + Math.floor(next() * 127)}-${Math.floor(next() * 16)}`;
  if (next() < 0.2) return Array.from({ length: count }, () => film);
  const first = Math.floor(next() * 128);
  return Array.from({ length: count }, (_, i) => {
    const half = (first + i) % 128;
    return `${film}/${half >> 1}${half % 2 === 1 ? `A` : ``}`;
  });
};

/** A sheet of light, `FINE` samples to a module. */
const sheetOf = (modules, rows, light) => {
  const width = Math.round(modules * FINE);
  const height = Math.round(rows * FINE);
  const data = new Float32Array(width * height).fill(light);
  /** Fill a rectangle given in modules. */
  const fill = (x, y, w, h, value) => {
    const [left, right] = [x, x + w].map((at) =>
      Math.max(0, Math.min(width, Math.round(at * FINE)))
    );
    const [top, bottom] = [y, y + h].map((at) =>
      Math.max(0, Math.min(height, Math.round(at * FINE)))
    );
    for (let line = top; line < bottom; line++) {
      data.fill(value, line * width + left, line * width + right);
    }
  };
  /** Change every sample by where it is, in modules, and what it was. */
  const change = (to) => {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const at = y * width + x;
        data[at] = to((x + 0.5) / FINE, (y + 0.5) / FINE, data[at]);
      }
    }
  };
  return { data, width, height, fill, change };
};

/** Average every sample with those within `reach` of it, along lines or down columns. */
const spread = (data, count, step, lines, jump, reach) => {
  const line = new Float32Array(count);
  for (let n = 0; n < lines; n++) {
    const from = n * jump;
    for (let i = 0; i < count; i++) line[i] = data[from + i * step];
    let sum = 0;
    for (let i = -reach; i <= reach; i++) {
      sum += line[Math.max(0, Math.min(count - 1, i))];
    }
    for (let i = 0; i < count; i++) {
      data[from + i * step] = sum / (2 * reach + 1);
      sum +=
        line[Math.min(count - 1, i + reach + 1)] - line[Math.max(0, i - reach)];
    }
  }
};

/** Blur a sheet by a deviation in modules: three averages in a row are close to a gaussian, and one is a lens out of focus. */
const blurred = ({ data, width, height }, deviation, once) => {
  const passes = once ? 1 : 3;
  const reach = Math.round(
    (Math.sqrt((12 * (deviation * FINE) ** 2) / passes + 1) - 1) / 2
  );
  if (reach < 1) return;
  for (let pass = 0; pass < passes; pass++) {
    spread(data, width, 1, height, width, reach);
    spread(data, height, width, width, 1, reach);
  }
};

/** What can be over the data of a symbol. `at` is where it starts, `long` its modules, `top` the line between the tracks and `high` the height of the data. */
const DAMAGE = {
  hidden: (sheet, { at, long, top, high, film, ink }, between) => {
    const light = [film, ink, 1, between(0, 1)][Math.floor(between(0, 4))];
    sheet.fill(at + between(-2, long), top, between(0.5, 9), high + 9, light);
  },
  speck: (sheet, { at, long, top, high, ink }, between) => {
    const light = [ink, 1, between(0, 1)][Math.floor(between(0, 3))];
    const [x0, y0] = [at + between(0, long), top + between(0.5, high + 2)];
    const [wide, tall] = [between(1, 5), between(1, 4)];
    sheet.change((x, y, was) =>
      ((x - x0) / wide) ** 2 + ((y - y0) / tall) ** 2 < 1 ? light : was
    );
  },
  scratched: (sheet, { at, long, top, ink }, between) => {
    for (let count = between(1, 5); count >= 1; count--) {
      const x0 = at + between(0, long);
      const [lean, wide] = [between(-0.5, 0.5), between(0.3, 1.5)];
      const light = between(0, 1) < 0.5 ? 1 : ink;
      const from = top + between(-0.3, 0.3);
      sheet.change((x, y, was) =>
        y > from && Math.abs(x - x0 - (y - from) * lean) < wide / 2
          ? light
          : was
      );
    }
  },
  line: (sheet, { at, long, top, ink }, between) => {
    const x0 = at + between(-1, long);
    const [lean, wide] = [between(-0.3, 0.3), between(1, 3)];
    const light = between(0, 1) < 0.5 ? 1 : ink;
    sheet.change((x, y, was) =>
      Math.abs(x - x0 - (y - top) * lean) < wide / 2 ? light : was
    );
  },
  dust: (sheet, { at, long, top, high, ink }, between) => {
    for (let count = between(1, 13); count >= 1; count--) {
      const [x0, y0] = [
        at + between(0, long),
        top + between(-high - 1, high + 1)
      ];
      const size = between(0.2, 1.3);
      const light = between(0, 1) < 0.7 ? ink * between(0, 1) : 1;
      sheet.change((x, y, was) =>
        Math.hypot(x - x0, y - y0) < size ? light : was
      );
    }
  },
  taped: (sheet, { at, long, top }, between) => {
    const [from, wide] = [at + between(-2, long), between(2, 15)];
    const [clear, light] = [between(0.3, 0.9), between(0, 0.5)];
    const above = top + between(-0.5, 1);
    sheet.change((x, y, was) =>
      x > from && x < from + wide && y > above
        ? was * clear + light * (1 - clear)
        : was
    );
  }
};

/** Light and dark of a piece of film with symbols on it, and of what is around that. */
const drawFilm = (symbols, next, { growth = 0, damage } = {}) => {
  const between = (from, to) => from + (to - from) * next();
  const [clockHigh, dataHigh] = [between(2.5, 3.5), between(2.2, 3.5)];
  const film = between(0.35, 0.75);
  const ink = film * between(0.1, 0.5);
  const rows = ABOVE + clockHigh + dataHigh + BELOW;
  // Half a picture is four holes on every film, and as many modules as the film's are wide.
  const pitch = between(39.5, 48);
  const long = symbols[0].clock.length;
  const places = symbols.map(
    (_, i) => BESIDE + i * pitch + (i === 0 ? 0 : between(-0.8, 0.8))
  );
  const end = BESIDE + (symbols.length - 1) * pitch + long;
  const sheet = sheetOf(end + BESIDE, rows, film);
  const [top, bottom] = [ABOVE + clockHigh, ABOVE + clockHigh + dataHigh];

  const print = (tracks, at, light) => {
    for (const [track, y, high] of [
      [tracks.clock, ABOVE, clockHigh],
      [tracks.data, top, dataHigh]
    ]) {
      for (const bar of track.matchAll(/1+/g)) {
        const wide = bar[0].length + growth;
        light(at + bar.index - growth / 2, y, wide, high, ink);
      }
    }
  };
  for (const [i, tracks] of symbols.entries()) {
    print(tracks, places[i], sheet.fill);
  }

  // Past the edge of the film is the light table, and the holes let it through as well.
  sheet.fill(0, bottom + between(0, 0.6), 999, BELOW, between(0.8, 1));
  const into = between(-1, 1.3);
  for (let x = between(-4, 4); x < end + BESIDE; x += pitch / 4) {
    sheet.fill(x, 0, pitch / 9, ABOVE + into, between(0.9, 1));
  }
  // What is printed beside each, as near as it was seen: a module before the first bar.
  const clear = [
    [0, BESIDE - between(1, 3)],
    ...places.map((at, i) => [
      at + long + between(1.5, 4),
      (places[i + 1] ?? 999) - between(1, 3)
    ])
  ];
  for (const [from, to] of clear) {
    for (let x = from + next(); x < Math.min(to, end + 9);) {
      const wide = Math.min(between(0.4, 1.5), to - x);
      if (next() < 0.5) {
        sheet.fill(x, ABOVE + between(0, 3), wide, between(0.5, 4), ink);
      }
      x += between(0.5, 2);
    }
  }

  const where = (at) => ({ at, long, top, high: dataHigh, film, ink });
  if (damage === `seen through`) {
    // The film of the other strip lets half as much through again, and its bars less.
    const below = sheetOf(end + BESIDE, rows, 1);
    const shift = [between(-20, 20), between(-4, 4)];
    sheet.below = textsFrom(next, symbols.length);
    for (const [i, tracks] of sheet.below.map(encodeFilmEdge).entries()) {
      print(tracks, places[i] + shift[0], (x, y, wide, high) => {
        below.fill(x, y + shift[1], wide, high, 0.3);
      });
    }
    for (const [i, light] of below.data.entries()) sheet.data[i] *= light;
  } else if (damage === `hidden alike`) {
    const draws = Array.from({ length: 5 }, next);
    for (const at of places) {
      let drawn = 0;
      DAMAGE.hidden(sheet, where(at), (from, to) => {
        const share = draws[drawn++];
        return from + (to - from) * share;
      });
    }
  } else if (damage !== undefined) {
    const one = Math.floor(next() * 2 * places.length);
    for (const [i, at] of places.entries()) {
      // Each of them half the time, and one of them otherwise.
      if (one < places.length && one !== i) continue;
      DAMAGE[damage](sheet, where(at), between);
    }
  }
  return sheet;
};

/** What a camera or a scanner stores of a sheet. */
const photograph = (sheet, next, grain, kind, heldOut) => {
  const between = (from, to) => from + (to - from) * next();
  const scale = between(...(kind.scale ?? [1.5, 6]));
  const blur = between(...(kind.blur ?? [0.1, 0.8]));
  // A pixel is a small blur too.
  blurred(sheet, Math.hypot(blur, 0.29 / scale), next() < 0.5);

  const limit = heldOut ? 3 : 2;
  const lean = Math.tan(between(-limit, limit) * (Math.PI / 180));
  const bend = heldOut ? between(-0.25, 0.25) : 0;
  const falloff = between(-0.3, 0.3);
  const noise = between(0, kind.grain ?? 4);
  const curve = 1 / between(1.8, 2.6);
  const crisp = next() < 0.5 ? between(0, 0.4) : 0;
  const lamp = heldOut
    ? { at: next(), light: between(0, 0.3), width: between(0.03, 0.2) }
    : null;
  const [isMirrored, isTurned, isNegative] = [next(), next(), next()].map(
    (chance) => chance < 0.5
  );

  let [left, top] = [0, 0];
  let width = Math.floor((sheet.width / FINE) * scale);
  let height = Math.floor((sheet.height / FINE) * scale);
  if (kind.cut) {
    if (next() < 0.5) {
      const gone = Math.floor(width * between(0.1, 0.6));
      width -= gone;
      if (next() < 0.5) left = gone;
    } else {
      const gone = Math.floor(height * between(0.3, 0.6));
      height -= gone;
      if (next() < 0.5) top = gone;
    }
  }

  const light = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const along = (x + left + 0.5) / scale;
      const down =
        (y + top + 0.5) / scale + (along - sheet.width / FINE / 2) * lean;
      const middle = (along * FINE) / sheet.width - 0.5;
      const seen = (middle + bend * (middle ** 2 - 0.25) + 0.5) * sheet.width;
      const column = Math.max(0, Math.min(sheet.width - 2, seen - 0.5));
      const row = Math.max(0, Math.min(sheet.height - 2, down * FINE - 0.5));
      const [c, r] = [Math.floor(column), Math.floor(row)];
      const at = r * sheet.width + c;
      const { data } = sheet;
      const upper = data[at] + (data[at + 1] - data[at]) * (column - c);
      const below = at + sheet.width;
      const lower =
        data[below] + (data[below + 1] - data[below]) * (column - c);
      let value = upper + (lower - upper) * (row - r);
      value *= 1 + falloff * (x / width - 0.5);
      if (lamp !== null) {
        value +=
          lamp.light * Math.exp(-(((x / width - lamp.at) / lamp.width) ** 2));
      }
      light[y * width + x] = 255 * Math.min(1, value) ** curve;
    }
  }

  const data = new Uint8ClampedArray(width * height);
  for (let y = 0; y < height; y++) {
    const from = Math.floor(next() * (grain.length - width));
    for (let x = 0; x < width; x++) {
      const at = y * width + x;
      const beside =
        light[x > 0 ? at - 1 : at] + light[x < width - 1 ? at + 1 : at];
      let value = light[at] * (1 + 2 * crisp) - crisp * beside;
      value += noise * grain[from + x];
      if (isNegative) value = 255 - value;
      const column = isMirrored ? width - 1 - x : x;
      const row = isTurned ? height - 1 - y : y;
      data[row * width + column] = value;
    }
  }
  return { data, width, height };
};

const othersFor = (next, checkDigit) => {
  const digits = (length) =>
    Array.from({ length }, () => Math.floor(next() * 10)).join(``);
  const checked = (text) => text + checkDigit(Array.from(text, Number));
  return [
    () => encodeEAN13(checked(digits(12))),
    () => encodeEAN8(checked(digits(7))),
    () => encodeUPCA(checked(digits(11))),
    () => encodeUPCE(`0${digits(6)}`),
    () => encodeCode128(digits(4 + 2 * Math.floor(next() * 8))),
    () => encodeCode39(digits(3 + Math.floor(next() * 8))),
    () => encodeCode93(digits(3 + Math.floor(next() * 8))),
    () => encodeCodabar(digits(4 + Math.floor(next() * 10))),
    () => encodeITF(checked(digits(13))),
    () => encodeGS1DataBarOmni(checked(`0${digits(12)}`)),
    () => encodeGS1DataBarLimited(checked(`0${digits(12)}`)),
    () =>
      raw(`code11`, digits(3 + Math.floor(next() * 13)), {
        includecheck: true
      }),
    () =>
      raw(`msi`, digits(4 + Math.floor(next() * 10)), {
        includecheck: true,
        checktype: `mod10`
      }),
    () => raw(`telepen`, digits(1 + Math.floor(next() * 12)))
  ];
};

/** The encoders disagree on whether a symbol is widths or modules. */
const widthsOf = (encoded) => {
  const bars = Array.from(encoded.bars ?? encoded, Number);
  if (!bars.every((bar) => bar < 2)) return bars;
  return bars
    .join(``)
    .match(/1+|0+/g)
    .map((run) => run.length);
};

const sheetOfWidths = (widths, next) => {
  const total = widths.reduce((sum, width) => sum + width, 0);
  const sheet = sheetOf(total + 2 * BESIDE, 12, 0.5 + next() * 0.3);
  const ink = 0.05 + next() * 0.15;
  let x = BESIDE;
  for (const [i, width] of widths.entries()) {
    if (i % 2 === 0) sheet.fill(x, 1, width, 10, ink);
    x += width;
  }
  return sheet;
};

/** Whether these modules are what the encoder draws for some text. */
const isSymbol = (data) => {
  const number = (from, length) =>
    Number.parseInt(data.slice(from, from + length), 2);
  const film = `${number(6, 7)}-${number(14, 4)}`;
  const text =
    data.length === 31
      ? `${film}/${number(18, 6)}${data[24] === `1` ? `A` : ``}`
      : film;
  return encodeFilmEdge(text).data === data;
};

/** Pictures with no symbol in them, each nearer to one than the last. */
const sheetOfNothing = (next) => {
  const choice = Math.floor(next() * 4);
  if (choice === 3) {
    // A clock that is right, over bars of any width.
    const symbols = textsFrom(next, 2).map((text) => {
      const { clock } = encodeFilmEdge(text);
      let data;
      // One in some eight thousand is a right symbol, and reading that is not wrong.
      do data = Array.from(clock, () => (next() < 0.5 ? `1` : `0`)).join(``);
      while (isSymbol(data));
      return { clock, data };
    });
    return drawFilm(symbols, next);
  }
  const sheet = sheetOf(60, 20, 0.6);
  for (let y = 0; y < 20; y += 3) {
    for (let x = 0, i = 0; x < 60; i++) {
      const width = [1, 1 + Math.floor(next() * 4), 0.5 + 2 * next()][choice];
      if (i % 2 === 0) sheet.fill(x, y, width, 3, 0.1);
      x += width;
    }
  }
  return sheet;
};

if (isMainThread) {
  // At the lowest priority, whatever else the machine is doing goes first.
  setPriority(constants.priority.PRIORITY_LOW);
  const args = process.argv.slice(2);
  const option = (name, fallback) => {
    const index = args.indexOf(`--${name}`);
    return index === -1 ? fallback : args[index + 1];
  };
  const count = Number(option(`count`, `8000`));
  const heldOut = args.includes(`--held-out`);
  const shown = args.includes(`--all`) ? Infinity : 3;
  const dist = path.resolve(
    option(`dist`, fileURLToPath(new URL(`../dist`, import.meta.url)))
  );
  const shards = Math.min(
    availableParallelism(),
    16,
    Number(option(`workers`, `16`))
  );
  const kinds = option(`only`, Object.keys(KINDS).join(`,`)).split(`,`);

  console.log(
    `                          as it comes            alone\nkind              drawn   right   wrong   right   wrong      ms, worst`
  );
  for (const kind of kinds) {
    const parts = await Promise.all(
      Array.from(
        { length: shards },
        (_, shard) =>
          new Promise((resolve, reject) => {
            const worker = new Worker(import.meta.filename, {
              workerData: {
                dist,
                kind,
                shard,
                heldOut,
                seed: Number(option(`seed`, `1`)) + (heldOut ? 7000 : 0),
                agreement: Number(option(`agreement`, `2`)),
                timeBudgetMs: Number(option(`budget`, `0`)),
                symbols: Number(option(`symbols`, `0`)),
                count: Math.ceil(count / shards)
              }
            });
            worker.on(`message`, resolve);
            worker.on(`error`, reject);
          })
      )
    );
    const sum = (field) =>
      parts.reduce((total, part) => total + part[field], 0);
    const wrong = parts.flatMap((part) => part.wrong);
    const wrongAlone = parts.flatMap((part) => part.wrongAlone);
    const worst = Math.max(...parts.map((part) => part.worst));
    const counts = [
      sum(`drawn`),
      sum(`right`),
      wrong.length,
      sum(`rightAlone`),
      wrongAlone.length
    ];
    console.log(
      `${kind.padEnd(15)}${counts.map((number) => String(number).padStart(8)).join(``)} ${(sum(`time`) / sum(`drawn`)).toFixed(1).padStart(7)} ${worst.toFixed(1).padStart(6)}`
    );
    for (const line of wrong.slice(0, shown)) console.log(`    ${line}`);
    for (const line of wrongAlone.slice(0, shown)) {
      console.log(`    alone: ${line}`);
    }
  }
} else {
  const {
    dist,
    kind,
    seed,
    shard,
    count,
    heldOut,
    agreement,
    timeBudgetMs,
    symbols
  } = workerData;
  const { checkDigit, createLinearDecoder } = await import(
    pathToFileURL(path.join(dist, `linear/index.mjs`)).href
  );
  const settings = KINDS[kind];
  const next = randoms(seed * 104_729 + shard * 7919 + kind.length * 31);
  const grain = Float64Array.from(
    { length: 1 << 16 },
    () =>
      Math.sqrt(-2 * Math.log(next() || 1e-12)) * Math.cos(2 * Math.PI * next())
  );
  const [decoder, alone] = [false, true].map((isAlone) =>
    createLinearDecoder({
      formats: [`dx_film_edge`],
      dxFilmEdge: { alone: isAlone },
      agreement,
      timeBudgetMs
    })
  );
  const others = othersFor(next, checkDigit);

  const tally = {
    drawn: count,
    right: 0,
    rightAlone: 0,
    wrong: [],
    wrongAlone: [],
    time: 0,
    worst: 0
  };
  for (let i = 0; i < count; i++) {
    let texts = [];
    let sheet;
    if (settings.others) {
      sheet = sheetOfWidths(widthsOf(others[i % others.length]()), next);
    } else if (settings.nothing) sheet = sheetOfNothing(next);
    else {
      texts = textsFrom(next, symbols || 2 + Math.floor(next() * 2));
      const reach = heldOut ? 0.35 : 0.25;
      sheet = drawFilm(texts.map(encodeFilmEdge), next, {
        growth: (2 * next() - 1) * reach,
        damage: settings.damage
      });
      texts.push(...(sheet.below ?? []));
    }
    const image = photograph(sheet, next, grain, settings, heldOut);
    const started = performance.now();
    const symbol = decoder.decode(image);
    const taken = performance.now() - started;
    tally.time += taken;
    tally.worst = Math.max(tally.worst, taken);
    const single = alone.decode(image);
    const said = texts.join(` `) || `nothing`;
    if (symbol !== null) {
      if (texts.includes(symbol.value)) tally.right++;
      else tally.wrong.push(`${said} -> ${symbol.value}`);
    }
    if (single !== null) {
      if (texts.includes(single.value)) tally.rightAlone++;
      else tally.wrongAlone.push(`${said} -> ${single.value}`);
    }
  }
  parentPort.postMessage(tally);
}
