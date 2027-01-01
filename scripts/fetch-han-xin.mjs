/**
 * Fetch the few images of Han Xin symbols that others have published. None of them is a photograph.
 *
 * - `hanxin/samples`: 3 drawings, from the examples of HanXinCodec. MIT, https://github.com/CPPU-ISA/HanXinCodec
 * - `hanxin/held-out`: 4 drawings that were turned, bent, dirtied and unevenly lit by a program, the test images of hanxin-sdk-demo. Nothing is to be tuned on them. Their page does not say what they hold, so `bench/hanxin.mjs` lists what it reads. MIT, https://github.com/barning2grace-hash/hanxin-sdk-demo
 *
 * Everything downloaded is treated as untrusted data: pinned to a commit, and only written under the names below. Beside the images of each source goes a `labels.json` with what each says.
 *
 * Usage: node scripts/fetch-han-xin.mjs
 */

import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

const INTO = join(import.meta.dirname, `..`, `.corpus`, `hanxin`);

const SOURCES = [
  {
    name: `samples`,
    repository: `CPPU-ISA/HanXinCodec`,
    commit: `c37ad20f2591af98340ce0cc87876fc9dbead872`,
    folder: `examples`,
    images: [
      {
        file: `sample-1-url.png`,
        texts: [`https://mp.weixin.qq.com/s/bLn1uNnn_0e3mI1BpMMgww`]
      },
      {
        file: `sample-2-generated-text.png`,
        texts: [`Hello Han Xin Code 2026`]
      },
      {
        file: `sample-3-generated-chinese.png`,
        texts: [`汉信码 Han Xin Code 2026`]
      }
    ]
  },
  {
    name: `held-out`,
    repository: `barning2grace-hash/hanxin-sdk-demo`,
    commit: `3e9d8290a0245b1576f9d0c9d4000b1edb4c298f`,
    folder: `test-images`,
    images: [
      { file: `curved.jpg` },
      { file: `damaged.jpg` },
      { file: `light.jpg` },
      { file: `rotated.jpg` }
    ]
  }
];

const download = async (url) => {
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(url, {
      headers: {
        "user-agent": `Mozilla/5.0 (compatible; barcode-corpus-fetch)`
      }
    });
    if (response.ok) return Buffer.from(await response.arrayBuffer());
    if (attempt === 3) {
      throw new Error(`${response.status} ${response.statusText} for ${url}`);
    }
    await new Promise((resolve) => {
      setTimeout(resolve, 2000 * attempt);
    });
  }
};

for (const { name, repository, commit, folder, images } of SOURCES) {
  const into = join(INTO, name);
  const marker = join(into, `${commit}.done`);
  if (existsSync(marker)) {
    console.log(`${name}: already present`);
    continue;
  }
  await mkdir(into, { recursive: true });
  for (const { file } of images) {
    const url = `https://raw.githubusercontent.com/${repository}/${commit}/${folder}/${file}`;
    await writeFile(join(into, file), await download(url));
  }
  await writeFile(
    join(into, `labels.json`),
    `${JSON.stringify(images, null, 2)}\n`
  );
  await writeFile(marker, `${commit}\n`);
  console.log(`${name}: ${images.length} images into .corpus/hanxin`);
}
