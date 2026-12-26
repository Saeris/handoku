/**
 * Recognition and wrong text on photographs and drawings of Aztec symbols, and with `--false-reads` on everything that holds none.
 *
 * A symbol counts as read when its text is one the image is labelled with and has not been read already. To count more than one to an image, each symbol found is painted over and the image decoded again, until nothing more is found. Text that is not on the label counts as wrong, and is always listed. A further copy of a text that is on it, which some labels leave out, counts as neither and is listed too. Every kind is looked for, runes included, because more is then at risk of being read wrongly.
 *
 * Two kinds of set. The development sets were looked at while the decoder was written, so their scores flatter it. The held-out ones were not, and are only scored when asked for, so that they stay that way.
 *
 * Usage:
 *   node bench/aztec.mjs                 the development sets
 *   node bench/aztec.mjs --held-out      the held-out sets
 *   node bench/aztec.mjs --false-reads   every image in the corpus without an Aztec symbol
 *   node bench/aztec.mjs --set zxing/aztec-1  one set of those
 *   node bench/aztec.mjs --sample 500    only so many images, the same ones every time
 *   node bench/aztec.mjs --budget 120    with a time budget, which is otherwise off
 *   node bench/aztec.mjs --workers 1     on so many threads, 16 at most. A budget is only a fair one on a machine that is not full.
 *   node bench/aztec.mjs --no-runes      only the kinds that are looked for by default
 *   node bench/aztec.mjs --verbose       list what was missed as well
 *
 * Everything in the corpus takes hours, so sample it. Each wrong read is printed as it is found, and a run that is stopped has still said something.
 *
 * `yarn corpus:blackbox` fetches the development sets, `yarn corpus:dynamsoft` and `yarn corpus:aztec` the held-out ones.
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
import { createAztecDecoder } from "../dist/aztec/index.mjs";
import { toGray } from "../dist/index.mjs";

// The images are shared out over workers already, so each needs one thread to open its own.
sharp.concurrency(1);

const CORPUS = fileURLToPath(new URL(`../.corpus`, import.meta.url));
const IMAGE = /\.(?:png|jpe?g|webp|gif)$/i;

/** Images of a black-box folder with the text their neighbour file gives, which may serve several: `2-7.webp` goes with `2.txt`. */
const blackBox = (folder) => async () => {
  const root = join(CORPUS, folder);
  const files = await readdir(root);
  const samples = [];
  for (const file of files.filter((name) => IMAGE.test(name))) {
    const stem = basename(file, extname(file)).replace(/!$/, ``);
    const truth = [stem, stem.replace(/-[^-]*$/, ``)]
      .flatMap((name) => [`${name}.toml`, `${name}.txt`])
      .find((name) => files.includes(name));
    if (truth === undefined) throw new Error(`No text for ${folder}/${file}`);
    const text = await readFile(join(root, truth), `utf8`);
    if (truth.endsWith(`.txt`)) {
      // The settings symbol for a reader has no text to give, so nothing is the right answer.
      const about = truth.replace(/txt$/, `metadata.txt`);
      const isSettings =
        files.includes(about) &&
        (await readFile(join(root, about), `utf8`)).includes(
          `READER_INIT=true`
        );
      samples.push({ path: join(root, file), texts: isSettings ? [] : [text] });
      continue;
    }
    // A separator may be in the file as it is, which JSON does not allow.
    const field = (name) =>
      new RegExp(`^${name} = (?<value>".*")\\r?$`, `m`)
        .exec(text)
        ?.groups.value.replaceAll(/\p{Cc}/gu, (control) =>
          JSON.stringify(control).slice(1, -1)
        );
    const plain = field(`TextPlain`);
    const escaped = field(`TextEscaped`);
    const hex = field(`TextHex`);
    samples.push({
      path: join(root, file),
      // Settings, as above.
      texts: /^readerInit = true$/m.test(text)
        ? []
        : plain === undefined
          ? escaped === undefined
            ? []
            : [JSON.parse(escaped).replaceAll(`<GS>`, `\u001D`)]
          : [JSON.parse(plain)],
      hex: hex === undefined ? undefined : JSON.parse(hex).replaceAll(` `, ``)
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
        .filter(({ format }) => format === `AZTEC`)
        .map(({ text }) => text)
    }))
    .filter(({ texts }) => texts.length > 0);
};

