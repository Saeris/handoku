/**
 * Fetch QR sets the reader was not developed on, for measuring how well it generalises.
 *
 * Downloaded on demand into `.corpus/`, never committed: `opencv_extra` has no licence file, and the others are large. See `plan/independent-datasets.md` for sources, licences and what each one's ground truth is.
 *
 * Every GitHub file is checked against the blob hash the pinned commit records, and the Mendeley archive against its published SHA-256. Everything downloaded is treated as untrusted data: only the paths named here are written, each is checked against a strict pattern, and nothing is executed.
 *
 * Usage: node scripts/fetch-independent-qr.mjs
 */

import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdir, open, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { inflateRawSync } from "node:zlib";

const CORPUS = join(import.meta.dirname, `..`, `.corpus`);
const CONCURRENCY = 8;

const SOURCES = [
  {
    name: `jsqr`,
    repository: `cozmo/jsQR`,
    commit: `8e6a036beafa7053dd44b1b76ac578d22b1b3311`,
    root: `tests/end-to-end/`,
    wanted: /^[\w .()-]+\/(?:input\.png|output\.json)$/
  },
  {
    name: `opencv-qr`,
    repository: `opencv/opencv_extra`,
    commit: `74abb8ed2d0c2eea6af5dc74f613e820d4a49baf`,
    root: `testdata/cv/qrcode/`,
    // `encode/` and `decode_encode/` belong to OpenCV's encoder tests.
    wanted:
      /^(?:(?:close|curved|monitor|multiple|flipped)\/)?[\w-]+\.(?:png|jpg|json)$/
  },
  {
    name: `csqr-d`,
    repository: `Akula538/CSQR-D`,
    commit: `424a2a313a3feaf5c8454e42afbdc5255288ddee`,
    root: `data/qr/`,
    // `data2` is left out: easy crops with boxes only.
    wanted:
      /^(?:data1|data4)\/v\d+\/[LMQH]\/(?:big|small)\/[\w.-]+\.(?:png|jpg)$|^data3\/(?:fold\d+\.png|manifest\.json)$/
  }
];

const MENDELEY = {
  name: `curved-surfaces`,
  url: `https://data.mendeley.com/public-files/datasets/m6mfwc52vk/files/67b47b85-0e10-4095-8c61-331de5039791/file_downloaded`,
  sha256: `706352654a744217b6853c77362f4a32cc318d941b715423948ba2108aae7523`,
  size: 384_232_282,
  // The 819 renders in `synthetic_small` are left in the archive: only real photographs are scored.
  // Eight photographs loose in `flat/` have no annotation and are not among the 92, so they are not extracted.
  wanted:
    /^(?:flat|random)\/(?:images|annotations|bitmaps)\/[\w-]+\.(?:jpg|png|json)$/
};

const exists = async (path) => {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
};

const request = async (url) => {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url, {
        headers: { "user-agent": `barcode-corpus-fetch` }
      });
      if (!response.ok) {
        throw new Error(`${response.status} ${response.statusText} for ${url}`);
      }
      return response;
    } catch (error) {
      if (attempt === 4) throw error;
      await setTimeout(2000 * attempt);
    }
  }
};

const blobHash = (body) =>
  createHash(`sha1`).update(`blob ${body.length}\0`).update(body).digest(`hex`);

for (const { name, repository, commit, root, wanted } of SOURCES) {
  const into = join(CORPUS, name);
  const { tree, truncated } = await (
    await request(
      `https://api.github.com/repos/${repository}/git/trees/${commit}?recursive=1`
    )
  ).json();
  if (truncated) throw new Error(`The file list of ${repository} is truncated`);

  const queue = tree.filter(
    ({ path, type }) =>
      type === `blob` &&
      path.startsWith(root) &&
      !path.includes(`..`) &&
      wanted.test(path.slice(root.length))
  );
  console.log(`${name}: ${queue.length} files at ${commit.slice(0, 8)}`);

  let fetched = 0;
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      for (let next = queue.pop(); next; next = queue.pop()) {
        const target = join(into, next.path.slice(root.length));
        if (
          (await exists(target)) &&
          blobHash(await readFile(target)) === next.sha
        ) {
          continue;
        }
        const url = `https://raw.githubusercontent.com/${repository}/${commit}/${next.path
          .split(`/`)
          .map(encodeURIComponent)
          .join(`/`)}`;
        const body = Buffer.from(await (await request(url)).arrayBuffer());
        if (blobHash(body) !== next.sha) {
          throw new Error(`Hash mismatch for ${next.path}`);
        }
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, body);
        fetched++;
      }
    })
  );
  console.log(`  ${fetched} fetched into .corpus/${name}`);
}

/** With `curl`, which every supported platform ships: Mendeley Data answers Node's `fetch` with a 403. */
const download = (url, target) =>
  new Promise((resolve, reject) => {
    const child = spawn(
      `curl`,
      [`-sSfL`, `-A`, `barcode-corpus-fetch`, `-o`, target, url],
      { stdio: `inherit` }
    );
    child.on(`exit`, (code) =>
      code === 0 ? resolve() : reject(new Error(`Download failed (${code})`))
    );
    child.on(`error`, reject);
  });

const hashFile = async (path) => {
  const hash = createHash(`sha256`);
  const handle = await open(path);
  for await (const chunk of handle.createReadStream()) hash.update(chunk);
  return hash.digest(`hex`);
};

/** Extract the wanted entries of a zip file. Read here rather than by a platform tool so that only names matching the pattern ever become paths. */
const unzip = async (archive, into, wanted) => {
  const zip = await readFile(archive);
  let end = zip.length - 22;
  while (end >= 0 && zip.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error(`Not a zip file`);

  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  let written = 0;
  for (let entry = 0; entry < count; entry++) {
    const method = zip.readUInt16LE(at + 10);
    const compressed = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    const extra = zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
    const local = zip.readUInt32LE(at + 42);
    const name = zip.toString(`utf8`, at + 46, at + 46 + nameLength);
    at += 46 + nameLength + extra;
    if (name.includes(`..`) || !wanted.test(name)) continue;

    const start =
      local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const data = zip.subarray(start, start + compressed);
    if (method !== 0 && method !== 8) {
      throw new Error(`Unsupported compression in ${name}`);
    }
    const target = join(into, name);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, method === 0 ? data : inflateRawSync(data));
    written++;
  }
  return written;
};

const into = join(CORPUS, MENDELEY.name);
const archive = join(into, `qr_codes_in_surfaces.zip`);
await mkdir(into, { recursive: true });
if (!(await exists(archive))) {
  console.log(`${MENDELEY.name}: downloading ${MENDELEY.size} bytes`);
  await download(MENDELEY.url, archive);
}
if ((await hashFile(archive)) !== MENDELEY.sha256) {
  throw new Error(`SHA-256 mismatch for ${archive}: delete it and run again`);
}
console.log(
  `  ${await unzip(archive, into, MENDELEY.wanted)} files into .corpus/${MENDELEY.name}`
);
