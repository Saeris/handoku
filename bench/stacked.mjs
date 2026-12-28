/**
 * How often symbols printed on several rows are read as something that is on none of the labels in the picture.
 *
 * Their rows are read one at a time and put together afterwards, which is a way to be wrong that no other linear symbol has: a row of one label and a row of the next are both sound. So this prints sheets of labels, close together and side by side, photographs them small, out of focus, leaning and cut by the frame, with something lying over part of them, and gives the pictures to the whole decoder.
 *
 * What comes back has to be on one of the labels. Which one does not matter, and coming back empty is right.
 *
 * Usage:
 *   node bench/stacked.mjs                    20,000 sheets of each kind
 *   node bench/stacked.mjs --count 100000     more of them
 *   node bench/stacked.mjs --seed 2           others
 *   node bench/stacked.mjs --dist <path>      another build, to compare
 *   node bench/stacked.mjs --only stacked     one kind of symbol
 *
 * Symbols are drawn at 1.2 to 5 pixels per module, blurred by a tenth of a module to 0.8 of one, leaning by up to ten degrees, with ink spread, noise and uneven light.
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
  encodeGS1DataBarExpanded,
  encodeGS1DataBarExpandedStacked,
  encodeGS1DataBarOmni,
  encodeGS1DataBarStacked,
  encodeGS1DataBarStackedOmni
} from "etiket";

import { elementsFrom, runTogether, written } from "./gs1.mjs";

/** Paper around the sheet, in modules. */
const QUIET = 6;

/** A symbol on one row as rows of modules, so that all kinds are printed alike. */
const barsOf = (widths, height) => {
  const line = widths.flatMap((width, i) =>
    Array.from({ length: width }, () => i % 2 === 0)
  );
  return Array.from({ length: height }, () => line);
};

const make = (encode, value) => [encode(value), value];

/** Each draws a label and says what is on it. */
const sourcesFor = (below, digits, checked) => {
  const gtin = () => checked(`0${digits(12)}`);
  const elements = () => elementsFrom(below, digits, checked);
  return {
    stacked: () => make(encodeGS1DataBarStacked, gtin()),
    "stacked omnidirectional": () => make(encodeGS1DataBarStackedOmni, gtin()),
    "expanded stacked": (columns) => {
      const said = elements();
      return [
        encodeGS1DataBarExpandedStacked(written(said), { segments: columns }),
        runTogether(said)
      ];
    },
    // On one row, where half of a symbol is as good as a row of a stacked one.
    truncated: () =>
      make((value) => barsOf(encodeGS1DataBarOmni(value), 13), gtin()),
    expanded: () => {
      const said = elements();
      return [
        barsOf(encodeGS1DataBarExpanded(written(said)), 20),
        runTogether(said)
      ];
    }
  };
};

/** A sheet of labels, as rows of modules, and what they say. */
const printSheet = (draw, below) => {
  const across = 1 + below(2);
  const down = 1 + below(3);
  const gap = 1 + below(12);
  const beside = 1 + below(12);
  const columns = 2 * (1 + below(4));
  const texts = [];
  const sheet = [];
  for (let row = 0; row < down; row++) {
    const labels = Array.from({ length: across }, () => {
      const [modules, text] = draw(columns);
      texts.push(text);
      return modules;
    });
    const height = Math.max(...labels.map((label) => label.length));
    for (let y = 0; y < height; y++) {
      sheet.push(
        labels.flatMap((label) => [
          ...(label[y] ?? label[0].map(() => false)),
          ...Array.from({ length: beside }, () => false)
        ])
      );
    }
    for (let i = 0; i < gap; i++) sheet.push([]);
  }
  return [sheet, texts];
};

/** Spread the light along the rows, or down the columns, as a lens does. */
const spreadLight = (light, width, height, deviation, isDown) => {
  const reach = Math.ceil(deviation * 3);
  const weights = Array.from({ length: 2 * reach + 1 }, (_, i) =>
    Math.exp(-(((i - reach) / deviation) ** 2) / 2)
  );
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const result = new Float32Array(light.length);
  const [step, last] = isDown ? [width, height - 1] : [1, width - 1];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const place = isDown ? y : x;
      const start = isDown ? x : y * width;
      let sum = 0;
      for (let i = -reach; i <= reach; i++) {
        const at = Math.max(0, Math.min(last, place + i));
        sum += weights[i + reach] * light[start + at * step];
      }
      result[y * width + x] = sum / total;
    }
  }
  return result;
};

