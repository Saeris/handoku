/**
 * Recognition and wrong text on photographs and drawings of Micro QR symbols, and with `--false-reads` on everything that holds none.
 *
 * A symbol counts as read when its text is one the image is labelled with and has not been read already. To count more than one to an image, each symbol found is painted over and the image decoded again, until nothing more is found. Text that is not on the label counts as wrong, and is always listed. A further copy of a text that is on it counts as neither and is listed too. One held-out set has no text in its labels, only where every symbol is. There a symbol counts as read when it was found in one of those places and says something that is known to be on the sheet, and as wrong otherwise. One symbol on those sheets is in no label. It is named below, counts as neither, and is listed.
 *
 * Every version is looked for, M1 included, because more is then at risk of being read wrongly.
 *
 * Two kinds of set. The development sets were looked at while the decoder was written, so their scores flatter it. The held-out ones were not, and are only scored when asked for, so that they stay that way.
 *
 * Usage:
 *   node bench/microqr.mjs                 the development set
 *   node bench/microqr.mjs --held-out      the held-out sets
 *   node bench/microqr.mjs --false-reads   every image in the corpus without a Micro QR symbol
 *   node bench/microqr.mjs --set dynamsoft  one set of those, or with --false-reads one folder of the corpus
 *   node bench/microqr.mjs --sample 500    only so many images, the same ones every time
 *   node bench/microqr.mjs --budget 120    with a time budget, which is otherwise off
 *   node bench/microqr.mjs --workers 1     on so many threads, 16 at most. A budget is only a fair one on a machine that is not full.
 *   node bench/microqr.mjs --no-m1         only the versions that are looked for by default
 *   node bench/microqr.mjs --verbose       list what was missed as well
 *
 * Everything in the corpus takes hours, so sample it. Each wrong read is printed as it is found, and a run that is stopped has still said something.
 *
 * `yarn corpus:microqr` fetches the development set and one of the held-out ones, and `yarn corpus:dynamsoft` the other.
 */

import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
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
import { createMicroQrDecoder } from "../dist/microqr/index.mjs";

// The images are shared out over workers already, so each needs one thread to open its own.
sharp.concurrency(1);

const CORPUS = fileURLToPath(new URL(`../.corpus`, import.meta.url));
const IMAGE = /\.(?:png|jpe?g|webp|gif)$/i;

const ZXING = join(`micro-qr`, `zxing-cpp`);
const BOOFCV = join(`micro-qr`, `boofcv`);

/** Images of the black-box folder with the text that the file beside each gives. */
const blackBox = async () => {
  const root = join(CORPUS, ZXING);
  const files = await readdir(root);
  const samples = [];
  for (const file of files.filter((name) => IMAGE.test(name))) {
    const stem = basename(file, extname(file));
    const truth = [`${stem}.toml`, `${stem}.txt`].find((name) =>
      files.includes(name)
    );
    if (truth === undefined) throw new Error(`No text for ${file}`);
    const text = await readFile(join(root, truth), `utf8`);
    const field = (name) =>
      new RegExp(`^${name} = (?<value>".*")\\r?$`, `m`).exec(text)?.groups
        .value;
    const value = field(`TextPlain`) ?? field(`TextEscaped`);
    if (truth.endsWith(`.toml`) && value === undefined) {
      throw new Error(`No text in ${truth}`);
    }
    samples.push({
      path: join(root, file),
      texts: [value === undefined ? text : JSON.parse(value)]
    });
  }
  return samples;
};

const dynamsoft = async () => {
  const manifest = await readFile(
    join(CORPUS, `dynamsoft`, `manifest.jsonl`),
    `utf8`
  );
  return manifest
    .trim()
    .split(`\n`)
    .map((line) => JSON.parse(line))
    .map(({ relative_path: path, ground_truth: symbols }) => ({
      path: join(CORPUS, `dynamsoft`, path),
      texts: symbols
        .filter(({ format }) => format === `MICRO_QR`)
        .map(({ text }) => text)
    }))
    .filter(({ texts }) => texts.length > 0);
};

/** All that is on the sheets of the next set, by folder. No label says it: it is what was read from them, each text from at least two photographs. */
const ON_SHEETS = {
  lots: [`COPIES`],
  others: [
    `1`,
    `2`,
    `3`,
    `LOTS`,
    `LOTS OF`,
    `LOTS OF STUFF 2`,
    `LOTS OF STUFF HERE`
  ]
};
/** A whole symbol at the edge of a sheet that its label leaves out, by a point inside of it. */
const UNLABELLED = [
  { file: `lots/image04.jpg`, x: 1139, y: 1231, text: `COPIES` }
];

/** Photographs of sheets with up to 357 symbols. The file beside each has the four corners of one symbol to a line. */
const boofcv = async () => {
  const root = join(CORPUS, BOOFCV);
  const samples = [];
  for (const file of await readdir(root, { recursive: true })) {
    if (!IMAGE.test(file)) continue;
    const label = await readFile(
      join(root, file.replace(IMAGE, `.txt`)),
      `utf8`
    );
    const name = file.replaceAll(`\\`, `/`);
    samples.push({
      path: join(root, file),
      texts: [],
      onSheet: ON_SHEETS[name.split(`/`)[0]] ?? ON_SHEETS.others,
      unlabelled: UNLABELLED.filter(({ file: own }) => own === name),
      places: label
        .split(`\n`)
        .filter((line) => /^[\d.]/.test(line))
        .map((line) => line.trim().split(/\s+/).map(Number))
        .map((n) => [0, 2, 4, 6].map((i) => ({ x: n[i], y: n[i + 1] })))
    });
  }
  return samples;
};

