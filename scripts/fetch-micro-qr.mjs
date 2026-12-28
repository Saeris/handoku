/**
 * Fetch the Micro QR sets.
 *
 * - `micro-qr/zxing-cpp`: the 17 test images that zxing-cpp keeps for Micro QR, each beside a file with what it should read as. Apache-2.0, https://github.com/zxing-cpp/zxing-cpp. In a folder of its own and not with the rest of that project's images, which `fetch-blackbox.mjs` pins to an older commit that had none of these.
 * - `micro-qr/boofcv`: 8 photographs by the author of BoofCV, labelled with where each symbol is and not with what it says. CC BY 4.0, https://boofcv.org
 *
 * The second is held out: `bench/microqr.mjs` scores it, and nothing is to be tuned on what it shows. So are the Micro QR images of Dynamsoft's set, which `fetch-dynamsoft.mjs` fetches.
 *
 * Everything downloaded is treated as untrusted data. The first set is pinned to a commit and the second by MD5, archives are read here rather than handed to a tool, and only entries that match a strict name pattern are written.
 *
 * Usage: node scripts/fetch-micro-qr.mjs
 */

import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { inflateRawSync } from "node:zlib";

const INTO = join(import.meta.dirname, `..`, `.corpus`, `micro-qr`);

const COMMIT = `b98eeb1f2fe369502ea39f508738b46570a75eb5`;
const LISTING = `https://api.github.com/repos/zxing-cpp/zxing-cpp/contents/test/samples/microqrcode-1?ref=${COMMIT}`;
const RAW = `https://raw.githubusercontent.com/zxing-cpp/zxing-cpp/${COMMIT}/test/samples/microqrcode-1`;
const SAFE_NAME = /^[\w-]+\.(?:png|jpg|webp|txt|toml)$/;
/** The images and their labels, together. The count is part of the pin: a pattern that quietly dropped names would change what is scored. */
const COUNT = 34;

const ARCHIVE = `https://boofcv.org/notwiki/regression/fiducial/microqr_v1.zip`;
const ARCHIVE_MD5 = `b68caec3ea76e61663eadcc25490901d`;
/** An image and its two labels for each of the 8. */
const ARCHIVE_COUNT = 24;
const KEEP =
  /^microqr\/(?<folder>angled|lots|small|standard)\/(?<name>[\w-]+\.(?:jpg|txt))$/;

const download = async (url) => {
  const response = await fetch(url, {
    headers: { "user-agent": `Mozilla/5.0 (compatible; barcode-corpus-fetch)` }
  });
  if (!response.ok) {
    throw new Error(`${response.status} ${response.statusText} for ${url}`);
  }
  return Buffer.from(await response.arrayBuffer());
};

/** The files in a zip, by its central directory. Plain zip only: this archive is far below the sizes that need zip64. */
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

const fetchZxing = async () => {
  const folder = join(INTO, `zxing-cpp`);
  const marker = join(folder, `${COMMIT}.done`);
  if (existsSync(marker)) {
    console.log(`zxing-cpp: already present`);
    return;
  }
  const files = JSON.parse((await download(LISTING)).toString(`utf8`))
    .map(({ name }) => name)
    .filter((name) => SAFE_NAME.test(name));
  if (files.length !== COUNT) {
    throw new Error(`zxing-cpp: ${files.length} files, expected ${COUNT}`);
  }
  await mkdir(folder, { recursive: true });
  await Promise.all(
    files.map(async (name) =>
      writeFile(join(folder, name), await download(`${RAW}/${name}`))
    )
  );
  await writeFile(marker, `${LISTING}\n`);
  console.log(`zxing-cpp: ${files.length} files into .corpus/micro-qr`);
};

const fetchBoofcv = async () => {
  const marker = join(INTO, `boofcv`, `${ARCHIVE_MD5}.done`);
  if (existsSync(marker)) {
    console.log(`boofcv: already present`);
    return;
  }
  const zip = await download(ARCHIVE);
  const actual = createHash(`md5`).update(zip).digest(`hex`);
  if (actual !== ARCHIVE_MD5) {
    throw new Error(`${ARCHIVE} has MD5 ${actual}, expected ${ARCHIVE_MD5}`);
  }
  let written = 0;
  for (const { path, read } of entriesOf(zip)) {
    const place = KEEP.exec(path)?.groups;
    if (place === undefined) continue;
    await mkdir(join(INTO, `boofcv`, place.folder), { recursive: true });
    await writeFile(join(INTO, `boofcv`, place.folder, place.name), read());
    written++;
  }
  if (written !== ARCHIVE_COUNT) {
    throw new Error(`boofcv: kept ${written} files, expected ${ARCHIVE_COUNT}`);
  }
  await writeFile(marker, `${ARCHIVE}\n`);
  console.log(`boofcv: ${written} files into .corpus/micro-qr`);
};

await fetchZxing();
await fetchBoofcv();
