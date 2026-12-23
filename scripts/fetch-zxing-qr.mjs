/**
 * Fetch ZXing's black-box QR sets: images paired with the text each one must decode to.
 *
 * They are the independent ground truth for payload decoding. The round-trip specs prove this decoder agrees with one encoder; these prove it agrees with symbols that other people's encoders produced and another decoder's authors checked, including Kanji, ECI and Shift JIS payloads.
 *
 * Downloaded rather than vendored, like the other corpora, and pinned to a commit so that a measured number means the same thing next month.
 *
 * Attribution: ZXing authors, Apache License 2.0. https://github.com/zxing/zxing
 *
 * Usage: node scripts/fetch-zxing-qr.mjs
 */

import { mkdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

const COMMIT = `f43f8bb0cf1dcf13bde5908b5ac921652fe381a8`;
const SOURCE = `core/src/test/resources/blackbox`;
const TARGET = join(import.meta.dirname, `..`, `.corpus`, `zxing-qr`);
const SETS = [1, 2, 3, 4, 5, 6].map((n) => `qrcode-${n}`);

/** The only file names these sets contain. Anything else is not written, since the names come from the network. */
const EXPECTED_NAME = /^\d+(?:\.png|\.jpg|\.txt|\.bin|\.metadata\.txt)$/;

const get = async (url) => {
  const response = await fetch(url, {
    headers: { "User-Agent": `handoku-corpus-fetch` }
  });
  if (!response.ok) {
    throw new Error(`${response.status} ${response.statusText}: ${url}`);
  }
  return response;
};

const exists = async (path) => {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
};

let written = 0;

for (const set of SETS) {
  const directory = join(TARGET, set);
  await mkdir(directory, { recursive: true });

  const listing = await (
    await get(
      `https://api.github.com/repos/zxing/zxing/contents/${SOURCE}/${set}?ref=${COMMIT}`
    )
  ).json();

  for (const { name } of listing) {
    if (!EXPECTED_NAME.test(name)) {
      console.warn(`Skipping unexpected file name in ${set}`);
      continue;
    }

    const path = join(directory, name);
    if (await exists(path)) continue;

    const response = await get(
      `https://raw.githubusercontent.com/zxing/zxing/${COMMIT}/${SOURCE}/${set}/${name}`
    );
    await writeFile(path, Buffer.from(await response.arrayBuffer()));
    written++;
  }

  console.log(`${set}: ${listing.length} files`);
}

console.log(`\n${written} new files in .corpus/zxing-qr (ZXing ${COMMIT})`);
