/**
 * Recognition and wrong text on photographs and drawings of MaxiCode symbols, and with `--false-reads` on everything that holds none.
 *
 * A symbol counts as read when its text is one the image is labelled with and has not been read already. To count more than one to an image, each symbol found is painted over and the image decoded again, until nothing more is found. Text that is not on the label counts as wrong, and is always listed. The text of another label of the same set, where several parcels are in one photograph and only one is labelled, counts as neither and is listed too.
 *
 * Separators and other control characters are compared too wherever a label has them, which those of ZXing and zxing-cpp do. Dynamsoft's have none at all, not even those that a parcel label cannot be without, so there it is only counted how many reads have some.
 *
 * Two kinds of set. The development sets were looked at while the decoder was written, so their scores flatter it. The held-out ones were not, and are only scored when asked for, so that they stay that way.
 *
 * Usage:
 *   node bench/maxicode.mjs                 the development sets
 *   node bench/maxicode.mjs --held-out      the held-out sets
 *   node bench/maxicode.mjs --false-reads   every image in the corpus without a MaxiCode symbol
 *   node bench/maxicode.mjs --set zxing/maxicode-1  one set of those
 *   node bench/maxicode.mjs --sample 500    only so many images, the same ones every time
 *   node bench/maxicode.mjs --budget 120    with a time budget, which is otherwise off
 *   node bench/maxicode.mjs --workers 1     on so many threads, 16 at most. A budget is only a fair one on a machine that is not full.
 *   node bench/maxicode.mjs --verbose       list what was missed as well
 *
 * Everything in the corpus takes hours, so sample it. Each wrong read is printed as it is found, and a run that is stopped has still said something.
 *
 * `yarn corpus:blackbox` fetches the development sets, `yarn corpus:dynamsoft` and `yarn corpus:maxicode` the held-out ones.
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
import { createMaxiCodeDecoder } from "../dist/maxicode/index.mjs";

// The images are shared out over workers already, so each needs one thread to open its own.
sharp.concurrency(1);

const CORPUS = fileURLToPath(new URL(`../.corpus`, import.meta.url));
const IMAGE = /\.(?:png|jpe?g|webp|gif)$/i;

/** The number and the parcel on the labels of the photographs that come without their text. It is this reader that says so, which proves nothing about what it reads, so these are a set of their own that is left out of the total. What they are for is to notice when one of them is no longer read, or read as something else. */
const UNLABELLED = new Map(
  [
    ["01", "1Z40411695", "14/24"],
    ["03", "1Z40411757", "20/24"],
    ["04", "1Z40411757", "20/24"],
    ["05", "1Z40411757", "20/24"]
  ].map(([name, number, parcel]) => [
    name,
    `[)>\u001E01\u001D96100110000\u001D840\u001D001\u001D${number}\u001DUPSN\u001D661907\u001D100\u001D\u001D${parcel}\u001D20\u001DN\u001D\u001DNEW YORK\u001DNY\u001E\u0004`
  ])
);

/** Control characters by the names that zxing-cpp writes them with. */
const CONTROLS = { FS: `\u001C`, GS: `\u001D`, RS: `\u001E`, EOT: `\u0004` };

/** Images of a black-box folder with the text their neighbour file gives. */
const blackBox = (folder) => async () => {
  const root = join(CORPUS, folder);
  const files = await readdir(root);
  const samples = [];
  for (const file of files.filter((name) => IMAGE.test(name))) {
    const stem = basename(file, extname(file));
    const truth = [`${stem}.toml`, `${stem}.txt`].find((name) =>
      files.includes(name)
    );
    const path = join(root, file);
    if (truth === undefined) {
      const known = UNLABELLED.get(stem);
      if (known === undefined) throw new Error(`No text for ${folder}/${file}`);
      samples.push({ path, texts: [known], isOwnLabel: true });
      continue;
    }
    const text = await readFile(join(root, truth), `utf8`);
    if (truth.endsWith(`.txt`)) {
      samples.push({ path, texts: [text] });
      continue;
    }
    const field = (name) => {
      const found = new RegExp(`^${name} = (?<value>".*")\\r?$`, `m`).exec(
        text
      );
      return found === null ? undefined : JSON.parse(found.groups.value);
    };
    const plainText = field(`TextPlain`);
    const escaped = field(`TextEscaped`);
    const hex = field(`TextHex`);
    samples.push({
      path,
      texts: [
        plainText,
        escaped?.replaceAll(/<(?<name>[A-Z]+)>/g, (_, name) => CONTROLS[name])
      ].filter((one) => one !== undefined),
      hex: hex?.replaceAll(` `, ``)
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
        .filter(({ format }) => format === `MAXICODE`)
        .map(({ text }) => text)
    }))
    .filter(({ texts }) => texts.length > 0);
};

