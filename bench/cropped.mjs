/**
 * How often a symbol that is cut, covered, small or of another kind is read as something it is not.
 *
 * The photographs cannot answer this: hardly any of them is cut, and the failures are one in hundreds or thousands. So this makes symbols of every format, cuts them as the edge of a frame does, and hands the pieces to every reader. Every row of a cut symbol is cut in the same place, so rows agreeing is no defence and one row says it all: this calls the symbologies on a row of widths directly, which is what makes a million symbols practical.
 *
 * Whatever comes back that is not what the symbol says is wrong, unless the whole symbol drawn without a fault says the same in that format. Coming back empty is right.
 *
 * Last come rows with no symbol in them: runs of any width, runs of two widths, combs, which are what fences and rulers look like, and grain. All have clear space beside them, which is the worst case.
 *
 * An MSI has to be told its lengths. Here they are 6, 8 and 12 digits, and its symbols are of those, so that a piece of one can be another that was asked for.
 *
 * Usage:
 *   node bench/cropped.mjs                    200,000 symbols of each format, each way
 *   node bench/cropped.mjs --count 1000000    more of them
 *   node bench/cropped.mjs --dist <path>      another build, to compare
 *   node bench/cropped.mjs --seed 2           others
 *   node bench/cropped.mjs --only "end covered"   the ways whose name has that in it
 *
 * Symbols are drawn at one to six pixels per module, with bars up to a quarter of a module too wide or too narrow, from a fixed seed.
 */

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
  encodeGS1DataBarExpanded,
  encodeGS1DataBarLimited,
  encodeGS1DataBarOmni,
  encodeITF,
  encodeUPCA,
  encodeUPCE
} from "etiket";

import { MSI_LENGTHS, raw } from "./bwip.mjs";
import { elementsFrom, runTogether, written } from "./gs1.mjs";

const QUIET = 10;
const CODE_39 = `0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. $/+%`;
const ASCII = String.fromCharCode(
  ...Array.from({ length: 95 }, (_, i) => 32 + i)
);

/** Which part of the symbol is in the frame, as shares of its width. */
const CUTS = {
  "both ends out of the frame": (next) => {
    const seen = 0.3 + 0.65 * next();
    const from = next() * (1 - seen);
    return [from, from + seen];
  },
  "one end out of the frame": (next) => {
    const cut = 0.8 * next();
    return next() < 0.5 ? [cut, null] : [null, 1 - cut];
  },
  // Something light lies over the ends, so a piece has clear space of its own. Nothing in the row can tell it from a whole symbol.
  "both ends covered": (next) => [
    ...CUTS["both ends out of the frame"](next),
    true
  ],
  // A finger, a fold of the wrapping or a second label over one end, and the other as it was printed.
  "first end covered": (next) => [0.05 + 0.75 * next(), null, true],
  "last end covered": (next) => [null, 0.95 - 0.75 * next(), true],
  whole: () => [null, null],
  "no symbol at all": () => [null, null]
};

const randoms = (seed) => {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
};

/** A symbol and what it says. */
const make = (encode, value) => [encode(value), value];

const sourcesFor = (next, checkDigit) => {
  const below = (count) => Math.floor(next() * count);
  const digits = (length) => Array.from({ length }, () => below(10)).join(``);
  const checked = (text) => text + checkDigit(Array.from(text, Number));
  const pick = (alphabet, length) =>
    Array.from({ length }, () => alphabet[below(alphabet.length)]).join(``);

  return {
    ean_13: () => make(encodeEAN13, checked(1 + below(9) + digits(11))),
    upc_a: () => make(encodeUPCA, checked(digits(11))),
    ean_8: () => make(encodeEAN8, checked(digits(7))),
    // What it says is the expanded code, so only its format is compared.
    upc_e: () => [encodeUPCE(`0${digits(6)}`), null],
    code_128: () =>
      make(
        encodeCode128,
        next() < 0.5 ? pick(ASCII, 3 + below(15)) : digits(4 + 2 * below(8))
      ),
    code_39: () => make(encodeCode39, pick(CODE_39, 2 + below(10))),
    code_93: () => make(encodeCode93, pick(CODE_39, 2 + below(10))),
    codabar: () => make(encodeCodabar, digits(3 + below(12))),
    itf: () => make(encodeITF, checked(digits(13))),
    databar: () => make(encodeGS1DataBarOmni, checked(`0${digits(12)}`)),
    databar_expanded: () => {
      const elements = elementsFrom(below, digits, checked);
      return [
        encodeGS1DataBarExpanded(written(elements)),
        runTogether(elements)
      ];
    },
    databar_limited: () =>
      make(encodeGS1DataBarLimited, checked(below(2) + digits(12))),
    code_11: () => {
      const text = pick(`0123456789-`, 2 + below(14));
      return [raw(`code11`, text, { includecheck: true }), text];
    },
    msi: () => {
      const text = digits(MSI_LENGTHS[below(MSI_LENGTHS.length)]);
      const options = { includecheck: true, checktype: `mod10` };
      return [raw(`msi`, text, options), text];
    },
    telepen: () =>
      make((text) => raw(`telepen`, text), pick(ASCII, 1 + below(12))),
    // What is before the check digit is compared.
    code_32: () => {
      const text = digits(8);
      return [raw(`code32`, text), `A${text}`];
    },
    pzn: () => {
      // The last digit for a check that is never ten.
      const text = digits(6);
      const sum = Array.from(text, Number).reduce(
        (total, digit, i) => total + digit * (i + 1),
        0
      );
      const whole = text + (sum % 11 === 10 ? 1 : 0);
      return [raw(`pzn`, whole, { pzn8: true }), whole];
    }
  };
};

