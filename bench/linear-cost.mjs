/**
 * What the linear decoder costs a camera loop, and whether it keeps to its budget.
 *
 * `video.mjs` and `noise.mjs` time the QR decoder on the same two kinds of frame: a scene with a symbol in it, and pure sensor grain, which is the worst case because it is all short runs. This is their counterpart for `@saeris/handoku/linear`. A linear decoder in a scanner mostly looks at frames that hold nothing it can read, so the QR photographs are the ordinary case here, not a mistake.
 *
 * Reported per frame rather than as one total: the frame that stalls a preview is the slowest one, and a mean hides it.
 *
 * Usage:
 *   node bench/linear-cost.mjs                     default formats
 *   node bench/linear-cost.mjs --formats all       every symbology at once
 *   node bench/linear-cost.mjs --dist <path>       another build, to compare
 */
// oxlint-disable no-bitwise -- a linear congruential generator IS bitwise arithmetic.
import { readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import sharp from "sharp";

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index === -1 ? fallback : args[index + 1];
};

const dist = resolve(
  option(`dist`, fileURLToPath(new URL(`../dist`, import.meta.url)))
);
const { toGray } = await import(pathToFileURL(join(dist, `index.mjs`)).href);
const { createLinearDecoder } = await import(
  pathToFileURL(join(dist, `linear/index.mjs`)).href
);

const ALL = `ean_13,ean_8,upc_a,upc_e,code_128,itf,code_39,codabar,code_93,databar,databar_expanded,databar_limited,code_11,msi,telepen,code_32,pzn,dx_film_edge`;
const asked = option(`formats`, ``);
const formats =
  asked === `` ? undefined : (asked === `all` ? ALL : asked).split(`,`);

const CORPUS = fileURLToPath(new URL(`../.corpus`, import.meta.url));

const load = async (path) => {
  const { data, info } = await sharp(path)
    .resize(1280, null, { withoutEnlargement: true })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return toGray(new Uint8ClampedArray(data), info.width, info.height);
};

const loadFrom = async (folder, count) => {
  const files = (await readdir(join(CORPUS, folder)))
    .filter((file) => /\.(?:jpg|png)$/i.test(file))
    .toSorted()
    .slice(0, count);
  return Promise.all(files.map((file) => load(join(CORPUS, folder, file))));
};

const noise = (width, height, seed) => {
  const data = new Uint8ClampedArray(width * height);
  // Deterministic, so runs are comparable.
  let state = seed;
  for (let i = 0; i < data.length; i++) {
    state = (state * 1_103_515_245 + 12_345) & 0x7fffffff;
    data[i] = (state >> 16) & 0xff;
  }
  return { data, width, height };
};

const scenes = {
  "no barcode": (
    await Promise.all(
      [`monitor`, `damaged`, `close`, `nominal`].map((name) =>
        loadFrom(`qrcodes/detection/${name}`, 5)
      )
    )
  ).flat(),
  barcode: await loadFrom(`BarcodeDatasets/Dataset1`, 10),
  "blurred barcode": await loadFrom(`BarcodeDatasets/Dataset2`, 10),
  noise: [noise(1280, 720, 1), noise(1280, 720, 7), noise(960, 540, 13)],
  "noise, 12MP": [noise(4000, 3000, 3)]
};

console.log(`scene             budget   frames  read   median      max`);
for (const budget of [0, 120, 30]) {
  const decoder = createLinearDecoder({
    formats,
    msi: { lengths: [6, 8, 12] },
    timeBudgetMs: budget
  });
  for (const [name, frames] of Object.entries(scenes)) {
    // Once unmeasured, so the numbers are of compiled code.
    decoder.decode(frames[0]);
    const times = [];
    let read = 0;
    for (let round = 0; round < 3; round++) {
      for (const frame of frames) {
        const started = performance.now();
        if (decoder.decode(frame) !== null) read++;
        times.push(performance.now() - started);
      }
    }
    times.sort((a, b) => a - b);
    console.log(
      `${name.padEnd(17)} ${(budget ? `${budget}ms` : `none`).padStart(6)} ${String(times.length).padStart(8)} ${String(read).padStart(5)} ${times[times.length >> 1].toFixed(1).padStart(6)}ms ${times.at(-1).toFixed(1).padStart(6)}ms`
    );
  }
}
