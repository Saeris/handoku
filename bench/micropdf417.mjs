/**
 * Recognition and wrong text on images of MicroPDF417 symbols, and with `--false-reads` on everything that holds none.
 *
 * A symbol counts as read when its text is the one that the image is labelled with. Text that is not on the label counts as wrong, and is always listed. When one was read it is painted over and the image is decoded again, until nothing more is found.
 *
 * There are only eleven images, and most are drawn by a program. Seven of them were looked at while the decoder was written, so their score flatters it. The other four were not, and are only scored when asked for, so that they stay that way.
 *
 * Usage:
 *   node bench/micropdf417.mjs                 the images worked on
 *   node bench/micropdf417.mjs --held-out      the ones held out
 *   node bench/micropdf417.mjs --false-reads   every image in the corpus without a MicroPDF417 symbol
 *   node bench/micropdf417.mjs --false-reads --set pdf417   those with this in their path
 *   node bench/micropdf417.mjs --sample 500    only so many images, the same ones every time
 *   node bench/micropdf417.mjs --budget 120    with a time budget, which is otherwise off
 *   node bench/micropdf417.mjs --workers 1     on so many threads, 16 at most. A budget is only a fair one on a machine that is not full.
 *   node bench/micropdf417.mjs --verbose       list what was missed as well
 *
 * Everything in the corpus takes long, so sample it. Each wrong read is printed as it is found, and a run that is stopped has still said something.
 *
 * `yarn corpus:blackbox` fetches the images.
 */

