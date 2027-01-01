/**
 * Recognition and wrong text on drawings of Han Xin symbols, and with `--false-reads` on every image in the corpus.
 *
 * No photographs of such symbols were found, so there is nothing here to say how well a camera does. Each picture is drawn: a symbol of a random kind on a sheet of paper, as a pinhole camera sees it, with one thing or another wrong with it. The same seed always draws the same pictures.
 *
 * Text that differs from what was drawn in any way counts as wrong, and is always listed.
 *
 * Two kinds of set. The development sets were looked at while the decoder was written, so their scores flatter it. The held-out ones are drawn by another encoder, from another seed and with other things wrong with them. They were not looked at, and are only scored when asked for, so that they stay that way.
 *
 * Usage:
 *   node bench/hanxin.mjs                 the development sets
 *   node bench/hanxin.mjs --held-out      the held-out sets
 *   node bench/hanxin.mjs --false-reads   every image in the corpus that is not of a Han Xin symbol
 *   node bench/hanxin.mjs --set blurred   one set of those, or with --false-reads one folder of the corpus
 *   node bench/hanxin.mjs --count 200     so many pictures to a set
 *   node bench/hanxin.mjs --sample 500    only so many images in all, the same ones every time
 *   node bench/hanxin.mjs --seed 5        other pictures of the development sets
 *   node bench/hanxin.mjs --budget 120    with a time budget, which is otherwise off
 *   node bench/hanxin.mjs --workers 1     on so many threads, 16 at most. A budget is only a fair one on a machine that is not full.
 *   node bench/hanxin.mjs --dist <folder> with another build of the library
 *   node bench/hanxin.mjs --save <folder> write the pictures that were missed
 *   node bench/hanxin.mjs --verbose       list what was missed as well
 *
 * Everything in the corpus takes hours, so sample it. Each wrong read is printed as it is found, and a run that is stopped has still said something.
 */

import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir } from "node:fs/promises";
import { availableParallelism, constants, setPriority } from "node:os";
import { join, relative, resolve as absolute } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  Worker,
  isMainThread,
  parentPort,
  workerData
} from "node:worker_threads";
import bwipjs from "bwip-js/node";
import { encodeHanXin } from "etiket/2d";
import sharp from "sharp";

// The images are shared out over workers already, so each needs one thread to open its own.
sharp.concurrency(1);

const CORPUS = fileURLToPath(new URL(`../.corpus`, import.meta.url));
const DIST = fileURLToPath(new URL(`../dist`, import.meta.url));
const IMAGE = /\.(?:png|jpe?g|webp|gif)$/i;

/** Folders of the corpus with images of Han Xin symbols. */
const HOLDS_HAN_XIN = /^hanxin/;

const randoms = (seed) => {
  let [a, b, c, d] = [seed | 0, 0x9e3779b9 | 0, 0x243f6a88, 1];
  const next = () => {
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return (t >>> 0) / 4_294_967_296;
  };
  for (let i = 0; i < 12; i++) next();
  return next;
};

/** What is picked at random, all from one source. */
const createDice = (seed) => {
  const next = randoms(seed);
  const between = (least, most) => least + next() * (most - least);
  return {
    next,
    between,
    below: (count) => Math.floor(next() * count),
    either: (size) => (next() < 0.5 ? -size : size),
    gauss: () =>
      Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next())
  };
};

// oxlint-disable-next-line import/no-named-as-default-member -- the named export is the wrong one: it draws, and this is only the encoder
const { raw } = bwipjs;

/** Two encoders that share no code. Each gives the modules of a symbol, 1 for dark. */
const ENCODERS = {
  "bwip-js": (text, { version, level, mask }) => {
    const [{ pixs, pixx }] = raw(`hanxin`, text, {
      version: String(version),
      eclevel: `L${level}`,
      mask
    });
    return { modules: Uint8Array.from(pixs), size: pixx };
  },
  etiket: (text, { version, level, mask }) => {
    const rows = encodeHanXin(text, { version, ecLevel: level, mask });
    return {
      modules: Uint8Array.from(rows.flat(), Number),
      size: rows.length
    };
  }
};

