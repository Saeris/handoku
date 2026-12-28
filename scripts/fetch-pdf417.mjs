/**
 * Fetch the PDF417 sets that are labelled with what each symbol says.
 *
 * - `dynamsoft-small-pdf417`: 11 photographs of 15 symbols with small modules. CC BY 4.0, Copyright 2026 Dynamsoft Corporation. https://github.com/Dynamsoft/datasets-from-dynamsoft
 * - `dynamsoft-sheet-pdf417`: the 5 photographs of Dynamsoft's barcode test sheet that have a PDF417 symbol among others, 8 in all. The page they are on states no licence, so they are for measuring with and not for passing on. https://www.dynamsoft.com/barcode-test-sheet
 * - `se-barcode-pdf417`: the 3 photographs of SE-barcode that have one. CC BY-SA 2.5. Attribution: D. M. Ershova, A. V. Gayer, P. V. Bezmaternykh and V. V. Arlazarov, "YOLO-Barcode: towards universal real-time barcode detection on mobile devices", Computer Optics 48(4), 2024. https://zenodo.org/records/18775177
 *
 * All are held out: `bench/pdf417.mjs` scores them, and nothing is to be tuned on what they show.
 *
 * Everything downloaded is treated as untrusted data. Files are pinned by commit or by SHA-256. The archives are read here rather than handed to a tool, and only entries that match a strict name pattern are written. SE-barcode is one archive of 4 GB, of which this asks for the six files it wants and no more.
 *
 * Usage: node scripts/fetch-pdf417.mjs
 */

import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { inflateRawSync } from "node:zlib";

const CORPUS = join(import.meta.dirname, `..`, `.corpus`);

const SMALL = `https://raw.githubusercontent.com/Dynamsoft/datasets-from-dynamsoft/20116d3295d4f8a13b50c5271222a8c24c718d41/pdf417-small-module-size`;
const PHOTOGRAPHS = [
  `1-1-4.jpeg`,
  `2-2-19.jpeg`,
  `4-3-11.jpeg`,
  `5-5-9.jpeg`,
  `6-5-14.jpeg`,
  `9-8-13.jpeg`,
  `10-9-11.jpeg`,
  `12-18-20.jpeg`,
  `13-1-14.JPG`,
  `16-6-15.JPG`,
  `20-6-15.JPG`
];

const SHEET = `https://www.dynamsoft.com/webres/wwwroot/images/resources/barcodes-sample-images.zip`;
const SHEET_SHA256 = `58790d4a81a53ef781393fc8cc7af84e8c2218b87606bff70124328b665d4f09`;
const SHEET_NAMES =
  /^barcodes-sample-images\/(?:[a-z-]+\/)?(?<name>annotations\.json|air-travel-ticket\.jpg|multiple-symbologies-multiple-barcodes-[467]\.jpg|single-symbology-multiple-barcodes-4\.jpg)$/;

const SE_BARCODE = `https://zenodo.org/api/records/18775177/files/yolo-barcode.zip/content`;
/** Where each file is in the archive, how long it is there, and the hash of what comes out. */
const SE_FILES = [
  {
    name: `IMG_347.png`,
    offset: 2_658_238_211,
    packed: 3_708_711,
    hash: `893966dc72e27da601f3153d5024e57f1996bf6ae7c25167c93902d7c65a047b`
  },
  {
    name: `IMG_347.json`,
    offset: 4_205_717_433,
    packed: 223,
    hash: `9809260914dbbfad4ea0f438799b497e23a1e2d31e4574ffc47797a2a19d40e5`
  },
  {
    name: `IMG_461.png`,
    offset: 1_886_493_714,
    packed: 2_810_235,
    hash: `468e899c6cff0a763c0cebc9c7ae40bf06e1ee05ca4079473b05cc59f982def8`
  },
  {
    name: `IMG_461.json`,
    offset: 4_205_927_573,
    packed: 218,
    hash: `c411bfb07481bf98e899fde2aed5fb9c07b055f66b96dafcdd603f520b77cb0f`
  },
  {
    name: `IMG_592.png`,
    offset: 3_095_035_719,
    packed: 2_928_722,
    hash: `4fabce99b36e9c34bd26163ef80778b3d267598cf3ddd77907463011dacd5b28`
  },
  {
    name: `IMG_592.json`,
    offset: 4_205_949_880,
    packed: 219,
    hash: `55aab02f72edd51c85dc88b2eaf83a0df61ac414bb7a0fc81118540c5ba8f367`
  }
];

const sha256 = (body) => createHash(`sha256`).update(body).digest(`hex`);

const download = async (url, range) => {
  const response = await fetch(url, {
    headers: {
      "user-agent": `Mozilla/5.0 (compatible; barcode-corpus-fetch)`,
      ...(range && { range: `bytes=${range[0]}-${range[1]}` })
    }
  });
  // Asked for a part, a server may send the whole.
  if (response.status !== (range ? 206 : 200)) {
    throw new Error(`${response.status} ${response.statusText} for ${url}`);
  }
  return Buffer.from(await response.arrayBuffer());
};

/** What a file in a zip holds, given the archive from the file's own header on. */
const unpack = (zip, header, packed, method) => {
  const start =
    header + 30 + zip.readUInt16LE(header + 26) + zip.readUInt16LE(header + 28);
  const body = zip.subarray(start, start + packed);
  if (method === 0) return body;
  if (method === 8) return inflateRawSync(body);
  throw new Error(`Unexpected compression method ${method}`);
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
      read: () => unpack(zip, header, packed, method)
    };
    at +=
      46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
}

/** Fill a folder, unless it has been before. */
const fill = async (set, fetchInto) => {
  const into = join(CORPUS, set);
  const marker = join(into, `.done`);
  if (existsSync(marker)) {
    console.log(`${set}: already present`);
    return;
  }
  await mkdir(into, { recursive: true });
  const count = await fetchInto(into);
  await writeFile(marker, ``);
  console.log(`${set}: ${count} files`);
};

await fill(`dynamsoft-small-pdf417`, async (into) => {
  await writeFile(
    join(into, `annotations.json`),
    await download(`${SMALL}/annotation/test-results.json`)
  );
  for (const file of PHOTOGRAPHS) {
    await writeFile(
      join(into, file),
      await download(`${SMALL}/Images/${file}`)
    );
  }
  return PHOTOGRAPHS.length + 1;
});

await fill(`dynamsoft-sheet-pdf417`, async (into) => {
  const zip = await download(SHEET);
  if (sha256(zip) !== SHEET_SHA256) {
    throw new Error(`${SHEET} does not match its pinned hash`);
  }
  let count = 0;
  for (const { path, read } of entriesOf(zip)) {
    const name = SHEET_NAMES.exec(path)?.groups.name;
    if (name === undefined) continue;
    await writeFile(join(into, name), read());
    count++;
  }
  // The count is part of the pin: a pattern that quietly dropped names would change what is scored.
  if (count !== 6) throw new Error(`Kept ${count} files, expected 6`);
  return count;
});

await fill(`se-barcode-pdf417`, async (into) => {
  for (const { name, offset, packed, hash } of SE_FILES) {
    // The header of a file is 30 bytes, its name, and up to a few dozen more.
    const part = await download(SE_BARCODE, [offset, offset + packed + 300]);
    const body = unpack(part, 0, packed, part.readUInt16LE(8));
    if (sha256(body) !== hash) throw new Error(`Hash mismatch: ${name}`);
    await writeFile(join(into, name), body);
  }
  return SE_FILES.length;
});
