/**
 * How often a small symbol that is out of focus is read as something it is not.
 *
 * `cropped.mjs` hands the symbologies rows of widths, rounded to pixels, and a blur is not that: it moves every edge of a narrow run a little, in all rows alike, so agreement between rows is no defence. This draws the light a blurred symbol gives off, stores it the way a camera does, and hands the picture to the whole decoder.
 *
 * Whatever comes back that is not what the symbol says is wrong. Coming back empty is right. Half of the product codes are made of 1, 2, 7 and 8 alone, which differ from each other only in how thick their bars are.
 *
 * Scored twice. `everything` is the reader for product codes, over every kind of symbol. `each its own` gives the other symbologies to their own readers, each to all of them, so a symbol is a chance for one to read it right and for five to take it for theirs.
 *
 * Usage:
 *   node bench/blurred.mjs                    20,000 symbols of each kind
 *   node bench/blurred.mjs --count 300000     more of them
 *   node bench/blurred.mjs --seed 2           others
 *   node bench/blurred.mjs --dist <path>      another build, to compare
 *   node bench/blurred.mjs --all              every wrong reading, not the first two of a kind
 *   node bench/blurred.mjs --only "upc_a of twins"   one kind of symbol
 *
 * Symbols are drawn at 1.5 to 5 pixels per module, blurred by a tenth of a module to a whole one, leaning by up to eight degrees, with ink spread, noise, uneven light and a camera's own sharpening. One in four runs off the frame.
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
  encodeGS1DataBarExpanded,
  encodeGS1DataBarLimited,
  encodeGS1DataBarOmni,
  encodeITF,
  encodeUPCA,
  encodeUPCE
} from "etiket";

import { elementsFrom, runTogether, written } from "./gs1.mjs";

const QUIET = 10;
const HEIGHT = 72;
/** Samples of light to a pixel, before the picture is made of them. */
const FINE = 4;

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

/** A symbol and what it says. */
const make = (encode, value) => [encode(value), value];

