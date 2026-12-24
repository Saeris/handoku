/**
 * Run a build of the reader over the sets it was not developed on, and save what it read.
 *
 * Nothing is scored here: the raw readings go to `results/independent/`, and `bench/independent-report.mjs` scores them. Keeping the two apart means a mistake in scoring is fixed without running a reader again.
 *
 * Every build is given the same pixels: flattened onto white, converted to sRGB, and capped at 1600 pixels wide as the other benches do.
 *
 * Fetch the images first with `yarn corpus:independent-qr`, `yarn corpus:dynamsoft` and `yarn corpus:qr-deb-trl`.
 *
 * Usage:
 *   node bench/independent.mjs --label new                       this checkout's `dist/`, no time budget
 *   node bench/independent.mjs --label new --budget 120
 *   node bench/independent.mjs --label old --dist <other>/dist   another build
 *   node bench/independent.mjs --label new --sets jsqr,dynamsoft
 *   node bench/independent.mjs --label new --workers 1           one image at a time, for budgets on a busy machine
 *   node bench/independent.mjs --label smoke --limit 5           a few images of each set, to check the plumbing
 *   node bench/independent.mjs --label tune --sets qr-deb-trl --group "both=tune sharp"   one group alone
 */

import { createHash } from "node:crypto";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { availableParallelism } from "node:os";
import { join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  Worker,
  isMainThread,
  parentPort,
  workerData
} from "node:worker_threads";
import sharp from "sharp";

const ROOT = join(import.meta.dirname, `..`);
const CORPUS = join(ROOT, `.corpus`);
const RESULTS = join(ROOT, `results`, `independent`);
const IMAGE = /\.(?:png|jpe?g)$/i;

const json = async (path) => JSON.parse(await readFile(path, `utf8`));

const images = async (directory) =>
  (await readdir(directory, { recursive: true }))
    .filter((file) => IMAGE.test(file))
    .map((file) => file.replaceAll(`\\`, `/`))
    .toSorted();

const qr = (text) => ({ format: `qr_code`, text });

/**
 * Which half of `qr-deb-trl` a symbol is in: `tune` may be looked at and developed against, and `held-out` may only be scored. It follows from the payload (or the pair, where none is recorded), so every photograph of one symbol is on the same side. Do not change it: that would move images already looked at into the held-out half.
 */
const splitOf = (symbol) =>
  createHash(`sha256`).update(symbol).digest()[0] % 2 === 0
    ? `tune`
    : `held-out`;

/**
 * Each set as a list of entries: `truth` is the symbols known to be in the image, or `null` where the source does not say what it holds, and `excluded` names the rule that keeps an image out of the score.
 */