/** What the symbols say that an image of parcel labels is annotated with. */
const textsOf = ({ barcodes }) =>
  barcodes
    .filter(({ format }) => format === `MAXICODE`)
    .map(({ text }) => text);

/** Photographs of parcel labels. Each is annotated with the symbol of one parcel, and some show a neighbour's as well. */
const upsLabels = async () => {
  const root = join(CORPUS, `dynamsoft-ups-labels`);
  const { images } = JSON.parse(
    await readFile(join(root, `annotations.json`), `utf8`)
  );
  const others = [...new Set(images.flatMap(textsOf))];
  return images
    .map((image) => ({
      path: join(root, `${image.file}.jpg`),
      texts: textsOf(image),
      others
    }))
    .filter(({ path }) => existsSync(path));
};

const DEVELOPMENT = [
  `zxing/maxicode-1`,
  `zxing-cpp/maxicode-1`,
  `zxing-cpp/maxicode-2`,
  // The same four photographs with more round them. ZXing files them under what it does not read.
  `zxing/unsupported`
].map((folder) => ({ name: folder, load: blackBox(folder) }));

const HELD_OUT = [
  { name: `dynamsoft`, load: dynamsoft },
  { name: `dynamsoft-ups-labels`, load: upsLabels }
];

/** Folders that hold MaxiCode symbols, some of them among others. */
const HOLDS_MAXICODE =
  /^(?:dynamsoft-ups-labels|zxing[\\/]unsupported|(?:zxing|zxing-cpp)[\\/]maxicode-\d|dynamsoft[\\/]images[\\/](?:MAXICODE|MIXED))/;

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

/** Images whose label is what this reader said. */
const OWN_LABELS = `labelled by itself`;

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
      if (!IMAGE.test(file) || HOLDS_MAXICODE.test(file)) continue;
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
        jobs.push({
          set: sample.isOwnLabel ? OWN_LABELS : name,
          ...sample
        });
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
  const counted = results.filter(({ set }) => set !== OWN_LABELS);
  if (sets.length > 1 && counted.length > 0) sets.push([`TOTAL`, counted]);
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
  const unchecked = results.reduce((sum, { separated }) => sum + separated, 0);
  if (unchecked > 0) {
    console.log(
      `${unchecked} read with control characters that no label of the image has, so those are not checked`
    );
  }
  const unopened = results.filter(({ isUnopened }) => isUnopened);
  if (unopened.length > 0) {
    console.log(`${unopened.length} could not be opened`);
  }
  const nameOf = ({ path }) => relative(CORPUS, path).replaceAll(`\\`, `/`);
  let failures = 0;
  for (const result of results) {
    for (const { value, mode, where } of result.wrong) {
      failures++;
      console.log(
        `  wrong ${nameOf(result)} mode ${mode} ${JSON.stringify(value)} at ${where}`
      );
    }
  }
  for (const result of results.filter(({ extra }) => extra > 0)) {
    console.log(`  ${result.extra} more of the same in ${nameOf(result)}`);
  }
  for (const result of results.filter(({ other }) => other > 0)) {
    console.log(
      `  ${result.other} of another label, also in the picture: ${nameOf(result)}`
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
  const decoder = createMaxiCodeDecoder({ timeBudgetMs: own.budget });
  const results = [];
  for (const { set, path, texts, hex, others = [] } of jobs) {
    parentPort.postMessage(`image`);
    const plain = spellingFor(texts);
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
      separated: 0,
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
      const isRight =
        at >= 0 ||
        (hex !== undefined &&
          Buffer.from(symbol.bytes).toString(`hex`).toUpperCase() === hex);
      if (isRight) {
        if (at >= 0) left.splice(at, 1);
        result.read++;
        if (plain(symbol.value) !== symbol.value) result.separated++;
      } else if (known.includes(plain(symbol.value))) {
        result.extra++;
      } else if (others.map(plain).includes(plain(symbol.value))) {
        result.other++;
      } else {
        result.wrong.push({
          value: symbol.value,
          mode: symbol.mode,
          where: symbol.cornerPoints
            .map(({ x, y }) => `${x.toFixed(0)},${y.toFixed(0)}`)
            .join(` `)
        });
      }
      if (!isRight) {
        parentPort.postMessage(
          `${path}: mode ${symbol.mode} ${JSON.stringify(symbol.value)}`
        );
      }
      image = paintOver(image, symbol.cornerPoints);
    }
    result.missed = left;
  }
  parentPort.postMessage(results);
}
