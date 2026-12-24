/**
 * Fetch QR_DEB_TRL_DATASET: 1,195 pairs of phone photographs of printed QR cards, a still and a second shot that is usually blurred by motion, with the payload of all but three pairs.
 *
 * Downloaded on demand into `.corpus/qr-deb-trl`, never committed (about 8 GB). It is a public Google Drive folder, read without signing in through the plain listing Drive serves for embedding, so no other tool is needed. Drive publishes no hashes: the metadata is checked against a pinned hash, and the photographs against one pinned hash over the list of theirs, which is also saved as `SHA256SUMS`. The inertial recordings in `sensors/` are left out, because they are not aligned to the photographs.
 *
 * Attribution: Copyright (c) 2026 Zhi Zeng, CC BY 4.0. https://github.com/zengzhi2015/qr-deblur, arXiv:2610.34788
 *
 * Usage: node scripts/fetch-qr-deb-trl.mjs
 */

import { createHash } from "node:crypto";
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { setTimeout } from "node:timers/promises";

const FOLDER = `1tKBJlFb34EyO09QVZq4hT7_R2pXC0vUD`;
const METADATA = `capture_metadata.csv`;
const METADATA_SHA256 = `de1ea4d30098e94ffb376b74eafc0f465b99de5f371ea57393851f0425ad76bc`;
const PHOTOS_SHA256 = `b8f8989bf11bbef74a60369a1a3f6cbd600e6478b87ef42c71f0ae3d3484141b`;
const TARGET = join(import.meta.dirname, `..`, `.corpus`, `qr-deb-trl`);
const SAFE_PATH =
  /^photos\/session_0\d\/(?:static|translation|zoom|rotation|free)\/\w+\.jpg$/;
const CONCURRENCY = 6;
const MAX_BYTES = 12e9;

const sha256 = (body) => createHash(`sha256`).update(body).digest(`hex`);

const request = async (url, isWanted) => {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url, {
        headers: { "user-agent": `barcode-corpus-fetch` }
      });
      if (!response.ok) {
        throw new Error(`${response.status} ${response.statusText} for ${url}`);
      }
      const body = Buffer.from(await response.arrayBuffer());
      // Drive reports a file over its download quota as a web page with status 200.
      if (!isWanted(body)) throw new Error(`Not the expected file: ${url}`);
      return body;
    } catch (error) {
      if (attempt === 6) throw error;
      await setTimeout(5000 * 2 ** attempt);
    }
  }
};

/** The names in a Drive folder and their ids. */
const list = async (id) => {
  const page = await request(
    `https://drive.google.com/embeddedfolderview?id=${id}`,
    (body) => body.includes(`flip-entries`)
  );
  const entries = page
    .toString(`utf8`)
    .matchAll(/id="entry-(?<id>[\w-]+)".*?flip-entry-title">(?<name>[^<]+)</gs);
  return new Map([...entries].map(({ groups }) => [groups.name, groups.id]));
};

const download = (id, isWanted) =>
  request(
    `https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t`,
    isWanted
  );

const isJpeg = (body) => body.length > 2 && body.readUInt16BE(0) === 0xffd8;

const root = await list(FOLDER);
await mkdir(TARGET, { recursive: true });
for (const name of [METADATA, `README.md`, `LICENSE`]) {
  const body = await download(
    root.get(name),
    (file) => !/^\s*<(?:!doctype|html)/i.test(file.toString(`latin1`, 0, 64))
  );
  if (name === METADATA && sha256(body) !== METADATA_SHA256) {
    throw new Error(`The metadata does not match its pinned hash`);
  }
  await writeFile(join(TARGET, name), body);
}

const [head, ...rows] = (await readFile(join(TARGET, METADATA), `utf8`))
  .trim()
  .split(/\r?\n/);
const column = head.split(`,`).indexOf(`relative_path`);
const paths = rows.map((row) => row.split(`,`)[column]).toSorted();
const unexpected = paths.find((path) => !SAFE_PATH.test(path));
if (unexpected !== undefined) throw new Error(`Unexpected path ${unexpected}`);

const ids = new Map();
const sessions = await list(root.get(`photos`));
for (const [session, sessionId] of sessions) {
  for (const [category, categoryId] of await list(sessionId)) {
    for (const [name, id] of await list(categoryId)) {
      ids.set(`photos/${session}/${category}/${name}`, id);
    }
  }
}
const missing = paths.filter((path) => !ids.has(path));
if (missing.length > 0) {
  throw new Error(`Not in the folder: ${missing.join(`, `)}`);
}
console.log(`${paths.length} photographs, ${ids.size} in the folder`);

const hashes = new Map();
const queue = [...paths];
let bytes = 0;
let fetched = 0;
await Promise.all(
  Array.from({ length: CONCURRENCY }, async () => {
    for (let path = queue.shift(); path; path = queue.shift()) {
      const target = join(TARGET, path);
      const present = await stat(target).catch(() => null);
      let body;
      if (present === null) {
        body = await download(ids.get(path), isJpeg);
        await mkdir(dirname(target), { recursive: true });
        // Renamed into place, so that a file with its final name is always whole.
        await writeFile(`${target}.part`, body);
        await rename(`${target}.part`, target);
        if (++fetched % 100 === 0) console.log(`  ${fetched} fetched`);
      } else {
        body = await readFile(target);
      }
      hashes.set(path, sha256(body));
      bytes += body.length;
      if (bytes > MAX_BYTES) throw new Error(`Over ${MAX_BYTES} bytes`);
    }
  })
);

const sums = paths.map((path) => `${hashes.get(path)}  ${path}\n`).join(``);
await writeFile(join(TARGET, `SHA256SUMS`), sums);
if (sha256(sums) !== PHOTOS_SHA256) {
  throw new Error(
    `The photographs do not match their pinned hash: ${sha256(sums)}`
  );
}
console.log(
  `${fetched} fetched into .corpus/qr-deb-trl, ${paths.length} files, ${bytes} bytes`
);
