/**
 * How often a small symbol that is out of focus is read as something it is not.
 *
 * `cropped.mjs` hands the symbologies rows of widths, rounded to pixels, and a blur is not that: it moves every edge of a narrow run a little, in all rows alike, so agreement between rows is no defence. This draws the light a blurred symbol gives off, stores it the way a camera does, and hands the picture to the whole decoder.
 *
 * Whatever comes back that is not what the symbol says is wrong, unless a perfect picture of it says the same: some bars mean one thing in one format and another in the next, and no reader can tell. Those are counted as `also`. Coming back empty is right. Half of the product codes are made of 1, 2, 7 and 8 alone, which differ from each other only in how thick their bars are.
 *
 * Scored three times. `everything` is the reader for product codes, over every kind of symbol. `each its own` gives the other symbologies to their own readers, each to all of them, so a symbol is a chance for one to read it right and for five to take it for theirs. `the newest` is Code 11, MSI, Telepen and the medicine numbers, whose readers are given every kind of symbol, and whose symbols are given to every reader. They come last, so that the others are the symbols they always were.
 *
 * Usage:
 *   node bench/blurred.mjs                    20,000 symbols of each kind
 *   node bench/blurred.mjs --count 300000     more of them
 *   node bench/blurred.mjs --seed 2           others
 *   node bench/blurred.mjs --dist <path>      another build, to compare
 *   node bench/blurred.mjs --all              every wrong reading, not the first two of a kind
 *   node bench/blurred.mjs --only "upc_a of twins"   one kind of symbol
 *   node bench/blurred.mjs --newest           the last of the three alone
 *   node bench/blurred.mjs --scale 2,3        other sizes, in pixels per module
 *   node bench/blurred.mjs --held-out         the newest, seen in other ways: for scoring once
 *   node bench/blurred.mjs --glare            the newest, with a lamp mirrored in one end
 *
 * Symbols are drawn at 1.5 to 5 pixels per module, blurred by a tenth of a module to a whole one, leaning by up to eight degrees, with ink spread, noise, uneven light and a camera's own sharpening. One in four runs off the frame. The newest are drawn with wide elements of two to three modules. Held out, the symbol is turned away from the camera, which is moving, the ink is spread further and there is a reflection across it. With `--glare` it is nearly in focus, and a stronger reflection near one end turns what is there white.
 *
 * An MSI has to be told its lengths. It is told every one that is drawn, from 4 to 13 digits, and with `--glare` the three that are drawn there.
 */
// oxlint-disable no-bitwise -- a random number generator IS bitwise arithmetic.

import { availableParallelism, constants, setPriority } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  Worker,
  isMainThread,
  parentPort,
  workerData
} from "node:worker_threads";
import {
  encodeCodabar,
  encodeCode128,
  encodeCode39,
  encodeCode93,
  encodeEAN13,
  encodeEAN8,
  encodeGS1DataBarExpanded,
  encodeGS1DataBarLimited,
  encodeGS1DataBarOmni,
  encodeITF,
  encodeUPCA,
  encodeUPCE
} from "etiket";

import { MSI_LENGTHS, raw } from "./bwip.mjs";
import { elementsFrom, runTogether, written } from "./gs1.mjs";

const QUIET = 10;
const HEIGHT = 72;
/** Samples of light to a pixel, before the picture is made of them. */
const FINE = 4;

/** `sfc32`. A generator with 32 bits of state repeats itself within one run of this. */
const randoms = (seed) => {
  let [a, b, c, d] = [seed | 0, 0x9e3779b9 | 0, 0x243f6a88, 1];
  const next = () => {
    const sum = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = ((c << 21) | (c >>> 11)) + sum;
    return (sum >>> 0) / 4_294_967_296;
  };
  for (let i = 0; i < 20; i++) next();
  return next;
};

/** A symbol and what it says. */
const make = (encode, value) => [encode(value), value];

