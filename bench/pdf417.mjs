/**
 * Recognition and wrong text on photographs and drawings of PDF417 symbols, and with `--false-reads` on everything that holds none.
 *
 * A symbol counts as read when its text is one the image is labelled with and has not been read already. To count more than one to an image, each symbol found is painted over and the image decoded again, until nothing more is found. Text that is not on the label counts as wrong, and is always listed. A further copy of a text that is on it, which some labels leave out, counts as neither and is listed too.
 *
 * Two kinds of set. The development sets were looked at while the decoder was written, so their scores flatter it. The held-out ones were not, and are only scored when asked for, so that they stay that way.
 *
 * Usage:
 *   node bench/pdf417.mjs                 the development sets
 *   node bench/pdf417.mjs --held-out      the held-out sets
 *   node bench/pdf417.mjs --false-reads   every image in the corpus without a PDF417 symbol
 *   node bench/pdf417.mjs --set zxing/pdf417-1  one set of those
 *   node bench/pdf417.mjs --sample 500    only so many images, the same ones every time
 *   node bench/pdf417.mjs --budget 120    with a time budget, which is otherwise off
 *   node bench/pdf417.mjs --workers 1     on so many threads, 16 at most. A budget is only a fair one on a machine that is not full.
 *   node bench/pdf417.mjs --verbose       list what was missed as well
 *
 * Everything in the corpus takes hours, so sample it. Each wrong read is printed as it is found, and a run that is stopped has still said something.
 *
 * `yarn corpus:blackbox` fetches the development sets, `yarn corpus:dynamsoft` and `yarn corpus:pdf417` the held-out ones.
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
import { createPdf417Decoder } from "../dist/pdf417/index.mjs";

// The images are shared out over workers already, so each needs one thread to open its own.
sharp.concurrency(1);

const CORPUS = fileURLToPath(new URL(`../.corpus`, import.meta.url));
const IMAGE = /\.(?:png|jpe?g|webp|gif)$/i;

/** Files whose label is in bytes and was not fetched with the image. All but the first hold one compressed file, which is in the other folder as well, or two parts of one that no label gives. */
const BORROWED = {
  "zxing/pdf417-1/09.png": `zxing-cpp/pdf417-1/09.toml`,
  "zxing/pdf417-2/24.png": `zxing-cpp/pdf417-2/FileId.toml`,
  "zxing/pdf417-4/01-01.png": `zxing-cpp/pdf417-2/FileId.toml`
};
const UNLABELLED = [`zxing/pdf417-4/02-01.png`, `zxing/pdf417-4/02-02.png`];

/** The text of every symbol in a label of zxing-cpp's, and the bytes if it gives those. */
const fromToml = (text) => {
  // Settings for a reader have no text to give, so nothing is the right answer.
  if (/^ReaderInit = true\r?$/m.test(text)) return { texts: [] };
  const hex = /^TextHex = "(?<value>.*)"\r?$/m.exec(text)?.groups.value;
  if (hex !== undefined) return { texts: [], hex: hex.replaceAll(` `, ``) };
  const texts = [...text.matchAll(/^TextPlain = (?<value>".*")\r?$/gm)].map(
    ({ groups }) => JSON.parse(groups.value)
  );
  // The last one is what the parts of a sequence come to together.
  return { texts: texts.length > 1 ? texts.slice(0, -1) : texts };
};

/** Images of a black-box folder with the text their neighbour file gives, which may serve several: `2-7.webp` goes with `2.txt`. */
const blackBox = (folder) => async () => {
  const root = join(CORPUS, folder);
  const files = await readdir(root);
  const samples = [];
  for (const file of files.filter((name) => IMAGE.test(name))) {
    const path = join(root, file);
    const name = `${folder}/${file}`;
    if (UNLABELLED.includes(name)) continue;
    const stem = basename(file, extname(file));
    const truth =
      BORROWED[name] ??
      [stem, stem.replace(/-[^-]*$/, ``)]
        .flatMap((other) => [`${other}.toml`, `${other}.txt`])
        .filter((other) => files.includes(other))
        .map((other) => `${folder}/${other}`)
        .at(0);
    if (truth === undefined) throw new Error(`No text for ${name}`);
    const text = await readFile(join(CORPUS, truth), `utf8`);
    if (truth.endsWith(`.toml`)) {
      samples.push({ path, ...fromToml(text) });
      continue;
    }
    const about = `${stem}.metadata.txt`;
    const isSettings =
      files.includes(about) &&
      (await readFile(join(root, about), `utf8`)).includes(`READER_INIT=true`);
    samples.push({ path, texts: isSettings ? [] : [text] });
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
        .filter(({ format }) => format === `PDF_417`)
        .map(({ text }) => text)
    }))
    .filter(({ texts }) => texts.length > 0);
};

const stemOf = (name) => name.replace(/\.\w+$/, ``).replace(/_annotated$/, ``);

