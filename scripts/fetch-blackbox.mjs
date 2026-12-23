/**
 * Fetch the black-box test images of ZXing and ZXing-C++.
 *
 * The ArTe-Lab photographs are all EAN-13, so they cannot say anything about any other symbology. These sets can: both projects keep one folder of images per symbology, each image beside a text file holding what it should read as. The folders for the formats this decoder does NOT read are fetched too, because those are what a false positive is measured against.
 *
 * Both projects are Apache-2.0. Pinned to a commit rather than a branch, so that two people running the bench score the same images.
 *
 * Everything downloaded is treated as untrusted data. Only image and text extensions are written, file names are checked against a strict pattern before they become paths, and nothing is executed.
 *
 *   https://github.com/zxing/zxing
 *   https://github.com/zxing-cpp/zxing-cpp
 */

import { mkdir, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

const CORPUS_DIR = join(import.meta.dirname, `..`, `.corpus`);

const SOURCES = [
  {
    name: `zxing`,
    repository: `zxing/zxing`,
    commit: `f43f8bb0cf1dcf13bde5908b5ac921652fe381a8`,
    root: `core/src/test/resources/blackbox/`,
    // QR is left out: the 718 photographs `yarn corpus` fetches already cover it.
    folders:
      /^(?:aztec|codabar|code\d+|datamatrix|ean\d+|falsepositives|itf|maxicode|partial|pdf417|rss14|rssexpanded|rssexpandedstacked|unsupported|upca|upce|upcean-extension)(?:-\d+)?$/
  },
  {
    name: `zxing-cpp`,
    repository: `zxing-cpp/zxing-cpp`,
    commit: `fae0f9009a7b5bf8fc7e082ddf7e7802246b6830`,
    root: `test/samples/`,
    folders:
      /^(?:aztec|codabar|code39ext|code\d+|databar[A-Za-z]*|datamatrix|dxfilmedge|ean\d+(?:-ext)?|itf|maxicode|micropdf417|multi|none|pdf417|telepen|upc[ae](?:-ext)?)-\d+$/
  }
];

/** One folder, one file, nothing that could climb out of the corpus. */
const SAFE_PATH =
  /^[\w-]+\/[\w#!-][\w .,()+@#!=&'-]*\.(?:png|jpg|jpeg|webp|txt|toml)$/i;

const CONCURRENCY = 16;

const exists = async (path) => {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
};

/** GitHub refuses requests with no user agent, so one is always sent. */
const request = async (url) => {
  const response = await fetch(url, {
    headers: { "user-agent": `barcode-corpus-fetch` }
  });
  if (!response.ok) {
    throw new Error(`${response.status} ${response.statusText} for ${url}`);
  }
  return response;
};

let skipped = 0;

for (const { name, repository, commit, root, folders } of SOURCES) {
  const into = join(CORPUS_DIR, name);

  const { tree, truncated } = await (
    await request(
      `https://api.github.com/repos/${repository}/git/trees/${commit}?recursive=1`
    )
  ).json();
  if (truncated) throw new Error(`The file list of ${repository} is truncated`);

  const queue = [];
  for (const { path, type } of tree) {
    if (type !== `blob` || !path.startsWith(root)) continue;
    const relative = path.slice(root.length);
    if (!folders.test(relative.split(`/`)[0])) continue;
    if (!SAFE_PATH.test(relative)) {
      skipped++;
      console.log(`  skipped ${name}/${relative}`);
      continue;
    }
    queue.push({ path, target: join(into, relative) });
  }

  console.log(`${name}: ${queue.length} files at ${commit.slice(0, 8)}`);

  let fetched = 0;
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      for (let next = queue.pop(); next; next = queue.pop()) {
        // Files already there are kept, so an interrupted run resumes.
        if (await exists(next.target)) continue;
        const url = `https://raw.githubusercontent.com/${repository}/${commit}/${next.path
          .split(`/`)
          .map(encodeURIComponent)
          .join(`/`)}`;
        const body = Buffer.from(await (await request(url)).arrayBuffer());
        await mkdir(dirname(next.target), { recursive: true });
        await writeFile(next.target, body);
        fetched++;
      }
    })
  );

  console.log(`  ${fetched} fetched into .corpus/${name}`);
}

if (skipped > 0) {
  console.log(`\n${skipped} files skipped: not an image or text file.`);
}
console.log(`\nBoth sets are Apache-2.0, © the ZXing and ZXing-C++ authors.`);