const sourcesFor = (next, checkDigit) => {
  const below = (count) => Math.floor(next() * count);
  const digits = (length) => Array.from({ length }, () => below(10)).join(``);
  const twins = (length) =>
    Array.from({ length }, () => [1, 2, 7, 8][below(4)]).join(``);
  const checked = (text) => text + checkDigit(Array.from(text, Number));

  return {
    ean_13: () => make(encodeEAN13, checked(1 + below(9) + digits(11))),
    "ean_13 of twins": () => make(encodeEAN13, checked(twins(12))),
    upc_a: () => make(encodeUPCA, checked(digits(11))),
    "upc_a of twins": () => make(encodeUPCA, checked(twins(11))),
    ean_8: () => make(encodeEAN8, checked(digits(7))),
    "ean_8 of twins": () => make(encodeEAN8, checked(twins(7))),
    // What it says is the expanded code, so only its format is compared.
    upc_e: () => [encodeUPCE(`0${digits(6)}`), null],
    code_128: () => make(encodeCode128, digits(4 + 2 * below(8))),
    code_39: () => make(encodeCode39, digits(3 + below(8))),
    code_93: () => make(encodeCode93, digits(3 + below(8))),
    codabar: () => make(encodeCodabar, digits(4 + below(10))),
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
  const bars = Array.from(encoded.bars ?? encoded, Number);
  if (!bars.every((bar) => bar < 2)) return bars;
  return bars
    .join(``)
    .match(/1+|0+/g)
    .map((run) => run.length);
};

/** Light across a symbol, `FINE` samples to a pixel, once a lens has spread it. */
const lineOf = (widths, { scale, blur, disc, growth, low, high }) => {
  const total = widths.reduce((sum, width) => sum + width, 0);
  const line = new Float64Array(
    Math.ceil((total + 2 * QUIET) * scale * FINE)
  ).fill(high);
  // What one edge looks like, seen through a gaussian or through the round opening of a lens. A pixel is a small blur too.
  const deviation = Math.hypot(blur * scale, 0.29) * FINE;
  const reach = Math.ceil(deviation * (disc ? 2 : 4));
  const edge = new Float64Array(2 * reach + 1);
  let sum = 0;
  for (let i = -reach; i <= reach; i++) {
    sum += disc
      ? Math.sqrt(Math.max(0, 1 - (i / reach) ** 2))
      : Math.exp(-((i / deviation) ** 2) / 2);
    edge[i + reach] = sum;
  }
  let position = QUIET;
  for (let i = 0; i <= widths.length; i++) {
    const sign = i % 2 === 0 ? -1 : 1;
    const at = Math.round((position + (sign * growth) / 2) * scale * FINE);
    for (let x = Math.max(0, at - reach); x < line.length; x++) {
      const share = x > at + reach ? 1 : edge[x - at + reach] / sum;
      line[x] += sign * (high - low) * share;
    }
    position += widths[i] ?? 0;
  }
  return line;
};

const photograph = (widths, next, grain) => {
  const between = (from, to) => from + (to - from) * next();
  const scale = between(1.5, 5);
  const line = lineOf(widths, {
    scale,
    blur: between(0.1, 1),
    disc: next() < 0.5,
    growth: between(-0.25, 0.25),
    low: between(0.03, 0.15),
    high: between(0.5, 0.9)
  });
  const lean = Math.tan(between(-8, 8) * (Math.PI / 180));
  const noise = between(0, 3);
  const falloff = between(-0.3, 0.3);
  const curve = 1 / between(1.8, 2.6);
  const crisp = next() < 0.5 ? between(0, 0.5) : 0;
  const whole = Math.ceil(line.length / FINE);
  // Cut like the edge of a frame does, or with room around it for the lean.
  const cut = next() < 0.25 ? between(0.05, 0.5) : 0;
  const width = Math.ceil(whole * (1 - cut)) + (cut > 0 ? 0 : 12);
  const left = cut > 0 && next() < 0.5 ? whole - width : cut > 0 ? 0 : -6;

  const data = new Uint8ClampedArray(width * HEIGHT);
  for (let y = 0; y < HEIGHT; y++) {
    const from = left + (y - HEIGHT / 2) * lean;
    const at = Math.floor(next() * (grain.length - width));
    const stored = (x) => {
      const place = Math.round((from + x) * FINE);
      const light = line[Math.max(0, Math.min(line.length - 1, place))];
      return 255 * (light * (1 + falloff * (x / width - 0.5))) ** curve;
    };
    let [before, here] = [stored(-1), stored(0)];
    for (let x = 0; x < width; x++) {
      const after = stored(x + 1);
      data[y * width + x] =
        here * (1 + 2 * crisp) -
        crisp * (before + after) +
        noise * grain[at + x];
      [before, here] = [here, after];
    }
  }
  return { data, width, height: HEIGHT };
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
  const count = Number(option(`--count`, `20000`));
  const seed = Number(option(`--seed`, `1`));
  const only = option(`--only`, null);
  const shown = args.includes(`--all`) ? Infinity : 2;
  const dist = path.resolve(
    option(`--dist`, fileURLToPath(new URL(`../dist`, import.meta.url)))
  );
  const shards = Math.min(availableParallelism(), 16);
  const parts = await Promise.all(
    Array.from(
      { length: shards },
      (_, shard) =>
        new Promise((resolve, reject) => {
          const worker = new Worker(import.meta.filename, {
            workerData: {
              dist,
              seed,
              shard,
              only,
              count: Math.ceil(count / shards)
            }
          });
          worker.on(`message`, resolve);
          worker.on(`error`, reject);
        })
    )
  );

  let heading = ``;
  for (const key of Object.keys(parts[0])) {
    const [reader, kind] = key.split(`: `);
    if (reader !== heading) {
      heading = reader;
      console.log(`\n${reader.padEnd(17)}   drawn    read   wrong`);
    }
    const tallies = parts.map((part) => part[key]);
    const sum = (field) =>
      tallies.reduce((total, tally) => total + tally[field], 0);
    const wrong = tallies.flatMap((tally) => tally.wrong);
    console.log(
      `${kind.padEnd(17)} ${String(sum(`drawn`)).padStart(7)} ${String(sum(`read`)).padStart(7)} ${String(wrong.length).padStart(7)}  ${wrong.slice(0, shown).join(`, `)}`
    );
  }
} else {
  const { dist, seed, shard, only, count } = workerData;
  const {
    checkDigit,
    codabar,
    code128,
    code39,
    code93,
    composeLinearDecoder,
    databar,
    databarExpanded,
    databarLimited,
    eanUpc,
    itf
  } = await import(pathToFileURL(path.join(dist, `linear/index.mjs`)).href);
  const next = randoms(seed * 104_729 + shard * 7919);
  const grain = Float64Array.from(
    { length: 1 << 16 },
    () =>
      Math.sqrt(-2 * Math.log(next() || 1e-12)) * Math.cos(2 * Math.PI * next())
  );
  // Product codes only, and no other reader to find the right answer first: what is asked is what they make of everything else.
  const reader = eanUpc({ formats: [`ean_13`, `ean_8`, `upc_a`, `upc_e`] });
  const others = [
    code128(),
    code39(),
    code93(),
    codabar(),
    itf(),
    databar(),
    databarExpanded(),
    databarLimited()
  ];

  const decoders = {
    everything: [reader],
    "each its own": others
  };

  const tallies = {};
  for (const [name, symbologies] of Object.entries(decoders)) {
    const alone = symbologies.map((symbology) =>
      composeLinearDecoder({ symbologies: [symbology], timeBudgetMs: 0 })
    );
    for (const [kind, draw] of Object.entries(sourcesFor(next, checkDigit))) {
      if (only !== null && kind !== only) continue;
      const tally = { drawn: count, read: 0, wrong: [] };
      tallies[`${name}: ${kind}`] = tally;
      for (let i = 0; i < count; i++) {
        const [encoded, value] = draw();
        const image = photograph(widthsOf(encoded), next, grain);
        for (const decoder of alone) {
          const symbol = decoder.decode(image);
          if (symbol === null) continue;
          const right =
            value === null
              ? symbol.format === kind
              : bare(symbol.value) === bare(value);
          if (right) tally.read++;
          else {
            tally.wrong.push(`${value} -> ${symbol.value} (${symbol.format})`);
          }
        }
      }
    }
  }
  parentPort.postMessage(tallies);
}