const photograph = (sheet, next, grain) => {
  const between = (from, to) => from + (to - from) * next();
  const scale = between(1.2, 5);
  const growth = between(-0.25, 0.25) / 2;
  const [low, high] = [between(0.03, 0.15), between(0.5, 0.9)];
  const turn = between(-10, 10) * (Math.PI / 180);
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
  const across = Math.max(...sheet.map((row) => row.length));
  // One in four is cut by the frame.
  const seen = next() < 0.25 ? between(0.5, 0.95) : 1;
  const width = Math.ceil((across + 2 * QUIET) * scale * seen);
  const height = Math.ceil((sheet.length + 2 * QUIET) * scale);
  const middle =
    across / 2 + (next() < 0.5 ? -1 : 1) * (1 - seen) * (across / 2);

  // And one in four has something light or dark lying over part of it.
  const cover =
    next() < 0.25
      ? {
          x: between(0, across),
          y: between(0, sheet.length),
          radius: between(2, 20),
          light: next() < 0.5 ? low : high
        }
      : null;

  const lightAt = (px, py) => {
    const [dx, dy] = [(px - width / 2) / scale, (py - height / 2) / scale];
    const x = middle + dx * cos - dy * sin;
    const y = sheet.length / 2 + dx * sin + dy * cos;
    if (cover && Math.hypot(x - cover.x, y - cover.y) < cover.radius) {
      return cover.light;
    }
    const row = sheet[Math.floor(y)];
    if (row === undefined) return high;
    const [a, b] = [
      row[Math.floor(x - growth)] ?? false,
      row[Math.floor(x + growth)] ?? false
    ];
    // Ink that has spread is dark where either side is, and ink that has not taken only where both are.
    return (growth > 0 ? a || b : a && b) ? low : high;
  };

  let light = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (const [dx, dy] of [
        [0.125, 0.375],
        [0.375, 0.875],
        [0.625, 0.125],
        [0.875, 0.625]
      ]) {
        sum += lightAt(x + dx, y + dy);
      }
      light[y * width + x] = sum / 4;
    }
  }
  const deviation = Math.max(0.3, between(0.1, 0.8) * scale);
  light = spreadLight(light, width, height, deviation, false);
  light = spreadLight(light, width, height, deviation, true);

  const noise = between(0, 3);
  const falloff = between(-0.3, 0.3);
  const curve = 1 / between(1.8, 2.6);
  const data = new Uint8ClampedArray(width * height);
  const from = Math.floor(next() * 4096);
  for (let i = 0; i < data.length; i++) {
    const shade = 1 + falloff * ((i % width) / width - 0.5);
    data[i] =
      255 * (light[i] * shade) ** curve +
      noise * grain[(from + i * 7) % grain.length];
  }
  return { data, width, height };
};

if (isMainThread) {
  // At the lowest priority, whatever else the machine is doing goes first.
  setPriority(constants.priority.PRIORITY_LOW);
  const args = process.argv.slice(2);
  const option = (name, fallback) => {
    const index = args.indexOf(name);
    return index === -1 ? fallback : args[index + 1];
  };
  const count = Number(option(`--count`, `20000`));
  const seed = Number(option(`--seed`, `1`));
  const only = option(`--only`, null);
  const dist = path.resolve(
    option(`--dist`, fileURLToPath(new URL(`../dist`, import.meta.url)))
  );
  const shards = Math.min(availableParallelism(), 16);
  const kinds = Object.keys(sourcesFor()).filter(
    (kind) => only === null || kind === only
  );

  console.log(`${`kind`.padEnd(24)}   sheets    read   wrong`);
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
                seed,
                shard,
                count: Math.ceil(count / shards)
              }
            });
            worker.on(`message`, resolve);
            worker.on(`error`, reject);
          })
      )
    );
    const read = parts.reduce((sum, part) => sum + part.read, 0);
    const wrong = parts.flatMap((part) => part.wrong);
    console.log(
      `${kind.padEnd(24)} ${String(shards * Math.ceil(count / shards)).padStart(8)} ${String(read).padStart(7)} ${String(wrong.length).padStart(7)}  ${wrong.slice(0, 3).join(`, `)}`
    );
  }
} else {
  const { dist, kind, seed, shard, count } = workerData;
  const { checkDigit, createLinearDecoder } = await import(
    pathToFileURL(path.join(dist, `linear/index.mjs`)).href
  );
  // `mulberry32`.
  let state = seed * 104_729 + shard * 7919;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
  const below = (limit) => Math.floor(next() * limit);
  const digits = (length) => Array.from({ length }, () => below(10)).join(``);
  const checked = (text) => text + checkDigit(Array.from(text, Number));
  const grain = Float32Array.from(
    { length: 65_521 },
    () =>
      Math.sqrt(-2 * Math.log(next() || 1e-12)) * Math.cos(2 * Math.PI * next())
  );
  const draw = sourcesFor(below, digits, checked)[kind];
  const decoder = createLinearDecoder({
    timeBudgetMs: 0,
    formats: [`databar`, `databar_expanded`]
  });

  const tally = { read: 0, wrong: [] };
  for (let i = 0; i < count; i++) {
    const [sheet, texts] = printSheet(draw, below);
    const symbol = decoder.decode(photograph(sheet, next, grain));
    if (symbol === null) continue;
    if (texts.includes(symbol.value)) tally.read++;
    else tally.wrong.push(`${texts.join(`+`)} -> ${symbol.value}`);
  }
  parentPort.postMessage(tally);
}