/** Sizes in five bands, of which each is as likely as the next: without lines, with one, two or three, and more. */
const BANDS = [
  [1, 3],
  [4, 10],
  [11, 31],
  [32, 57],
  [58, 84]
];

const LETTERS = `ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789 .,:/-éß`;

/** A symbol of a random kind with a random text that fits in it. */
const drawSymbol = (dice, encoder, bands = BANDS) => {
  const [least, most] = bands[dice.below(bands.length)];
  const kind = {
    version: least + dice.below(most - least + 1),
    level: 1 + dice.below(4),
    mask: 1 + dice.below(4)
  };
  // By which each version holds at least this many characters at every level.
  const room = Math.floor(0.3 * (((21 + 2 * kind.version) ** 2 - 400) / 8));
  let length = 4 + dice.below(Math.max(1, room));
  for (;;) {
    const text = Array.from({ length }, () =>
      dice.next() < 0.3
        ? String(dice.below(10))
        : LETTERS[dice.below(LETTERS.length)]
    )
      .join(``)
      .trim();
    try {
      return { kind, text, ...ENCODERS[encoder](text, kind) };
    } catch (error) {
      if (length <= 1) throw error;
      length = Math.floor(length / 2);
    }
  }
};

/** Three rows of three that turn by these angles about x, y and z, one after the other. */
const turnBy = (x, y, z) => {
  const [sx, cx, sy, cy] = [Math.sin(x), Math.cos(x), Math.sin(y), Math.cos(y)];
  const [sz, cz] = [Math.sin(z), Math.cos(z)];
  return [
    [cz * cy, cz * sy * sx - sz * cx, cz * sy * cx + sz * sx],
    [sz * cy, sz * sy * sx + cz * cx, sz * sy * cx - cz * sx],
    [-sy, cy * sx, cy * cx]
  ];
};

/**
 * A pinhole camera before a sheet of paper with the symbol in the middle, all of it in modules.
 *
 * `bend` is how far the paper turns from the middle of the symbol to its edge, in radians, along the way at `aslant`. Returns the size of the picture and what takes a place in it to one on the paper.
 */
const createCamera = ({ size, scale, lean, roll, distance, bend, aslant }) => {
  const half = size / 2;
  const away = distance * size;
  const lens = scale * away;
  const turned = turnBy(lean[0], lean[1], roll);
  const radius = bend === 0 ? Infinity : half / Math.abs(bend);
  const [ca, sa] = [Math.cos(aslant), Math.sin(aslant)];

  const toImage = (u, v) => {
    const along = ca * u + sa * v;
    const across = ca * v - sa * u;
    const angle = along / radius;
    const x = bend === 0 ? along : radius * Math.sin(angle);
    const z = bend === 0 ? 0 : Math.sign(bend) * radius * (1 - Math.cos(angle));
    const at = [ca * x - sa * across, sa * x + ca * across, z];
    const [px, py, pz] = turned.map((row) =>
      row.reduce((sum, value, i) => sum + value * at[i], 0)
    );
    return [(lens * px) / (away + pz), (lens * py) / (away + pz)];
  };

  const edge = half + 5;
  const outline = [-1, -0.5, 0, 0.5, 1].flatMap((share) => [
    toImage(share * edge, -edge),
    toImage(share * edge, edge),
    toImage(-edge, share * edge),
    toImage(edge, share * edge)
  ]);
  const left = Math.min(...outline.map(([x]) => x)) - 6;
  const top = Math.min(...outline.map(([, y]) => y)) - 6;
  const width = Math.ceil(Math.max(...outline.map(([x]) => x)) + 6 - left);
  const height = Math.ceil(Math.max(...outline.map(([, y]) => y)) + 6 - top);

  // A line of sight as the paper sees it: from the middle of the lens on through a place in the picture.
  const from = [0, 1, 2].map((i) => -away * turned[2][i]);
  const toPaper = (px, py) => {
    const [x, y] = [px + left, py + top];
    const to = [0, 1, 2].map(
      (i) => x * turned[0][i] + y * turned[1][i] + lens * turned[2][i]
    );
    if (bend === 0) {
      const t = -from[2] / to[2];
      return [from[0] + t * to[0] + half, from[1] + t * to[1] + half];
    }
    const sign = Math.sign(bend);
    const o = [ca * from[0] + sa * from[1], from[2] * sign - radius];
    const d = [ca * to[0] + sa * to[1], to[2] * sign];
    const a = d[0] ** 2 + d[1] ** 2;
    const b = o[0] * d[0] + o[1] * d[1];
    const inside = b * b - a * (o[0] ** 2 + o[1] ** 2 - radius ** 2);
    if (inside < 0) return null;
    // Bulging, the nearer side is seen, and hollow the farther one.
    const t = (-b - sign * Math.sqrt(inside)) / a;
    const angle = Math.atan2(o[0] + t * d[0], -(o[1] + t * d[1]));
    if (Math.abs(angle) > 1.5) return null;
    const along = radius * angle;
    const across = ca * (from[1] + t * to[1]) - sa * (from[0] + t * to[0]);
    return [ca * along - sa * across + half, sa * along + ca * across + half];
  };
  return { width, height, toPaper };
};

