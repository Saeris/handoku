/**
 * Recognition and wrong text on images of postal barcodes, and with `--false-reads` on everything that holds none.
 *
 * An image counts as read when the text that comes back is one of those that it is labelled with. The decoder returns one symbol, so the others in an image that holds several are not asked for. Text that is not on the label counts as wrong, and is always listed.
 *
 * Two sets. `scenes` are Dynamsoft's, made by a program from drawn symbols and photographs of parcels and tables: POSTNET, the Royal Mail code and the Intelligent Mail barcode, and some with other barcodes beside those. `mail` are scans of real American mail from Wikimedia Commons. There is nothing to be had of Australia Post, Japan Post or PLANET. Half of each set, by a hash of its name, was looked at while the decoder was written. The other half was not, and is only scored when asked for, so that it stays that way.
 *
 * All formats are asked for by name, and the Royal Mail code may hold any text, because the scenes have letters in it that no address has.
 *
 * Usage:
 *   node bench/postal.mjs                 the images worked on
 *   node bench/postal.mjs --held-out      the ones held out
 *   node bench/postal.mjs --false-reads   every image in the corpus without a postal barcode
 *   node bench/postal.mjs --set mail      those with this in their path, or of this set
 *   node bench/postal.mjs --defaults      with the formats that are on by default, which is what to ask of `--false-reads`
 *   node bench/postal.mjs --sample 500    only so many images, the same ones every time
 *   node bench/postal.mjs --budget 120    with a time budget, which is otherwise off
 *   node bench/postal.mjs --workers 1     on so many threads, 16 at most. A budget is only a fair one on a machine that is not full.
 *   node bench/postal.mjs --verbose       list what was missed as well
 *
 * Everything in the corpus takes long, so sample it. Each wrong read is printed as it is found, and a run that is stopped has still said something.
 *
 * `yarn corpus:dynamsoft` and `yarn corpus:postal` fetch the images.
 */

import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { availableParallelism, constants, setPriority } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import {
  Worker,
  isMainThread,
  parentPort,
  workerData
} from "node:worker_threads";
import sharp from "sharp";
import { toGray } from "../dist/index.mjs";
import { createPostalDecoder } from "../dist/postal/index.mjs";

// The images are shared out over workers already, so each needs one thread to open its own.
sharp.concurrency(1);

const CORPUS = fileURLToPath(new URL(`../.corpus`, import.meta.url));
const IMAGE = /\.(?:png|jpe?g|webp|gif)$/i;

const FORMATS = [
  `usps_imb`,
  `postnet`,
  `planet`,
  `rm4scc`,
  `australia_post`,
  `japan_post`
];

/** Whether an image was held out, by the last digit of a hash, which was settled before any was opened. */
const isHeldOut = (hash) => Number.parseInt(hash.at(-1), 16) % 2 === 1;
const md5 = (text) => createHash(`md5`).update(text).digest(`hex`);

const SCENES = `dynamsoft`;
const MAIL = `commons-postal`;
/** Dynamsoft's names for what is read here, and those of everything postal. */
const READ = [`POSTNET`, `ROYAL_MAIL`, `USPS_INTELLIGENT_MAIL`];
const POSTAL = [...READ, `KIX`];
/** And that of its images with several kinds of barcode. */
const MIXED = `MIXED_SYMBOLOGIES`;

/** The ZIP code on each piece of mail with a barcode, as it is printed or written there. One has a PLANET barcode as well, whose number is not. The names are hashes already. */
const ZIP_CODES = new Map([
  [`08b3dc787a0e`, [`92683`]],
  [`0e3063ac916f`, [`92683`]],
  [`1551b59c0f3f`, [`92027`]],
  [`1ff57f27153a`, [`92683`]],
  [`20fc7a853f5f`, [`92112`]],
  [`2869143ee60b`, [`92683`]],
  [`290c814d0460`, [`92620`]],
  [`2ddf8e5079d8`, [`92027`]],
  [`2e6a155654b0`, [`92683`]],
  [`3731301774d5`, [`92683`]],
  [`38129c9ed9ee`, [`92027`]],
  [`39dd43f1735c`, [`92027`]],
  [`4a359bea8ed7`, [`92618`]],
  [`4e5f6c8e0491`, [`92027`]],
  [`4ef067f5f67f`, [`92683`]],
  [`57c4dfccc71d`, [`92112`]],
  [`58e6c3391d07`, [`92683`]],
  [`693a00cea347`, [`92683`]],
  [`6da6795ea48f`, [`92683`]],
  [`7e72f8c47652`, [`92027`]],
  [`8e2b600a8b7d`, [`92704`]],
  [`9413ff5a2040`, [`92027`]],
  [`9751571806a4`, [`92683`]],
  [`97df018b76de`, [`43302`]],
  [`9956013c27bd`, [`92683`]],
  [`9e7d216f0006`, [`92683`]],
  [`a27d3bb68d38`, [`92027`]],
  [`a3f428b04598`, [`92027`]],
  [`addb9d579f12`, [`92683`]],
  [`b18bb39b7eb6`, [`92683`]],
  [`b5c341ff3d95`, [`92027`]],
  [`bb3ac51d83cd`, [`92027`]],
  [`c21201637913`, [`92027`]],
  [`c26eafbe07a3`, [`92027`]],
  [`cb05fbef751a`, [`92683`]],
  [`d3b3e9caa7e6`, [`92683`]],
  [`dc36e54f729e`, [`92683`]],
  [`df955b370d13`, [`92027`]],
  [`e07cee6374b6`, [`92027`]],
  [`e3df760bacb6`, [`92683`]],
  [`fb347483d78c`, [`92683`]]
]);

