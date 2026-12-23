/**
 * QR symbols read where there are none.
 *
 * Runs the QR decoder over photographs of other barcodes. Print, stripes and Aztec or Data Matrix symbols are the likeliest things to be taken for a QR symbol, so any text at all here is a misread. With no time budget every image gets the decoder's whole effort, which is also the most chances to go wrong.
 *
 * Uses whichever of the barcode corpora have been fetched. See `scripts/`.
 *
 * Usage:
 *   node bench/false-reads.mjs
 */

// Sequential on purpose: parallelism here is across WORKERS, and doing more at once inside one worker would just contend for the same core.
import { existsSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { availableParallelism } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import {
  Worker,
  isMainThread,
  parentPort,
  workerData
} from "node:worker_threads";
import sharp from "sharp";
import { createQrDecoder, toGray } from "../dist/index.mjs";

const ROOT = fileURLToPath(new URL("../.corpus", import.meta.url));
const SETS = ["BarcodeDatasets", "zxing", "zxing-cpp"];
/** Images in these sets that do hold a QR symbol. */
const HOLDS_QR = /^(?:multi|qrcode|qr|microqr|rmqr)-/i;

if (isMainThread) {
  const files = [];
  for (const set of SETS) {
    const folder = join(ROOT, set);
    if (!existsSync(folder)) continue;
    for (const file of await readdir(folder, { recursive: true })) {
      const path = join(folder, file);
      if (/\.(?:jpg|jpeg|png)$/i.test(file) && !HOLDS_QR.test(file)) {
        files.push(path);
      }
    }
  }

  const count = Math.min(availableParallelism(), 16, files.length);
  const results = await Promise.all(
    Array.from(
      { length: count },
      (_, shard) =>
        new Promise((resolve, reject) => {
          const worker = new Worker(import.meta.filename, {
            workerData: files.filter((_file, i) => i % count === shard)
          });
          worker.on("message", resolve);
          worker.on("error", reject);
        })
    )
  );

  const reads = results.flatMap(({ found }) => found);
  const skipped = results.reduce((sum, result) => sum + result.skipped, 0);
  console.log(
    `${files.length - skipped} photographs without a QR symbol: ${reads.length} read as one`
  );
  if (skipped > 0) console.log(`${skipped} could not be opened`);
  for (const { path, value } of reads) {
    console.log(`  ${relative(ROOT, path)} ${JSON.stringify(value)}`);
  }
  if (files.length === skipped || reads.length > 0) process.exitCode = 1;
} else {
  const decoder = createQrDecoder({ timeBudgetMs: 0 });
  const found = [];
  let skipped = 0;
  for (const path of workerData) {
    let image;
    try {
      const { data, info } = await sharp(path)
        .resize(1600, null, { withoutEnlargement: true })
        .flatten({ background: "#fff" })
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      image = toGray(new Uint8ClampedArray(data), info.width, info.height);
    } catch {
      skipped++;
      continue;
    }
    const result = decoder.decode(image);
    if (result !== null) found.push({ path, value: result.value });
  }
  parentPort.postMessage({ found, skipped });
}