/** Rows of widths that are no symbol, whatever is made of them. */
const nothingFor = (next) => {
  const below = (count) => Math.floor(next() * count);
  const row = (width) => () => [
    Array.from({ length: 21 + 2 * below(50) }, (_, i) => width(i)),
    undefined
  ];
  let ratio = 2;
  /** How often a comb has another tooth. */
  let odd = 0;
  let isOdd = false;
  return {
    "any widths": row(() => 1 + below(4)),
    "two widths": row((i) => {
      if (i === 0) ratio = 2 + next();
      return next() < 0.6 ? 1 : ratio;
    }),
    combs: row((i) => {
      if (i === 0) {
        ratio = 2 + next();
        odd = next() * 0.3;
      }
      if (i % 2 === 0) isOdd = next() < odd;
      return (i % 2 === 0) === isOdd ? ratio : 1;
    }),
    grain: row(() => {
      let width = 1;
      while (next() < 0.5) width++;
      return width;
    })
  };
};

/** The encoders disagree on whether a symbol is widths or modules. */
const widthsOf = (encoded) => {
  const bars = encoded.bars ?? encoded;
  if (!bars.every((bar) => Number(bar) < 2)) return bars;
  return bars
    .map(Number)
    .join(``)
    .match(/1+|0+/g)
    .map((run) => run.length);
};

/** A `ScanRow` from where its runs start and end. */
const build = (list) => ({
  count: list.length - 1,
  edges: Int32Array.from(list),
  widths: Int32Array.from(list.slice(1), (edge, i) => edge - list[i])
});

/** The row a frame sees, as a `ScanRow`, and the same row backwards. */
const rowsOf = (widths, [from, to, covered = false], next) => {
  const scale = 1 + next() * 5;
  const spread = (next() - 0.5) * 0.5 * scale;
  const total = widths.reduce((sum, width) => sum + width, 0);
  const left = from === null ? 0 : Math.round((QUIET + from * total) * scale);
  const right = Math.round(
    (to === null ? total + 2 * QUIET : QUIET + to * total) * scale
  );

  const edges = [0];
  let dark = false;
  let position = QUIET;
  for (let i = 0; i <= widths.length; i++) {
    const rises = i % 2 === 0;
    const edge = Math.round(position * scale + (rises ? -spread : spread) / 2);
    position += widths[i] ?? 0;
    if (edge >= right) break;
    if (edge > left) {
      // A row starts light, if only by nothing.
      if (edges.length === 1 && !rises) edges.push(0);
      edges.push(edge - left);
    }
    dark = rises;
  }
  if (edges.length === 1 && dark) edges.push(0);
  edges.push(right - left);
  if (dark) edges.push(right - left);

  let length = right - left;
  if (covered) {
    const clear = Math.round(QUIET * scale);
    length += 2 * clear;
    for (let i = 1; i < edges.length; i++) edges[i] += clear;
    // A row that ends dark has light after it now, and one that ends light has more of it.
    if (edges.at(-1) === edges.at(-2)) edges.pop();
    if (edges.length % 2 === 0) edges[edges.length - 1] = length;
    else edges.push(length);
  }

  return [build(edges), build(edges.toReversed().map((edge) => length - edge))];
};

/** The better reading of a row from either end. */
const readBoth = (reader, [row, reversed]) => {
  const forward = reader.read(row);
  const backward = reader.read(reversed);
  return forward === null || (backward && backward.error < forward.error)
    ? backward
    : forward;
};

