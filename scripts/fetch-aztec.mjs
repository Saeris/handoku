/**
 * Fetch the Aztec sets that are labelled with what each symbol says.
 *
 * - `cobra-cyl-az`: 7,176 pictures of symbols on cylinders, computed from three-dimensional models, with the cylinder turned by 0, 15 or 30 degrees. There are full-range symbols, compact ones, and compact ones cropped out of their surroundings.
 * - `cobra-photo-az`: 201 photographs of compact symbols, taken with telephones off paper that does not lie flat.
 *
 * Both are CC BY-SA 2.5, from "CoBRA-CYL-AZ: Dataset of Aztec codes on Cylindrical Surfaces", https://zenodo.org/records/22656451
 *
 * Both are held out: `bench/aztec.mjs` scores them, and nothing is to be tuned on what they show.
 *
 * Everything downloaded is treated as untrusted data. The archives are pinned by MD5 and read here rather than handed to a tool, and only entries that match a strict name pattern are written.
 *
 * Usage: node scripts/fetch-aztec.mjs
 */

import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { inflateRawSync } from "node:zlib";

const CORPUS = join(import.meta.dirname, `..`, `.corpus`);

const ZENODO = `https://zenodo.org/api/records/22656451/files`;
const ARCHIVES = [
  {
    set: `cobra-cyl-az`,
    url: `${ZENODO}/CoBRA-CYL-AZ.zip/content`,
    md5: `0f743656b352099065502bb9949d7b2e`,
    // An image and the file that labels it go side by side. The names hold the rotation, so they do not collide.
    keep: /^(?:images|markup)\/(?<folder>aztec_code|aztec_compact|cropped_aztec_compact)\/rotation_\d\d\/(?<name>[a-z]+(?:_\d+){3}_[a-z]+\.png(?:\.json)?)$/,
    count: 14_352
  },
  {
    set: `cobra-photo-az`,
    url: `${ZENODO}/Photo-AZ-CC.zip/content`,
    md5: `b4d8d26a168c1e6040756329f3a6aa3f`,
    keep: /^(?:images|markup)\/(?<folder>[1-4])\/(?<name>\d+\.(?:jpg|JPG)(?:\.json)?)$/,
    count: 402
  }
];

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

  let written = 0;
  for (const { path, read } of entriesOf(zip)) {
    const place = keep.exec(path)?.groups;
    if (place === undefined) continue;
    await mkdir(join(CORPUS, set, place.folder), { recursive: true });
    await writeFile(join(CORPUS, set, place.folder, place.name), read());
    written++;
  }
  // The count is part of the pin: a pattern that quietly dropped names would change what is scored.
  if (written !== count) {
    throw new Error(`${set}: kept ${written} files, expected ${count}`);
  }
  await writeFile(marker, `${url}\n`);
  console.log(`  ${written} files into .corpus/${set}`);
}