/** Blur a picture evenly, along rows and then along columns. */
const blur = (data, width, height, sigma) => {
  if (sigma < 0.1) return data;
  const reach = Math.ceil(3 * sigma);
  const kernel = Array.from({ length: 2 * reach + 1 }, (_, i) =>
    Math.exp(-((i - reach) ** 2) / (2 * sigma ** 2))
  );
  const total = kernel.reduce((sum, value) => sum + value, 0);
  let current = data;
  for (const isAcross of [true, false]) {
    const next = new Float32Array(data.length);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        let sum = 0;
        for (let i = -reach; i <= reach; i++) {
          const cx = isAcross ? Math.min(width - 1, Math.max(0, x + i)) : x;
          const cy = isAcross ? y : Math.min(height - 1, Math.max(0, y + i));
          sum += kernel[i + reach] * current[cy * width + cx];
        }
        next[y * width + x] = sum / total;
      }
    }
    current = next;
  }
  return current;
};

/** Smear a picture along a line. */
const smear = (data, width, height, length, angle) => {
  const steps = Math.max(1, Math.ceil(length));
  return data.map((_, i) => {
    let sum = 0;
    for (let k = 0; k <= steps; k++) {
      const at = (k / steps - 0.5) * length;
      const x = Math.round((i % width) + at * Math.cos(angle));
      const y = Math.round(Math.floor(i / width) + at * Math.sin(angle));
      sum +=
        data[
          Math.min(height - 1, Math.max(0, y)) * width +
            Math.min(width - 1, Math.max(0, x))
        ];
    }
    return sum / (steps + 1);
  });
};

/** What a picture is like that has nothing wrong with it. Lengths are in modules but for `scale`, which is pixels to a module. */
const plain = (dice) => ({
  scale: dice.between(3, 6),
  lean: [0, 0],
  roll: dice.between(-Math.PI, Math.PI),
  distance: 3,
  bend: 0,
  aslant: 0,
  ink: 0,
  blur: 0.15,
  smear: 0,
  noise: 2,
  dark: dice.between(15, 50),
  light: dice.between(200, 245),
  /** How much darker the light gets across the picture, as a share. */
  fade: 0,
  /** What lies on the symbol, each as a test for a place on the paper and how light it is. */
  things: [],
  isMirrored: false,
  isInverted: false,
  /** Quality of a JPEG file, if it is stored as one. */
  jpeg: null,
  bands: BANDS
});

const leaning = (dice, most) => [
  dice.between(-most, most),
  dice.between(-most, most)
];

