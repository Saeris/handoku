/**
 * The linear reader on photographs it was not developed on: the DEAL (KAIST) EAN set.
 *
 * 2,000 photographs of EAN-13 and 90 of EAN-8, each named by the value it should read as. It is the project's independent check, and stays one only while nobody tunes on it. So: score it when a piece of work is finished, not during it, and do not look at what it misses. A wrong value is worth looking at, being a bug.
 *
 * Fetch the images first with `yarn corpus:deal`, and build.
 *
 * Usage:
 *   node bench/deal.mjs                 the default decoder
 *   node bench/deal.mjs --agreement 4   with other sweep settings
 */

import { readdir } from "node:fs/promises";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import {
  Worker,
  isMainThread,
  parentPort,
  workerData
} from "node:worker_threads";
import sharp from "sharp";
import { toGray } from "../dist/index.mjs";
import { createLinearDecoder } from "../dist/linear/index.mjs";

const ROOT = join(import.meta.dirname, `..`, `.corpus`, `deal`);

/** Each folder, and how many digits its file names open with. */
const SETS = { single_test: 13, e8: 8 };

/**
 * File names that disagree with their own photograph, and what the bars say. The record warns that up to 25 of its labels are wrong. Listed rather than skipped, so that any other result still counts as wrong.
 */
const CORRECTIONS = new Map([
  // A sticker on a book, printed 8 801237 813959.
  [`3848231873959`, `8801237813959`],
  // A crisp packet, printed 5 000328 462622.
  [`4002378462622`, `5000328462622`],
  // A bottle of ginger drink, printed 7 610849 045549.
  [`7300849045549`, `7610849045549`],
  // A bottle of wine, printed 7 611422 264012.
  [`5612322264012`, `7611422264012`]
]);

/** A UPC-A is reported as twelve digits and labelled with thirteen. */
const thirteen = (text) => text.padStart(13, `0`);

if (isMainThread) {
  const args = process.argv.slice(2);
  const index = args.indexOf(`--agreement`);
  const agreement = index === -1 ? undefined : Number(args[index + 1]);

  const entries = [];
  for (const [set, length] of Object.entries(SETS)) {
    for (const file of await readdir(join(ROOT, set))) {
      const label = file.slice(0, length);
      entries.push({ set, file, expected: CORRECTIONS.get(label) ?? label });
    }
  }

  const count = Math.min(availableParallelism(), 16);
  const results = (
    await Promise.all(
      Array.from(
        { length: count },
        (_, shard) =>
          new Promise((resolve, reject) => {
            const worker = new Worker(import.meta.filename, {
              workerData: {
                files: entries.filter((__, i) => i % count === shard),
                agreement
              }
            });
            worker.on(`message`, resolve);
            worker.on(`error`, reject);
          })
      )
    )
  ).flat();

  const wrong = [];
  console.log(`set          images  correct  wrong  not decoded`);
  for (const set of Object.keys(SETS)) {
    const tally = { images: 0, correct: 0, wrong: 0, missed: 0 };
    for (const { entry, value } of results) {
      if (entry.set !== set) continue;
      tally.images++;
      if (value === null) tally.missed++;
      else if (thirteen(value) === thirteen(entry.expected)) tally.correct++;
      else {
        tally.wrong++;
        wrong.push(`${set}/${entry.file}: ${value}`);
      }
    }
    console.log(
      `${set.padEnd(11)} ${String(tally.images).padStart(7)} ${String(tally.correct).padStart(8)} ${String(tally.wrong).padStart(6)} ${String(tally.missed).padStart(12)}`
    );
  }
  console.log(
    `\nLabels corrected: ${[...CORRECTIONS.keys()].join(`, `)} (see the source).`
  );
  for (const line of wrong) console.log(`WRONG ${line}`);
} else {
  const { files, agreement } = workerData;
  const decoder = createLinearDecoder({ timeBudgetMs: 0, agreement });
  const results = [];
  for (const entry of files) {
    const { data, info } = await sharp(join(ROOT, entry.set, entry.file), {
      limitInputPixels: 1e8
    })
      .flatten({ background: `#fff` })
      .resize(1600, null, { withoutEnlargement: true })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const symbol = decoder.decode(
      toGray(new Uint8ClampedArray(data), info.width, info.height)
    );
    results.push({ entry, value: symbol?.value ?? null });
  }
  parentPort.postMessage(results);
}
