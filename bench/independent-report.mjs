/**
 * Score the readings `bench/independent.mjs` saved, as Markdown tables.
 *
 * Every table counts correct / wrong text / not decoded. A reading is correct when it matches any symbol the source records for that image, in a format the decoder was asked for, and wrong otherwise. Where the image holds no symbol of the decoder's formats, a reading that matches nothing is a false positive instead.
 *
 * Usage: node bench/independent-report.mjs [set ...] [--wrong-only] [--label new]
 *
 * `--label` names the runs of the build to set against 0.1.0, whose own are labelled `old`.
 */

import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
// From the source: the package has no reason to export it, and Node strips the types.
import { expandUpcE } from "../src/linear/patterns.ts";

const RESULTS = join(import.meta.dirname, `..`, `results`, `independent`);
const labelAt = process.argv.indexOf(`--label`);
const LABEL = labelAt === -1 ? `new` : process.argv[labelAt + 1];
const RUNS = [
  [`old`, 0],
  [LABEL, 0],
  [LABEL, 1000],
  [LABEL, 120]
];
const SETS = [
  `jsqr`,
  `opencv-qr`,
  `csqr-d`,
  `curved-surfaces`,
  `qr-deb-trl`,
  `dynamsoft`
];

const FORMAT = {
  EAN_13: `ean_13`,
  EAN_8: `ean_8`,
  UPC_A: `upc_a`,
  UPC_E: `upc_e`,
  CODE_128: `code_128`,
  GS1_128: `code_128`,
  ITF: `itf`,
  CODE_39: `code_39`,
  CODABAR: `codabar`,
  CODE_93: `code_93`,
  QR_CODE: `qr_code`,
  qr_code: `qr_code`
};
const GTIN = new Set([`ean_13`, `ean_8`, `upc_a`, `upc_e`]);

/** What each decoder was asked for. */
const ASKED = {
  qr: [`qr_code`],
  default: [`ean_13`, `ean_8`, `upc_a`],
  "itf:any-length": [`itf`],
  ...Object.fromEntries(
    [
      `ean_13`,
      `ean_8`,
      `upc_a`,
      `upc_e`,
      `code_128`,
      `itf`,
      `code_39`,
      `codabar`,
      `code_93`,
      `databar`
    ].map((name) => [name, [name]])
  )
};

const family = (format) => (GTIN.has(format) ? `gtin` : format);