const SETS = {
  async jsqr(root) {
    const entries = [];
    for (const file of await images(root)) {
      const folder = file.slice(0, file.lastIndexOf(`/`));
      const output = await json(join(root, folder, `output.json`));
      const entry = { file, groups: {}, truth: null };
      if (output !== null) {
        // jsQR leaves the text empty when the bytes are not UTF-8, so there is nothing to compare with.
        if (output.data === `` && output.binaryData.length > 0) {
          entry.excluded = `bytes recorded but no text`;
        }
        entry.truth = [qr(output.data)];
      }
      entries.push(entry);
    }
    return entries;
  },

  async "opencv-qr"(root) {
    const labels = new Map();
    for (const folder of [``, `close`, `curved`, `monitor`, `multiple`]) {
      const config = await json(join(root, folder, `dataset_config.json`));
      for (const list of Object.values(config)) {
        for (const { image_name: name, info } of list) {
          labels.set(folder === `` ? name : `${folder}/${name}`, info);
        }
      }
    }
    return (await images(root)).map((file) => {
      const info = labels.get(file);
      const folder = file.includes(`/`) ? file.split(`/`)[0] : `top level`;
      const entry = {
        file,
        groups: { folder },
        truth: info === undefined ? null : [info].flat().map(qr)
      };
      // OpenCV marks a symbol it has no text for as `SKIP`, so the image's labels are incomplete.
      if ([info].flat().includes(`SKIP`)) entry.excluded = `incomplete labels`;
      return entry;
    });
  },

  async "csqr-d"(root) {
    const manifest = await json(join(root, `data3`, `manifest.json`));
    const folded = new Map(
      manifest.cases.map(({ file, expected }) => [file, expected])
    );
    return (await images(root)).map((file) => {
      const [set] = file.split(`/`);
      const named =
        /_(?<version>v\d+)_(?<level>[LMQH])_(?<size>big|small)_(?<deformation>d\d)/.exec(
          file
        )?.groups;
      const text = set === `data3` ? folded.get(file.split(`/`)[1]) : undefined;
      return {
        file,
        groups: {
          set,
          ...(named && {
            deformation: `${set} ${named.deformation}`,
            symbol: `${set} ${named.version} ${named.level} ${named.size}`
          })
        },
        truth: text === undefined ? null : [qr(text)]
      };
    });
  },

  async "curved-surfaces"(root) {
    const entries = [];
    for (const subset of [`flat`, `random`]) {
      for (const name of await images(join(root, subset, `images`))) {
        const stem = name.slice(0, name.lastIndexOf(`.`));
        const note = await json(
          join(root, subset, `annotations`, `${stem}.json`)
        );
        const source = await json(
          join(root, subset, `bitmaps`, `${note.id_original}.json`)
        );
        entries.push({
          file: `${subset}/images/${name}`,
          groups: { subset, deformation: `${subset} ${note.deformation}` },
          truth: [qr(source.data)]
        });
      }
    }
    return entries;
  },

  async "qr-deb-trl"(root) {
    const metadata = await readFile(join(root, `capture_metadata.csv`), `utf8`);
    const [head, ...rows] = metadata
      .replace(/^\uFEFF/, ``)
      .trim()
      .split(/\r?\n/)
      .map((line) => line.split(`,`));
    return rows.map((cells) => {
      const row = Object.fromEntries(head.map((name, i) => [name, cells[i]]));
      // Both shots of a static pair were taken with the phone at rest.
      const kind =
        row.role === `reference` || row.category === `static`
          ? `sharp`
          : `blurred`;
      const split = splitOf(row.payload || row.pair_id);
      return {
        file: row.relative_path,
        groups: {
          split,
          kind,
          both: `${split} ${kind}`,
          motion:
            kind === `blurred`
              ? `blurred ${row.category}`
              : `sharp ${row.category === `static` ? `static` : `reference`}`,
          phone: `${kind} ${row.phone_model || `unknown phone`}`,
          ...(kind === `blurred` && {
            shutter: `blurred ${row.shutter || `unknown shutter`}`
          })
        },
        truth: row.payload === `` ? null : [qr(row.payload)]
      };
    });
  },

  async dynamsoft(root) {
    const manifest = await readFile(join(root, `manifest.jsonl`), `utf8`);
    return manifest
      .trim()
      .split(`\n`)
      .map((line) => {
        const row = JSON.parse(line);
        return {
          file: row.relative_path,
          groups: {
            directory: row.relative_path.split(`/`).at(-2),
            scenario: row.scenario,
            effects: row.effects
          },
          truth: row.ground_truth.map(({ format, text }) => ({
            format,
            text
          }))
        };
      });
  }
};

/** The single-format decoders, under the names they are reported by. */
const LINEAR = {
  default: {},
  ean_13: { formats: [`ean_13`] },
  ean_8: { formats: [`ean_8`] },
  upc_a: { formats: [`upc_a`] },
  upc_e: { formats: [`upc_e`] },
  code_128: { formats: [`code_128`] },
  itf: { formats: [`itf`] },
  "itf:any-length": {
    formats: [`itf`],
    itf: { lengths: [6, 8, 10, 12, 14, 16, 18, 20], checkDigit: false }
  },
  code_39: { formats: [`code_39`] },
  codabar: { formats: [`codabar`] },
  code_93: { formats: [`code_93`] },
  databar: { formats: [`databar`] }
};

/** What a build from before the other symbologies can be asked for. */
const EAN_ONLY = [`default`, `ean_13`, `ean_8`, `upc_a`, `upc_e`];

const load = async (dist, budget) => {
  const main = await import(pathToFileURL(join(dist, `index.mjs`)));
  const linear = await import(pathToFileURL(join(dist, `linear`, `index.mjs`)));
  const names = linear.composeLinearDecoder ? Object.keys(LINEAR) : EAN_ONLY;
  return {
    toGray: main.toGray,
    qr: main.createQrDecoder({ timeBudgetMs: budget }),
    linear: names.map((name) => [
      name,
      linear.createLinearDecoder({ ...LINEAR[name], timeBudgetMs: budget })
    ])
  };
};

