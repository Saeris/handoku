<div align="center">

# 🔍 handoku「判読」

[![CI status][ci_badge]][ci] [![npm][npm_badge]][npm] [![License][license_badge]][license]

A QR code and product barcode reader with no dependencies: pixels in, string out.

</div>

---

**判読** (_handoku_) is the Japanese word for deciphering: making out something hard to read (判読不能 means "illegible"). It shares the character 判 with 判子 (_hanko_), the name of its [sibling library][hanko].

| Entry                    | Gives you                                                |
| ------------------------ | -------------------------------------------------------- |
| `@saeris/handoku`        | QR decoding, camera scanners and the image preprocessing |
| `@saeris/handoku/linear` | the EAN/UPC barcode family                               |
| `@saeris/handoku/worker` | `serveDecoder`, to run decoding off the main thread      |

## 📦 Install

```sh
yarn add @saeris/handoku
```

ESM only, Node 22 or later, and no dependencies.

## 📷 The QR decoder

`@saeris/handoku` reads QR codes. Pixels in, string out — no camera, no DOM, no dependencies — so the same code runs in a browser, in a worker, on a server, or in a test.

It exists because every JavaScript alternative is unmaintained: jsQR's last code commit was August 2021, qr-scanner's November 2022, and `BarcodeDetector` is still a WICG incubation that Safari has never shipped.

Measured against the 718-image [BoofCV benchmark][boofcv] — photographs, not renders:

| Decoder     | Recognition |
| ----------- | ----------- |
| **handoku** | **74.4%**   |
| BoofCV      | 60.69%      |
| ZBar        | 38.95%      |
| ZXing       | 31.87%      |
| jsQR        | 24.8%       |

### What it reads

QR versions 1 to 40 at every error-correction level, in every ISO/IEC 18004 mode: numeric, alphanumeric, byte, Kanji, ECI, FNC1 (GS1 and AIM) and Structured Append, plus the Hanzi mode of GB/T 18284. Micro QR, rMQR and Model 1 are not read.

There are no character-set tables. Text is decoded by the platform's `TextDecoder`: a symbol that declares a character set through ECI is read in that set, and byte data that declares none is read as UTF-8 if it is valid UTF-8, as Shift JIS if it shows clear signs of Japanese, and as ISO-8859-1 otherwise.

`decodeMatrix`, which reads an already sampled module grid, also returns the payload `bytes`, the `segments` with their modes and character sets, and the `fnc1` and `structuredAppend` headers where a symbol has them. Where this runtime cannot decode a character set, `textComplete` is `false`, the text holds U+FFFD in that place, and the bytes are still exact. Structured Append symbols are reported one at a time, and joining them is up to the caller: join `bytes` rather than text, because a character can straddle two symbols.

### Decoding one image

```ts
import { createQrDecoder, toGray } from "@saeris/handoku";

const decoder = createQrDecoder();
const symbol = decoder.decode(toGray(rgba, width, height));

symbol?.value; // the payload, or null if nothing was found
```

### Scanning with a camera

Three pieces: a worker holding the decoder, something to turn a camera into greyscale frames, and a loop between them.

The worker is not optional. The retry ladder deliberately outruns its own time budget — the budget is checked between attempts, not inside them — so a synchronous decode stalls the preview on exactly the frames someone is lining up.

```ts
// decoder.worker.ts
import { serveDecoder } from "@saeris/handoku/worker";

// No time budget: a worker has no preview to block, so the ladder may run to
// exhaustion. Worth roughly twenty points of recognition over the 120ms a
// synchronous decode has to respect.
serveDecoder(self, { timeBudgetMs: 0 });
```

```ts
// camera.ts
import { toGray } from "@saeris/handoku";

export const openCamera = async (video: HTMLVideoElement) => {
  const stream = await navigator.mediaDevices.getUserMedia({
    // A preference, not a guarantee — a laptop with one camera ignores it.
    video: { facingMode: { ideal: `environment` } },
    audio: false
  });

  video.srcObject = stream;
  // Without this iOS opens the system player full-screen instead of playing
  // inline, and there is no preview to aim with.
  video.setAttribute(`playsinline`, ``);
  await video.play();

  const canvas = document.createElement(`canvas`);
  // `willReadFrequently` matters: without it the browser keeps the canvas on
  // the GPU and every `getImageData` is a synchronous readback, which is the
  // most expensive thing in this loop.
  const context = canvas.getContext(`2d`, { willReadFrequently: true })!;

  return {
    grab: () => {
      const width = video.videoWidth;
      const height = video.videoHeight;
      // Zero before the first paint, and on iOS while the element is paused.
      if (width === 0 || height === 0) return null;

      canvas.width = width;
      canvas.height = height;
      context.drawImage(video, 0, 0);
      const { data } = context.getImageData(0, 0, width, height);

      // Converted here rather than in the worker: it quarters the bytes
      // transferred per frame.
      return toGray(data, width, height);
    },

    stop: () => {
      for (const track of stream.getTracks()) track.stop();
      video.srcObject = null;
    }
  };
};
```