import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { availableParallelism, constants, setPriority } from "node:os";
import { basename, extname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import {
  Worker,
  isMainThread,
  parentPort,
  workerData
} from "node:worker_threads";
import sharp from "sharp";
import { toGray } from "../dist/index.mjs";
import { createMicroPdf417Decoder } from "../dist/micropdf417/index.mjs";

// The images are shared out over workers already, so each needs one thread to open its own.
sharp.concurrency(1);

const CORPUS = fileURLToPath(new URL(`../.corpus`, import.meta.url));
const IMAGE = /\.(?:png|jpe?g|webp|gif)$/i;

/** Control characters by the names that zxing-cpp writes them with. */
const CONTROLS = {
  HT: `\t`,
  CR: `\r`,
  GS: `\u001D`,
  RS: `\u001E`,
  EOT: `\u0004`
};

const FOLDER = `zxing-cpp/micropdf417-1`;

/** The images that were looked at while the decoder was written. They were picked by name before any was opened: the numbered ones and the drawing they come from. */
const DEVELOPMENT = [
  `1x20.webp`,
  `1x20-pitch+45.webp`,
  `1x20-rot+35.webp`,
  `2x20.webp`,
  `MPDF-0.png`,
  `MPDF-0-p.png`,
  `MPDF-0-q.png`
];

/** The rest. */
const HELD_OUT = [
  `#1159.webp`,
  `4x6-thick-1.webp`,
  `MPDF-1.webp`,
  `MPDF-2.webp`
];

/** Images without a label of their own, which are turned and slanted copies of others. */
const SAME_AS = new Map([
  [`1x20-pitch+45`, `1x20`],
  [`1x20-rot+35`, `1x20`],
  [`MPDF-0-p`, `MPDF-0`]
]);

/** Images with the text that the files next to them give. */
const samplesOf = async (files) => {
  const root = join(CORPUS, FOLDER);
  const there = await readdir(root);
  const samples = [];
  for (const file of files) {
    const own = basename(file, extname(file));
    const stem = SAME_AS.get(own) ?? own;
    const truth = [`${stem}.toml`, `${stem}.txt`].find((name) =>
      there.includes(name)
    );
    if (truth === undefined) throw new Error(`No text for ${file}`);
    const path = join(root, file);
    const text = await readFile(join(root, truth), `utf8`);
    if (truth.endsWith(`.txt`)) {
      samples.push({ path, texts: [text] });
      continue;
    }
    const field = (name) => {
      const found = new RegExp(`^${name} *= *(?<value>".*")\\r?$`, `m`).exec(
        text
      );
      return found === null ? undefined : JSON.parse(found.groups.value);
    };
    const said =
      field(`TextPlain`) ??
      field(`TextEscaped`)?.replaceAll(
        /<(?<name>[A-Z]+)>/g,
        (_, name) => CONTROLS[name]
      );
    samples.push({ path, texts: [said] });
  }
  return samples;
};

/** Folders that hold MicroPDF417 symbols. */
const HOLDS_SOME = /^zxing-cpp[\\/]micropdf417-1/;

const CONTROL = /\p{Cc}/gu;
/** What to compare: a text as it is, or without its control characters if none of the labels has any. */
const spellingFor = (labels) =>
  labels.some((label) => label.search(CONTROL) >= 0)
    ? (text) => text
    : (text) => text.replaceAll(CONTROL, ``).trim();

const load = async (path) => {
  const { data, info } = await sharp(path)
    .flatten({ background: `#fff` })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return toGray(new Uint8ClampedArray(data), info.width, info.height);
};

/** Paint over a symbol, in the middle grey of what was there so that no new edge stands out more than it must. */
const paintOver = ({ data, width, height }, corners) => {
  const inside = [];
  let sum = 0;
  const xs = corners.map(({ x }) => x);
  const ys = corners.map(({ y }) => y);
  for (
    let y = Math.max(0, Math.floor(Math.min(...ys)));
    y < Math.min(height, Math.max(...ys));
    y++
  ) {
    for (
      let x = Math.max(0, Math.floor(Math.min(...xs)));
      x < Math.min(width, Math.max(...xs));
      x++
    ) {
      const sides = corners.map((a, i) => {
        const b = corners[(i + 1) % 4];
        return (b.x - a.x) * (y + 0.5 - a.y) - (b.y - a.y) * (x + 0.5 - a.x);
      });
      if (
        sides.every((side) => side >= 0) ||
        sides.every((side) => side <= 0)
      ) {
        inside.push(y * width + x);
        sum += data[y * width + x];
      }
    }
  }
  const painted = data.slice();
  for (const at of inside) painted[at] = sum / inside.length;
  return { data: painted, width, height };
};

const option = (name) => process.argv.includes(`--${name}`);
const valueOf = (name) => {
  const at = process.argv.indexOf(`--${name}`);
  return at < 0 ? undefined : process.argv[at + 1];
};
const numberFor = (name, otherwise) => Number(valueOf(name) ?? otherwise);
const settings = {
  budget: numberFor(`budget`, 0),
  isFalseReads: option(`false-reads`)
};

if (isMainThread) {
  // A run takes minutes on every core it is given, and whoever is at the machine comes first.
  setPriority(constants.priority.PRIORITY_LOW);

  let jobs = [];
  if (settings.isFalseReads) {
    for (const file of await readdir(CORPUS, { recursive: true })) {
      if (!IMAGE.test(file) || HOLDS_SOME.test(file)) continue;
      jobs.push({
        set: file.split(/[\\/]/)[0],
        path: join(CORPUS, file),
        texts: []
      });
    }
  } else {
    const files = option(`held-out`) ? HELD_OUT : DEVELOPMENT;
    jobs = (await samplesOf(files)).map((sample) => ({
      set: option(`held-out`) ? `held out` : `worked on`,
      ...sample
    }));
  }
  const part = valueOf(`set`);
  if (part !== undefined) {
    jobs = jobs.filter(({ path }) =>
      relative(CORPUS, path).replaceAll(`\\`, `/`).includes(part)
    );
  }

  const most = numberFor(`sample`, Infinity);
  if (jobs.length > most) {
    // In an order that has nothing to do with what the images are, and never changes.
    const order = ({ path }) =>
      createHash(`md5`)
        .update(relative(CORPUS, path).replaceAll(`\\`, `/`))
        .digest(`hex`);
    jobs = jobs
      .map((job) => ({ job, at: order(job) }))
      .toSorted((a, b) => (a.at < b.at ? -1 : 1))
      .slice(0, most)
      .map(({ job }) => job);
  }

  const count = Math.min(
    numberFor(`workers`, 16),
    availableParallelism(),
    16,
    jobs.length
  );
  let done = 0;
  const results = (
    await Promise.all(
      Array.from(
        { length: count },
        (_, shard) =>
          new Promise((resolve, reject) => {
            const worker = new Worker(import.meta.filename, {
              workerData: {
                settings,
                jobs: jobs.filter((_job, i) => i % count === shard)
              }
            });
            worker.on(`message`, (message) => {
              if (Array.isArray(message)) resolve(message);
              else if (message !== `image`) console.error(message);
              else if (++done % 100 === 0) {
                console.error(`${done} of ${jobs.length}`);
              }
            });
            worker.on(`error`, reject);
          })
      )
    )
  ).flat();

  console.log(
    `set                       images  symbols  read  wrong  median ms  worst ms`
  );
  const sets = [...Map.groupBy(results, ({ set }) => set)];
  if (sets.length > 1) sets.push([`TOTAL`, results]);
  for (const [name, own] of sets) {
    const sum = (of) => own.reduce((total, result) => total + of(result), 0);
    const times = own.map(({ ms }) => ms).toSorted((a, b) => a - b);
    console.log(
      [
        name.padEnd(24),
        String(own.length).padStart(7),
        String(sum(({ expected }) => expected)).padStart(8),
        String(sum(({ read }) => read)).padStart(5),
        String(sum(({ wrong }) => wrong.length)).padStart(6),
        times[times.length >> 1].toFixed(0).padStart(10),
        times.at(-1).toFixed(0).padStart(9)
      ].join(` `)
    );
  }

  const same = results.length - new Set(results.map(({ hash }) => hash)).size;
  if (same > 0) {
    console.log(`${same} are the same as another, pixel for pixel`);
  }
  const unopened = results.filter(({ isUnopened }) => isUnopened);
  if (unopened.length > 0) {
    console.log(`${unopened.length} could not be opened`);
  }
  const nameOf = ({ path }) => relative(CORPUS, path).replaceAll(`\\`, `/`);
  let failures = 0;
  for (const result of results) {
    for (const { value, size, where } of result.wrong) {
      failures++;
      console.log(
        `  wrong ${nameOf(result)} ${size} ${JSON.stringify(value)} at ${where}`
      );
    }
  }
  for (const result of results.filter(({ extra }) => extra > 0)) {
    console.log(`  ${result.extra} more of the same in ${nameOf(result)}`);
  }
  if (option(`verbose`)) {
    for (const result of results.filter(({ missed }) => missed.length > 0)) {
      console.log(
        `  missed ${nameOf(result)} ${JSON.stringify(result.missed).slice(0, 80)}`
      );
    }
  }
  if (jobs.length === 0 || failures > 0) process.exitCode = 1;
} else {
  const { settings: own, jobs } = workerData;
  const decoder = createMicroPdf417Decoder({ timeBudgetMs: own.budget });
  const results = [];
  for (const { set, path, texts } of jobs) {
    parentPort.postMessage(`image`);
    const plain = spellingFor(texts);
    const known = texts.map(plain);
    const left = [...known];
    const result = {
      set,
      path,
      expected: texts.length,
      read: 0,
      extra: 0,
      hash: path,
      wrong: [],
      missed: [],
      ms: 0
    };
    results.push(result);
    let image;
    try {
      image = await load(path);
    } catch {
      result.isUnopened = true;
      continue;
    }
    result.hash = createHash(`md5`).update(image.data).digest(`hex`);
    for (let round = 0; round <= texts.length + 5; round++) {
      const started = performance.now();
      const symbol = decoder.decode(image);
      if (round === 0) result.ms = performance.now() - started;
      if (symbol === null) break;
      const at = left.indexOf(plain(symbol.value));
      const isRight = at >= 0;
      const size = `${symbol.rows}x${symbol.columns}`;
      if (isRight) {
        left.splice(at, 1);
        result.read++;
      } else if (known.includes(plain(symbol.value))) {
        result.extra++;
      } else {
        result.wrong.push({
          value: symbol.value,
          size,
          where: symbol.cornerPoints
            .map(({ x, y }) => `${x.toFixed(0)},${y.toFixed(0)}`)
            .join(` `)
        });
      }
      if (!isRight) {
        parentPort.postMessage(
          `${path}: ${size} ${JSON.stringify(symbol.value)}`
        );
      }
      image = paintOver(image, symbol.cornerPoints);
    }
    result.missed = left;
  }
  parentPort.postMessage(results);
}