/** Round spots all over a symbol that cover so much of it. */
const spots = (dice, size, share) => {
  const things = [];
  let left = share * size * size;
  while (left > 0) {
    const radius = dice.between(0.03, 0.09) * size;
    const [x, y] = [dice.between(0, size), dice.between(0, size)];
    const shade = dice.between(0, 255);
    things.push([(u, v) => Math.hypot(u - x, v - y) < radius, shade]);
    left -= Math.PI * radius ** 2;
  }
  return things;
};

/** Thin lines across a symbol. */
const scratches = (dice, size, count) =>
  Array.from({ length: count }, () => {
    const angle = dice.between(0, Math.PI);
    const [x, y] = [dice.between(0, size), dice.between(0, size)];
    const [c, s] = [Math.cos(angle), Math.sin(angle)];
    const wide = dice.between(0.15, 0.4);
    return [
      (u, v) => Math.abs((u - x) * s - (v - y) * c) < wide,
      dice.between(150, 240)
    ];
  });

/** The sets, by what is wrong with their pictures. Each says how one of them differs from a plain one. */
const DEVELOPMENT = {
  clean: () => ({}),
  leaning: (dice) => ({
    lean: leaning(dice, 0.7),
    distance: dice.between(1.5, 3)
  }),
  blurred: (dice) => ({
    lean: leaning(dice, 0.2),
    blur: dice.between(0.3, 0.7)
  }),
  noisy: (dice) => ({
    lean: leaning(dice, 0.2),
    noise: dice.between(10, 35)
  }),
  uneven: (dice) => ({
    lean: leaning(dice, 0.3),
    fade: dice.between(0.4, 0.75),
    noise: 5
  }),
  faint: (dice) => {
    const dark = dice.between(60, 150);
    return { dark, light: dark + dice.between(25, 60) };
  },
  small: (dice) => ({
    scale: dice.between(1.5, 2.5),
    lean: leaning(dice, 0.1)
  }),
  bled: (dice) => ({ ink: dice.either(dice.between(0.08, 0.22)) }),
  covered: (dice) => ({
    lean: leaning(dice, 0.2),
    things: (size) => spots(dice, size, dice.between(0.02, 0.08))
  }),
  bent: (dice) => ({
    lean: leaning(dice, 0.2),
    bend: dice.either(dice.between(0.2, 1)),
    aslant: dice.below(4) * (Math.PI / 4)
  }),
  inverted: (dice) => ({ lean: leaning(dice, 0.3), isInverted: true }),
  mirrored: (dice) => ({ lean: leaning(dice, 0.3), isMirrored: true })
};
const HELD_OUT = {
  camera: (dice) => ({
    scale: dice.between(2.5, 5),
    lean: leaning(dice, 0.45),
    distance: dice.between(1.5, 4),
    smear: dice.between(0, 0.8),
    noise: dice.between(3, 12),
    fade: dice.between(0, 0.4),
    jpeg: 40 + dice.below(50)
  }),
  shadow: (dice) => {
    const angle = dice.between(0, Math.PI);
    const depth = dice.between(0.35, 0.7);
    return {
      lean: leaning(dice, 0.25),
      noise: 4,
      shadow: (u, v) =>
        Math.cos(angle) * u + Math.sin(angle) * v > 0 ? depth : 1
    };
  },
  scuffed: (dice) => ({
    lean: leaning(dice, 0.25),
    things: (size) => scratches(dice, size, 3 + dice.below(8))
  }),
  "one corner": (dice) => ({
    lean: leaning(dice, 0.25),
    things: (size) => {
      const wide = dice.between(3, 7);
      const corner = dice.below(4);
      const x = corner % 2 === 0 ? 0 : size;
      const y = corner < 2 ? 0 : size;
      const shade = dice.between(0, 255);
      return [
        [(u, v) => Math.max(Math.abs(u - x), Math.abs(v - y)) < wide, shade]
      ];
    }
  }),
  tiny: (dice) => ({
    scale: dice.between(1.6, 2.4),
    lean: leaning(dice, 0.15),
    noise: 4,
    ink: dice.between(-0.1, 0.15)
  }),
  round: (dice) => ({
    lean: leaning(dice, 0.3),
    distance: dice.between(2, 3.5),
    bend: dice.either(dice.between(0.2, 0.9)),
    aslant: dice.between(0, Math.PI)
  }),
  "turned over": (dice) => ({
    lean: leaning(dice, 0.35),
    isInverted: true,
    isMirrored: true,
    blur: dice.between(0.15, 0.45)
  }),
  printed: (dice) => ({
    scale: dice.between(2, 4),
    ink: dice.between(0.05, 0.2),
    blur: dice.between(0.2, 0.5),
    noise: dice.between(4, 14),
    dark: dice.between(40, 90),
    light: dice.between(150, 200)
  })
};
const SOURCES = {
  development: { sets: DEVELOPMENT, encoder: `bwip-js`, seed: 1 },
  "held out": { sets: HELD_OUT, encoder: `etiket`, seed: 7919 }
};