const DEVELOPMENT = [{ name: `zxing-cpp`, root: ZXING, load: blackBox }];
const HELD_OUT = [
  { name: `dynamsoft`, root: `dynamsoft`, load: dynamsoft },
  { name: `boofcv`, root: BOOFCV, load: boofcv }
];

/** Folders that hold Micro QR symbols, some of them among others. */
const HOLDS_MICRO_QR =
  /^(?:micro-qr|dynamsoft[\\/]images[\\/](?:MICRO_QR|MIXED))/;

/** One spelling for both sides. A line break at the end of a label is the editor's. */
const plain = (text) => text.replaceAll(/[\r\n]+/g, ` `).trim();

const load = async (path) => {
  const { data, info } = await sharp(path)
    .flatten({ background: `#fff` })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return toGray(new Uint8ClampedArray(data), info.width, info.height);
};

/** Whether a point is inside of four corners, whichever way round they go. */
const isInside = (corners, { x, y }) => {
  const sides = corners.map((a, i) => {
    const b = corners[(i + 1) % 4];
    return (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x);
  });
  return sides.every((side) => side >= 0) || sides.every((side) => side <= 0);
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
      if (isInside(corners, { x: x + 0.5, y: y + 0.5 })) {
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
const numberFor = (name, otherwise) => {
  const at = process.argv.indexOf(`--${name}`);
  return at < 0 ? otherwise : Number(process.argv[at + 1]);
};
const settings = {
  budget: numberFor(`budget`, 0),
  isFalseReads: option(`false-reads`),
  versions: [...(option(`no-m1`) ? [] : [`M1`]), `M2`, `M3`, `M4`]
};

if (isMainThread) {
  // A run takes minutes on every core it is given, and whoever is at the machine comes first.
  setPriority(constants.priority.PRIORITY_LOW);

  let jobs = [];
  if (settings.isFalseReads) {
    for (const file of await readdir(CORPUS, { recursive: true })) {
      if (!IMAGE.test(file) || HOLDS_MICRO_QR.test(file)) continue;
      const [set] = file.split(/[\\/]/);
      if (option(`set`) && !process.argv.includes(set)) continue;
      jobs.push({
        set,
        path: join(CORPUS, file),
        texts: []
      });
    }
  } else {
    for (const { name, root, load: list } of option(`held-out`)
      ? HELD_OUT
      : DEVELOPMENT) {
      if (option(`set`) && !process.argv.includes(name)) continue;
      if (!existsSync(join(CORPUS, root))) {
        console.log(`${name}: not fetched`);
        continue;
      }
      for (const sample of await list()) {
        jobs.push({ set: name, ...sample });
      }
    }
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
  for (const result of results) {
    for (const { value, where } of result.unlabelled) {
      console.log(
        `  left out of the label of ${nameOf(result)}: ${JSON.stringify(value)} at ${where}`
      );
    }
  }
  for (const result of results.filter(({ extra }) => extra > 0)) {
    console.log(`  ${result.extra} more of the same in ${nameOf(result)}`);
  }
  if (option(`verbose`)) {
    for (const result of results.filter(({ missed }) => missed.length > 0)) {
      console.log(
        `  missed ${nameOf(result)} ${JSON.stringify(result.missed).slice(0, 120)}`
      );
    }
  }
  if (jobs.length === 0 || failures > 0) process.exitCode = 1;
} else {
  const { settings: own, jobs } = workerData;
  const decoder = createMicroQrDecoder({
    timeBudgetMs: own.budget,
    versions: own.versions
  });
  const results = [];
  for (const {
    set,
    path,
    texts,
    places = [],
    onSheet = [],
    unlabelled = []
  } of jobs) {
    parentPort.postMessage(`image`);
    const known = texts.map(plain);
    const left = [...known];
    const open = [...places];
    const expected = texts.length + places.length;
    const result = {
      set,
      path,
      expected,
      read: 0,
      extra: 0,
      wrong: [],
      unlabelled: [],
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
    for (let round = 0; round <= expected + 5; round++) {
      const started = performance.now();
      const symbol = decoder.decode(image);
      if (round === 0) result.ms = performance.now() - started;
      if (symbol === null) break;
      const {
        value,
        version,
        errorCorrectionLevel: level,
        cornerPoints
      } = symbol;
      const middle = {
        x: cornerPoints.reduce((sum, { x }) => sum + x, 0) / 4,
        y: cornerPoints.reduce((sum, { y }) => sum + y, 0) / 4
      };
      const where = cornerPoints
        .map(({ x, y }) => `${x.toFixed(0)},${y.toFixed(0)}`)
        .join(` `);
      const at = left.indexOf(plain(value));
      const place = onSheet.includes(plain(value))
        ? open.findIndex((corners) => isInside(corners, middle))
        : -1;
      if (at >= 0 || place >= 0) {
        if (at >= 0) left.splice(at, 1);
        else open.splice(place, 1);
        result.read++;
      } else if (known.includes(plain(value))) {
        result.extra++;
      } else if (
        unlabelled.some(
          (one) => one.text === plain(value) && isInside(cornerPoints, one)
        )
      ) {
        result.unlabelled.push({ value, where });
      } else {
        const size = level === undefined ? version : `${version}-${level}`;
        result.wrong.push({ value, size, where });
        parentPort.postMessage(`${path}: ${size} ${JSON.stringify(value)}`);
      }
      image = paintOver(image, cornerPoints);
    }
    result.missed = [
      ...left,
      ...open.map(([{ x, y }]) => `the one at ${x.toFixed(0)},${y.toFixed(0)}`)
    ];
  }
  parentPort.postMessage(results);
}