const normalise = (format, text) => {
  if (GTIN.has(format)) {
    if (format === `upc_e` && text.length === 8) {
      const digits = [...text].map(Number);
      return `0${expandUpcE(digits.slice(1, 7), digits[0])?.join(``)}`;
    }
    return text.padStart(13, `0`);
  }
  if (format === `codabar`) return text.replaceAll(/^[A-D]|[A-D]$/g, ``);
  // Ground truth writes GS1 application identifiers in brackets, and a reader sends the separator.
  if (format === `code_128`) {
    return /^\(\d\d/.test(text)
      ? text.replaceAll(/\((?<ai>\d{2,4})\)/g, `$<ai>`)
      : text.replaceAll(`\u001d`, ``);
  }
  return text.replace(/^\uFEFF/, ``).replace(/[\r\n]+$/, ``);
};

const matches = (symbol, read) => {
  const format = FORMAT[symbol.format];
  return (
    format !== undefined &&
    family(format) === family(read.format) &&
    normalise(format, symbol.text) === normalise(read.format, read.value)
  );
};

/** `correct`, `wrong`, `none`, or `false` for a false positive; `quiet` where there was nothing to read and nothing came back. */
const outcome = (entry, decoder) => {
  const read = entry.reads[decoder];
  if (read === undefined) return null;
  if (read?.error) return `error`;
  const relevant = entry.truth.some((symbol) =>
    ASKED[decoder].includes(FORMAT[symbol.format])
  );
  if (read === null) return relevant ? `none` : `quiet`;
  if (entry.truth.some((symbol) => matches(symbol, read))) return `correct`;
  return relevant ? `wrong` : `false`;
};

const table = (head, rows) =>
  [head, head.map(() => `---`), ...rows]
    .map((row) => `| ${row.join(` | `)} |`)
    .join(`\n`);

const runName = (run) =>
  run.label === `old` ? `0.1.0` : `new ${run.budget || `no budget`}`;

const load = async (set) => {
  const runs = [];
  for (const [label, budget] of RUNS) {
    const path = join(RESULTS, `${set}.${label}.${budget}.json`);
    if (!existsSync(path)) continue;
    const data = JSON.parse(await readFile(path, `utf8`));
    runs.push({
      label,
      budget,
      results: data.results,
      byFile: new Map(data.results.map((entry) => [entry.file, entry]))
    });
  }
  return runs;
};

/** One row for a group of files: how one decoder did on them in every run. */
const tally = (runs, files, decoder) =>
  runs.map((run) => {
    const counts = { correct: 0, wrong: 0, none: 0, error: 0 };
    let asked = false;
    for (const file of files) {
      const result = outcome(run.byFile.get(file), decoder);
      if (result === null) continue;
      asked = true;
      if (result === `false`) counts.wrong++;
      else if (result === `quiet`) counts.none++;
      else counts[result]++;
    }
    if (!asked) return `n/a`;
    const errors = counts.error ? `, ${counts.error} errors` : ``;
    return `${counts.correct} / ${counts.wrong} / ${counts.none}${errors}`;
  });

const groupBy = (entries, key) => {
  const groups = new Map();
  for (const entry of entries) {
    for (const name of [key(entry)].flat()) {
      if (name === undefined || name === null) continue;
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name).push(entry.file);
    }
  }
  return [...groups].toSorted((a, b) =>
    a[0].localeCompare(b[0], `en`, { numeric: true })
  );
};

const groupTable = (title, runs, groups, decoderFor) =>
  `\n#### ${title}\n\n${table(
    [`group`, `images`, ...runs.map(runName)],
    groups.map(([name, files]) => [
      name,
      files.length,
      ...tally(runs, files, decoderFor(name))
    ])
  )}`;

const qrReport = (set, runs, entries) => {
  const scored = entries.filter((e) => e.truth && !e.excluded);
  const unlabelled = entries.filter((e) => !e.truth);
  console.log(
    `\n### ${set}\n\n${entries.length} images: ${scored.length} scored, ${unlabelled.length} with no recorded text, ${entries.length - scored.length - unlabelled.length} excluded. Cells are correct / wrong / not decoded.`
  );
  const all = [[`all scored`, scored.map((e) => e.file)]];
  const keys = [...new Set(scored.flatMap((e) => Object.keys(e.groups)))];
  const groups = [
    ...all,
    ...keys
      .filter((key) => key !== `symbol`)
      .flatMap((key) => groupBy(scored, (e) => e.groups[key]))
  ];
  if (scored.length > 0) {
    console.log(groupTable(`Scored`, runs, groups, () => `qr`));
  }
  if (unlabelled.length > 0) {
    const decoded = [
      [`all unlabelled`, unlabelled.map((e) => e.file)],
      ...[`folder`, `set`, `deformation`].flatMap((key) =>
        groupBy(unlabelled, (e) => e.groups[key])
      )
    ];
    console.log(
      `\n#### No recorded text: images decoded\n\n${table(
        [`group`, `images`, ...runs.map(runName)],
        decoded.map(([name, files]) => [
          name,
          files.length,
          ...runs.map(
            (run) =>
              files.filter(
                (file) => run.byFile.get(file).reads.qr?.value !== undefined
              ).length
          )
        ])
      )}`
    );
  }

  // Readings of the same printed symbol ought to agree, which is some check where no text is recorded.
  const symbols = groupBy(entries, (e) => e.groups.symbol);
  if (symbols.length > 0) {
    console.log(`\n#### Distinct texts read from each printed symbol\n`);
    for (const [name, files] of symbols) {
      const counts = new Map();
      for (const run of runs) {
        for (const file of files) {
          const value = run.byFile.get(file).reads.qr?.value;
          if (value !== undefined) {
            counts.set(value, (counts.get(value) ?? new Set()).add(file));
          }
        }
      }
      console.log(
        `- ${name}: ${[...counts].map(([value, f]) => `${JSON.stringify(value)} (${f.size} of ${files.length})`).join(`, `) || `none read`}`
      );
    }
  }
};

