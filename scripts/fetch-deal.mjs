/**
 * Fetch the DEAL (KAIST) EAN photographs from Zenodo.
 *
 * Real photographs of products, each named by the value it should read as. Only two parts are kept: the 2,000 EAN-13 images of the published test split and the 90 EAN-8 images. The training and validation images are never written to disk, so nothing here can be tuned on by accident. Archives are pinned by record and MD5.
 *
 * CC BY 4.0. Attribution: T. Do and D. Kim, "Quick Browser: A Unified Model to Detect and Read Simple Object in Real-time", IJCNN 2021; and "Smart Inference for Multidigit Convolutional Neural Network based Barcode Decoding", ICPR 2020. The record says that up to 25 of its labels are wrong.
 *
 *   https://zenodo.org/records/13586402
 *
 * Everything downloaded is treated as untrusted data. The archive is read here rather than handed to a tool, and only entries that match a strict name pattern are written, under names built from the parts that matched.
 */

import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync } from "node:fs";
import { mkdir, open, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { inflateRawSync } from "node:zlib";

const INTO = join(import.meta.dirname, `..`, `.corpus`, `deal`);

const ARCHIVES = [
  {
    file: `barcode_bb.zip`,
    md5: `673818b701aa817df95265f01cc7c7e0`,
    keep: /^barcode_bb\/(?<folder>single_test)\/(?<name>\d{13}[\w() -]*\.jpg)$/i,
    count: 2000
  },
  {
    file: `e8_bb.zip`,
    md5: `8bec64c3d0cf3684755c4f3e96f7d6a9`,
    keep: /^e8_bb\/(?<folder>e8)\/(?<name>\d{8}[\w() -]*\.jpg)$/i,
    count: 90
  }
];

/** The entries of a zip, from its central directory. Plain zip only: these archives are far below the sizes that need zip64. */
const listEntries = async (handle, size) => {
  const tail = Buffer.alloc(Math.min(size, 65_557));
  await handle.read(tail, 0, tail.length, size - tail.length);
  let end = tail.length - 22;
  while (end >= 0 && tail.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error(`Not a zip archive`);

  const directory = Buffer.alloc(tail.readUInt32LE(end + 12));
  await handle.read(
    directory,
    0,
    directory.length,
    tail.readUInt32LE(end + 16)
  );

  const entries = [];
  let at = 0;
  for (let i = tail.readUInt16LE(end + 10); i > 0; i--) {
    const nameLength = directory.readUInt16LE(at + 28);
    entries.push({
      path: directory.toString(`utf8`, at + 46, at + 46 + nameLength),
      method: directory.readUInt16LE(at + 10),
      packed: directory.readUInt32LE(at + 20),
      offset: directory.readUInt32LE(at + 42)
    });
    at +=
      46 +
      nameLength +
      directory.readUInt16LE(at + 30) +
      directory.readUInt16LE(at + 32);
  }
  return entries;
};

const readEntry = async (handle, { method, packed, offset }) => {
  const header = Buffer.alloc(30);
  await handle.read(header, 0, 30, offset);
  const start = offset + 30 + header.readUInt16LE(26) + header.readUInt16LE(28);
  const body = Buffer.alloc(packed);
  await handle.read(body, 0, packed, start);
  if (method === 0) return body;
  if (method === 8) return inflateRawSync(body);
  throw new Error(`Unexpected compression method ${method}`);
};

await mkdir(INTO, { recursive: true });

for (const { file, md5, keep, count } of ARCHIVES) {
  const marker = join(INTO, `${file}.done`);
  if (existsSync(marker)) {
    console.log(`${file}: already present`);
    continue;
  }

  const archive = join(INTO, file);
  console.log(`Fetching ${file}...`);
  const response = await fetch(
    `https://zenodo.org/api/records/13586402/files/${file}/content`,
    { headers: { "user-agent": `barcode-corpus-fetch` } }
  );
  if (!response.ok || response.body === null) {
    throw new Error(`${response.status} ${response.statusText} for ${file}`);
  }
  await pipeline(response.body, createWriteStream(archive));

  const hash = createHash(`md5`);
  await pipeline(createReadStream(archive), hash);
  const actual = hash.digest(`hex`);
  if (actual !== md5) {
    throw new Error(`${file} has MD5 ${actual}, expected ${md5}`);
  }

  const handle = await open(archive);
  let written = 0;
  try {
    const { size } = await handle.stat();
    for (const entry of await listEntries(handle, size)) {
      const match = keep.exec(entry.path);
      if (match === null) continue;
      const { folder, name } = match.groups;
      await mkdir(join(INTO, folder), { recursive: true });
      await writeFile(join(INTO, folder, name), await readEntry(handle, entry));
      written++;
    }
  } finally {
    await handle.close();
  }
  await rm(archive);
  // The count is part of the pin: a pattern that quietly dropped names would change what is scored.
  if (written !== count) {
    throw new Error(`${file}: kept ${written} images, expected ${count}`);
  }
  await writeFile(marker, `${md5}\n`);
  console.log(`  ${written} images into .corpus/deal`);
}