```ts
// the loop
import { createWorkerScanner } from "@saeris/handoku";
import { openCamera } from "./camera";

const camera = await openCamera(document.querySelector(`video`)!);
const scanner = createWorkerScanner(
  new Worker(new URL("./decoder.worker.ts", import.meta.url), {
    type: `module`
  })
);

let scanning = true;

// `scan` rejects if the worker fails, so release the camera either way.
try {
  while (scanning) {
    const frame = camera.grab();

    if (frame !== null) {
      // Awaited one at a time on purpose. A camera produces frames faster than
      // they decode, and `scan` drops anything offered while a decode is in
      // flight rather than queueing it — the next frame is always a better
      // input than a backlogged one.
      const symbol = await scanner.scan(frame);

      if (symbol !== null) {
        console.log(symbol.value);
        scanning = false;
        break;
      }
    }

    // Yield to the compositor. The decode happens on another thread, but this
    // loop still runs on the main one.
    await new Promise((resolve) => requestAnimationFrame(resolve));
  }
} finally {
  scanner.close();
  camera.stop();
}
```

A scanned payload is untrusted input. If you turn one into a link, restrict it to `http:` and `https:` and show the raw text beside it — `new URL()` happily accepts `javascript:`.

#### What the worker scanner does when things go wrong

`scan` always settles.

| What happens                                                                | `scan`                                        | Scanner afterwards       |
| --------------------------------------------------------------------------- | --------------------------------------------- | ------------------------ |
| Nothing readable, a frame already in flight, or `reset()` since             | resolves `null`                               | usable                   |
| `close()`                                                                   | resolves `null`, then and on every later call | finished                 |
| Malformed image, a decode that threw, a reply that makes no sense           | rejects                                       | usable                   |
| The worker emits `error` or `exit`, or is silent for `timeoutMs` (a minute) | rejects, then and on every later call         | finished: make a new one |

To read barcodes as well, hand `serveDecoder` your own decoder instead of options:

```ts
// decoder.worker.ts
import { createQrDecoder } from "@saeris/handoku";
import { createLinearDecoder } from "@saeris/handoku/linear";
import { serveDecoder } from "@saeris/handoku/worker";

const qr = createQrDecoder({ timeBudgetMs: 0 });
const linear = createLinearDecoder({ timeBudgetMs: 0 });

serveDecoder(self, {
  decode: (image) => qr.decode(image) ?? linear.decode(image)
});
```

### Scanning without a worker

`createProgressiveScanner` decodes on the calling thread. It starts each frame on a 40ms budget, raises it frame by frame (to 400ms) while a finder pattern is in view and the symbol will not read, and drops back when the symbol reads or leaves the frame. A frame with nothing in it never earns the next one more time.

### Limits

- It does not open the camera, ask for permission, or draw anything. It takes pixels; [the demo](examples/astro) shows the rest.
- A mistake in the calling code throws: dimensions that are not positive integers, or data that is not exactly one byte per pixel (four for `toGray`). A well-formed image with no symbol returns `null`.
- **Time budgets are not deadlines.** They are checked between stages, so a frame can run well past its budget.
- **Cost grows with the image, so downscale untrusted or very large ones first.** Measured on a desktop with the default 120ms budget: a 720p frame takes under 0.3s, a 12 megapixel image about 2s and a 48 megapixel one about 9s, using up to 400MB. With no budget, a 12 megapixel frame of noise took 24s and 520MB. There is no built-in size limit; if the pixels come from someone else, set one.

Coverage per condition, and the negative results behind it, live in [plan/qr-coverage.md](plan/qr-coverage.md). Both move often.

## 🏷️ Product barcodes

`@saeris/handoku/linear` reads the EAN/UPC family — what is printed on retail packaging. Same shape as the QR decoder, same binarization underneath, separate entry point so neither pays for the other's tables.