/**
 * The texts on the sheets that were photographed: `CoBRA` once, three, six and nine times over. A sheet has more than one symbol and many photographs show two whole ones, where the label names only one. Reading the other is not a wrong read, so it is counted as neither and the image is decoded again for the one that is labelled.
 */
const ON_THE_SHEETS = [1, 3, 6, 9].map((times) => `CoBRA`.repeat(times));

/** Every image of a set by Smart Engines has one symbol, and a file beside it with the text in base 64. */
const cobra = (folder) => async () => {
  const root = join(CORPUS, folder);
  const samples = [];
  for (const file of await readdir(root, { recursive: true })) {
    if (!IMAGE.test(file)) continue;
    const label = await readFile(join(root, `${file}.json`), `utf8`);
    samples.push({
      path: join(root, file),
      texts: [Buffer.from(JSON.parse(label).value, `base64`).toString(`utf8`)],
      others: folder === `cobra-photo-az` ? ON_THE_SHEETS : []
    });
  }
  return samples;
};

const DEVELOPMENT = [
  `zxing/aztec-1`,
  `zxing/aztec-2`,
  `zxing-cpp/aztec-1`,
  `zxing-cpp/aztec-2`
].map((folder) => ({ name: folder, load: blackBox(folder) }));

const HELD_OUT = [
  { name: `dynamsoft`, load: dynamsoft },
  ...[`cobra-photo-az`, `cobra-cyl-az`].map((folder) => ({
    name: folder,
    load: cobra(folder)
  }))
];

/** Folders that hold Aztec symbols, some of them among others. */
const HOLDS_AZTEC =
  /^(?:cobra-|(?:zxing|zxing-cpp)[\\/]aztec-\d|dynamsoft[\\/]images[\\/](?:AZTEC|MIXED))/;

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
  isFalseReads: option(`false-reads`),
  kinds: [`compact`, `full`, ...(option(`no-runes`) ? [] : [`rune`])]
};

if (isMainThread) {
  // A run takes minutes on every core it is given, and whoever is at the machine comes first.
  setPriority(constants.priority.PRIORITY_LOW);

  let jobs = [];
  if (settings.isFalseReads) {
    for (const file of await readdir(CORPUS, { recursive: true })) {
      if (!IMAGE.test(file) || HOLDS_AZTEC.test(file)) continue;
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
  for (const result of results.filter(({ other }) => other > 0)) {
    console.log(
      `  ${result.other} not on the label, also in the picture: ${nameOf(result)}`
    );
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
  const decoder = createAztecDecoder({
    timeBudgetMs: own.budget,
    kinds: own.kinds
  });
  const results = [];
  for (const { set, path, texts, hex, others = [] } of jobs) {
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
      other: 0,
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
    for (let round = 0; round <= texts.length + 5; round++) {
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
      } else if (known.includes(plain(symbol.value))) {
        result.extra++;
      } else if (others.includes(plain(symbol.value))) {
        result.other++;
      } else {
        result.wrong.push({
          value: symbol.value,
          size: `${symbol.kind} ${symbol.size}`,
          where: symbol.cornerPoints
            .map(({ x, y }) => `${x.toFixed(0)},${y.toFixed(0)}`)
            .join(` `)
        });
      }
      if (!isRight) {
        parentPort.postMessage(
          `${path}: ${symbol.kind} ${symbol.size} ${JSON.stringify(symbol.value)}`
        );
      }
      image = paintOver(image, symbol.cornerPoints);
    }
    result.missed = left;
  }
  parentPort.postMessage(results);
}