/** A folder with one file that labels every image in it, some by names that are not quite the image's. */
const annotated = (folder) => async () => {
  const root = join(CORPUS, folder);
  const { images } = JSON.parse(
    await readFile(join(root, `annotations.json`), `utf8`)
  );
  return (await readdir(root))
    .filter((file) => IMAGE.test(file))
    .map((file) => ({
      path: join(root, file),
      texts: images
        .find((image) => stemOf(image.file) === stemOf(file))
        .barcodes.filter(({ format }) => format === `PDF417`)
        .map(({ text }) => text)
    }));
};

const seBarcode = async () => {
  const root = join(CORPUS, `se-barcode-pdf417`);
  const samples = [];
  for (const file of await readdir(root)) {
    if (!IMAGE.test(file)) continue;
    const label = join(root, file.replace(/png$/, `json`));
    const { props } = JSON.parse(await readFile(label, `utf8`));
    samples.push({
      path: join(root, file),
      texts: Object.values(props)
        .filter(({ symbology }) => symbology === `PDF_417`)
        .map(({ value }) => value)
    });
  }
  return samples;
};

const DEVELOPMENT = [
  ...[1, 2, 3, 4].map((n) => `zxing/pdf417-${n}`),
  ...[1, 2, 3].map((n) => `zxing-cpp/pdf417-${n}`)
].map((folder) => ({ name: folder, load: blackBox(folder) }));

const HELD_OUT = [
  { name: `dynamsoft`, load: dynamsoft },
  ...[`dynamsoft-small-pdf417`, `dynamsoft-sheet-pdf417`].map((folder) => ({
    name: folder,
    load: annotated(folder)
  })),
  { name: `se-barcode-pdf417`, load: seBarcode }
];

/** Folders that hold PDF417 symbols, some of them among others. */
const HOLDS_PDF417 =
  /^(?:[a-z-]+-pdf417|(?:zxing|zxing-cpp)[\\/]pdf417-\d|dynamsoft[\\/]images[\\/](?:PDF_417|MIXED))/;

/** One spelling for both sides. Separators and control characters, and quotes and the letters FNC1 that a label adds, are not worth failing a symbol for, nor is a line break that a label has as a space. */
const plain = (text) =>
  text
    .replace(/^FNC1/, ``)
    .replaceAll(/[\r\n]+/g, ` `)
    .replaceAll(/[\p{Cc}"]/gu, ``)
    .trim();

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
const numberFor = (name, otherwise) => {
  const at = process.argv.indexOf(`--${name}`);
  return at < 0 ? otherwise : Number(process.argv[at + 1]);
};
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
      if (!IMAGE.test(file) || HOLDS_PDF417.test(file)) continue;
      jobs.push({
        set: file.split(/[\\/]/)[0],
        path: join(CORPUS, file),
        texts: []
      });
    }
  } else {
    for (const { name, load: list } of option(`held-out`)
      ? HELD_OUT
      : DEVELOPMENT) {
      if (option(`set`) && !process.argv.includes(name)) continue;
      if (!existsSync(join(CORPUS, name))) {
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
  const decoder = createPdf417Decoder({ timeBudgetMs: own.budget });
  const results = [];
  for (const { set, path, texts, hex } of jobs) {
    parentPort.postMessage(`image`);
    const known = texts.map(plain);
    const left = [...known];
    const expected = texts.length + (hex === undefined ? 0 : 1);
    const result = {
      set,
      path,
      expected,
      read: 0,
      extra: 0,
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
    // The parts of a text that is spread over several symbols, by their place in it.
    const parts = [];
    for (let round = 0; round <= texts.length + 9; round++) {
      const started = performance.now();
      const symbol = decoder.decode(image);
      if (round === 0) result.ms = performance.now() - started;
      if (symbol === null) break;
      const at = left.indexOf(plain(symbol.value));
      const isRight =
        at >= 0 ||
        (hex !== undefined &&
          Buffer.from(symbol.bytes).toString(`hex`).toUpperCase() === hex);
      if (isRight) {
        if (at >= 0) left.splice(at, 1);
        result.read++;
      } else if (
        symbol.structuredAppend !== undefined &&
        known.some((text) => text.includes(symbol.value))
      ) {
        parts[symbol.structuredAppend.index] = symbol.value;
        const whole = left.indexOf(plain(parts.join(``)));
        if (whole >= 0) {
          left.splice(whole, 1);
          result.read++;
        }
      } else if (known.includes(plain(symbol.value))) {
        result.extra++;
      } else {
        result.wrong.push({
          value: symbol.value,
          size: `${symbol.rows}x${symbol.columns} level ${symbol.errorCorrectionLevel}`,
          where: symbol.cornerPoints
            .map(({ x, y }) => `${x.toFixed(0)},${y.toFixed(0)}`)
            .join(` `)
        });
      }
      if (!isRight) {
        parentPort.postMessage(
          `${path}: ${symbol.rows}x${symbol.columns} ${JSON.stringify(symbol.value)}`
        );
      }
      image = paintOver(image, symbol.cornerPoints);
    }
    result.missed = left;
  }
  parentPort.postMessage(results);
}
