/**
 * Recognition, misreads and false positives for every linear symbology.
 *
 * `barcodes.mjs` scores the ArTe-Lab photographs, which are all EAN-13, so it cannot say anything about a format it does not contain. This runs each symbology ALONE over every image in every corpus: its own sets give recognition and misreads, and all the others give false positives. Alone is the strict way to ask, because a decoder that stops at its first answer hides the wrong answers it would have given next.
 *
 * Three failures are counted separately:
 *
 * - **misread**: the symbology is in the image, and the value came back wrong.
 * - **false positive**: the symbology is not in the image, and something came back.
 * - **missed**: nothing came back. The only harmless one.
 *
 * Usage:
 *   node bench/symbologies.mjs                       every format
 *   node bench/symbologies.mjs --formats itf,code_39 only these, each alone
 *   node bench/symbologies.mjs --formats itf:4       a format with other options, see VARIANTS
 *   node bench/symbologies.mjs --together            all the formats in one decoder
 *   node bench/symbologies.mjs --budget 120          with a time budget
 *   node bench/symbologies.mjs --own                 skip the false-positive images
 *   node bench/symbologies.mjs --verbose             list the images missed as well
 *   node bench/symbologies.mjs --held-out            only the sets kept for checking, see HELD_OUT
 *   node bench/symbologies.mjs --sample 500          only so many images, the same ones every time
 *   node bench/symbologies.mjs --workers 4           on so many threads, 16 at most
 *
 * `yarn corpus:blackbox` fetches the per-symbology sets. The QR and ArTe-Lab corpora are used as well when they are there, and for `msi` what `yarn corpus:dynamsoft` fetches.
 */

import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { availableParallelism, constants, setPriority } from "node:os";
import { extname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import {
  Worker,
  isMainThread,
  parentPort,
  workerData
} from "node:worker_threads";
import sharp from "sharp";
import { toGray } from "../dist/index.mjs";
import { createLinearDecoder } from "../dist/linear/index.mjs";
// From the source: the package has no reason to export it, and Node strips the types.
import { expandUpcE } from "../src/linear/patterns.ts";

const CORPUS = fileURLToPath(new URL(`../.corpus`, import.meta.url));

const FORMATS = [
  `ean_13`,
  `ean_8`,
  `upc_a`,
  `upc_e`,
  `code_128`,
  `itf`,
  `itf:any-length`,
  `code_39`,
  `code_39:ascii`,
  `codabar`,
  `code_93`,
  `databar`,
  `databar_expanded`,
  `databar_limited`,
  `code_11`,
  `msi`,
  `telepen`,
  `telepen:numeric`,
  `code_32`,
  `pzn`,
  `dx_film_edge`,
  `dx_film_edge:alone`
];

/** The EAN/UPC names are one symbology, so an image of one legitimately answers a request for another. */
const GTIN = new Set([`ean_13`, `ean_8`, `upc_a`, `upc_e`]);

/**
 * Options a format is measured with as well as its defaults, under a name of its own.
 *
 * The defaults are what a caller gets without thinking. These are what one gets by asking for more, and the false positives are the price of asking.
 */
const VARIANTS = {
  "itf:any-length": {
    itf: { lengths: [6, 8, 10, 12, 14, 16, 18, 20], checkDigit: false }
  },
  "itf:4": { itf: { lengths: [4], checkDigit: false } },
  "code_39:ascii": { code39: { fullAscii: true } },
  "code_39:check": { code39: { checkCharacter: true } },
  "telepen:numeric": { telepen: { numeric: true } },
  "dx_film_edge:alone": { dxFilmEdge: { alone: true } },
  // It is not read without. Dynamsoft's are of 8 to 11 digits, and a few more lengths are as many more ways to be wrong.
  msi: { msi: { lengths: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16] } }
};