const scoredDirectory = (name) => FORMAT[name] !== undefined;
/** The decoder for the symbology a directory holds. */
const own = (directory) => (directory === `QR_CODE` ? `qr` : FORMAT[directory]);

const dynamsoftReport = (runs, entries) => {
  console.log(
    `\n### dynamsoft\n\n${entries.length} images. Cells are correct / wrong / not decoded, using the decoder for the labelled symbology alone.`
  );
  const directories = groupBy(entries, (e) => e.groups.directory).filter(
    ([name]) => scoredDirectory(name)
  );
  console.log(groupTable(`By symbology`, runs, directories, own));

  const single = entries.filter((e) => e.truth.length === 1);
  console.log(
    groupTable(
      `By symbology, images with one symbol`,
      runs,
      groupBy(single, (e) => e.groups.directory).filter(([name]) =>
        scoredDirectory(name)
      ),
      own
    )
  );

  console.log(
    groupTable(
      `ITF asked for every even length, no check digit`,
      runs,
      directories.filter(([name]) => name === `ITF`),
      () => `itf:any-length`
    )
  );
  console.log(
    groupTable(
      `Default decoder (EAN-13, UPC-A, EAN-8)`,
      runs,
      directories.filter(([name]) =>
        [`EAN_13`, `EAN_8`, `UPC_A`, `UPC_E`].includes(name)
      ),
      () => `default`
    )
  );

  // Across symbologies, each image is judged by the decoder for its own.
  // What both builds can read, so that the two are compared over the same images.
  const shared = [`EAN_13`, `EAN_8`, `UPC_A`, `UPC_E`, `QR_CODE`];
  const across = (title, key, supported = scoredDirectory) => {
    const eligible = entries.filter((e) => supported(e.groups.directory));
    const rows = groupBy(eligible, key).map(([name, files]) => {
      const cells = runs.map((run) => {
        const counts = { correct: 0, wrong: 0, none: 0, error: 0 };
        let asked = 0;
        for (const file of files) {
          const entry = run.byFile.get(file);
          const result = outcome(entry, own(entry.groups.directory));
          if (result === null) continue;
          asked++;
          counts[result]++;
        }
        const share = ((counts.correct / asked) * 100).toFixed(1);
        return `${counts.correct} / ${counts.wrong} / ${counts.none} (${share}% of ${asked})`;
      });
      return [name, files.length, ...cells];
    });
    console.log(
      `\n#### ${title}\n\n${table([`group`, `images`, ...runs.map(runName)], rows)}`
    );
  };
  const keys = {
    scenario: (e) => e.groups.scenario,
    blur: (e) =>
      e.groups.effects.some((x) => /blur/.test(x)) ? `blur` : `no blur`,
    rotation: (e) =>
      e.groups.effects.some((x) => /rotation/.test(x))
        ? `rotation`
        : `no rotation`,
    "symbols in the image": (e) => (e.truth.length === 1 ? `one` : `several`)
  };
  for (const [name, key] of Object.entries(keys)) {
    across(`All supported symbologies, by ${name}`, key);
    across(`QR and EAN/UPC only, by ${name}`, key, (directory) =>
      shared.includes(directory)
    );
  }
  across(
    `QR alone, by scenario`,
    keys.scenario,
    (directory) => directory === `QR_CODE`
  );
  console.log(
    groupTable(
      `Mixed-symbology images, QR decoder`,
      runs,
      groupBy(
        entries.filter(
          (e) =>
            e.groups.directory === `MIXED_SYMBOLOGIES` &&
            e.truth.some((s) => s.format === `QR_CODE`)
        ),
        () => `mixed with a QR`
      ),
      () => `qr`
    )
  );

  console.log(`\n#### False positives\n`);
  const rows = Object.keys(ASKED).map((decoder) => [
    decoder,
    ...runs.map((run) => {
      let negatives = 0;
      let others = 0;
      let tried = 0;
      for (const entry of run.results) {
        const result = outcome(entry, decoder);
        if (result !== `false` && result !== `quiet`) continue;
        tried++;
        if (result !== `false`) continue;
        if (entry.truth.length === 0) negatives++;
        else others++;
      }
      return tried === 0 ? `n/a` : `${negatives} + ${others} of ${tried}`;
    })
  ]);
  console.log(
    `Cells are false positives on the 200 negatives + on images of other symbologies, out of every image with nothing for the decoder to read.\n\n${table([`decoder`, ...runs.map(runName)], rows)}`
  );
};

