/**
 * Fetch Dynamsoft's synthetic barcode benchmark: 8,000 rendered scenes with the format and payload of every symbol, including 200 with no barcode.
 *
 * Downloaded on demand into `.corpus/dynamsoft`, never committed (about 850 MB). The manifest is checked against a pinned hash, and every image against the hash the manifest records. All symbologies are fetched, because the ones this reader does not support are what a false positive is measured against.
 *
 * Attribution: Copyright 2026 Dynamsoft Corporation, CC BY 4.0. https://github.com/Dynamsoft/datasets-from-dynamsoft
 *
 * Usage: node scripts/fetch-dynamsoft.mjs
 */

import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { setTimeout } from "node:timers/promises";

const COMMIT = `20116d3295d4f8a13b50c5271222a8c24c718d41`;
const SOURCE = `https://raw.githubusercontent.com/Dynamsoft/datasets-from-dynamsoft/${COMMIT}/synthetic-benchmark/dataset-by-format`;
const MANIFEST_SHA256 = `588e834e2343ce69eb8ceaba0995898d2b51d0f42f66eac8868652c30040e077`;
const TARGET = join(import.meta.dirname, `..`, `.corpus`, `dynamsoft`);
const SAFE_PATH = /^(?:images\/[A-Z0-9_]+|controls\/no-barcode)\/[\w-]+\.jpg$/;
const CONCURRENCY = 16;

const sha256 = (body) => createHash(`sha256`).update(body).digest(`hex`);

const download = async (path) => {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(`${SOURCE}/${path}`, {
        headers: { "user-agent": `barcode-corpus-fetch` }
      });
      if (!response.ok) {
        throw new Error(
          `${response.status} ${response.statusText} for ${path}`
        );
      }
      return Buffer.from(await response.arrayBuffer());
    } catch (error) {
      if (attempt === 5) throw error;
      await setTimeout(5000 * attempt);
    }
  }
};

const manifest = await download(`manifest.jsonl`);
if (sha256(manifest) !== MANIFEST_SHA256) {
  throw new Error(`The manifest does not match its pinned hash`);
}
await mkdir(TARGET, { recursive: true });
await writeFile(join(TARGET, `manifest.jsonl`), manifest);

const queue = manifest
  .toString(`utf8`)
  .trim()
  .split(`\n`)
  .map((line) => JSON.parse(line));
console.log(`${queue.length} images at ${COMMIT.slice(0, 8)}`);

let fetched = 0;
await Promise.all(
  Array.from({ length: CONCURRENCY }, async () => {
    for (let next = queue.pop(); next; next = queue.pop()) {
      const { relative_path: path, image_sha256: expected } = next;
      if (!SAFE_PATH.test(path)) throw new Error(`Unexpected path ${path}`);
      const target = join(TARGET, path);
      const present = await readFile(target).catch(() => null);
      if (present !== null && sha256(present) === expected) continue;

      const body = await download(path);
      if (sha256(body) !== expected) throw new Error(`Hash mismatch: ${path}`);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, body);
      if (++fetched % 500 === 0) console.log(`  ${fetched} fetched`);
    }
  })
);
console.log(`${fetched} fetched into .corpus/dynamsoft`);