/** Draw one picture, with what it says. */
const draw = async (source, set, number, otherSeed) => {
  const { sets, encoder, seed } = SOURCES[source];
  const place = Object.keys(sets).indexOf(set);
  const dice = createDice(
    ((otherSeed ?? seed) * 1_000_003 + place * 10_007 + number) | 0
  );
  const usual = plain(dice);
  const wanted = { ...usual, ...sets[set](dice) };
  const { kind, text, modules, size } = drawSymbol(dice, encoder, wanted.bands);
  const things =
    typeof wanted.things === `function` ? wanted.things(size) : wanted.things;
  const { ink, scale } = wanted;
  const { width, height, toPaper } = createCamera({ size, ...wanted });

  const isDark = (u, v) => {
    const x = Math.floor(wanted.isMirrored ? size - u : u);
    const y = Math.floor(v);
    return (
      x >= 0 && y >= 0 && x < size && y < size && modules[y * size + x] === 1
    );
  };
  // Ink that has spread makes everything within so much of a dark module dark, and the other way about.
  const isInked = (u, v) => {
    const wide = Math.abs(ink);
    if (wide === 0) return isDark(u, v);
    const around = [
      isDark(u, v),
      isDark(u - wide, v),
      isDark(u + wide, v),
      isDark(u, v - wide),
      isDark(u, v + wide)
    ];
    return ink > 0 ? around.includes(true) : !around.includes(false);
  };
  const { dark, light, shadow } = wanted;
  const [ink0, paper] = wanted.isInverted ? [light, dark] : [dark, light];
  const levelAt = (px, py) => {
    const at = toPaper(px, py);
    if (at === null) return 110;
    const [u, v] = at;
    const margin = Math.max(-u, -v, u - size, v - size);
    // The table that the paper lies on.
    if (margin > 5) return 110;
    const thing = things.findLast(([covers]) => covers(u, v));
    const level = thing ? thing[1] : isInked(u, v) ? ink0 : paper;
    return level * (shadow?.(u - size / 2, v - size / 2) ?? 1);
  };

  const FINE = 3;
  let data = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (let k = 0; k < FINE * FINE; k++) {
        sum += levelAt(
          x + ((k % FINE) + 0.5) / FINE,
          y + (Math.floor(k / FINE) + 0.5) / FINE
        );
      }
      data[y * width + x] = sum / FINE ** 2;
    }
  }
  data = blur(data, width, height, wanted.blur * scale);
  if (wanted.smear > 0) {
    const angle = dice.between(0, Math.PI);
    data = smear(data, width, height, wanted.smear * scale, angle);
  }
  const way = dice.between(0, 2 * Math.PI);
  const longest = Math.hypot(width, height);
  const levels = Uint8ClampedArray.from(data, (value, i) => {
    const x = (i % width) - width / 2;
    const y = Math.floor(i / width) - height / 2;
    const across = 0.5 + (x * Math.cos(way) + y * Math.sin(way)) / longest;
    return value * (1 - wanted.fade * across) + wanted.noise * dice.gauss();
  });
  let image = { data: levels, width, height };
  if (wanted.jpeg !== null) {
    const file = await sharp(levels, { raw: { width, height, channels: 1 } })
      .jpeg({ quality: wanted.jpeg })
      .toBuffer();
    const stored = await sharp(file).greyscale().raw().toBuffer();
    image = { data: new Uint8ClampedArray(stored), width, height };
  }
  return { image, text, kind, scale };
};