const decodeEntry = async (reader, set, entry) => {
  const path = entry.path ?? join(CORPUS, set, entry.file);
  const { data, info } = await sharp(path, {
    limitInputPixels: 1e8
  })
    .flatten({ background: `#fff` })
    .resize(1600, null, { withoutEnlargement: true })
    .toColourspace(`srgb`)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  if (info.channels !== 4) throw new Error(`${path} is not RGBA`);
  const image = reader.toGray(
    new Uint8ClampedArray(data),
    info.width,
    info.height
  );

  // Only the synthetic set mixes symbologies, so only it is read by the linear decoders too.
  const decoders = [
    [`qr`, reader.qr],
    ...(set === `dynamsoft` ? reader.linear : [])
  ];
  const reads = {};
  const ms = {};
  for (const [name, decoder] of decoders) {
    const started = performance.now();
    try {
      const symbol = decoder.decode(image);
      reads[name] = symbol && { format: symbol.format, value: symbol.value };
    } catch (error) {
      reads[name] = { error: String(error) };
    }
    ms[name] = Math.round(performance.now() - started);
  }
  return { ...entry, reads, ms };
};

/**
 * Decode some images with no budget before measuring against one. A budget is spent in real time, and a worker that has compiled nothing yet spends most of it compiling: on the small sets, where each worker sees a dozen images, that alone lost a third of the reads at 120 ms.
 */
const warmUp = async (reader, set) => {
  const root = join(CORPUS, `opencv-qr`);
  const files = (await readdir(root)).filter((file) => IMAGE.test(file));
  for (const file of files) {
    await decodeEntry(reader, set, { path: join(root, file) });
  }
};

if (isMainThread) {
  const args = process.argv.slice(2);
  const option = (name, fallback) => {
    const index = args.indexOf(`--${name}`);
    return index === -1 ? fallback : args[index + 1];
  };
  const label = option(`label`);
  if (label === undefined) throw new Error(`--label is required`);
  const dist = resolve(option(`dist`, join(ROOT, `dist`)));
  const budget = Number(option(`budget`, `0`));
  const limit = Number(option(`limit`, `0`));
  const group = option(`group`)?.split(`=`);
  const workers = Number(
    option(`workers`, String(Math.min(availableParallelism(), 16)))
  );
  const sets = option(`sets`, Object.keys(SETS).join(`,`)).split(`,`);
  await mkdir(RESULTS, { recursive: true });

  for (const set of sets) {
    const root = join(CORPUS, set);
    if (!existsSync(root)) {
      console.error(`${set}: not fetched, skipped`);
      process.exitCode = 1;
      continue;
    }
    let entries = await SETS[set](root);
    if (group !== undefined) {
      const [name, value] = group;
      entries = entries.filter(({ groups }) => groups[name] === value);
    }
    if (limit > 0) {
      const step = Math.max(1, Math.floor(entries.length / limit));
      entries = entries.filter((_, index) => index % step === 0);
    }

    const started = Date.now();
    const results = [];
    const queue = entries.map((entry, index) => ({ entry, index }));
    const count = Math.min(workers, entries.length);
    // Handed out one at a time, so a slow image holds up one worker and no more.
    const run = async () => {
      const worker = new Worker(import.meta.filename, {
        workerData: { dist, budget, set }
      });
      for (let job = queue.pop(); job; job = queue.pop()) {
        worker.postMessage(job);
        // Rejects if the worker fails, which stops the run.
        const [{ index, result }] = await once(worker, `message`);
        results[index] = result;
      }
      await worker.terminate();
    };
    await Promise.all(Array.from({ length: count }, run));

    const path = join(RESULTS, `${set}.${label}.${budget}.json`);
    await writeFile(
      path,
      JSON.stringify({ set, label, budget, workers: count, results })
    );
    console.log(
      `${set}: ${results.length} images, ${((Date.now() - started) / 1000).toFixed(1)}s -> ${relative(ROOT, path)}`
    );
  }
} else {
  const { dist, budget, set } = workerData;
  const prepare = async () => {
    const reader = await load(dist, budget);
    if (budget > 0) await warmUp(await load(dist, 0), set);
    return reader;
  };
  const reader = prepare();
  parentPort.on(`message`, async ({ entry, index }) => {
    parentPort.postMessage({
      index,
      result: await decodeEntry(await reader, set, entry)
    });
  });
}
