/**
 * Payload correctness against ZXing's black-box QR sets.
 *
 * The number that matters is WRONG: a symbol that decoded to something other than its expected text. That is a payload bug and has to be zero. A symbol that did not decode at all is a recognition result, listed separately because it is fixed in a different part of the decoder.
 *
 * Fetch the images first with `node scripts/fetch-zxing-qr.mjs`, and build with `vp pack`.
 *
 * Usage:
 *   node bench/zxing-qr.mjs            summary, and the files that failed
 *   node bench/zxing-qr.mjs --verbose  also prints expected and actual text for wrong results
 */

import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { createQrDecoder, toGray } from "../dist/index.mjs";

const ROOT = fileURLToPath(new URL("../.corpus/zxing-qr", import.meta.url));
const verbose = process.argv.includes("--verbose");
const decoder = createQrDecoder({ timeBudgetMs: 0 });

/** Expected files that disagree with their own image. Listed rather than skipped, and matched against the whole decoded text so that any other result still counts as wrong. */
const CORRECTIONS = {
  // The symbol's byte count is 72 and its data ends "photography"; the .txt has 71 characters, "photograph". ZXing tolerates the failure in its own test thresholds.
  "qrcode-2/13.png":
    "The 2005 USGS aerial photography of the Washington Monument is censored."
};

const decodeFile = async (path) => {
  // Flattened onto white because a transparent background reads as black.
  const { data, info } = await sharp(path)
    .flatten({ background: "#fff" })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  return decoder.decode(
    toGray(new Uint8ClampedArray(data), info.width, info.height)
  );
};

const sets = (await readdir(ROOT)).toSorted();
const wrong = [];
const missed = [];
let totalImages = 0;
let totalCorrect = 0;

console.log("set        images  correct  wrong  not decoded");
for (const set of sets) {
  const images = (await readdir(join(ROOT, set)))
    .filter((file) => /\.(?:png|jpg)$/.test(file))
    .toSorted((a, b) => Number.parseInt(a, 10) - Number.parseInt(b, 10));
  const tally = { correct: 0, wrong: 0, missed: 0 };

  for (const image of images) {
    const stem = image.slice(0, image.lastIndexOf("."));
    const expected =
      CORRECTIONS[`${set}/${image}`] ??
      (await readFile(join(ROOT, set, `${stem}.txt`), "utf8"));
    const result = await decodeFile(join(ROOT, set, image));

    if (result === null) {
      tally.missed++;
      missed.push(`${set}/${image}`);
    } else if (result.value === expected) {
      tally.correct++;
    } else {
      tally.wrong++;
      wrong.push({ file: `${set}/${image}`, expected, actual: result.value });
    }
  }

  totalImages += images.length;
  totalCorrect += tally.correct;
  console.log(
    `${set.padEnd(10)} ${String(images.length).padStart(6)}  ${String(tally.correct).padStart(7)}  ${String(tally.wrong).padStart(5)}  ${String(tally.missed).padStart(11)}`
  );
}

console.log(
  `${"TOTAL".padEnd(10)} ${String(totalImages).padStart(6)}  ${String(totalCorrect).padStart(7)}  ${String(wrong.length).padStart(5)}  ${String(missed.length).padStart(11)}`
);

console.log(
  `\nExpected text corrected for ${Object.keys(CORRECTIONS).join(", ")} (see the source).`
);
if (wrong.length > 0) {
  console.log("\nWrong text:");
  for (const { file, expected, actual } of wrong) {
    console.log(`  ${file}`);
    if (verbose) {
      console.log(`    expected ${JSON.stringify(expected)}`);
      console.log(`    actual   ${JSON.stringify(actual)}`);
    }
  }
}
if (missed.length > 0) console.log(`\nNot decoded: ${missed.join(" ")}`);

// Only a wrong result fails the run; recognition is measured, not asserted.
if (totalImages === 0 || wrong.length > 0) process.exitCode = 1;