const wrongList = (set, runs) => {
  const found = new Map();
  for (const run of runs) {
    for (const entry of run.results) {
      if (!entry.truth || entry.excluded) continue;
      for (const decoder of Object.keys(entry.reads)) {
        const result = outcome(entry, decoder);
        if (result !== `wrong` && result !== `false`) continue;
        const read = entry.reads[decoder];
        const key = JSON.stringify([entry.file, read.format, read.value]);
        if (!found.has(key)) {
          found.set(key, { entry, read, by: new Set(), kind: result });
        }
        found.get(key).by.add(`${runName(run)} [${decoder}]`);
      }
    }
  }
  console.log(`\n${set}: ${found.size} distinct wrong readings`);
  for (const { entry, read, by, kind } of [...found.values()].toSorted((a, b) =>
    a.entry.file.localeCompare(b.entry.file)
  )) {
    const expected = entry.truth.map(
      (s) => `${s.format} ${JSON.stringify(s.text)}`
    );
    console.log(
      `- ${kind} ${entry.file} got ${read.format} ${JSON.stringify(read.value)} expected ${expected.slice(0, 4).join(`, `) || `nothing`}${expected.length > 4 ? ` and ${expected.length - 4} more` : ``} {${entry.groups.scenario ?? ``}} by ${[...by].join(`; `)}`
    );
  }

  // Two readers that disagree cannot both be right, whether or not the text is recorded.
  const disagreements = [];
  for (const entry of runs[0]?.results ?? []) {
    const values = new Set();
    for (const run of runs) {
      const value = run.byFile.get(entry.file).reads.qr?.value;
      if (value !== undefined) values.add(value);
    }
    if (values.size > 1) {
      disagreements.push(
        `- ${entry.file}: ${runs.map((run) => `${runName(run)} ${JSON.stringify(run.byFile.get(entry.file).reads.qr?.value ?? null)}`).join(`, `)}`
      );
    }
  }
  console.log(
    `${set}: ${disagreements.length} images read differently by different runs`
  );
  for (const line of disagreements) console.log(line);
};

const args = process.argv.slice(2);
const wrongOnly = args.includes(`--wrong-only`);
const named = args.filter(
  (arg, i) => !arg.startsWith(`--`) && args[i - 1] !== `--label`
);

for (const set of named.length > 0 ? named : SETS) {
  const runs = await load(set);
  if (runs.length === 0) continue;
  if (!wrongOnly) {
    if (set === `dynamsoft`) dynamsoftReport(runs, runs[0].results);
    else qrReport(set, runs, runs[0].results);
  }
  wrongList(set, runs);
}