const option = (name) => process.argv.includes(`--${name}`);
const valueOf = (name) => {
  const at = process.argv.indexOf(`--${name}`);
  return at < 0 ? undefined : process.argv[at + 1];
};
const numberFor = (name, otherwise) => Number(valueOf(name) ?? otherwise);
const settings = {
  budget: numberFor(`budget`, 0),
  dist: absolute(valueOf(`dist`) ?? DIST),
  save: valueOf(`save`) && absolute(valueOf(`save`)),
  seed: valueOf(`seed`) && Number(valueOf(`seed`))
};

/** A table of how groups of pictures did. */
const print = (title, groups) => {
  console.log(
    `${title.padEnd(20)}  images  symbols   read  wrong  median ms  worst ms`
  );
  for (const [name, own] of groups) {
    const sum = (of) => own.reduce((total, result) => total + of(result), 0);
    const times = own.map(({ ms }) => ms).toSorted((a, b) => a - b);
    console.log(
      [
        name.padEnd(20),
        String(own.length).padStart(7),
        String(sum(({ expected }) => expected)).padStart(8),
        String(sum(({ isRead }) => Number(isRead))).padStart(6),
        String(sum(({ wrong }) => (wrong === null ? 0 : 1))).padStart(6),
        times[times.length >> 1].toFixed(0).padStart(10),
        times.at(-1).toFixed(0).padStart(9)
      ].join(` `)
    );
  }
};

