/**
 * Fetch the rMQR images, few as there are.
 *
 * To work with:
 *
 * - `rmqr/zxing-cpp`: the 3 test images that zxing-cpp keeps for rMQR. Apache-2.0, https://github.com/zxing-cpp/zxing-cpp
 * - `rmqr/zxing-cpp-894`: 2 drawings from its issue 894, about a symbol it could not read. No licence is stated, so they are only for measuring and are never to be passed on.
 * - `rmqr/bins`: a photograph of 25 labelled storage bins, from the images that zxing-cpp keeps for pictures with many symbols. Apache-2.0
 * - `rmqr/commons`: 7 drawings from Wikimedia Commons. CC0, and one in the public domain, https://commons.wikimedia.org
 *
 * Held out, which `bench/rmqr.mjs` scores and nothing is to be tuned on:
 *
 * - `rmqr/more-bins`: a sheet of 8 labels, already turned to black and white. Apache-2.0
 * - `rmqr/zxing-cpp-1136`: two pictures from the pull request that both came from, the same sheet in colour and a whole wall of bins, among them 23 of the 25 above. No licence is stated, so they are never to be passed on.
 * - `rmqr/rrmqr`: drawings of 63 formats, 5 distorted ones and one photograph of two symbols, the test images of rrmqr. Apache-2.0, MIT or ISC, https://github.com/Safari77/rrmqr
 * - `rmqr/payloads`: every tenth of 4,017 small drawings that hold strings used to attack web sites, from malicious-rMQR-Codes. The strings are only ever compared. A quarter of them cannot be read, because the encoder worked out the wrong check codewords for three formats. MIT, https://github.com/edoardottt/malicious-rMQR-Codes
 *
 * Everything downloaded is treated as untrusted data: pinned to a commit or by SHA-1, and only written under names that match a strict pattern. Beside the images of each source goes a `labels.json` with what each says.
 *
 * Usage: node scripts/fetch-rmqr.mjs
 */

import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

const INTO = join(import.meta.dirname, `..`, `.corpus`, `rmqr`);
const SAFE_NAME = /^[\w-]+\.(?:png|jpg|svg|webp)$/;
const AT_ONCE = 8;

const raw = (repository, commit, path) =>
  `https://raw.githubusercontent.com/${repository}/${commit}/${path}`;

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

const textOf = async (url) => (await download(url)).toString(`utf8`);

/** Fetch the images of one source, a few at a time. Each has a name, an address, what it says and, if it is not pinned by its address, a SHA-1. */
const fetchSource = async (name, pin, list) => {
  const folder = join(INTO, name);
  const marker = join(folder, `${pin}.done`);
  if (existsSync(marker)) {
    console.log(`${name}: already present`);
    return;
  }
  const images = await list();
  await mkdir(folder, { recursive: true });
  for (let i = 0; i < images.length; i += AT_ONCE) {
    await Promise.all(
      images.slice(i, i + AT_ONCE).map(async ({ file, url, sha1 }) => {
        if (!SAFE_NAME.test(file)) throw new Error(`Unexpected name ${file}`);
        const data = await download(url);
        const actual = createHash(`sha1`).update(data).digest(`hex`);
        if (sha1 !== undefined && actual !== sha1) {
          throw new Error(`${url} has SHA-1 ${actual}, expected ${sha1}`);
        }
        await writeFile(join(folder, file), data);
      })
    );
  }
  await writeFile(
    join(folder, `labels.json`),
    `${JSON.stringify(
      images.map(({ file, texts }) => ({ file, texts })),
      null,
      2
    )}\n`
  );
  await writeFile(marker, `${pin}\n`);
  console.log(`${name}: ${images.length} images into .corpus/rmqr`);
};

const ZXING = `c9de3220f1aa7fe9e24e2ab409d34ee680008fc6`;
const inZxing = (file) =>
  raw(`zxing-cpp/zxing-cpp`, ZXING, `test/samples/rmqrcode-1/${file}`);
await fetchSource(`zxing-cpp`, ZXING, async () => {
  const short = await textOf(inZxing(`R7x43-H.txt`));
  return [
    { file: `R17x139.png`, texts: [await textOf(inZxing(`R17x139.txt`))] },
    { file: `R7x43-H.png`, texts: [short] },
    { file: `R7x43-H_inverted.png`, texts: [short] }
  ].map((image) => ({ ...image, url: inZxing(image.file) }));
});

await fetchSource(`zxing-cpp-894`, `v1`, () =>
  [
    {
      file: `reads.png`,
      id: `9dbb194c-1138-4d36-bbf2-b29928ecda64`,
      texts: [`abcdefghijklmnopqrstuvwxyz12345678901`]
    },
    {
      file: `fails.png`,
      id: `64dba623-6964-427b-8e96-cd976833d367`,
      texts: [`abcdefghijklmnopqrstuvwxyz123456789012`]
    }
  ].map(({ id, ...image }) => ({
    ...image,
    url: `https://github.com/user-attachments/assets/${id}`
  }))
);