const sourcesFor = (next, checkDigit) => {
  const below = (count) => Math.floor(next() * count);
  const digits = (length) => Array.from({ length }, () => below(10)).join(``);
  const twins = (length) =>
    Array.from({ length }, () => [1, 2, 7, 8][below(4)]).join(``);
  const checked = (text) => text + checkDigit(Array.from(text, Number));

  return {
    ean_13: () => make(encodeEAN13, checked(1 + below(9) + digits(11))),
    "ean_13 of twins": () => make(encodeEAN13, checked(twins(12))),
    upc_a: () => make(encodeUPCA, checked(digits(11))),
    "upc_a of twins": () => make(encodeUPCA, checked(twins(11))),
    ean_8: () => make(encodeEAN8, checked(digits(7))),
    "ean_8 of twins": () => make(encodeEAN8, checked(twins(7))),
    // What it says is the expanded code, so only its format is compared.
    upc_e: () => [encodeUPCE(`0${digits(6)}`), null],
    code_128: () => make(encodeCode128, digits(4 + 2 * below(8))),
    code_39: () => make(encodeCode39, digits(3 + below(8))),
    code_93: () => make(encodeCode93, digits(3 + below(8))),
    codabar: () => make(encodeCodabar, digits(4 + below(10))),
    itf: () => make(encodeITF, checked(digits(13))),
    databar: () => make(encodeGS1DataBarOmni, checked(`0${digits(12)}`)),
    databar_expanded: () => {
      const elements = elementsFrom(below, digits, checked);
      return [
        encodeGS1DataBarExpanded(written(elements)),
        runTogether(elements)
      ];
    },
    databar_limited: () =>
      make(encodeGS1DataBarLimited, checked(below(2) + digits(12)))
  };
};

/** The symbols of the newest formats, by what they say. */
const newestFor = (next, lengths) => {
  const below = (count) => Math.floor(next() * count);
  const digits = (length) => Array.from({ length }, () => below(10)).join(``);
  /** Widths whose wide elements are of two to three modules, as the descriptions allow. */
  const drawn = (symbology, text, options) => {
    const wide = 2 + next();
    return raw(symbology, text, options).map((width) =>
      width > 1 ? wide : width
    );
  };
  const checked = { includecheck: true };

  return {
    code_11: () => {
      const text = digits(3 + below(13));
      return [drawn(`code11`, text, checked), text];
    },
    msi: () => {
      const text = digits(lengths[below(lengths.length)]);
      return [drawn(`msi`, text, { ...checked, checktype: `mod10` }), text];
    },
    telepen: () => {
      const text = String.fromCharCode(
        ...Array.from({ length: 1 + below(12) }, () => 32 + below(95))
      );
      return [drawn(`telepen`, text), text];
    },
    // What is before the check digit is compared.
    code_32: () => {
      const text = digits(8);
      return [drawn(`code32`, text), `A${text}`];
    },
    pzn: () => {
      // Without one whose check is ten, which cannot be drawn.
      const text = digits(7);
      const sum = Array.from(text, Number).reduce(
        (total, digit, i) => total + digit * (i + 1),
        0
      );
      return sum % 11 === 10
        ? [drawn(`pzn`, `2758089`, { pzn8: true }), `2758089`]
        : [drawn(`pzn`, text, { pzn8: true }), text];
    }
  };
};

/** The encoders disagree on whether a symbol is widths or modules. */
const widthsOf = (encoded) => {
  const bars = Array.from(encoded.bars ?? encoded, Number);
  if (!bars.every((bar) => bar < 2)) return bars;
  return bars
    .join(``)
    .match(/1+|0+/g)
    .map((run) => run.length);
};

/** Light across a symbol, `FINE` samples to a pixel, once a lens has spread it. */
const lineOf = (widths, { scale, blur, disc, growth, low, high }) => {
  const total = widths.reduce((sum, width) => sum + width, 0);
  const line = new Float64Array(
    Math.ceil((total + 2 * QUIET) * scale * FINE)
  ).fill(high);
  // What one edge looks like, seen through a gaussian or through the round opening of a lens. A pixel is a small blur too.
  const deviation = Math.hypot(blur * scale, 0.29) * FINE;
  const reach = Math.ceil(deviation * (disc ? 2 : 4));
  const edge = new Float64Array(2 * reach + 1);
  let sum = 0;
  for (let i = -reach; i <= reach; i++) {
    sum += disc
      ? Math.sqrt(Math.max(0, 1 - (i / reach) ** 2))
      : Math.exp(-((i / deviation) ** 2) / 2);
    edge[i + reach] = sum;
  }
  let position = QUIET;
  for (let i = 0; i <= widths.length; i++) {
    const sign = i % 2 === 0 ? -1 : 1;
    const at = Math.round((position + (sign * growth) / 2) * scale * FINE);
    for (let x = Math.max(0, at - reach); x < line.length; x++) {
      const share = x > at + reach ? 1 : edge[x - at + reach] / sum;
      line[x] += sign * (high - low) * share;
    }
    position += widths[i] ?? 0;
  }
  return line;
};

/** Widths as they are on a label turned away from the camera, which are smaller at one end. */
const turned = (widths, tilt) => {
  const total = widths.reduce((sum, width) => sum + width, 0);
  let position = 0;
  return widths.map((width) => {
    const along = (position + width / 2) / total;
    position += width;
    return width * (1 + tilt * (along - 0.5));
  });
};