const scenes = async () =>
  (await readFile(join(CORPUS, SCENES, `manifest.jsonl`), `utf8`))
    .trim()
    .split(`\n`)
    .map((line) => JSON.parse(line));

const pathOf = (scene) => join(CORPUS, SCENES, scene.relative_path);

/** The images with symbols in them, and what those say. */
const samplesOf = async (heldOut) => [
  ...(await scenes())
    .filter(
      ({ format_group: group, sample_id: id }) =>
        [...READ, MIXED].includes(group) && isHeldOut(md5(id)) === heldOut
    )
    .map((scene) => ({
      set: `scenes ${scene.format_group.toLowerCase()}`,
      path: pathOf(scene),
      texts: scene.ground_truth
        .filter(({ format }) => READ.includes(format))
        .map(({ text }) => text)
    }))
    .filter(({ texts }) => texts.length > 0),
  ...[...ZIP_CODES]
    .filter(([name]) => isHeldOut(name) === heldOut)
    .map(([name, zips]) => ({
      set: `mail`,
      path: join(CORPUS, MAIL, `${name}.jpg`),
      texts: zips
    }))
];

/** The ZIP code that a symbol on a piece of mail gives, as far as it is written out there. */
const zipOf = ({ format, value }) =>
  (format === `usps_imb` ? value.slice(20) : value).slice(0, 5);

const load = async (path) => {
  const { data, info } = await sharp(path)
    .flatten({ background: `#fff` })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return toGray(new Uint8ClampedArray(data), info.width, info.height);
};

const option = (name) => process.argv.includes(`--${name}`);
const valueOf = (name) => {
  const at = process.argv.indexOf(`--${name}`);
  return at < 0 ? undefined : process.argv[at + 1];
};
const numberFor = (name, otherwise) => Number(valueOf(name) ?? otherwise);
const settings = {
  budget: numberFor(`budget`, 0),
  isByDefault: option(`defaults`),
  isFalseReads: option(`false-reads`)
};

if (isMainThread) {
  // A run takes minutes on every core it is given, and whoever is at the machine comes first.
  setPriority(constants.priority.PRIORITY_LOW);

  let jobs = [];
  if (settings.isFalseReads) {
    const some = new Set(
      (await scenes())
        .filter((scene) =>
          scene.ground_truth.some(({ format }) => POSTAL.includes(format))
        )
        .map(pathOf)
    );
    for (const file of await readdir(CORPUS, { recursive: true })) {
      if (!IMAGE.test(file) || file.startsWith(MAIL)) continue;
      if (some.has(join(CORPUS, file))) continue;
      jobs.push({
        set: file.split(/[\\/]/)[0],
        path: join(CORPUS, file),
        texts: []
      });
    }
  } else {
    jobs = await samplesOf(option(`held-out`));
  }
  const part = valueOf(`set`);
  if (part !== undefined) {
    jobs = jobs.filter(
      ({ path, set }) =>
        set.includes(part) ||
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
    `set                       images   read  wrong  median ms  worst ms`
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
        String(sum(({ isRead }) => Number(isRead))).padStart(6),
        String(sum(({ wrong }) => Number(wrong !== null))).padStart(6),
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
    if (result.wrong === null) continue;
    failures++;
    const { value, format, where } = result.wrong;
    console.log(
      `  wrong ${nameOf(result)} ${format} ${JSON.stringify(value)} at ${where}`
    );
  }
  if (option(`verbose`)) {
    for (const result of results.filter(({ isMissed }) => isMissed)) {
      console.log(
        `  missed ${nameOf(result)} ${JSON.stringify(result.texts).slice(0, 80)}`
      );
    }
  }
  if (jobs.length === 0 || failures > 0) process.exitCode = 1;
} else {
  const { settings: own, jobs } = workerData;
  const decoder = createPostalDecoder({
    timeBudgetMs: own.budget,
    ...(own.isByDefault ? {} : { formats: FORMATS, rm4scc: { anyText: true } })
  });
  const results = [];
  for (const { set, path, texts } of jobs) {
    parentPort.postMessage(`image`);
    const result = {
      set,
      path,
      texts,
      isRead: false,
      isMissed: false,
      hash: path,
      wrong: null,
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
    const started = performance.now();
    const symbol = decoder.decode(image);
    result.ms = performance.now() - started;
    // No number is printed beside the one PLANET barcode, so what it says is neither right nor wrong.
    const isUnknown = path.includes(MAIL) && symbol?.format === `planet`;
    if (symbol === null || isUnknown) {
      result.isMissed = texts.length > 0;
      continue;
    }
    result.isRead = texts.includes(
      path.includes(MAIL) ? zipOf(symbol) : symbol.value
    );
    if (result.isRead) continue;
    const { value, format, cornerPoints } = symbol;
    result.wrong = {
      value,
      format,
      where: cornerPoints
        .map(({ x, y }) => `${x.toFixed(0)},${y.toFixed(0)}`)
        .join(` `)
    };
    parentPort.postMessage(`${path}: ${format} ${JSON.stringify(value)}`);
  }
  parentPort.postMessage(results);
}