const BINS = `fae0f9009a7b5bf8fc7e082ddf7e7802246b6830`;
for (const [name, number, count] of [
  [`bins`, 2, 25],
  [`more-bins`, 1, 8]
]) {
  const at = (type) =>
    raw(
      `zxing-cpp/zxing-cpp`,
      BINS,
      `test/samples/multi-1/%231136-${number}.${type}`
    );
  await fetchSource(name, BINS, async () => {
    const texts = Array.from(
      (await textOf(at(`toml`))).matchAll(/^TextPlain = (?<text>".*")\r?$/gm),
      ({ groups }) => JSON.parse(groups.text)
    );
    if (texts.length !== count) {
      throw new Error(`${name}: ${texts.length} labels, expected ${count}`);
    }
    return [{ file: `${name}.webp`, url: at(`webp`), texts }];
  });
}

// Labelled with the numbers printed beside the symbols, as read by eye. On the wall that is every one of the seven upper rows with its finder in the picture, but for one that is all glare. In the seventh the edges of the lids cover some of each. Of the other four pictures there, one shows what `bins` is cut from, and three have the readings of another decoder drawn over the symbols.
await fetchSource(`zxing-cpp-1136`, `v2`, () => [
  {
    file: `shelf.png`,
    url: `https://github.com/user-attachments/assets/11b9861d-a969-4877-b167-94b349f4b9bd`,
    texts: `209 213 217 221 225 229 233 237`.split(` `)
  },
  {
    file: `wall.png`,
    url: `https://github.com/user-attachments/assets/bfc4b37c-e2f1-4148-b5ad-551b7b62f474`,
    texts:
      `92 44 163 99 89 27 175 46 129 126 29 60 168 169 73 98 107 82 190 122 66 109 48 100 47 33 43 130 124 133 59 35 200 195 79 78 185 84 178 193 95 160 108 103 156 91 171 69 39 166 74 45 56 188 75 152 153 110 93 41 67 65 86 106 55 58 135 123 174 81 49 187 76 111 105 87 117 50 189 68 128`.split(
        ` `
      )
  }
]);

// The page of the first says what it holds. The others are labelled with what this reader made of them, which is a name or a sentence each time.
const COMMONS = [
  {
    file: `RMQR_Code.png`,
    place: `9/9a`,
    sha1: `cfb28843266181680105fc5bf72acfa499f0cea0`,
    texts: [`rMQR Code`]
  },
  {
    file: `Rectangular_Micro_QR_Code_Example_R7x43.svg`,
    place: `0/09`,
    sha1: `e7683156ec77b2d6cdf384ed7a092a0348c53b2b`,
    texts: [`ASPOSE`]
  },
  {
    file: `Rectangular_Micro_QR_Code_Example_R7x139.svg`,
    place: `4/4a`,
    sha1: `f8e36d15492c424a72353438698cd7905fb4dc2a`,
    texts: [`Aspose.BarCode barcode library`]
  },
  {
    file: `Rectangular_Micro_QR_Code_Example_R11x77.svg`,
    place: `4/48`,
    sha1: `96cb45a37b5bf1fd38f135f1c5dabbd62d6ce818`,
    texts: [`Aspose.BarCode barcode library`]
  },
  {
    file: `Rectangular_Micro_QR_Code_Example_R15x59.svg`,
    place: `3/38`,
    sha1: `eda010e6fff14ce082c552206f9a4c8b553714dc`,
    texts: [`Aspose.BarCode barcode library`]
  },
  {
    file: `Rectangular_Micro_QR_Code_Example_R17x43.svg`,
    place: `c/c6`,
    sha1: `67a269133223ed2f0c617411f0825ec8c4e8431f`,
    texts: [`ASPOSE.BARCODE`]
  },
  {
    file: `Rectangular_Micro_QR_Code_Example_R17x139.svg`,
    place: `3/3b`,
    sha1: `b100db59a90e392bf457ede09ecb5e6c6c65fec7`,
    texts: [
      `Aspose.BarCode for .NET is a library to generate & recognize 1D & 2D barcodes`
    ]
  }
];
await fetchSource(`commons`, `v1`, () =>
  COMMONS.map(({ place, ...image }) => ({
    ...image,
    url: `https://upload.wikimedia.org/wikipedia/commons/${place}/${image.file}`
  }))
);