if (isMainThread) {
  // A run takes minutes on every core it is given, and whoever is at the machine comes first.
  setPriority(constants.priority.PRIORITY_LOW);
  if (settings.save) await mkdir(settings.save, { recursive: true });

  let jobs = [];
  if (option(`false-reads`)) {
    for (const file of await readdir(CORPUS, { recursive: true })) {
      const [set] = file.split(/[\\/]/);
      if (!IMAGE.test(file) || HOLDS_HAN_XIN.test(file)) continue;
      if (option(`set`) && !process.argv.includes(set)) continue;
      jobs.push({ set, path: join(CORPUS, file), texts: [] });
    }
  } else {
    const isHeldOut = option(`held-out`);
    const source = isHeldOut ? `held out` : `development`;
    for (let number = 0; number < numberFor(`count`, 100); number++) {
      for (const set of Object.keys(SOURCES[source].sets)) {
        if (option(`set`) && valueOf(`set`) !== set) continue;
        jobs.push({ set, source, number });
      }
    }
    // The few pictures that others have published.
    const root = join(CORPUS, `hanxin`, isHeldOut ? `held-out` : `samples`);
    const labels = join(root, `labels.json`);
    if (existsSync(labels) && !option(`set`)) {
      for (const { file, texts } of JSON.parse(
        await readFile(labels, `utf8`)
      )) {
        jobs.push({ set: `published`, path: join(root, file), texts });
      }
    }
  }
  const nameOf = ({ path, set, number }) =>
    path === undefined
      ? `${set} ${number}`
      : relative(CORPUS, path).replaceAll(`\\`, `/`);

  const most = numberFor(`sample`, Infinity);
  if (jobs.length > most) {
    // In an order that has nothing to do with what the images are, and never changes.
    const order = (job) => createHash(`md5`).update(nameOf(job)).digest(`hex`);
    jobs = jobs
      .map((job) => ({ job, at: order(job) }))
      .toSorted((a, b) => (a.at < b.at ? -1 : 1))
      .slice(0, most)
      .map(({ job }) => job);
  }

  const count = Math.min(
    numberFor(`workers`, 16),
    availableParallelism(),
    16,
    jobs.length
  );
  let done = 0;
  const results = (
    await Promise.all(
      Array.from(
        { length: count },
        (_, shard) =>
          new Promise((resolve, reject) => {
            const worker = new Worker(import.meta.filename, {
              workerData: {
                settings,
                jobs: jobs.filter((_job, i) => i % count === shard)
              }
            });
            worker.on(`message`, (message) => {
              if (Array.isArray(message)) resolve(message);
              else if (message !== `image`) console.error(message);
              else if (++done % 100 === 0) {
                console.error(`${done} of ${jobs.length}`);
              }
            });
            worker.on(`error`, reject);
          })
      )
    )
  ).flat();

  const sets = [...Map.groupBy(results, ({ set }) => set)];
  if (sets.length > 1) sets.push([`TOTAL`, results]);
  print(`set`, sets);
  const drawn = results.filter(({ kind }) => kind !== undefined);
  if (drawn.length > 0) {
    console.log(``);
    print(
      `versions`,
      BANDS.map(([least, last]) => [
        `${least} to ${last}`,
        drawn.filter(
          ({ kind }) => kind.version >= least && kind.version <= last
        )
      ]).filter(([, own]) => own.length > 0)
    );
  }

  const unopened = results.filter(({ isUnopened }) => isUnopened);
  if (unopened.length > 0) {
    console.log(`${unopened.length} could not be opened`);
  }
  const wrong = results.filter((result) => result.wrong !== null);
  for (const result of wrong) {
    console.log(`  wrong ${nameOf(result)}: ${result.wrong}`);
  }
  for (const result of results.filter(({ found }) => found !== undefined)) {
    console.log(`  unlabelled ${nameOf(result)}: ${result.found}`);
  }
  if (option(`verbose`)) {
    for (const result of results) {
      if (result.isRead || result.expected === 0) continue;
      const { kind, scale } = result;
      const what =
        kind === undefined
          ? ``
          : ` ${kind.version}-L${kind.level} at ${scale.toFixed(1)} pixels`;
      console.log(`  missed ${nameOf(result)}${what}`);
    }
  }
  if (jobs.length === 0 || wrong.length > 0) process.exitCode = 1;
} else {
  const { settings: own, jobs } = workerData;
  const from = (file) => import(pathToFileURL(join(own.dist, file)).href);
  const { createHanXinDecoder } = await from(`hanxin/index.mjs`);
  const { toGray } = await from(`index.mjs`);
  const decoder = createHanXinDecoder({ timeBudgetMs: own.budget });

  const load = async (path) => {
    const { data, info } = await sharp(path)
      .flatten({ background: `#fff` })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    return toGray(new Uint8ClampedArray(data), info.width, info.height);
  };

  const results = [];
  for (const job of jobs) {
    parentPort.postMessage(`image`);
    const result = { ...job, expected: 0, isRead: false, wrong: null, ms: 0 };
    results.push(result);
    let { texts } = job;
    let image;
    if (job.path === undefined) {
      const drawn = await draw(job.source, job.set, job.number, own.seed);
      ({ image } = drawn);
      texts = [drawn.text];
      result.kind = drawn.kind;
      result.scale = drawn.scale;
    } else {
      try {
        image = await load(job.path);
      } catch {
        result.isUnopened = true;
        continue;
      }
    }
    result.expected = texts?.length ?? 0;
    const started = performance.now();
    const symbol = decoder.decode(image);
    result.ms = performance.now() - started;
    if (symbol !== null) {
      const { value, version, errorCorrectionLevel: level } = symbol;
      const said = `${version}-${level} ${JSON.stringify(value).slice(0, 200)}`;
      if (texts === undefined) result.found = said;
      else if (texts.includes(value)) result.isRead = true;
      else {
        result.wrong = said;
        parentPort.postMessage(
          `${job.path ?? `${job.set} ${job.number}`}: ${said}`
        );
      }
    }
    if (own.save && !result.isRead) {
      const { data, width, height } = image;
      await sharp(data, { raw: { width, height, channels: 1 } })
        .png()
        .toFile(join(own.save, `${job.set}-${job.number ?? 0}.png`));
    }
  }
  parentPort.postMessage(results);
}
