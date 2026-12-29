/**
 * How often a symbol that is cut, covered, small or of another kind is read as something it is not.
 *
 * The photographs cannot answer this: hardly any of them is cut, and the failures are one in hundreds or thousands. So this makes symbols of every format, cuts them as the edge of a frame does, and hands the pieces to every reader. Every row of a cut symbol is cut in the same place, so rows agreeing is no defence and one row says it all: this calls the symbologies on a row of widths directly, which is what makes a million symbols practical.
 *
 * Whatever comes back that is not what the symbol says is wrong. Coming back empty is right.
 *
 * Usage:
 *   node bench/cropped.mjs                    200,000 symbols of each format, each way
 *   node bench/cropped.mjs --count 1000000    more of them
 *   node bench/cropped.mjs --dist <path>      another build, to compare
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
  whole: () => [null, null]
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
      make(encodeGS1DataBarLimited, checked(below(2) + digits(12)))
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
  const dist = path.resolve(
    option(`--dist`, fileURLToPath(new URL(`../dist`, import.meta.url)))
  );
  const shards = Math.min(availableParallelism(), 16);

  for (const cut of Object.keys(CUTS)) {
    const parts = await Promise.all(
      Array.from(
        { length: shards },
        (_, shard) =>
          new Promise((resolve, reject) => {
            const worker = new Worker(import.meta.filename, {
              workerData: { cut, dist, shard, count: Math.ceil(count / shards) }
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
  const { cut, dist, shard, count } = workerData;
  const linear = await import(
    pathToFileURL(path.join(dist, `linear/index.mjs`)).href
  );
  const next = randoms((shard + 1) * 7919);
  const sources = sourcesFor(next, linear.checkDigit);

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
    linear.databarLimited()
  ];

  const wrong = [];
  for (const [format, draw] of Object.entries(sources)) {
    for (let i = 0; i < count; i++) {
      const [encoded, value] = draw();
      const [row, reversed] = rowsOf(widthsOf(encoded), CUTS[cut](next), next);
      for (const reader of readers) {
        const forward = reader.read(row);
        const backward = reader.read(reversed);
        const match =
          forward === null || (backward && backward.error < forward.error)
            ? backward
            : forward;
        if (!match?.wanted) continue;
        const right =
          value === null
            ? match.format === format
            : bare(match.value) === bare(value);
        if (!right) {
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