/** What a line of light comes to while the camera moves `length` samples along it, with a lamp mirrored somewhere in it. */
const disturbed = (line, length, lamp) => {
  const moved = new Float64Array(line.length);
  let sum = line[0] * length;
  for (let x = 0; x < line.length; x++) {
    sum += line[x] - line[Math.max(0, x - length)];
    const along = x / line.length - lamp.at;
    moved[x] = Math.min(
      1,
      sum / length + lamp.light * Math.exp(-((along / lamp.width) ** 2))
    );
  }
  return moved;
};

const photograph = (drawn, next, grain, sizes, { heldOut, glare }) => {
  const between = (from, to) => from + (to - from) * next();
  const scale = between(...sizes);
  const widths = heldOut ? turned(drawn, between(-0.35, 0.35)) : drawn;
  let line = lineOf(widths, {
    scale,
    blur: glare ? between(0.05, 0.5) : between(0.1, 1),
    disc: next() < 0.5,
    growth: heldOut ? between(-0.35, 0.35) : between(-0.25, 0.25),
    low: between(0.03, 0.15),
    high: between(0.5, 0.9)
  });
  if (heldOut) {
    const length = Math.max(1, Math.round(between(0, 0.8) * scale * FINE));
    const lamp = {
      at: next(),
      light: between(0, 0.5),
      width: between(0.03, 0.2)
    };
    line = disturbed(line, length, lamp);
  }
  if (glare) {
    line = disturbed(line, 1, {
      at: next() < 0.5 ? between(-0.05, 0.35) : between(0.65, 1.05),
      light: between(0.5, 6),
      width: between(0.04, 0.2)
    });
  }
  const lean = Math.tan(between(-8, 8) * (Math.PI / 180));
  const noise = between(0, 3);
  const falloff = between(-0.3, 0.3);
  const curve = 1 / between(1.8, 2.6);
  const crisp = next() < 0.5 ? between(0, 0.5) : 0;
  const whole = Math.ceil(line.length / FINE);
  // Cut like the edge of a frame does, or with room around it for the lean.
  const cut = next() < 0.25 ? between(0.05, 0.5) : 0;
  const width = Math.ceil(whole * (1 - cut)) + (cut > 0 ? 0 : 12);
  const left = cut > 0 && next() < 0.5 ? whole - width : cut > 0 ? 0 : -6;

  const data = new Uint8ClampedArray(width * HEIGHT);
  for (let y = 0; y < HEIGHT; y++) {
    const from = left + (y - HEIGHT / 2) * lean;
    const at = Math.floor(next() * (grain.length - width));
    const stored = (x) => {
      const place = Math.round((from + x) * FINE);
      const light = line[Math.max(0, Math.min(line.length - 1, place))];
      return 255 * (light * (1 + falloff * (x / width - 0.5))) ** curve;
    };
    let [before, here] = [stored(-1), stored(0)];
    for (let x = 0; x < width; x++) {
      const after = stored(x + 1);
      data[y * width + x] =
        here * (1 + 2 * crisp) -
        crisp * (before + after) +
        noise * grain[at + x];
      [before, here] = [here, after];
    }
  }
  return { data, width, height: HEIGHT };
};

/** The symbol as it was meant to be seen, for asking whether its bars say two things. */
const crisp = (widths) => {
  const line = [0, ...widths, 0].flatMap((width, i) =>
    Array.from({ length: Math.round((width || QUIET) * 8) }, () =>
      i % 2 === 0 ? 255 : 0
    )
  );
  const data = new Uint8ClampedArray(line.length * 16);
  for (let y = 0; y < 16; y++) data.set(line, y * line.length);
  return { data, width: line.length, height: 16 };
};

// A product code is the same number however many zeros it is written with.
const bare = (value) => value.replace(/^0+(?=\d)/, ``);