It is **one symbology wearing four names**: UPC-A is an EAN-13 whose first digit is zero, UPC-E is a compressed EAN-13, and EAN-8 is the same encoding at a shorter length. One decoder reads all of them and reports which shape it found, because that is what callers match on.

```ts
import { createLinearDecoder } from "@saeris/handoku/linear";
import { toGray } from "@saeris/handoku";

const decoder = createLinearDecoder();
const symbol = decoder.decode(toGray(rgba, width, height));

symbol?.format; // "upc_a" | "ean_13" | "ean_8" | "upc_e"
symbol?.value; // "036000291452" — twelve digits for a UPC-A, as printed
```

A UPC-A comes back as twelve digits rather than thirteen with a leading zero, because that is what is on the package and what a product database is keyed by.

### What it covers

More than the name suggests, because several things are EAN-13 underneath:

| On the shelf             | Reads as | Note                                  |
| ------------------------ | -------- | ------------------------------------- |
| Groceries, bottles, cans | `ean_13` |                                       |
| US and Canadian retail   | `upc_a`  | reported as the twelve digits printed |
| Japanese products (JAN)  | `ean_13` | JAN _is_ EAN; prefixes 45 and 49      |
| Books (ISBN-13)          | `ean_13` | prefix 978/979                        |
| Magazines (ISSN)         | `ean_13` | prefix 977                            |
| Small items              | `ean_8`  |                                       |
| Bottle necks, small cans | `upc_e`  | **opt in** — see below                |

Not covered: **Code 128** and **ITF-14**, which are genuinely different symbologies. ITF-14 marks shipping cases rather than the packaging a person photographs.

`describeGtin` names what the leading digits are allocated for, which distinguishes a book from a bottle from a shop's own weighed-produce label — the last of which will never match a product database, however long a caller waits for it to.

```ts
import { describeGtin } from "@saeris/handoku/linear";

describeGtin(`4901234567894`); // { label: "GS1 Japan" }
describeGtin(`9784873115658`); // { label: "Book (ISBN)", note: … }
describeGtin(`2001234567893`); // { label: "In-store", note: … }
```

A GS1 prefix names the organisation a company registered with, **not** where anything was made — a company can license a prefix in one country and manufacture in another.

### How well it reads

The [ArTe-Lab Medium 1D corpus][artelab] — 430 photographs of EAN-13 barcodes taken with camera phones, split by whether the camera had autofocus:

| Subset            | Images | Correct   | Misread |
| ----------------- | ------ | --------- | ------- |
| With autofocus    | 215    | **91.6%** | 0       |
| Without autofocus | 215    | **26.5%** | 0       |
| Total             | 430    | **59.1%** | 1       |

The misread column is the one to watch. A QR symbol reconstructs or it does not, so "read" and "read correctly" are one number; this family has no correction, so they are two, and a confident wrong answer is far worse than none.

The autofocus split is the whole story: a barcode in focus reads nine times in ten, one that is not reads a quarter of the time. The lever is **sampling more rows**, not processing any one row harder — the blurry half runs 18% at 24 rows, 26% at 64 and 35% at 256. Blurring, downscaling and enlarging each moved it by nothing — but averaging each pixel with the ones directly ABOVE and BELOW is worth 3 points, because a barcode is constant down its height, so that averages repeated measurements of one bar rather than smearing neighbouring ones together. ZXing reaches the same conclusion from the other side: its `tryHarder` mode drops the row step from height/32 to height/256.

Worth knowing before turning the knobs: loosening the pattern tolerance buys recognition and pays in **misreads**. At 0.85 it reads more and returns 13 confidently wrong numbers across a sample; at 0.7, one. The defaults go the other way — four rows must agree rather than two, costing about a point on focused images and three on blurry ones, and removing every misread.

For scale: the authors of this corpus needed a neural network to read its no-autofocus half at all, having found the open-source libraries of the day could not. 26% classically is not obviously far from what the approach allows.

```bash
yarn corpus:barcodes  # fetch the corpus (~226 MB, CC BY 3.0)
yarn bench:barcodes   # run it
```

What this family covers, the formats it does **not** yet read, and the one known misread live in [plan/linear-coverage.md](plan/linear-coverage.md). The method behind these numbers — and the negative results that shaped them — is in [plan/method.md](plan/method.md).

### UPC-E has to be asked for

A UPC-E is the compressed form — six digits where a full UPC-A will not fit, which is what a bottle neck usually carries. It is not a short barcode but a complete GTIN-12 with its zeros squeezed out, so the decoder reports the twelve digits it stands for rather than the six that are printed.