// A product code is the same number however many zeros it is written with.
const bare = (value) => value.replace(/^0+(?=\d)/, ``);

if (isMainThread) {
  // This runs for minutes to an hour on every core it is given. At the lowest priority, whatever else the machine is doing goes first.
  setPriority(constants.priority.PRIORITY_LOW);
  const args = process.argv.slice(2);
  const option = (name, fallback) => {
    const index = args.indexOf(name);
    return index === -1 ? fallback : args[index + 1];
  };
  const count = Number(option(`--count`, `200000`));
  const only = option(`--only`, null);
  const seed = Number(option(`--seed`, `1`));
  const dist = path.resolve(
    option(`--dist`, fileURLToPath(new URL(`../dist`, import.meta.url)))
  );
  const shards = Math.min(availableParallelism(), 16);

  for (const cut of Object.keys(CUTS)) {
    if (only !== null && !cut.includes(only)) continue;
    const parts = await Promise.all(
      Array.from(
        { length: shards },
        (_, shard) =>
          new Promise((resolve, reject) => {
            const worker = new Worker(import.meta.filename, {
              workerData: {
                cut,
                dist,
                shard,
                seed,
                count: Math.ceil(count / shards)
              }
            });
            worker.on(`message`, resolve);
            worker.on(`error`, reject);
          })
      )
    );

    const wrong = new Map();
    for (const [key, example] of parts.flat()) {
      const seen = wrong.get(key) ?? { times: 0, example };
      seen.times++;
      wrong.set(key, seen);
    }
    console.log(`\n${cut}, ${count.toLocaleString(`en`)} of each format`);
    if (wrong.size === 0) console.log(`  nothing read wrong`);
    for (const [key, { times, example }] of [...wrong].toSorted(
      ([, a], [, b]) => b.times - a.times
    )) {
      console.log(
        `  ${key.padEnd(34)} ${String(times).padStart(6)}  1 in ${Math.round(
          count / times
        )
          .toLocaleString(`en`)
          .padEnd(9)} ${example}`
      );
    }
  }
} else {
  const { cut, dist, shard, seed, count } = workerData;
  const linear = await import(
    pathToFileURL(path.join(dist, `linear/index.mjs`)).href
  );
  const next = randoms((shard + 1) * 7919 + (seed - 1) * 104_729);
  const sources =
    cut === `no symbol at all`
      ? nothingFor(next)
      : sourcesFor(next, linear.checkDigit);

  // Each alone, because one that stops at its first answer hides the wrong ones it would have given next.
  const readers = [
    ...[`ean_13`, `ean_8`, `upc_a`, `upc_e`].map((format) =>
      linear.eanUpc({ formats: [format] })
    ),
    linear.code128(),
    linear.code39(),
    linear.code93(),
    linear.codabar(),
    linear.itf(),
    linear.databar(),
    linear.databarExpanded(),
    linear.databarLimited(),
    linear.code11?.(),
    linear.msi?.({ lengths: MSI_LENGTHS }),
    linear.telepen?.(),
    ...(linear.msi
      ? [`code_32`, `pzn`].map((format) => linear.code39({ formats: [format] }))
      : [])
  ].filter((reader) => reader !== undefined);

  const wrong = [];
  for (const [format, draw] of Object.entries(sources)) {
    for (let i = 0; i < count; i++) {
      const [encoded, value] = draw();
      const widths = widthsOf(encoded);
      const rows = rowsOf(widths, CUTS[cut](next), next);
      for (const reader of readers) {
        const match = readBoth(reader, rows);
        if (!match?.wanted || match.refused) continue;
        const right =
          value === null
            ? match.format === format
            : match.format === `code_32` || match.format === `pzn`
              ? match.format === format && match.value.startsWith(value)
              : bare(match.value) === bare(value ?? ``);
        if (right) continue;
        const edges = [0, QUIET];
        for (const width of widths) edges.push(edges.at(-1) + width);
        edges.push(edges.at(-1) + QUIET);
        const faultless = edges.map((edge) => Math.round(edge * 8));
        const end = faultless.at(-1);
        const meant =
          value !== undefined &&
          readBoth(reader, [
            build(faultless),
            build(faultless.toReversed().map((edge) => end - edge))
          ]);
        if (meant?.value !== match.value) {
          wrong.push([
            `${format} read as ${match.format}`,
            `${value ?? `?`} -> ${match.value}`
          ]);
        }
      }
    }
  }
  parentPort.postMessage(wrong);
}
