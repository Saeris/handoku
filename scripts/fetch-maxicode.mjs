/**
 * Fetch Dynamsoft's photographs of parcel labels: 52 of them, each with a MaxiCode symbol and two Code 128, with what all three say.
 *
 * The labels are made up, printed, and photographed from different sides and in different light. Six images that the annotations name are not in the repository, and one that is there is not annotated. Those are left out.
 *
 * Downloaded on demand into `.corpus/dynamsoft-ups-labels`, never committed (about 290 MB). The annotations are checked against a pinned hash, and the images against one of all of theirs.
 *
 * They are held out: `bench/maxicode.mjs` scores them, and nothing is to be tuned on what they show.
 *
 * Attribution: UPS Synthetic Shipping Label Dataset, Dynamsoft, 2025, CC BY 4.0. https://github.com/Dynamsoft/datasets-from-dynamsoft
 *
 * Usage: node scripts/fetch-maxicode.mjs
 */

import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const COMMIT = `20116d3295d4f8a13b50c5271222a8c24c718d41`;
const SOURCE = `https://raw.githubusercontent.com/Dynamsoft/datasets-from-dynamsoft/${COMMIT}/UPS-Synthetic-Labels`;
const ANNOTATIONS_SHA256 = `35834b612c861ea41a0b1901782312236f8a7601c1f1f53bfe9c044b58f04e06`;
/** Of a line for each image, in the order of their names, with the name and the hash of its own. */
const IMAGES_SHA256 = `dd74b81ef0e62fcb166fd6b8b2c8ca1ef466e9ed8ca1dc753fefe5ae9ed8fa1f`;
const MISSING = new Set(
  [8757, 9565, 9570, 9577, 9579, 9582].map((number) => `IMG_${number}`)
);
const TARGET = join(
  import.meta.dirname,
  `..`,
  `.corpus`,
  `dynamsoft-ups-labels`
);
const SAFE_NAME = /^IMG_\d{4}$/;
const CONCURRENCY = 4;

const sha256 = (body) => createHash(`sha256`).update(body).digest(`hex`);

const download = async (path) => {
  const response = await fetch(`${SOURCE}/${path}`, {
    headers: { "user-agent": `barcode-corpus-fetch` }
  });
  if (!response.ok) {
    throw new Error(`${response.status} ${response.statusText} for ${path}`);
  }
  return Buffer.from(await response.arrayBuffer());
};

const annotations = await download(`annotation/annotations_min.json`);
if (sha256(annotations) !== ANNOTATIONS_SHA256) {
  throw new Error(`The annotations do not match their pinned hash`);
}
await mkdir(TARGET, { recursive: true });
await writeFile(join(TARGET, `annotations.json`), annotations);

const names = JSON.parse(annotations.toString(`utf8`))
  .images.map(({ file }) => file)
  .filter((name) => !MISSING.has(name))
  .toSorted();
const hashes = new Map();
const queue = [...names];
await Promise.all(
  Array.from({ length: CONCURRENCY }, async () => {
    for (let name = queue.pop(); name; name = queue.pop()) {
      if (!SAFE_NAME.test(name)) throw new Error(`Unexpected name ${name}`);
      const target = join(TARGET, `${name}.jpg`);
      const present = await readFile(target).catch(() => null);
      const body = present ?? (await download(`images/${name}.JPG`));
      if (present === null) await writeFile(target, body);
      hashes.set(name, sha256(body));
    }
  })
);
const all = sha256(
  names.map((name) => `${name} ${hashes.get(name)}\n`).join(``)
);
if (all !== IMAGES_SHA256) {
  throw new Error(
    `The images have the hash ${all}, expected ${IMAGES_SHA256}. Delete .corpus/dynamsoft-ups-labels and try again.`
  );
}
console.log(`${names.length} images in .corpus/dynamsoft-ups-labels`);