const RRMQR = `d2313a6da5dbf3638b8c346695573ce74d123a09`;
const inRrmqr = (path) => raw(`Safari77/rrmqr`, RRMQR, `tests/data/${path}`);
await fetchSource(`rrmqr`, `${RRMQR}-v2`, async () => {
  const formats = Array.from(
    { length: 64 },
    (_, i) => `rmqr_v${(i >> 1) + 1}_${i % 2 === 0 ? `M` : `H`}`
    // The one format they have no drawing of.
  ).filter((name) => name !== `rmqr_v1_H`);
  const drawings = [];
  for (let i = 0; i < formats.length; i += AT_ONCE) {
    drawings.push(
      ...(await Promise.all(
        formats.slice(i, i + AT_ONCE).map(async (name) => ({
          file: `${name}.png`,
          url: inRrmqr(`rmqr_versions/${name}.png`),
          texts: [await textOf(inRrmqr(`rmqr_versions/${name}.txt`))]
        }))
      ))
    );
  }
  // What these say is in the tests of that project, except for the last of version 19, which is the drawing of that format, and the two without a text, which it does not test.
  const others = [
    { file: `rmqr-R7x43-rot5ccw.png`, texts: [`ASPOSE`] },
    { file: `rmqr-binaryzero-1-byte-persp.png`, texts: [`\0`] },
    { file: `rmqr_v10_5px_module_rot13ccw.png` },
    { file: `rmqr_v10_5px_module_rot13cw.png` },
    {
      file: `rmqr_v19_M_3D_transform.png`,
      texts: [`VER19 jRXBye3KH0acZu0O3N1UU3kr5a8MsAD`]
    },
    {
      file: `rmqr_v32_H_corrupt_and_working_camera.jpg`,
      texts: Array.from(
        { length: 2 },
        () =>
          `VER32 1auEEzhZS2adfrn3mxEdAdApUaYwVoLU8TaY7d65yhDK96RYyah4mHbUCIdw5V726MSKO`
      )
    }
  ];
  return [
    ...drawings,
    ...others.map((image) => ({ ...image, url: inRrmqr(image.file) }))
  ];
});

const PAYLOADS = `7b697c59852e4c4228006a64a840e723d1041c00`;
const EVERY = 10;
/** What these say, where the tables put a backtick or a space elsewhere or leave it out. Found when they were first scored, and checked by drawing the texts below with bwip-js, which gives the same modules. */
const MISPRINTED = new Map([
  [`command-injection-70`, `\`id\``],
  [`xss-1210`, `<img/&#09;&#10;&#11; src=\`~\` onerror=prompt(1)>`],
  [`xss-1490`, `\`"'><img src=xxx:x \\x09onerror=javascript:alert(1)>`],
  [`xss-1550`, `"><img src=x onerror=javascript:alert("1")>`],
  [`xss-1560`, `"><img src=x onerror=javascript:alert("A")>`],
  [
    `xss-1590`,
    `<x '="foo"><x foo='><img src=x onerror=javascript:alert(1)//'>`
  ],
  [
    `xss-1640`,
    `<a href=http://foo.bar/#x=\`y></a><img alt="\`><img src=x:x onerror=javascript:alert(1)></a>">`
  ],
  [`xss-230`, `\`"'><img src=xxx:x \\x27onerror=javascript:alert(1)>`],
  [`xss-290`, `\`"'><img src=xxx:x onerror\\x0A=javascript:alert(1)>`],
  [`xss-530`, `<SCRIPT a=\`>\` SRC="http://ha.ckers.org/xss.js"></SCRIPT>`],
  [
    `xss-830`,
    `&lt;SCRIPT a=\`&gt;\` SRC=\\"http&#58;//ha&#46;ckers&#46;org/xss&#46;js\\"&gt;&lt;/SCRIPT&gt;`
  ],
  [`xss-90`, `--><!-- --\\x00> <img src=xxx:x onerror=javascript:alert(1)> -->`]
]);
/** The drawings of strings that begin with a space, which the tables leave out. Checked in the same way, but for 90: bwip-js changes mode elsewhere in that one, and what shows the space is that its first segment says it has nine characters. */
const SPACED = new Set(
  [
    90, 310, 320, 330, 370, 380, 390, 420, 430, 450, 460, 470, 490, 500
  ].map((number) => `sql-injection-${number}`)
);
await fetchSource(`payloads`, `${PAYLOADS}-v3`, async () => {
  const kinds = [
    `command-injection`,
    `open-redirect`,
    `sql-injection`,
    `ssti`,
    `xss`
  ];
  const images = [];
  for (const kind of kinds) {
    const at = (path) =>
      raw(
        `edoardottt/malicious-rMQR-Codes`,
        PAYLOADS,
        `payloads/${kind}/${path}`
      );
    const table = await textOf(at(`README.md`));
    for (const row of table.split(`\n`)) {
      const found =
        /^\| (?<ticks>`+)(?<text>.*)\k<ticks> \| \[link\]\(.*\/data\/(?<number>\d+)\.png\) \|\s*$/.exec(
          row
        )?.groups;
      if (found === undefined || Number(found.number) % EVERY !== 0) continue;
      const name = `${kind}-${found.number}`;
      // A table in Markdown has to escape the lines between its columns.
      const text = MISPRINTED.get(name) ?? found.text.replaceAll(`\\|`, `|`);
      images.push({
        file: `${name}.png`,
        url: at(`data/${found.number}.png`),
        texts: [SPACED.has(name) ? ` ${text}` : text]
      });
    }
  }
  return images;
});