if (isMainThread) {
  // This runs for minutes to an hour on every core it is given. At the lowest priority, whatever else the machine is doing goes first.
  setPriority(constants.priority.PRIORITY_LOW);
  const args = process.argv.slice(2);
  const option = (name, fallback) => {
    const index = args.indexOf(name);
    return index === -1 ? fallback : args[index + 1];
  };
  const count = Number(option(`--count`, `20000`));
  const seed = Number(option(`--seed`, `1`));
  const only = option(`--only`, null);
  const sizes = option(`--scale`, `1.5,5`).split(`,`).map(Number);
  const heldOut = args.includes(`--held-out`);
  const glare = args.includes(`--glare`);
  const newest = heldOut || glare || args.includes(`--newest`);
  const shown = args.includes(`--all`) ? Infinity : 2;
  const dist = path.resolve(
    option(`--dist`, fileURLToPath(new URL(`../dist`, import.meta.url)))
  );
  const shards = Math.min(availableParallelism(), 16);
  const parts = await Promise.all(
    Array.from(
      { length: shards },
      (_, shard) =>
        new Promise((resolve, reject) => {
          const worker = new Worker(import.meta.filename, {
            workerData: {
              dist,
              seed,
              shard,
              only,
              sizes,
              heldOut,
              glare,
              newest,
              count: Math.ceil(count / shards)
            }
          });
          worker.on(`message`, resolve);
          worker.on(`error`, reject);
        })
    )
  );

  let heading = ``;
  for (const key of Object.keys(parts[0])) {
    const [reader, kind] = key.split(`: `);
    if (reader !== heading) {
      heading = reader;
      console.log(`\n${reader.padEnd(17)}   drawn    read   wrong    also`);
    }
    const tallies = parts.map((part) => part[key]);
    const sum = (field) =>
      tallies.reduce((total, tally) => total + tally[field], 0);
    const wrong = tallies.flatMap((tally) => tally.wrong);
    console.log(
      `${kind.padEnd(17)} ${String(sum(`drawn`)).padStart(7)} ${String(sum(`read`)).padStart(7)} ${String(wrong.length).padStart(7)} ${String(sum(`also`)).padStart(7)}  ${wrong.slice(0, shown).join(`, `)}`
    );
  }
} else {
  const { dist, seed, shard, only, sizes, heldOut, glare, newest, count } =
    workerData;
  const {
    checkDigit,
    codabar,
    code11,
    code128,
    code39,
    code93,
    composeLinearDecoder,
    databar,
    databarExpanded,
    databarLimited,
    eanUpc,
    itf,
    msi,
    telepen
  } = await import(pathToFileURL(path.join(dist, `linear/index.mjs`)).href);
  const next = randoms(seed * 104_729 + shard * 7919);
  const grain = Float64Array.from(
    { length: 1 << 16 },
    () =>
      Math.sqrt(-2 * Math.log(next() || 1e-12)) * Math.cos(2 * Math.PI * next())
  );
  // Product codes only, and no other reader to find the right answer first: what is asked is what they make of everything else.
  const reader = eanUpc({ formats: [`ean_13`, `ean_8`, `upc_a`, `upc_e`] });
  const others = [
    code128(),
    code39(),
    code93(),
    codabar(),
    itf(),
    databar(),
    databarExpanded(),
    databarLimited()
  ];

  const lengths = glare
    ? MSI_LENGTHS
    : Array.from({ length: 10 }, (_, i) => i + 4);
  const batch = code11
    ? [
        code11(),
        msi({ lengths }),
        telepen(),
        code39({ formats: [`code_32`, `pzn`] })
      ]
    : [];
  const old = sourcesFor(next, checkDigit);
  const groups = [
    { name: `everything`, symbologies: [reader], sources: old },
    { name: `each its own`, symbologies: others, sources: old },
    { name: `the newest`, symbologies: batch, sources: old },
    {
      name: `the newest`,
      symbologies: [reader, ...others, ...batch],
      sources: newestFor(next, lengths)
    }
  ].slice(newest ? 2 : 0);

  const tallies = {};
  for (const { name, symbologies, sources } of groups) {
    const alone = symbologies.map((symbology) =>
      composeLinearDecoder({ symbologies: [symbology], timeBudgetMs: 0 })
    );
    for (const [kind, draw] of Object.entries(sources)) {
      if (only !== null && kind !== only) continue;
      const tally = { drawn: count, read: 0, also: 0, wrong: [] };
      tallies[`${name}: ${kind}`] = tally;
      for (let i = 0; i < count; i++) {
        const [encoded, value] = draw();
        const widths = widthsOf(encoded);
        const image = photograph(widths, next, grain, sizes, {
          heldOut,
          glare
        });
        for (const decoder of alone) {
          const symbol = decoder.decode(image);
          if (symbol === null) continue;
          const right =
            value === null || kind === `code_32` || kind === `pzn`
              ? symbol.format === kind && symbol.value.startsWith(value ?? ``)
              : bare(symbol.value) === bare(value);
          if (right) tally.read++;
          else if (decoder.decode(crisp(widths))?.value === symbol.value) {
            tally.also++;
          } else {
            tally.wrong.push(`${value} -> ${symbol.value} (${symbol.format})`);
          }
        }
      }
    }
  }
  parentPort.postMessage(tallies);
}
