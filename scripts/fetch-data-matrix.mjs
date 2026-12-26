/**
 * Fetch the Data Matrix sets that are labelled with what each symbol says.
 *
 * - `karrach`: 58 images with 111 symbols, a third of them laser-marked on metal. CC BY 4.0. Attribution: J. Karrach and E. Pivarčiová, "Comparative Study of Data Matrix Codes Localization and Recognition Methods", Journal of Imaging 7(9):163, 2021. https://www.mdpi.com/2313-433X/7/9/163
 * - `se-dmtx-syn-1000`: 1,000 photographs with the symbol in each replaced by a synthetic one. CC BY-SA 2.5. Attribution: E. Limonova, P. Zlobin and P. Bezmaternykh, "Generation of semi-synthetic natural-looking 2D barcodes for localization problems", SPIE 13540, 2025. https://zenodo.org/records/18772915
 * - `dynamsoft-skewed`: 42 photographs of sheets and trays holding 1,313 symbols. CC BY 4.0, Copyright 2026 Dynamsoft Corporation. https://github.com/Dynamsoft/datasets-from-dynamsoft
 *
 * Only the first is for working on. The other two are held out: `bench/datamatrix.mjs` scores them, and nothing is to be tuned on what they show.
 *
 * Everything downloaded is treated as untrusted data. Archives are pinned by MD5, and the photographs by commit. The archives are read here rather than handed to a tool, and only entries that match a strict name pattern are written.
 *
 * Usage: node scripts/fetch-data-matrix.mjs
 */

import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { inflateRawSync } from "node:zlib";

const CORPUS = join(import.meta.dirname, `..`, `.corpus`);

const ZENODO = `https://zenodo.org/api/records/18772915/files`;
const ARCHIVES = [
  {
    set: `karrach`,
    url: `https://www.mdpi.com/2313-433X/7/9/163/s1`,
    md5: `cff8228184e30d87b0a2e3149d38d629`,
    keep: /^(?<name>DMX\w+\.jpg|annotations\.txt|readme\.txt)$/,
    count: 60
  },
  {
    set: `se-dmtx-syn-1000`,
    url: `${ZENODO}/images.zip/content`,
    md5: `9d0c9f5d85f0e2647a0524ad452ff901`,
    keep: /^images\/(?<name>synth_\d+\.png)$/,
    count: 1000
  },
  {
    set: `se-dmtx-syn-1000`,
    url: `${ZENODO}/markup.zip/content`,
    md5: `397820591d864fb0923ce4fcbe8b63b2`,
    keep: /^markup\/(?<name>synth_\d+\.png\.json)$/,
    count: 1000
  }
];

const SKEWED = `https://raw.githubusercontent.com/Dynamsoft/datasets-from-dynamsoft/20116d3295d4f8a13b50c5271222a8c24c718d41/skewed-datamatrix`;
const PHOTOGRAPH = /^IMG\d+\.jpg$/;

const download = async (url) => {
  const response = await fetch(url, {
    headers: { "user-agent": `Mozilla/5.0 (compatible; barcode-corpus-fetch)` }
  });
  if (!response.ok) {
    throw new Error(`${response.status} ${response.statusText} for ${url}`);
  }
  return Buffer.from(await response.arrayBuffer());
};

/** The files in a zip, by its central directory. Plain zip only: these archives are far below the sizes that need zip64. */
function* entriesOf(zip) {
  let end = zip.length - 22;
  while (end >= 0 && zip.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error(`Not a zip archive`);

  let at = zip.readUInt32LE(end + 16);
  for (let i = zip.readUInt16LE(end + 10); i > 0; i--) {
    const nameLength = zip.readUInt16LE(at + 28);
    const packed = zip.readUInt32LE(at + 20);
    const method = zip.readUInt16LE(at + 10);
    const header = zip.readUInt32LE(at + 42);
    yield {
      path: zip.toString(`utf8`, at + 46, at + 46 + nameLength),
      read: () => {
        const start =
          header +
          30 +
          zip.readUInt16LE(header + 26) +
          zip.readUInt16LE(header + 28);
        const body = zip.subarray(start, start + packed);
        if (method === 0) return body;
        if (method === 8) return inflateRawSync(body);
        throw new Error(`Unexpected compression method ${method}`);
      }
    };
    at +=
      46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
}

for (const { set, url, md5, keep, count } of ARCHIVES) {
  const marker = join(CORPUS, set, `${md5}.done`);
  if (existsSync(marker)) {
    console.log(`${set}: already present`);
    continue;
  }
  console.log(`${set}: fetching`);
  const zip = await download(url);
  const actual = createHash(`md5`).update(zip).digest(`hex`);
  if (actual !== md5) {
    throw new Error(`${url} has MD5 ${actual}, expected ${md5}`);
  }

  await mkdir(join(CORPUS, set), { recursive: true });
  let written = 0;
  for (const { path, read } of entriesOf(zip)) {
    const name = keep.exec(path)?.groups.name;
    if (name === undefined) continue;
    await writeFile(join(CORPUS, set, name), read());
    written++;
  }
  // The count is part of the pin: a pattern that quietly dropped names would change what is scored.
  if (written !== count) {
    throw new Error(`${set}: kept ${written} files, expected ${count}`);
  }
  await writeFile(marker, `${url}\n`);
  console.log(`  ${written} files into .corpus/${set}`);
}

const into = join(CORPUS, `dynamsoft-skewed`);
await mkdir(into, { recursive: true });
const annotations = await download(`${SKEWED}/annotations.json`);
await writeFile(join(into, `annotations.json`), annotations);
let fetched = 0;
for (const { file } of JSON.parse(annotations.toString(`utf8`)).images) {
  if (!PHOTOGRAPH.test(file)) throw new Error(`Unexpected name ${file}`);
  const target = join(into, file);
  if (existsSync(target)) continue;
  await writeFile(target, await download(`${SKEWED}/${file}`));
  fetched++;
}
console.log(`dynamsoft-skewed: ${fetched} fetched`);