/** Images whose recorded value is one reading of a Code 39 among several, scored only under the options that ask for it. */
const INTERPRETED = [
  [/^zxing(?:-cpp\/code39ext-1|\/code39-2)\//, `code_39:ascii`],
  // Code 32: a Code 39 whose six characters are a number in base 32. It is scored under its own name, see MEDICINE.
  [/^zxing-cpp\/code39-1\/code32/, null]
];

const baseOf = (name) => name.split(`:`)[0];

/** What a folder of the black-box sets holds. Anything not named here holds no symbology this decoder reads. */
const FOLDERS = [
  [/^ean13-/, `ean_13`],
  [/^ean8-/, `ean_8`],
  [/^upca-/, `upc_a`],
  [/^upce-/, `upc_e`],
  // The product code beside the two- or five-digit supplement is an EAN-13 or a UPC-A, and which one is in the digits.
  [/^upcean-extension-/, `ean_13`],
  [/^code128-/, `code_128`],
  [/^itf-/, `itf`],
  [/^code39/, `code_39`],
  [/^codabar-/, `codabar`],
  [/^code93-/, `code_93`],
  [/^(?:rss14-|databar(?:Omni|Stk)-)/, `databar`],
  [/^databarltd-/, `databar_limited`],
  [/^telepen-/, `telepen`],
  [/^dxfilmedge-/, `dx_film_edge`],
  [/^(?:rssexpanded(?:stacked)?-|databarExp(?:Stk)?-)/, `databar_expanded`]
];

/**
 * Sets that were not looked at while the reader of a format was written, by format. No run of it touches them unless `--held-out` says so, and then it touches nothing else.
 *
 * Whole folders, chosen by name before any was opened. Both projects have many of the same pictures. One here for `databar` and nine for `databar_expanded` turned out to be in a set that is worked on as well, and 61 of the 64 in `databarExpStk-1` are in the others here.
 */
const HELD_OUT = {
  // Held out for the symbols on two rows. The reader for one row was there before, and had been scored on the first of these.
  databar: [`zxing/rss14-2`, `zxing-cpp/databarStk-1`],
  databar_expanded: [
    `zxing/rssexpanded-2`,
    `zxing-cpp/databarExp-2`,
    `zxing/rssexpandedstacked-1`,
    `zxing-cpp/databarExpStk-1`
  ],
  // All there is of it. The reader was written against encoders.
  databar_limited: [`zxing-cpp/databarltd-1`],
  // Half of them, by their names. They are drawn and then spoilt, not photographed.
  msi: [`dynamsoft/msi-held-out`],
  // All there is of these too. There are no pictures of a Code 11.
  telepen: [`zxing-cpp/telepen-1`],
  code_32: [`zxing-cpp/medicine`],
  pzn: [`zxing-cpp/medicine`],
  // All there is in these sets. The reader was written against encoders, and tried on other photographs.
  dx_film_edge: [`zxing-cpp/dxfilmedge-1`]
};

/** The pictures of a Code 39 that is a medicine number, which are scored under both names: as what it says in the folder it is in, and as the number in a set of their own. */
const MEDICINE = [
  [/^zxing-cpp\/code39-1\/code32/, `code_32`],
  [/^zxing-cpp\/code39-1\/pzn/, `pzn`]
];
const medicineIn = (where) =>
  MEDICINE.find(([pattern]) => pattern.test(where))?.[1];

/**
 * Symbols that are in a picture without its corpus saying so, each checked by eye.
 *
 * The QR photographs are of packaging, and packaging has barcodes. A photograph with two codes in it is labelled with one of them. Reading these is right, and counting them as wrong would hide a real false positive among them.
 */
const ALSO_PRESENT = new Map([
  [`qrcodes/detection/nominal/image092.jpg`, `8033712429090`],
  [`qrcodes/detection/nominal/image111.jpg`, `043000000373`],
  [`qrcodes/detection/nominal/image112.jpg`, `043000000373`],
  [`qrcodes/detection/blurred/image046.jpg`, `025000000591`],
  [`qrcodes/detection/nominal/image066.jpg`, `025000000591`],
  // Two books: the label names the one below.
  [`zxing/ean13-2/23.png`, `9784872348880`],
  // Named for being partial symbols, but these two are whole: an Interleaved 2 of 5 on a label that also prints 0829 and 22-08-76.
  [`zxing/partial/60.png`, `0829220876`],
  [`zxing/partial/61.png`, `0829220876`],
  // The sticker has a second barcode on it, four digits of Interleaved 2 of 5.
  [`zxing/code128-2/37.png`, `9004`],
  [`zxing/code128-2/38.png`, `9004`],
  [`zxing/code128-2/39.png`, `9004`],
  [`zxing/code128-2/40.png`, `9004`],
  [`zxing-cpp/code128-2/37!f.webp`, `9004`],
  // Two symbols of one strip, by its own label, which is read as the first.
  [`zxing-cpp/dxfilmedge-1/1.jpg`, `36-2/20A`]
]);

/** Truth files that disagree with their own photograph. The reason is in `barcodes.mjs`. */
const CORRECTIONS = new Map([
  [`BarcodeDatasets/Dataset2/Foto(839).jpg`, `7321925005431`]
]);

/** Several symbols in one image, so there is no one right answer to score. */
const UNSCORED = /^multi-/;

const IMAGE = /\.(?:png|jpe?g|webp)$/i;

/** One spelling for both sides, since the corpora differ from this decoder and from each other in how they write a value. */
const normalise = (format, text) => {
  if (GTIN.has(format)) {
    // A supplement ("51299" beside a book's code) is a symbol of its own, and is not read. One project writes it after a space and the other runs it on.
    const [code] = text.split(` `);
    // Some record a UPC-E as the eight digits printed under it, and it is reported as the twelve they stand for.
    if (format === `upc_e` && code.length === 8) {
      const digits = [...code].map(Number);
      return `0${expandUpcE(digits.slice(1, 7), digits[0])?.join(``)}`;
    }
    return (code.length > 14 ? code.slice(0, 13) : code).padStart(13, `0`);
  }
  // One project reports the start and stop letters and the other does not.
  if (format === `codabar`) return text.replaceAll(/^[A-D]|[A-D]$/g, ``);
  // One project leaves the dash on, which is what every one of them starts with.
  if (format === `pzn`) return text.replace(/^-/, ``);
  if (format === `databar` || format === `databar_limited`) {
    return text.replace(/^01(?=\d{14}$)/, ``);
  }
  // One project puts the identifiers in parentheses, the other runs everything together, and neither writes the separators.
  if (format === `databar_expanded`) {
    return text.replaceAll(/[()]/g, ``).replaceAll(`\u001D`, ``);
  }
  return text;
};

const sameValue = (entry, read) =>
  normalise(entry.format, entry.expected) ===
  normalise(read.format, read.value);

/** Ground truth beside an image, following both projects' naming. */
const truthFor = async (directory, file) => {
  const stem = file.slice(0, -extname(file).length);
  // "003-4!.webp" is the fourth photograph of what "003.txt" records, and the "!" marks one ZXing-C++ itself cannot read.
  const plain = stem.replace(/!f?$/, ``);
  for (const base of new Set([
    stem,
    plain,
    `${plain}_`,
    plain.replace(/-\w+$/, ``)
  ])) {
    for (const [extension, read] of [
      [`.txt`, (text) => text],
      [`.toml`, (text) => /^TextPlain = "(?<value>.*)"$/m.exec(text)?.[1]]
    ]) {
      const path = join(directory, base + extension);
      if (!existsSync(path)) continue;
      const value = read(await readFile(path, `utf8`));
      if (value !== undefined) return value.replace(/\r?\n$/, ``);
    }
  }
  return null;
};

/** Every picture there is. The drawn ones of an MSI only when it is asked for, so that the other formats are run over what they always were. */
const collect = async (wanted) => {
  const entries = [];

  for (const source of [`zxing`, `zxing-cpp`]) {
    const root = join(CORPUS, source);
    if (!existsSync(root)) continue;
    for (const folder of await readdir(root)) {
      if (UNSCORED.test(folder)) continue;
      const format = FOLDERS.find(([pattern]) => pattern.test(folder))?.[1];
      const directory = join(root, folder);
      for (const file of await readdir(directory)) {
        if (!IMAGE.test(file)) continue;
        entries.push({
          set: `${source}/${folder}`,
          path: join(directory, file),
          format: format ?? null,
          expected: format ? await truthFor(directory, file) : null
        });
        const medicine = medicineIn(`${source}/${folder}/${file}`);
        if (medicine === undefined) continue;
        entries.push({
          set: `zxing-cpp/medicine`,
          path: join(directory, file),
          format: medicine,
          expected: await truthFor(directory, file)
        });
      }
    }
  }

  const artelab = join(CORPUS, `BarcodeDatasets`);
  if (existsSync(artelab)) {
    for (const folder of [`Dataset1`, `Dataset2`]) {
      const directory = join(artelab, folder);
      for (const file of await readdir(directory)) {
        const path = join(directory, file);
        if (!IMAGE.test(file) || !existsSync(`${path}.txt`)) continue;
        entries.push({
          set: `artelab/${folder}`,
          path,
          format: `ean_13`,
          expected:
            CORRECTIONS.get(`BarcodeDatasets/${folder}/${file}`) ??
            ((await readFile(`${path}.txt`, `utf8`)).trim() || null)
        });
      }
    }
  }

  const qr = join(CORPUS, `qrcodes`);
  if (existsSync(qr)) {
    for (const file of await readdir(qr, { recursive: true })) {
      if (!IMAGE.test(file)) continue;
      entries.push({
        set: `boofcv/qrcodes`,
        path: join(qr, file),
        format: null,
        expected: null
      });
    }
  }

  const drawn = join(CORPUS, `dynamsoft`);
  if (wanted.includes(`msi`) && existsSync(drawn)) {
    const manifest = await readFile(join(drawn, `manifest.jsonl`), `utf8`);
    for (const line of manifest.trim().split(`\n`)) {
      const { relative_path: file, ground_truth: truth } = JSON.parse(line);
      if (truth.length !== 1 || truth[0].format !== `MSI_CODE`) continue;
      const [first] = createHash(`sha256`).update(file).digest();
      entries.push({
        set: `dynamsoft/msi-${first % 2 === 0 ? `tune` : `held-out`}`,
        path: join(drawn, file),
        format: `msi`,
        // It records the check digit with the rest, and that is taken off what is read.
        expected: truth[0].text.slice(0, -1)
      });
    }
  }

  return entries;
};

const isHeldOut = (set, run) =>
  run.some((name) => HELD_OUT[baseOf(name)]?.includes(set));

if (isMainThread) {
  setPriority(constants.priority.PRIORITY_LOW);
  const args = process.argv.slice(2);
  const option = (name, fallback) => {
    const index = args.indexOf(`--${name}`);
    return index === -1 ? fallback : args[index + 1];
  };
  const formats = option(`formats`, FORMATS.join(`,`)).split(`,`);
  const together = args.includes(`--together`);
  const budget = Number(option(`budget`, `0`));
  const verbose = args.includes(`--verbose`);
  const heldOut = args.includes(`--held-out`);
  const sample = Number(option(`sample`, `0`));

  let entries = await collect(formats.map(baseOf));
  if (!entries.some(({ set }) => set.startsWith(`zxing`))) {
    console.error(`No black-box sets: run \`yarn corpus:blackbox\` first.`);
    process.exit(1);
  }
  if (args.includes(`--own`)) {
    const own = new Set(formats.map(baseOf));
    entries = entries.filter(({ format }) => own.has(format));
  }

  const runs = together ? [formats] : formats.map((format) => [format]);
  if (heldOut) {
    entries = entries.filter(({ set }) =>
      runs.some((run) => isHeldOut(set, run))
    );
  }
  if (sample > 0 && sample < entries.length) {
    const every = entries.length / sample;
    entries = Array.from(
      { length: sample },
      (_, i) => entries[Math.floor(i * every)]
    );
  }
  const count = Math.min(
    availableParallelism(),
    16,
    Number(option(`workers`, `16`))
  );
  const shards = Array.from({ length: count }, () => []);
  // Interleaved, so no worker is handed a slice made entirely of one expensive set.
  for (const [index, entry] of entries.entries()) {
    shards[index % count].push(entry);
  }

  const started = Date.now();
  let done = 0;
  const results = (
    await Promise.all(
      shards.map(
        (files) =>
          new Promise((resolve, reject) => {
            const worker = new Worker(import.meta.filename, {
              workerData: { files, runs, budget, heldOut }
            });
            worker.on(`message`, (message) => {
              if (Array.isArray(message)) resolve(message);
              else if (++done % 500 === 0) {
                console.error(`${done} of ${entries.length}`);
              }
            });
            worker.on(`error`, reject);
          })
      )
    )
  ).flat();

  const sets = new Map();
  const falsePositives = new Map(formats.map((name) => [name, []]));
  const misreads = [];
  const missed = [];
  let foreign = 0;

  for (const { entry, reads } of results) {
    const asked = (names) =>
      entry.format !== null &&
      (names.includes(entry.format) ||
        (GTIN.has(entry.format) && names.some((name) => GTIN.has(name))));

    for (const [index, run] of runs.entries()) {
      const read = reads[index];
      if (isHeldOut(entry.set, run) !== heldOut) continue;
      const formatsAsked = run.map(baseOf);
      // With one format to a decoder, results go under the name it was asked for by. Together, under what came back.
      const nameOf = (format) =>
        run.length === 1 ? run[0] : run.find((name) => baseOf(name) === format);
      const where = relative(CORPUS, entry.path).replaceAll(`\\`, `/`);

      if (entry.format === `msi` && !formatsAsked.includes(`msi`)) continue;

      // Its other name, which is not what this run asks about.
      const medicine = medicineIn(where);
      if (
        medicine !== undefined &&
        formatsAsked.includes(medicine) !== (entry.format === medicine)
      ) {
        continue;
      }

      const present = read !== null && ALSO_PRESENT.get(where) === read.value;

      if (!asked(formatsAsked)) {
        foreign++;
        if (read !== null && !present) {
          falsePositives
            .get(nameOf(read.format))
            .push(`${where}: ${JSON.stringify(read.value)}`);
        }
        continue;
      }

      // UPC-A images asked for as EAN-13 only: not this run's to read, but a wrong answer still counts.
      const interpreted = INTERPRETED.find(([pattern]) => pattern.test(where));
      if (
        interpreted &&
        entry.format === `code_39` &&
        !run.includes(interpreted[1])
      ) {
        continue;
      }

      const own = formatsAsked.includes(entry.format);
      const right =
        read !== null &&
        entry.expected !== null &&
        (present || sameValue(entry, read));
      const wrong = read !== null && entry.expected !== null && !right;
      if (wrong) {
        misreads.push(
          `${where}: ${nameOf(read.format)} ${JSON.stringify(read.value)}, expected ${JSON.stringify(entry.expected)}`
        );
      }
      if (!own || entry.expected === null) continue;

      const name = nameOf(entry.format);
      const key = `${name} ${entry.set}`;
      const tally = sets.get(key) ?? {
        name,
        set: entry.set,
        total: 0,
        correct: 0,
        wrong: 0
      };
      tally.total++;
      if (right) tally.correct++;
      if (wrong) tally.wrong++;
      if (read === null) missed.push(`${name} ${where}`);
      sets.set(key, tally);
    }
  }

  console.log(
    `format          set                          images  correct  misread`
  );
  for (const format of formats) {
    let total = 0;
    let correct = 0;
    for (const tally of [...sets.values()].toSorted((a, b) =>
      a.set.localeCompare(b.set)
    )) {
      if (tally.name !== format) continue;
      total += tally.total;
      correct += tally.correct;
      console.log(
        `${format.padEnd(15)} ${tally.set.padEnd(28)} ${String(tally.total).padStart(6)} ${String(tally.correct).padStart(8)} ${String(tally.wrong).padStart(8)}`
      );
    }
    console.log(
      `${format.padEnd(15)} ${`TOTAL`.padEnd(28)} ${String(total).padStart(6)} ${String(correct).padStart(8)}  = ${total === 0 ? `-` : ((correct / total) * 100).toFixed(1)}%, ${falsePositives.get(format).length} false positives\n`
    );
  }

  console.log(
    `${entries.length} images, ${foreign} reads attempted where the format is not present, budget ${budget || `none`}, ${((Date.now() - started) / 1000).toFixed(1)}s`
  );

  for (const [title, list] of [
    [`misreads`, misreads],
    ...[...falsePositives].map(([format, reads]) => [
      `false positives, ${format}`,
      reads
    ]),
    ...(verbose ? [[`missed`, missed]] : [])
  ]) {
    if (list.length === 0) continue;
    console.log(`\n${list.length} ${title}`);
    for (const line of list.toSorted()) console.log(`  ${line}`);
  }
} else {
  const { files, runs, budget, heldOut } = workerData;
  const decoders = runs.map((run) =>
    createLinearDecoder({
      ...Object.assign({}, ...run.map((name) => VARIANTS[name])),
      formats: run.map(baseOf),
      timeBudgetMs: budget
    })
  );

  const results = [];
  for (const entry of files) {
    const { data, info } = await sharp(entry.path, { limitInputPixels: 1e8 })
      // Transparent backgrounds are drawn on white, as a page would show them.
      .flatten({ background: `#fff` })
      .resize(1600, null, { withoutEnlargement: true })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const image = toGray(new Uint8ClampedArray(data), info.width, info.height);
    results.push({
      entry,
      reads: decoders.map((decoder, index) => {
        if (isHeldOut(entry.set, runs[index]) !== heldOut) return null;
        const symbol = decoder.decode(image);
        return symbol && { format: symbol.format, value: symbol.value };
      })
    });
    parentPort.postMessage(`done`);
  }

  parentPort.postMessage(results);
}