It is **not** in the default format set, and that is a measurement rather than a preference. Six digits plus a parity pattern is thin evidence, and a UPC-E's 35 runs fit inside a full EAN-13's 59 — so enabled by default it produced **14 false positives** on a corpus containing no UPC-E at all, which was every misread in that run.

```ts
createLinearDecoder({ formats: [`ean_13`, `upc_a`, `upc_e`] });
```

Ask for it where the packaging warrants it. It reads those correctly; the false positives are the price of guessing, not of the format.

### Why it asks two rows to agree

This family carries **no error correction**. A QR symbol can lose a third of itself and still decode; a linear barcode either reads or does not, and the check digit — one digit in ten — is the only thing between a wrong answer and a _confident_ wrong answer.

That is not theoretical. Measured against the QR corpus, which contains no linear barcodes at all, accepting a single row produced a confident EAN-8 on **3 of 51** photographs: dense QR modules are alternating runs, and occasionally eight of them satisfy both the pattern match and the check digit.

A real barcode is many pixels tall and reads identically on every row through it. A coincidence does not survive being asked twice, so the decoder requires agreement across rows — which took that to **0 of 51** while still reading at one pixel per module, under blur, at low contrast, upside down, and with no quiet zone.

## 🤝 Pairing with hanko

[`@saeris/hanko`][hanko] implements the OAuth 2.0 Device Authorization Grant: a device shows a QR, and someone approves it from their phone. handoku can read that QR. hanko's approval client takes any scanner by injection, so neither package depends on the other, and [hanko's README][hanko] covers the adapter between them.

## 🔧 Demo

A camera scanner and a stage-by-stage debug version of it, for a phone with no console, live in [`examples/astro`](examples/astro).

| Route            | What it does                                                            |
| ---------------- | ----------------------------------------------------------------------- |
| `/scanner`       | reads one code and shows its type, its payload, and a link if it is one |
| `/scanner-debug` | reports each stage on screen and keeps scanning after a read            |

```sh
yarn demo         # http://localhost:4321, camera included
yarn demo:share   # the same behind an HTTPS tunnel, with a QR to open it on a phone
```

A phone needs the second one: a camera only opens over HTTPS or on `localhost`. It needs ngrok set up once, which [the demo's README](examples/astro/README.md) covers.

## 🧪 Development

| What           | Command               | Notes                                                              |
| -------------- | --------------------- | ------------------------------------------------------------------ |
| Everything     | `vp run ci`           | What CI runs: build, check, test, then the two rows below.         |
| Package        | `yarn check:package`  | Packs, then checks the tarball, its types and its imports.         |
| Example        | `yarn check:example`  | Type-checks and builds the demo pages.                             |
| Tests          | `vp test`             | Pure TypeScript.                                                   |
| Recognition    | `yarn bench:corpus`   | The 718-image corpus, sharded across workers.                      |
| Barcodes       | `yarn bench:barcodes` | The ArTe-Lab corpus; reports misreads separately from recognition. |
| Decode profile | `yarn bench`          | Still images, for `deoptkit`.                                      |

The benchmarks run the built output rather than the source, so run `vp pack` first. The corpora are downloaded on demand into a gitignored `.corpus/` and are never part of the published package:

```bash
yarn corpus           # the BoofCV QR benchmark (~251 MB)
yarn corpus:barcodes  # the ArTe-Lab barcode corpus (~226 MB, CC BY 3.0)
```

The design and coverage notes are in [`plan/`](plan): [the QR decoder's design](plan/qr-decoder.md), [QR coverage](plan/qr-coverage.md), [linear coverage](plan/linear-coverage.md) and [the method](plan/method.md).

## 🥂 License

[MIT][license] © [Drake Costa][personal-website]

[boofcv]: https://boofcv.org/index.php?title=Performance:QrCode
[artelab]: http://artelab.dista.uninsubria.it/downloads/datasets/barcode/medium_barcode_1d/medium_barcode_1d.html
[personal-website]: https://saeris.gg
[hanko]: https://github.com/Saeris/hanko
[ci_badge]: https://github.com/Saeris/handoku/actions/workflows/ci.yml/badge.svg
[ci]: https://github.com/Saeris/handoku/actions/workflows/ci.yml
[npm_badge]: https://img.shields.io/npm/v/@saeris/handoku.svg
[npm]: https://www.npmjs.com/package/@saeris/handoku
[license_badge]: https://img.shields.io/badge/license-MIT-blue.svg
[license]: https://github.com/Saeris/handoku/blob/main/LICENSE.md
