<div align="center">

# 🔍 handoku「判読」

[![CI status][ci_badge]][ci] [![npm][npm_badge]][npm] [![License][license_badge]][license]

A QR code, Micro QR, rMQR, Data Matrix, Aztec, PDF417, MicroPDF417, MaxiCode, Han Xin Code, postal and product barcode reader with no dependencies: pixels in, string out.

</div>

---

**判読** (_handoku_) is the Japanese word for deciphering: making out something hard to read (判読不能 means "illegible"). It shares the character 判 with 判子 (_hanko_), the name of its [sibling library][hanko].

| Entry                         | Gives you                                                |
| ----------------------------- | -------------------------------------------------------- |
| `@saeris/handoku`             | QR decoding, camera scanners and the image preprocessing |
| `@saeris/handoku/linear`      | barcodes: EAN/UPC, Code 128, ITF, Code 39 and more       |
| `@saeris/handoku/datamatrix`  | Data Matrix: parts, electronics, medicines and postage   |
| `@saeris/handoku/aztec`       | Aztec: train, plane and event tickets                    |
| `@saeris/handoku/microqr`     | Micro QR: circuit boards, small parts and tiny labels    |
| `@saeris/handoku/rmqr`        | rMQR: tubes, cables, board edges and other narrow places |
| `@saeris/handoku/pdf417`      | PDF417: driving licences, boarding passes and parcels    |
| `@saeris/handoku/micropdf417` | MicroPDF417: parts, medical devices and small labels     |
| `@saeris/handoku/maxicode`    | MaxiCode: parcel labels                                  |
| `@saeris/handoku/hanxin`      | Han Xin Code: text in Chinese, mostly in China           |
| `@saeris/handoku/postal`      | the rows of tall and short bars on letters               |
| `@saeris/handoku/worker`      | `serveDecoder`, to run decoding off the main thread      |

## 📦 Install

```sh
yarn add @saeris/handoku
```

ESM only, Node 22 or later, and no dependencies.

## 📷 The QR decoder

`@saeris/handoku` reads QR codes. Pixels in, string out — no camera, no DOM, no dependencies — so the same code runs in a browser, in a worker, on a server, or in a test.

It exists because every JavaScript alternative is unmaintained: jsQR's last code commit was August 2021, qr-scanner's November 2022, and `BarcodeDetector` is still a WICG incubation that Safari has never shipped.

On the 718 photographs of the [BoofCV benchmark][boofcv] it reads 682, or 95.0%, where version 0.1 read 558. Most of what it misses there is damaged or crumpled. The reader was developed against those photographs, so read that figure as an upper bound. It is not set beside other decoders' published figures here, because those were measured in other ways and are not comparable.

The photographs in the next table were never used to develop the reader, and neither version returned wrong text on them: the two readings that differ from the jsQR labels are faults in the labels. The figures are correct reads with no time budget. They are of an earlier version and have not been taken again. Since then the way it repairs [a symbol that something lies over](plan/qr-decoder.md#what-lies-over-a-symbol) has changed, and so has the way it reads [one that is not flat](plan/qr-decoder.md#symbols-that-are-not-flat). The second matters most to the curved surfaces and the folded prints: curves should read about as before, and folds less.

| set                                 | images | 0.1 | now |
| ----------------------------------- | ------ | --- | --- |
| jsQR test images                    | 203    | 195 | 201 |
| OpenCV test images                  | 55     | 35  | 54  |
| Curved surfaces                     | 92     | 41  | 88  |
| CSQR-D folded prints                | 20     | 0   | 6   |
| QR_DEB_TRL held-out, sharp          | 747    | 747 | 747 |
| QR_DEB_TRL held-out, motion-blurred | 501    | 126 | 187 |

[`plan/independent-datasets.md`](plan/independent-datasets.md) has the sources, rules and full results, and `yarn corpus:independent-qr` and `yarn corpus:qr-deb-trl` fetch the sets.

### What it reads

QR versions 1 to 40 at every error-correction level, in every ISO/IEC 18004 mode: numeric, alphanumeric, byte, Kanji, ECI, FNC1 (GS1 and AIM) and Structured Append, plus the Hanzi mode of GB/T 18284. [Micro QR](#-micro-qr) and [rMQR](#-rmqr) have entry points of their own. Model 1 is not read.

There are no character-set tables. Text is decoded by the platform's `TextDecoder`: a symbol that declares a character set through ECI is read in that set, and byte data that declares none is read as UTF-8 if it is valid UTF-8, as Shift JIS if it shows clear signs of Japanese, and as ISO-8859-1 otherwise. A few half-width katakana alone are not a clear sign, because they are the same bytes as `ÄÖÜ`.

Beside its text, a symbol comes with the payload `bytes`, the `segments` with their modes and character sets, and the `fnc1` and `structuredAppend` headers where a symbol has them. Where this runtime cannot decode a character set, `textComplete` is `false`, the text holds U+FFFD in that place, and the bytes are still exact. Structured Append symbols are reported one at a time, and joining them is up to the caller: join `bytes` rather than text, because a character can straddle two symbols.

### Decoding one image

```ts
import { createQrDecoder, toGray } from "@saeris/handoku";

const decoder = createQrDecoder();
const symbol = decoder.decode(toGray(rgba, width, height));

symbol?.value; // the payload, or undefined if nothing was found
symbol?.cornerPoints; // where it is in the image
```

`cornerPoints` are the four outer corners of the symbol in pixels of the image you passed in, clockwise from the symbol's own top-left. A decode stops at `timeBudgetMs`, 120 by default. For a still image pass `{ timeBudgetMs: 0 }`, which takes as long as it takes and reads the most.

### Scanning with a camera

Three pieces: a worker holding the decoder, something to turn a camera into greyscale frames, and a loop between them.

Use a worker. A decode takes tens of milliseconds, and up to its time budget on a frame that is hard to read, so a synchronous one stalls the preview on exactly the frames someone is lining up.

```ts
// decoder.worker.ts
import { serveDecoder } from "@saeris/handoku/worker";

// A worker has no preview to block, so it can afford more than the 120ms default.
// On the benchmark 120ms reads 77%, one second 94% and no limit 95%, but with no
// limit a frame that cannot be read may take over ten seconds, and by then the camera
// has a better one.
serveDecoder(self, { timeBudgetMs: 1000 });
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

| What happens                                                                                                | `scan`                                        | Scanner afterwards       |
| ----------------------------------------------------------------------------------------------------------- | --------------------------------------------- | ------------------------ |
| Nothing readable, a frame already in flight, or `reset()` since                                             | resolves `null`                               | usable                   |
| `close()`                                                                                                   | resolves `null`, then and on every later call | finished                 |
| Malformed image, a decode that threw, a reply that makes no sense                                           | rejects                                       | usable                   |
| The worker emits `error` or `exit`, or is silent for `timeoutMs` (a minute; `0` or `Infinity` for no limit) | rejects, then and on every later call         | finished: make a new one |

To read barcodes as well, hand `serveDecoder` your own decoder instead of options:

```ts
// decoder.worker.ts
import { createQrDecoder } from "@saeris/handoku";
import { createLinearDecoder } from "@saeris/handoku/linear";
import { serveDecoder } from "@saeris/handoku/worker";

const qr = createQrDecoder({ timeBudgetMs: 1000 });
const linear = createLinearDecoder({ timeBudgetMs: 500 });

serveDecoder(self, {
  decode: (image) => qr.decode(image) ?? linear.decode(image)
});
```

### Scanning without a worker

`createProgressiveScanner` decodes on the calling thread. It starts each frame on a 40ms budget, raises it frame by frame (to 400ms) while two clear finder patterns are in view and the symbol will not read, and drops back when the symbol reads or leaves the frame. A frame with nothing like that in it never earns the next one more time.

### Limits

- It does not open the camera, ask for permission, or draw anything. It takes pixels; [the demo](examples/astro) shows the rest.
- A mistake in the calling code throws: dimensions that are not positive integers, or data that is not exactly one byte per pixel (four for `toGray`). A well-formed image with no symbol returns `null`.
- **A QR time budget is kept to within one step.** The clock is checked throughout, but a single pass over the whole image is not interrupted. On a busy desktop, with images up to 1600px wide, a 120ms budget was overrun by 32ms or less in 99 of 100 photographs that used it up and by 72ms at the worst, and a 40ms one by up to 26ms. Larger images and slower devices run over by proportionally more. `createProgressiveScanner` can add half the budget again after a frame that does not read, to see whether a symbol is in view. The barcode reader in `@saeris/handoku/linear` keeps to its budget within 10ms.
- **The first decode is slow.** While the JavaScript engine compiles the decoder, a frame takes 70 to 120ms that later takes 20 to 25ms. At the 40ms the progressive scanner starts on, expect the first frame to be missed. If it matters, decode any small image that holds a symbol a few times before opening the camera.
- **Two labels in one grid can come out as a text that is on neither.** That takes one stuck over part of another of the same version, level and mask, lined up with it to the module, or a screen that changes its code while the picture is taken. Larger versions are repaired in parts, and one part can then be of the one label and the next of the other. The reader looks at which modules were wrong, and refuses the symbol if that goes by codewords, which damage knows nothing of. That catches nearly all of them and not all. Of 7.6 million bare grids of modules, made up of two labels that differ in a few characters with cuts, squares, strips and tiles, 574 still read wrongly, where 36,017 did without the check or guesses. The worst were tiles of eight modules in version 6 at level M, 1 in 143, and strips across version 8 at level M, 1 in 800. Of 31,997 pictures of such mixtures none did, for 567. The check costs reads as well. Of symbols with one thing over them that are repaired rightly it refuses 1 in 258, and more with dirt all down one side: 1 in 50 of version 6 at level M, and 18 of 240 of version 40 at level L. Of mixtures it refuses many that would have read as the one label or the other.
- **Cost grows with the image, so downscale untrusted or very large ones first.** On a desktop a 12 megapixel image stops within about 40ms of the default 120ms budget, but most of that budget goes on preparing it. With no budget, one without a symbol took 3s and about 370MB. There is no built-in size limit; if the pixels come from someone else, set one.

Coverage per condition, and the negative results behind it, live in [plan/qr-coverage.md](plan/qr-coverage.md). Both move often.

## 🏷️ Product barcodes

`@saeris/handoku/linear` reads the barcodes printed on products, and on request the ones on parcels, cartons and asset tags. It has the same shape as the QR decoder and is a separate entry point, so neither pays for the other's tables.

```ts
import { createLinearDecoder } from "@saeris/handoku/linear";
import { toGray } from "@saeris/handoku";

const decoder = createLinearDecoder();
const symbol = decoder.decode(toGray(rgba, width, height));

symbol?.format; // "upc_a" | "ean_13" | "ean_8"
symbol?.value; // "036000291452": twelve digits for a UPC-A, as printed
symbol?.cornerPoints; // the bars' outline in your image, clockwise from its top left
```

### What it reads

Three formats are on by default. The rest are asked for by name, because each one is another way for a picture of something else to be read as a code.

| Format             | Where it is printed                                                               | Default | What vouches for a read                                                                  |
| ------------------ | --------------------------------------------------------------------------------- | ------- | ---------------------------------------------------------------------------------------- |
| `ean_13`           | groceries, books (ISBN), magazines (ISSN), Japan (JAN)                            | on      | a check digit                                                                            |
| `upc_a`            | US and Canadian retail                                                            | on      | a check digit                                                                            |
| `ean_8`            | small items                                                                       | on      | a check digit                                                                            |
| `upc_e`            | bottle necks, small cans                                                          | opt in  | a check digit, but only six digits                                                       |
| `code_128`         | shipping labels, and GS1-128 on cartons                                           | opt in  | a check character, one in 103                                                            |
| `itf`              | shipping cases (ITF-14)                                                           | opt in  | a check digit, and only fourteen digits accepted                                         |
| `databar`          | loose fruit, small packages                                                       | opt in  | a checksum, one in 79                                                                    |
| `databar_expanded` | food sold by weight, coupons, medicine: with a weight, a price, a date or a batch | opt in  | a checksum, one in 211, a length, and text that has to parse                             |
| `databar_limited`  | very small items, medicine                                                        | opt in  | a checksum, one in 89, and bars that fit; tried on made-up symbols and two pictures only |
| `code_93`          | logistics, electronics                                                            | opt in  | two check characters, one in 47 each                                                     |
| `code_39`          | asset tags, automotive, defence                                                   | opt in  | nothing, unless you say there is a check character                                       |
| `codabar`          | libraries, blood banks, airbills                                                  | opt in  | nothing                                                                                  |
| `dx_film_edge`     | the edge of 35 mm film                                                            | opt in  | one parity bit, a clock track beside it, and the next symbol on the strip                |
| `telepen`          | libraries, mostly in the United Kingdom                                           | opt in  | a check character, one in 127; tried on made-up symbols and four pictures only           |
| `code_11`          | telephone equipment                                                               | opt in  | one or two check characters, one in 11 each; tried on made-up symbols only               |
| `msi`              | shelf labels, stock boxes                                                         | opt in  | a check digit, one in ten; tried on made-up symbols only                                 |
| `code_32`          | medicine in Italy                                                                 | opt in  | a check digit in a Code 39; tried on made-up symbols and one picture only                |
| `pzn`              | medicine in Germany                                                               | opt in  | a check digit in a Code 39; tried on made-up symbols and one picture only                |

```ts
createLinearDecoder({ formats: ["ean_13", "upc_a", "code_128"] });
```

Not read: the two- and five-digit supplements beside magazine and book codes. A UPC-E comes back as the twelve digits it stands for rather than the ones printed. `databar` and `databar_limited` come back as a fourteen-digit GTIN. The W3C `BarcodeDetector` has no names for the DataBars. The three here are this library's own choice, and a symbol printed on several rows has the name of the same symbol on one. It has none for the last five in the table either. Pharmacode, the bars on medicine cartons that packing machines read, is not read: it has no start, no stop and no check, and is another number from the other end.

**The whole symbol has to be in the picture, with some clear space at both ends.** Less than its specification asks for is enough, from two and a half times the narrowest bar for an EAN-13 to about six for an ITF. The edge of the frame does not count as clear space: the middle of a UPC-A held too close is a valid EAN-8, so a symbol that touches the edge is not read. If you crop to a guide box before decoding, leave a margin. `databar` and `databar_expanded` have no clear space by design and are the exception. `databar_limited` needs four and a half modules of it on its right, and on its left two from other print or one from the edge of the picture. The bars have to fit it closely as well, because it has no pattern of its own to be known by.

**A product code has to be at least one and a half pixels per module**, which makes an EAN-13 about 145 pixels wide. Below that a 1 and a 7 are the same few pixels, and nothing is returned. Most symbols read from two pixels up.

### DataBar on several rows

A label that is too narrow for a DataBar has it stacked, in two rows or up to eleven. `databar` reads Stacked and Stacked Omnidirectional and `databar_expanded` reads Expanded Stacked, under the same names and without being asked, because they say the same thing. Every row has to be crossed by at least four rows of pixels from end to end, so a leaning Stacked, whose rows are only five and seven modules high, is soon lost. Each row needs three modules of paper on both sides, or the edge of the picture.

**A decoder that already asked for `databar` finds these too now, and takes longer over a picture that has none.** With no time budget it took between 1.2 and 1.6 times as long as before, depending on the pictures. The budget holds as it did.

`databar_expanded` holds application identifiers, like a GS1-128, and its `value` is written the same way:

```ts
symbol.format; // "databar_expanded"
symbol.symbologyIdentifier; // "]e0"
symbol.value; // "01900123456789083103001750": GTIN 90012345678908, 1.750 kg
```

A price with letters in it, such as `(3932)040EUR`, is not read: the amount has to be digits, and the whole symbol is refused. Labels like that exist, and some of the test pictures are of them.

A 2D component printed above a DataBar is not read, and nothing says that there is one.

### GS1-128

A GS1-128 is a Code 128 whose content is application identifiers. It has the same `format`, and `symbologyIdentifier` tells the two apart:

```ts
symbol.format; // "code_128"
symbol.symbologyIdentifier; // "]C1" for GS1-128, "]C0" for any other text
symbol.value; // "010950110153000310AB-1\u001d17260101"
```

The leading FNC1 is reported by that identifier and is not in `value`. Later ones separate elements of variable length and come back as `\u001d`, the group separator, which is what GS1 parsers expect.

### Formats with options

```ts
createLinearDecoder({
  formats: ["itf", "code_39", "codabar"],
  itf: { lengths: [6, 14] }, // which digit counts to accept, 14 by default
  code39: { checkCharacter: true, fullAscii: false },
  codabar: { startStop: true } // keep the letters at either end of the value
});
```

ITF has no way to notice that it read half of a longer code, which is why it takes lengths. Name the ones you print.

### Code 11, MSI and Telepen

Three older codes whose labels do not say how they were made, so say it. For an MSI you have to:

```ts
createLinearDecoder({
  formats: ["code_11", "msi", "telepen"],
  code11: { checkCharacters: 2, lengths: [6, 10] }, // both can be left out
  msi: { lengths: [8], checkDigits: "mod_10" }, // one check digit, modulo 10, is the default
  telepen: { numeric: true } // two digits to a character; text by default
});
```

**`code_11`** holds digits and dashes, and its `value` leaves the check characters out. Left to itself the reader takes one for a symbol with up to ten characters of data and two for a longer one, as most printers do. Some print two on every symbol, and a short one of those is also a right symbol with one. So a short symbol that could be either is not read until `checkCharacters` says which, and by chance that is also one in eleven of the short ones with one. A long one that was printed with a single check character is refused, or about one time in a hundred comes back without its last character: `checkCharacters: 1` is what those need. In made-up pictures with a reflection at one end, three readings were wrong beside 3,395 right ones, as `979` for `9796`. So name `lengths`, in characters without the checks, where you know them: a part of a label is then only taken for one of those. It does not help where a digit itself is misread, as happened once in 3,197 readings of that kind.

**`msi`** holds digits, and its `value` leaves the check digits out. `lengths` says how many digits a value may have, and asking for `msi` without it throws. An MSI has no way to notice that it read a part of a longer one: where a label is covered or washed out at one end, what is left is a shorter MSI, and one in ten of those has a right check digit. With one length named that cannot happen. With several, one of them can still be a part of another. With 6, 8 and 12 named, about one label in 900 that had one end covered came back as a shorter one, and with a reflection at one end about one reading in 56 was wrong. So name as few as you can.

Its check digits are `mod_10` unless you name `mod_10_10`, `mod_11`, `mod_11_10`, `ncr_mod_11` or `ncr_mod_11_10`, and a label does not say which it has. What comes of naming the wrong one depends on it. `mod_10_10`, `mod_11_10` and `ncr_mod_11_10` end in a digit modulo 10 as well, so read as `mod_10` they nearly always come back, with their other check digit on the end. Of labels with `mod_11` or `ncr_mod_11` about one in a hundred does, and of labels with no check digit at all about one in ten, without its last digit. All of those values are a digit longer or shorter than they should be, so a single length in `lengths` stops them too. There is no option to read labels without a check digit, because nothing would tell a right number from a wrong one.

**`telepen`** holds any ASCII text. A number packed two digits to a character looks the same as text, so without `numeric` the number 1234 comes back as `'=`. The newer start characters that do say which it is are read as they say. `symbologyIdentifier` is `]B0` for text, `]B1` for numbers, and `]B2` or `]B4` for a symbol with both.

### Medicine numbers in a Code 39

`code_32` is the Italian Pharmacode and `pzn` the German Pharmazentralnummer, of seven digits or eight. Both are printed as a Code 39 with a check digit in it. Ask for them by name and the number comes back as it is printed under the bars:

```ts
createLinearDecoder({ formats: ["code_39", "code_32", "pzn"] });
// { format: "code_32", value: "A123456788" }, where the Code 39 says 3PRM8N
// { format: "pzn", value: "12345678" }, where the Code 39 says -12345678
```

With `code_39` beside them every other Code 39 is returned as well, under that name. Without it nothing else is. Only the check digit tells these from any other Code 39 written the same way, so about one in ten of those with six digits and consonants, or a dash and seven or eight digits, is taken for a medicine. Ask for them where medicine is expected. They need clear space of six times the narrowest bar at both ends, which is more than a plain `code_39` does.

### The edge of 35 mm film

```ts
createLinearDecoder({ formats: ["dx_film_edge"] });
// { format: "dx_film_edge", value: "115-10/11A" }

// For a picture that shows one symbol, if a wrong answer does no harm:
createLinearDecoder({
  formats: ["dx_film_edge"],
  dxFilmEdge: { alone: true }
});
```

The bars below the holes of a 35 mm film say which film it is and, on most film since about 1990, which picture they are beside. `value` is the two numbers of the film, a stroke, and the number of the picture with an `A` for its second half. It is `115-10` where there is no picture number. The pictures before the first are printed as X and 00 and come back as 62 and 63. The W3C API has no name for this code.

It is read from either end, from either side of the film, and as a negative or a positive. That is safe because of the second track, a clock that runs beside the data. It shows which end is the first and which colour the bars are, so **both tracks have to be in the picture**, with some clear film at both ends.

**At least two symbols have to be in the picture.** The data has one parity bit and no other check, so where dust or a scratch hides a part of it, what is left is often a right symbol of another film or picture. But the code is printed again beside every half picture. A symbol is returned only when another one on the same strip, seen in the same pass over the image, is of the same film and has the picture number that belongs at that distance. What you get is the one that was found first, which need not be the first on the strip, with its own outline. The other was only used to confirm it.

With `alone: true` a symbol is returned without that, and then **damage to its data comes back as a wrong answer**. This is what that did to made-up film, 4,200 pictures of one symbol for each row, and beside it what the default did with 3,200 strips of two or three symbols, half with the damage on one of them and half on all:

| over the data                     | `alone`: right | wrong | default: right | wrong |
| --------------------------------- | -------------- | ----- | -------------- | ----- |
| nothing                           | 3,515          | 0     | 2,711          | 0     |
| a band as light as the film       | 430            | 350   | 802            | 5     |
| a band as dark as the bars        | 225            | 241   | 728            | 1     |
| a band of any other grey          | 238            | 136   | 715            | 1     |
| two specks as dark as the bars    | 186            | 231   | 707            | 0     |
| scratches across it               | 369            | 43    | 805            | 0     |
| one large speck                   | 843            | 54    | 951            | 0     |
| see-through tape                  | 1,599          | 9     | 1,405          | 0     |
| fine dust, over the clock as well | 1,032          | 2     | 1,090          | 0     |
| a band over the clock as well     | 119            | 0     | 714            | 0     |

- **The default can still be wrong** where every symbol is damaged and two of them by chance still agree, which is every wrong answer in the table, and where the same part of every symbol is hidden. Two strips seen through each other do that: of 8,000 drawn, 670 were right and 7 wrong, all seven of film without picture numbers. With `alone` it was 1,110 and 28. Look at the number printed beside the bars if it matters.
- **It wants a scan or a close photograph**, of about four pixels to a module or more, in focus, with the film straight to within a degree or two. A symbol is 31 modules long, or 23 without the picture number.
- **Make a large scan smaller first.** Above about eight pixels to a module, which is 250 along a symbol with a picture number, the grain of the film breaks up the bars and fewer are read the larger it is. One photograph was read at just under eight and not at ten.

Ten photographs of film by other people were used to work on the reader, so they are no score. At up to 1,600 pixels wide five of them are read by default. With `alone` it is eight, and ten once two are made smaller, all as what is printed on the film. Four others with a symbol in them are not read. Of three test images of another project, which were kept apart, one is read by default and two with `alone`. [plan/dx-film-edge.md](plan/dx-film-edge.md) has the measurements.

### Shipping only what you use

`createLinearDecoder` takes names, so every symbology comes with it: 51 kB minified, 22 kB gzipped. If you know the formats when you build, pass the symbologies themselves and a bundler leaves out the others:

```ts
import { code128, composeLinearDecoder, eanUpc } from "@saeris/handoku/linear";

const decoder = composeLinearDecoder({ symbologies: [eanUpc(), code128()] });
```

Product barcodes alone are 14 kB minified, 6.5 kB gzipped.

### What a product code says

`describeGtin` names what the leading digits are allocated for, which distinguishes a book from a bottle from a shop's own weighed-produce label. The last of those will never match a product database.

```ts
import { describeGtin } from "@saeris/handoku/linear";

describeGtin(`4901234567894`); // { label: "GS1 Japan" }
describeGtin(`9784873115658`); // { label: "Book (ISBN)", note: … }
describeGtin(`2001234567893`); // { label: "In-store", note: … }
```

It takes a GTIN of 8, 12, 13 or 14 digits, so what an ITF-14 or a DataBar returns works as it is.

A GS1 prefix names the organisation a company registered with, **not** where anything was made: a company can license a prefix in one country and manufacture in another.

### How well it reads

The [ArTe-Lab Medium 1D corpus][artelab] is photographs of EAN-13 barcodes taken with camera phones, split by whether the camera had autofocus:

| Subset            | Images | Correct   | Misread |
| ----------------- | ------ | --------- | ------- |
| With autofocus    | 214    | **92.5%** | 0       |
| Without autofocus | 213    | **32.9%** | 0       |
| Total             | 427    | **62.8%** | 0       |

The corpus has 430 photographs. Three have an empty truth file, so nothing can be right or wrong about them, and they are left out. Earlier versions of this page counted them as misses. One other truth file is corrected, because its photograph shows a different number.

The other formats are measured on the test images of [ZXing][zxing] and [zxing-cpp][zxing-cpp]. Many are easy and some sets are small, so read these as "works", not as a rate to expect from a phone:

| Format             | Images | Correct | Misread |
| ------------------ | ------ | ------- | ------- |
| `upc_a`            | 243    | 157     | 0       |
| `ean_8`            | 17     | 10      | 0       |
| `upc_e`            | 84     | 71      | 0       |
| `code_128`         | 71     | 58      | 0       |
| `itf`              | 48     | 44      | 0       |
| `code_39`          | 31     | 29      | 0       |
| `codabar`          | 26     | 16      | 0       |
| `code_93`          | 6      | 4       | 0       |
| `databar`          | 49     | 31      | 0       |
| `databar_expanded` | 440    | 422     | 0       |
| `databar_limited`  | 2      | 2       | 0       |

The `itf` row accepts every even length from 6 to 20. Only a few of those images have fourteen digits, so the default reads 5 of them. Most of the misses among `ean_8`, `code_128`, `code_39`, `codabar` and `code_93` are pictures cropped to the bars, which are not read on purpose. Most of the `databar` misses are out of focus, or lean and are the stacked kind.

The DataBar rows mix pictures that were worked on with pictures kept apart. Of pictures not used while writing the reader, counted once, 14 of 29 `databar` and 85 of 89 `databar_expanded` were read and none wrongly; many of the others were. Most of those 29 are of one set, `rss14-2`, that an earlier reader had been scored on before. The two pictures of a `databar_limited` are no test of that kind. Both were refused at first, the reason was known when the rule behind it was changed, and what else is known about that format comes from symbols that were made up.

**No photograph is behind `code_11`, `msi`, `telepen`, `code_32` and `pzn`.** None of a `code_11` was found. The others have been tried on a few pictures by other people, drawn by a program or taken off a page: 3 of 4 `telepen`, the one `code_32`, the one `pzn` and 143 of 268 `msi` were read, and none wrongly. What else is known of them is from symbols that were made up, and is in [plan/linear-older-codes.md](plan/linear-older-codes.md).

Every format was also run over all 2,984 images in the three collections, QR photographs and other barcodes included. **None of them reported a code that was not there.**

Symbols cut by the edge of the frame were tested apart, because hardly any photograph has one. Of 40 million made up in the formats other than `databar_expanded` and `databar_limited`, and cut at one end or both, none was read as something it was not. Nor was any of 14 million in all twelve formats, 1.2 million of each. A symbol whose two ends are covered by something light is another matter: what is left can be another valid symbol, exactly, and a UPC-A came back as an `ean_8` once in 7,500 of those. With `databar_limited` asked for, an EAN-13 or a UPC-A came back as one 3 times in 1.2 million.

Small symbols are where a barcode comes back with the wrong digits. Of two million made up in each format, from one to six pixels per module, none did. The price is that small ones are refused: a product code under one and a half pixels per module, and most `code_128`, `code_93` and `databar` symbols under about the same. `databar_expanded`, `databar_limited` and the stacked kinds were tested on their own, with 170,000 or more read of each at one to 2.2 pixels per module, and none was wrong either.

**That holds for a symbol in focus and evenly lit. A small one that is out of focus can still come back wrong, and so can a product code under a reflection or the edge of a shadow.** Of 300,000 made up in each of the other formats, at one and a half to five pixels per module and blurred by a tenth of a module to a whole one:

| Format                              | Read    | Wrong | What came back                          |
| ----------------------------------- | ------- | ----- | --------------------------------------- |
| `code_128`                          | 108,885 | 2     | Two digits wrong                        |
| `code_39`                           | 96,522  | 63    | A piece of the symbol, as a shorter one |
| `codabar`                           | 100,545 | 13    | A piece of the symbol, as a shorter one |
| `code_93`, `itf`, `databar` as such | 308,546 | 0     |                                         |

Product codes used to be the worst of them: about one in 1,200 of those read came back as another number, with a 1 for a 7 or a 2 for an 8, two at a time, so the check digit passed. Once the reader has read one with soft edges it now weighs how much ink is in each digit. If that is not what the digit should hold it does not believe that row, and does not take those bars for another number either unless more than twice as many rows agree on it. A second barcode above, below or beside one that is not believed can be missed for the same reason. Of 422,400 product codes made up in the four formats since, 148,050 were read right and one came back wrong, and of 316,800 more made of those four digits alone, 97,121 were read right and one came back wrong.

**They can still come back wrong**, mostly where a reflection or the edge of a shadow lies over a part of the symbol, and sometimes in a picture that has only a few shades of grey, or that was enlarged or reduced. A second set of drawings was written apart from this reader to look for that. It has thirteen conditions, among them those, and many numbers made of 1, 2, 7 and 8. Before, 5,670 of the 727,786 numbers returned were wrong, and now 42 of 596,793 are, 36 of them under a reflection or a shadow. These are rates for that mix of conditions, chosen to be hard, and not what to expect of a camera.

The price is symbols that would have been read correctly. Where the light is nearly even it is about one in 290 of the blurred `ean_13`, `upc_a` and `ean_8`, one in 17 `upc_e`, and one in eight of the numbers made of those four digits. Where it is not, it is far more: the drawings with a reflection lost 56% of their reads, those with the edge of a shadow 58%, and those in focus at one end only 41%. Since then the edge of a shadow is taken out before a number is refused for it: in 31,800 other drawings with one, 9,562 read where it was 6,397, and no wrong number was added. A `upc_e` is refused there as before. It does less for a reflection, with 3,319 where it was 2,780.

No photograph in the collections does any of this, the half of ArTe-Lab without autofocus included, so these figures are for made-up symbols and say how often it can happen, not how often it does. `yarn bench:blurred` reproduces them, but for the second set of product codes, which is not in the repository. The two newer DataBars are not in the table: 19,144 `databar_expanded` and 14,436 `databar_limited` were read in a smaller run, and none was wrong.

A misread is the number to watch. A QR symbol reconstructs or it does not. A barcode has no error correction, so it can come back wrong, and a confident wrong answer is far worse than none.

The lever for blur is **sampling more rows**, not processing any one row harder: the half without autofocus reads 20% at 24 rows, 26% at 64, 32% at 128 and 33% at the default 256.

### Why it asks two rows to agree

A check digit passes one wrong reading in ten. A real barcode is many pixels tall and reads the same on every row through it, and a coincidence rarely survives being asked again, so an answer has to come from more than one row before it is returned. Where rows are averaged against noise, two that share pixels count as one.

It is two and not more because each row now has to vouch for itself first: every digit has to fit, and to fit clearly better than the next number that could be meant. Rows are no substitute for that. In a small or compressed picture neighbouring rows are alike to the pixel, and agree on a wrong number as readily as on a right one.

`ean_8`, `upc_e`, `code_128`, `code_93`, `telepen` and the DataBars need twice as many rows, and `itf`, `code_39`, `codabar`, `code_11`, `msi`, `code_32` and `pzn` four times as many: they have less to vouch for them, or have not been shown to do with fewer. Lower `agreement` only where a wrong answer costs nothing.

### Time

`timeBudgetMs` is 120 by default and is a limit: the decoder checks it on every row and while it prepares a pass. On a desktop it stopped within 4 ms of it on pictures of twelve megapixels made up to be slow. Very long lines take longer, because a row is read to its end: on lines of 120,000 pixels it ran over by up to 35 ms with the three default formats and by up to 43 with all of them, and on lines of a million by up to 9 and 191. The first pictures a program decodes can take longer, by 14 ms at the most that was seen, and one run in 1,400 ran over by 56. `0` means no limit. A frame with no barcode in it takes about 40 ms on a desktop with three formats and about 60 with all of them.

At 120 ms on that desktop nothing is lost from the table above with eight photographs decoding at once, and two of ArTe-Lab are with sixteen. A phone is several times slower, so in a worker, where a slow frame does not stall the preview, give it 500.

```bash
yarn corpus:barcodes   # fetch the ArTe-Lab corpus (~226 MB, CC BY 3.0)
yarn bench:barcodes    # score it
yarn corpus:blackbox   # fetch the ZXing and zxing-cpp images (~121 MB, Apache-2.0)
yarn bench:linear      # every format over everything fetched
yarn bench:linear-cost # time per frame
yarn bench:cropped     # cut, covered and very small symbols, made up
yarn bench:blurred     # small symbols out of focus, made up
yarn bench:stacked     # sheets of stacked DataBars, made up
yarn bench:film        # the edge of 35 mm film, made up
yarn corpus:dynamsoft  # fetch drawn symbols, for the MSI in bench:linear
yarn corpus:deal       # fetch the DEAL photographs, for a check nothing is tuned on
yarn bench:deal        # score them
```

The measurements per format, and what was tried and rejected, are in [plan/linear-coverage.md](plan/linear-coverage.md).

## 🔳 Data Matrix

`@saeris/handoku/datamatrix` reads the square codes marked on parts, circuit boards, medicine packs and postage. It has the same shape as the other decoders and is a separate entry point: 57 kB minified, 25 kB gzipped.

```ts
import { createDataMatrixDecoder } from "@saeris/handoku/datamatrix";
import { toGray } from "@saeris/handoku";

const decoder = createDataMatrixDecoder();
const symbol = decoder.decode(toGray(rgba, width, height));

symbol?.value; // "010950110153000310AB-1\u001d17260101"
symbol?.symbologyIdentifier; // "]d2" for GS1 DataMatrix, "]d1" for any other text
symbol?.cornerPoints; // its outer corners, clockwise from its own top left
```

It is a `SymbolDecoder`, so it runs in the worker scanner alone or beside the others, as [above](#scanning-with-a-camera).

### What it reads

Every ECC 200 size, square and rectangular, and the longer rectangles of DMRE (ISO/IEC 21471), in all six encodings, with GS1, ECI, macros and Structured Append. Bytes that declare no character set are taken for UTF-8 if that is what they can be, and for Latin-1 otherwise. Turned any way, mirrored, seen at a slant, wrapped round a bottle, dark on light or light on dark. The older ECC 000 to 140 symbols are not read, and a symbol that only holds settings for a scanner returns `null`.

```ts
createDataMatrixDecoder({
  sizes: ["16x16", "18x18"], // rows by columns, all of them by default
  polarity: "dark-on-light", // both by default
  timeBudgetMs: 1000 // 120 by default, and 0 for no limit
});
```

If you know which sizes are printed, name them. Fewer sizes are fewer ways for something else to be taken for a symbol, and less time spent.

`decodeDataMatrix` is exported as well, for modules you have sampled yourself.

### How well it reads

With no time budget. The first group was looked at while the decoder was written, so those figures flatter it. The second was scored once, when it was finished, and nothing was changed afterwards until the way it repairs [a symbol that something lies over](plan/qr-decoder.md#what-lies-over-a-symbol) and the way it reads [one that is not flat](plan/qr-decoder.md#symbols-that-are-not-flat). It has not been scored again with those.

| Set                                                                     | Images | Symbols  | Read    | Misread |
| ----------------------------------------------------------------------- | ------ | -------- | ------- | ------- |
| _Worked on:_ [ZXing][zxing], test images                                | 59     | 59       | 58      | 0       |
| _Worked on:_ [zxing-cpp][zxing-cpp], test images                        | 97     | 96       | 90      | 0       |
| _Worked on:_ [Karrach and Pivarčiová][karrach], a third laser-marked    | 57     | 111      | 106     | 0       |
| **Held out:** [SE-DMTX-SYN-1000][se-dmtx], made up over photographs     | 1,000  | 1,000    | **967** | 0       |
| **Held out:** [Dynamsoft][dynamsoft], made up                           | 342    | 468      | **460** | 0       |
| **Held out:** [Dynamsoft][dynamsoft], phone photographs of whole sheets | 42     | one each | **42**  | 0       |

The last row asks for one symbol from each photograph and not for all of them: `decode` returns one, the first that reads. In the other rows, each symbol found was painted over and the image decoded again.

On the Karrach set the authors report 96 of 111 for libdmtx, and 110 for the best of the methods they compare, or 111 with it run again at other scales. This reads 106, so it is not the best there is on marked metal.

**Nothing was read that was not there** in 2,000 images picked from the 15,698 in our other sets, which hold QR codes, barcodes and product photographs. Three of them did give a result, and each was a real Data Matrix on the packaging. That is a sample, so it says that false reads are rare and not that there are none.

### Limits

- **Modules need about two pixels.** At one and a half, nine in ten still read on a clean image. Blur does more harm: at a spread of half a module most still read, and at six tenths hardly any do.
- **The clear space around it matters on the two solid sides.** A line printed against either of them usually hides the symbol. Against the two open sides it does no harm.
- Glare across a mark on metal, a symbol right at the edge of the image, and modules printed out of line are the misses that remain in the sets above. The very long rectangles are the weakest when seen at a slant.
- **Two labels in one grid** can come out as a text that is on neither, in the sizes from 52x52 on, as for [QR codes](#limits), and are checked for in the same way. Of 257,712 made-up mixtures of texts that differ in 1 to 3 characters, with cuts, squares, strips and tiles, none read wrongly, and 18 did before. With each codeword from either label at random, which is not how labels cover each other, it was 9 in 26,688 at 52x52, for 3 in 10 before.
- **With the default 120ms, large symbols and small or damaged ones can run out of time.** Of 214 still images 206 read without a limit and 194 within it, on a desktop. The median read took 30ms.
- **Without a budget, an image that holds no symbol is slow:** 0.8s at the median, 6s for photographs over four megapixels, and 42s for the worst of the 2,000. Everything square in it is looked at. Keep the budget on. Of 400 such images 359 used up the default 120ms on a desktop, and nine in ten of those stopped within 2ms of it. The worst ran over by 9ms up to four megapixels and by 95ms at twelve, because preparing an image that large is a single step. Patterns made up to be slow, of up to six megapixels, ran over by up to 35ms. For still images set a second or two, not `0`, unless you know there is a symbol.

```bash
yarn corpus:datamatrix                          # fetch the labelled sets
yarn bench:datamatrix                           # the sets worked on
yarn bench:datamatrix --held-out                # the ones held out
yarn bench:datamatrix --false-reads --sample 1000 # images without one
```

How it finds a symbol, and what was tried, is in [plan/data-matrix.md](plan/data-matrix.md).

## 🎯 Aztec

`@saeris/handoku/aztec` reads the square codes with a bullseye in the middle, as on train tickets and boarding passes. It has the same shape as the other decoders and is a separate entry point: 52 kB minified, 23 kB gzipped.

```ts
import { createAztecDecoder } from "@saeris/handoku/aztec";
import { toGray } from "@saeris/handoku";

const decoder = createAztecDecoder();
const symbol = decoder.decode(toGray(rgba, width, height));

symbol?.value; // "M1DOE/JANE            E7KLMNO AMSLHRKL 1007 360Y012A0001 100"
symbol?.kind; // "compact" or "full", and symbol.layers and symbol.size
symbol?.cornerPoints; // its outer corners, clockwise from its own top left
```

It is a `SymbolDecoder`, so it runs in the worker scanner alone or beside the others, as [above](#scanning-with-a-camera).

### What it reads

Compact symbols of 1 to 4 layers and full-range ones of 1 to 32, in every mode, with GS1, ECI and Structured Append, which is reported and not reassembled. Bytes that declare no character set are taken for UTF-8 if that is what they can be, and for Latin-1 otherwise. Turned any way, mirrored, seen at a slant, on a gentle curve, dark on light or light on dark. A symbol that only holds settings for a scanner returns `null`.

```ts
createAztecDecoder({
  kinds: ["compact", "full", "rune"], // the first two by default
  polarity: "dark-on-light", // both by default
  timeBudgetMs: 1000 // 120 by default, and 0 for no limit
});
```

Runes, the smallest Aztec symbols, hold a number up to 255. They have to be asked for because there is so little to them that something else can be taken for one.

`decodeAztec` is exported as well, for modules you have sampled yourself. It wants runes asked for too, in its third argument: `decodeAztec(matrix, undefined, ["rune"])`.

### How well it reads

With no time budget and runes asked for. The first group was looked at while the decoder was written, so those figures flatter it. The second was scored when it was finished, and once more after a review led to fixes, which is what is shown. [The notes](plan/aztec.md#held-out-sets) have both. The way it repairs [a symbol that something lies over](plan/qr-decoder.md#what-lies-over-a-symbol) and the way it reads [one that is not flat](plan/qr-decoder.md#symbols-that-are-not-flat) have changed since, and it has not been scored again with that.

| Set                                                                           | Images | Symbols | Read      | Misread |
| ----------------------------------------------------------------------------- | ------ | ------- | --------- | ------- |
| _Worked on:_ [ZXing][zxing], test images                                      | 39     | 37      | 37        | 0       |
| _Worked on:_ [zxing-cpp][zxing-cpp], test images                              | 49     | 47      | 47        | 0       |
| **Held out:** [Dynamsoft][dynamsoft], made up                                 | 340    | 469     | **459**   | 0       |
| **Held out:** [CoBRA][cobra], photographs of creased, folded and curved paper | 201    | 201     | **93**    | 0       |
| **Held out:** [CoBRA][cobra], drawings of symbols on cylinders                | 7,176  | 7,176   | **3,128** | 0       |

The sheets that were photographed have more than one symbol on them, and many photographs show two whole ones where the label names one. In six of them the reader returned the other symbol and then did not read the labelled one, so they count as neither read nor misread. [The notes](plan/aztec.md#held-out-sets) say more.

**Nothing was read that was not there** in 1,000 images picked from our other sets, which hold QR codes, barcodes and product photographs. That is a sample, so it says that false reads are rare and not that there are none.

### Limits

- **Symbols that do not lie flat are the weak spot**, as the last two rows show. More than half of them are missed. That was an earlier version. This one follows a curve that goes any one way, and not one that bends more ways than that: a fold or a crease is only read as far as error correction makes up for it.
- **The whole bullseye has to be in view.** Error correction covers the data and not the finder.
- **Two labels in one grid can read as the text of one with a letter too many.** That takes one stuck over part of another of the same size and lined up with it, so that what says how long the text is comes from the one and the text from the other. Of 118,000 such mixtures made up with 5 layers, 1 in 100 read so. Nothing else in an Aztec symbol shows it.
- **It returns one symbol per image**, the first that reads.
- **The default 120ms is enough for most images, but not all.** On one thread of a desktop, it read all the test images worked on and all of the 459 above, and 90 of the 93 photographs.
- **The budget can be overrun by the length of one step.** Patterns made up to be slow, of up to twelve megapixels, ran over by up to 42ms, and photographs of twelve megapixels by up to 80ms, because thresholding an image that large is a single step.
- **Without a budget, an image made to waste time can take hours.** What costs the most is the middle of a large symbol with nothing readable round it, at up to 14s each, and a page has room for hundreds. Sixteen of them in an image of 136 by 136 pixels took over a minute. Honest images are quicker: of the 1,000 without a symbol, half took under 0.12s and the worst took 11s. For still images set a second or two, not `0`, unless you know what they hold.

```bash
yarn corpus:blackbox                        # fetch the sets worked on
yarn corpus:dynamsoft && yarn corpus:aztec  # and the ones held out
yarn bench:aztec                            # the sets worked on
yarn bench:aztec --held-out                 # the ones held out
yarn bench:aztec --false-reads --sample 1000 # images without one
```

How it finds a symbol, and what was tried, is in [plan/aztec.md](plan/aztec.md).

## 🔬 Micro QR

`@saeris/handoku/microqr` reads the small relative of QR that has one square in its corner and not three, as on circuit boards and components. It has the same shape as the other decoders and is a separate entry point: 53 kB minified, 23 kB gzipped, of which 7 kB is new to an app that has the QR decoder already.

```ts
import { createMicroQrDecoder } from "@saeris/handoku/microqr";
import { toGray } from "@saeris/handoku";

const decoder = createMicroQrDecoder();
const symbol = decoder.decode(toGray(rgba, width, height));

symbol?.value; // "R104-22K"
symbol?.version; // "M2", "M3" or "M4", and symbol.errorCorrectionLevel
symbol?.cornerPoints; // its outer corners, clockwise from its own top left
```

It is a `SymbolDecoder`, so it runs in the worker scanner alone or beside the others, as [above](#scanning-with-a-camera).

### What it reads

Versions M2 to M4 at every level of error correction, and M1 if you ask for it, in every mode: numeric, alphanumeric, byte and Kanji. Bytes are taken for the character set they most look like, as in the QR decoder. Turned any way, mirrored, seen at a slant, on a gentle curve, dark on light or light on dark.

```ts
createMicroQrDecoder({
  versions: ["M1", "M2", "M3", "M4"], // the last three by default
  polarity: "dark-on-light", // both by default
  timeBudgetMs: 1000 // 120 by default, and 0 for no limit
});
```

M1 holds up to five digits. It has to be asked for because so little in it can be checked: of symbols made up from random data, about 4 in a million read as one. Its error correction finds damage and repairs none, so all of it has to be seen clearly.

`decodeMicroQr` is exported as well, for modules you have sampled yourself. It wants M1 asked for too, in its third argument: `decodeMicroQr(matrix, undefined, ["M1", "M2", "M3", "M4"])`.

### How well it reads

With no time budget and M1 asked for. The first row was looked at while the decoder was written, so that figure flatters it. The others were scored when it was finished, and again after a review had led to changes. Both times gave the same figures. The way it repairs [a symbol that something lies over](plan/qr-decoder.md#what-lies-over-a-symbol) and the way it reads [one that is not flat](plan/qr-decoder.md#symbols-that-are-not-flat) have changed since, and they have not been scored again with that.

| Set                                                                      | Images | Symbols | Read      | Misread |
| ------------------------------------------------------------------------ | ------ | ------- | --------- | ------- |
| _Worked on:_ [zxing-cpp][zxing-cpp], test images                         | 17     | 17      | 17        | 0       |
| **Held out:** [Dynamsoft][dynamsoft], made up                            | 341    | 479     | **471**   | 0       |
| **Held out:** [BoofCV][boofcv-microqr], photographs of sheets of symbols | 8      | 1,041   | **1,029** | 0       |

The labels of the last set say where the symbols are and not what they say. All twelve that were missed are cut off by the edge of the photograph or end right at it. Its misreads were counted against the eight texts that are on those sheets, as [the notes](plan/micro-qr.md#held-out-sets) say.

**Nothing was read that was not there** in the 1,504 images of QR codes from five of our other sets, nor in 1,500 images picked from all of them. The second is a sample, so it says that false reads are rare and not that there are none.

### Limits

- **Damage to the finder or to the strip beside it is the weak spot.** The strip says which version and level a symbol is, and there is one copy of it where QR has two. Five of the eight missed in the first held-out set had a patch there.
- **It needs a little paper on every side.** A symbol cut out with none at all is read if it is the whole image, and one that ends at the edge of a photograph mostly is not.
- **Tight curves are often missed,** and so are many symbols with the hard edge of a shadow across them. Of 40 drawn round a pin that turned them by 45 degrees from the middle to the edge, 36 read, and by 63 degrees, 12.
- **It returns one symbol per image**, the first that reads.
- **In a picture full of QR codes it may not be found.** The search gives up on a view after 48 finder patterns.
- **The default 120ms is enough for most images.** On one thread of a desktop it reads all 17 images worked on, and an earlier version read 470 of the 471 that it could in the first held-out set.
- **The budget can be overrun by the length of one step.** With the default of 120ms, patterns made up to be slow ran over by up to 19ms at three megapixels and by up to 62ms at twelve. With a longer budget it can be more, because it may run out in a longer step: up to 110ms at twelve megapixels, and up to 222ms at 48.
- **Without a budget, an image made to waste time can take very long:** 19 to 23s for the worst that we made, of three megapixels, and there may be worse. Honest images are quicker: of the 1,500 without a symbol, half took under 0.12s and the worst took 2.5s. For still images set a second or two, not `0`, unless you know what they hold.

```bash
yarn corpus:microqr                          # fetch the set worked on and one held out
yarn corpus:dynamsoft                        # and the other one held out
yarn bench:microqr                           # the set worked on
yarn bench:microqr --held-out                # the ones held out
yarn bench:microqr --false-reads --sample 1500  # images without one
```

How it finds a symbol, and what was tried, is in [plan/micro-qr.md](plan/micro-qr.md).

## 📏 rMQR

`@saeris/handoku/rmqr` reads Rectangular Micro QR: strips of 7 to 17 rows for tubes, cables, the edges of boards and other places that are long and narrow. It has the same shape as the other decoders and is a separate entry point: 53 kB minified, 23 kB gzipped, of which 7 kB is new to an app that has the QR decoder already.

```ts
import { createRmqrDecoder } from "@saeris/handoku/rmqr";
import { toGray } from "@saeris/handoku";

const decoder = createRmqrDecoder();
const symbol = decoder.decode(toGray(rgba, width, height));

symbol?.value; // "LOT 4207-B"
symbol?.version; // "R11x43", and symbol.rows, symbol.columns and symbol.errorCorrectionLevel
symbol?.cornerPoints; // its outer corners, clockwise from its own top left
```

It is a `SymbolDecoder`, so it runs in the worker scanner alone or beside the others, as [above](#scanning-with-a-camera).

### What it reads

All 32 sizes, from R7x43 to R17x139, at both levels of error correction and in every mode: numeric, alphanumeric, byte and Kanji, with ECI and with FNC1, which GS1 uses. Bytes that declare no character set are taken for the one they most look like, as in the QR decoder. Turned any way, mirrored, seen at a slant, wrapped along a cable or around it, dark on light or light on dark.

```ts
createRmqrDecoder({
  polarity: "dark-on-light", // both by default
  timeBudgetMs: 1000 // 120 by default, and 0 for no limit
});
```

`decodeRmqr(matrix)` is exported as well, for modules you have sampled yourself.

### How well it reads

**Few images of rMQR are published, so this is known mostly from pictures of our own drawing.** With no time budget. The first group was looked at while the decoder was written, so that figure flatters it. The second was scored when it was finished, and once more after the way it reads [a symbol that is not flat](plan/qr-decoder.md#symbols-that-are-not-flat) had changed, which is what is shown. [The notes](plan/rmqr.md#held-out-sets) have both.

| Set                                                                                     | Images | Symbols | Read    | Misread |
| --------------------------------------------------------------------------------------- | ------ | ------- | ------- | ------- |
| _Worked on:_ 12 drawings, and a photograph of storage bins                              | 13     | 37      | 37      | 0       |
| **Held out:** [zxing-cpp][zxing-cpp], photographs of a sheet of labels and of more bins | 3      | 97      | **92**  | 0       |
| **Held out:** [rrmqr][rrmqr], drawings of every size but one and a photograph of two    | 67     | 68      | **68**  | 0       |
| **Held out:** [malicious-rMQR-Codes][rmqr-payloads], drawings                           | 402    | 303     | **303** | 0       |

The photographs are of three things by two people. Six of the 37 worked-on symbols, drawings from Wikimedia Commons, are labelled with what this reader made of them, so they show that they read and not that they read rightly. The wall of bins goes on below the rows that are counted: about 35 more symbols in its lower three rows are partly covered, and are not among the 97. The other 99 drawings of the last set cannot be read: the program that made them worked out the wrong check codewords for three of the formats. Some of the labels were wrong when this was first scored, and [the notes](plan/rmqr.md#held-out-sets) say how that was settled.

Of 1,900 symbols of our own drawing it read 1,787, and misread none. It read all that were plain, turned, mirrored, at a slant, noisy, faint or on a gentle curve, 79 of 100 on a tight one and 30 of 100 that were heavily blurred.

**Nothing was read that was not there** in all 1,202 images of four of our sets of QR and Micro QR codes, nor in 1,500 images picked from all our sets. The second is a sample, so it says that false reads are rare and not that there are none.

### Limits

- **The larger finder has to be whole.** The format field beside it need not be, because there is a second one at the far end.
- **Tight curves and heavy blur are the weak spots.** Where the strip goes round a cable by more than about 40 degrees to either side of the middle, a fifth are missed. A strip that lies in waves, or bends more than one way, reads only as far as error correction makes up for it.
- **It needs a little paper on every side.** A symbol cut out with none at all is read if it is the whole image.
- **Where two labels overlap, parts of both can read as a text that neither says.** It takes two symbols of the same size and level that line up module for module, with the left part of one and the right part of the other in view, and a format with more than one block of error correction. One block can then be repaired to one label and the next to the other, each soundly. Of about 200,000 such pairs, made up as modules and cut at a random place, 22 read as a mixture, all of them in formats with more than one block. The QR decoder has the same limit.
- **It returns one symbol per image**, the first that reads.
- **The default 120ms is enough for a clean picture, but not for every hard one.** On one thread of a desktop it read every image above that holds one symbol, and 28 of 40 symbols of our own drawing on tight curves, where four fifths read without a limit.
- **The budget can be overrun by the length of one step.** The longest step is a pass over the whole image, so it grows with it. With the default of 120ms, patterns made up to be slow ran over by up to 25ms at one megapixel and 15ms at twelve, and by 39ms in an earlier run. A budget that ends just as that step begins is overrun by all of it: about 0.1s at twelve megapixels, and 0.4s at 48. An independent review saw a blank image of 48 megapixels overrun the default by about 80ms. Scale a large photograph down first if that matters.
- **Without a budget, an image full of finder patterns takes long:** 23s for a made-up one of 640x480 and as much for a photograph of a sheet with hundreds of Micro QR symbols, and there may be worse. Even 220x200 can take 16s. For still images set a second or two, not `0`, unless you know what they hold.

```bash
yarn corpus:rmqr                             # fetch every set
yarn bench:rmqr                              # the ones worked on
yarn bench:rmqr --held-out                   # the ones held out
yarn bench:rmqr --false-reads --sample 1500  # images without one
```

How it finds a symbol, and what was tried, is in [plan/rmqr.md](plan/rmqr.md).

## 📚 PDF417

`@saeris/handoku/pdf417` reads the wide stacked codes on driving licences, boarding passes and parcel labels. It has the same shape as the other decoders and is a separate entry point: 56 kB minified, 25 kB gzipped.

```ts
import { createPdf417Decoder } from "@saeris/handoku/pdf417";
import { toGray } from "@saeris/handoku";

const decoder = createPdf417Decoder();
const symbol = decoder.decode(toGray(rgba, width, height));

symbol?.value; // "M1DOE/JANE            E7KLMNO AMSLHRKL 1007 360Y012A0001 100"
symbol?.rows; // and symbol.columns and symbol.errorCorrectionLevel
symbol?.cornerPoints; // its outer corners, clockwise from where its first row starts
```

It is a `SymbolDecoder`, so it runs in the worker scanner alone or beside the others, as [above](#scanning-with-a-camera).

### What it reads

Every size and error correction level, in all three modes and with ECI. Compact symbols, which are made without the pattern on the right, and ones that have lost one side. Turned any way if they are tall enough (see [Limits](#limits-5)), mirrored, seen at a slant, on a gentle curve, dark on light or light on dark. Bytes that declare no character set are taken for UTF-8 if that is what they can be, and for Latin-1 otherwise. A symbol that only holds settings for a scanner returns `null`.

A message in several symbols is Macro PDF417. Each is reported with its place in `structuredAppend`, along with the name of the file and whatever else it says, and is not reassembled.

```ts
createPdf417Decoder({
  polarity: "dark-on-light", // both by default
  timeBudgetMs: 1000 // 120 by default, and 0 for no limit
});
```

**From 300ms on, and with no limit, it also looks for symbols that are so blurred or so small that the narrow bars at their sides have run together.** With less it leaves that out, because it takes longer than everything else on a picture without a symbol. So for still images set a second or two.

`cornerPoints` go round what was read. With both sides in the picture they are right to about a module, and to about three in nine out of ten. **Where only one side was read, the two corners across from it are a guess.** That is so for every compact symbol, which has a pattern on one side only, and for one with a side torn off or covered. They are worked out from where the last codewords that were read end. Seen square-on they are right to about two modules. Seen at a slant, one in ten is out by 18 modules or more, and the worst was out by 42, inwards or outwards. So do not crop to them.

`decodePdf417(codewords, errorCorrectionLevel)` is exported as well, for codewords you have read yourself, with -1 for those you could not. MicroPDF417 is another symbology, with [a decoder of its own](#-micropdf417).

### How well it reads

With no time budget. The first group was looked at while the decoder was written, so those figures flatter it. The second is what it read of the held-out sets the first time it was scored on them, before anything in them had been seen: 465 of 497.

| Set                                                              | Images | Symbols | Read    | Misread |
| ---------------------------------------------------------------- | ------ | ------- | ------- | ------- |
| _Worked on:_ [ZXing][zxing], test images                         | 60     | 59      | 59      | 0       |
| _Worked on:_ [zxing-cpp][zxing-cpp], test images                 | 60     | 61      | 61      | 0       |
| **Held out:** [Dynamsoft][dynamsoft], made up                    | 340    | 471     | **454** | 0       |
| **Held out:** [Dynamsoft][dynamsoft], photographs of small print | 11     | 15      | **2**   | 0       |
| **Held out:** [Dynamsoft's test sheet][dynamsoft-sheet]          | 5      | 8       | **6**   | 0       |
| **Held out:** [SE-barcode][se-barcode], photographs              | 3      | 3       | **3**   | 0       |

**What it reads of them now is not an independent figure**, because the decoder was changed for what it missed there. When they were last scored it read 479 of the 497 with no budget, and one more without a space that its label has and its codewords do not. The figures below for the default budget are no more independent. [The notes](plan/pdf417.md#held-out-sets) have every time it was scored.

Nearly all of the held-out symbols are made up, because few photographs of PDF417 are published with their text. The labels of the small print are what another reader made of it, so they are only as right as that was. The page that the test sheet is on states no licence, so the script fetches it for measuring and it is not to be passed on.

**Nothing was read that was not there** in 1,500 images picked from our other sets, which hold QR codes, Data Matrix, Aztec, linear barcodes and product photographs, with a budget of one second. That is a sample, so it says that false reads are rare and not that there are none.

**A symbol damaged past repair can come out as other text, by our estimate less than once in a million tries.** Nothing is accepted with less than 18 bits of certainty, which random codewords pass once in 260,000 times, and what is read through a guess at how the symbol lies has to leave at least 6 bits more. At error correction levels 1 to 3, one of 23 million sets of damaged codewords came out as other text. Level 0 was not measured that way. In 37,000 drawings of damaged symbols of levels 0 to 2, and 5,850 more on the present code, no text was wrong, which is too few to see such a rate. Higher levels have more to spare.

### Limits

- **Small modules are the weak spot**, as the photographs of small print show. Below about two pixels a module it takes a sharp picture. With the default 120ms it read none of those 15.
- **Low symbols have to be nearly level.** A straight line of pixels has to cross all of the pattern at the side. On sharp drawings with rows of three modules, those of 3 rows failed from about 20 degrees on, 4 rows from 25, 5 rows from between 35 and 45, and 6 rows at 45. 8 rows were read at any angle that was tried.
- **Labels on tight curves** are missed where the sides turn away by more than about 55 degrees, and so are symbols at a very steep slant. A label that is bent aslant, neither along its rows nor across them, is missed about three times in ten with time to spare and four in ten with the default 120ms. A compact symbol that is bent more than a little is missed more often than not, and two times in three with the default.
- **It returns one symbol per image**, the first that reads.
- **The default 120ms is enough for a clean picture, but not for a hard one.** On one thread of a desktop, it read all 120 of the symbols worked on, but only 405 of the 497 that were held out at first, against 479 without a limit. In a process that has just started it takes longer, and fewer read. For still images set a second or two.
- **In a camera loop, a frame without a symbol costs about 80ms** at 1,280 pixels, on one thread of a desktop. That is the median of 209 photographs, and one in five used up the default 120ms. The QR decoder used up its own on most of the same photographs, so running both on every frame takes about 190ms when neither finds anything, which is five frames a second. If that is too slow, give each decoder every other frame. A budget of 300ms was used up on at least half of these photographs, so keep longer budgets for still images.
- **The budget can be overrun by the length of one step.** Of 33 images made to be slow, of up to twelve megapixels, the worst ran over the default by 8ms. Ones that are a few lines high and up to twelve million pixels long ran over by up to 20ms when they were last measured.
- **Without a budget, an image made to waste time takes long.** The worst we made took 36 seconds, and a larger one would take longer. Set a limit unless you know what your images hold.
- **Error correction level 0 is read only from an undamaged symbol**, and level 1 with one codeword wrong or two unreadable at most. Beyond that, how much of a symbol can be repaired depends on how sure it leaves the result: a repair is refused if there would be less than 18 bits of certainty in it. So a small symbol can use up all its check codewords, and a large one of a low level cannot.

```bash
yarn corpus:blackbox                         # fetch the sets worked on
yarn corpus:dynamsoft && yarn corpus:pdf417  # and the ones held out
yarn bench:pdf417                            # the sets worked on
yarn bench:pdf417 --held-out                 # the ones held out
yarn bench:pdf417 --false-reads --sample 1500 # images without one
```

How it finds a symbol, and what was tried, is in [plan/pdf417.md](plan/pdf417.md).

## 🧾 MicroPDF417

`@saeris/handoku/micropdf417` reads the small relative of PDF417 that is on parts, medical devices and small labels. It has the same shape as the other decoders and is a separate entry point: 48 kB minified, 21 kB gzipped, most of it shared with PDF417's, so that one bundle with both is 72 kB and 32 kB.

```ts
import { createMicroPdf417Decoder } from "@saeris/handoku/micropdf417";
import { toGray } from "@saeris/handoku";

const decoder = createMicroPdf417Decoder();
const symbol = decoder.decode(toGray(rgba, width, height));

symbol?.value; // "LOT 4711 2027-03"
symbol?.rows; // from 4 to 44, and symbol.columns from 1 to 4
symbol?.cornerPoints; // its outer corners, clockwise from where its first row starts
```

It is a `SymbolDecoder`, so it runs in the worker scanner alone or beside the others, as [above](#scanning-with-a-camera). Its `format` is `micro_pdf417`.

### What it reads

All 34 sizes, in all three modes and with ECI. Turned any way, mirrored, seen at a slant, round a tube, dark on light or light on dark. Bytes that declare no character set are taken for UTF-8 if that is what they can be, and for Latin-1 otherwise. A message in several symbols is reported in `structuredAppend` and not reassembled, as with PDF417.

A symbol can stand in for a linear barcode, and says so with its first codeword. `fnc1` and `symbologyIdentifier` report that: `]L3` for a GS1-128 barcode, `]L4` for a Code 128 with FNC1 in the second position, `]L5` for any other Code 128, and `]L2` for all else. `isLinked` is `true` if the rest of the data is in a linear barcode next to it.

These return `null`, because reading them as anything else would give wrong text: symbols that hold settings for a scanner, symbols that leave out an application identifier and imply it, and the two-dimensional part of a GS1 Composite, which looks like a MicroPDF417 symbol and is packed in another way. So does a symbol whose data does not say first how it is packed. Descriptions differ about what that means, and the encoder etiket writes such symbols where a text fills one to the last codeword.

```ts
createMicroPdf417Decoder({
  polarity: "dark-on-light", // both by default
  timeBudgetMs: 1000 // 120 by default, and 0 for no limit
});
```

`decodeMicroPdf417(codewords, columns)` is exported as well, for codewords you have read yourself, with -1 for those you could not. The number of columns has to be right: nothing in the codewords says what it was, and some sizes share a number of codewords. A wrong one nearly always gives `null`. The exception is a symbol of one column by 28 rows, of which one in 929 cannot be told from one of two columns by 14 rows. Given its own number of columns that one is `null`, and given two it is other text.

### How well it reads

**There are next to no photographs of MicroPDF417 to be had**: we found eleven images, zxing-cpp's test images, and most of those are drawn by a program. So what follows about drawings is the better guide, and neither says much about labels in the wild.

| Set                                                | Images | Read, no limit | Read, 120 ms | Misread |
| -------------------------------------------------- | ------ | -------------- | ------------ | ------- |
| _Worked on:_ [zxing-cpp][zxing-cpp], test images   | 7      | 7              | 7            | 0       |
| **Held out:** four more of them, scored at the end | 4      | **4**          | **3**        | 0       |

**Of 4,012 drawings, 3,704 read with no limit and 3,364 within the default 120 ms**, and none as a wrong text. They are of all 34 sizes in 59 conditions, most of them worse than a scanner would meet. Square on, turned by any angle, slanted by up to 50 degrees, with grain or with bars too wide or too narrow by 0.7 of a module, all of them read with no limit. [The notes](plan/micropdf417.md#how-well-it-reads) have a table of all conditions.

**Nothing was read that was not there** in 1,500 images picked from our other sets, which hold other symbols and photographs, nor in 143 images of PDF417, with no time budget. That is a sample, so it says that false reads are rare and not that there are none.

**We have not seen it read a wrong text.** Of 32 million sets of codewords that were random, damaged past repair or taken from two symbols, none came out as text that was in neither, and of 7,540 drawings of damaged symbols, of two labels over each other and of PDF417, none did. Nothing is accepted with less than 18 bits of certainty, which random codewords pass once in 260,000 times, and what is read through a guess at how the symbol lies has to leave at least 6 bits more. All codewords of a symbol check each other, so two labels cannot mix.

### Limits

- **Blur is the weak spot.** Up to 0.6 of a module nearly all sizes read, and at 0.8 next to none, because the bars that say where the rows are run together before the codewords do.
- **From one and a half pixels to a module.** At 1.2, 51 of 68 drawings read, and most of those missed have one or two columns.
- **Tight curves.** Bent round something by up to 40 degrees from the middle to the edge, all sizes read but some of one column. At 57 degrees most are missed if the rows are bent, and none if they run straight along a tube.
- **Two of the columns of row patterns have to be in view**, at least three rows of each. A symbol of one or two columns has no more than that, so it is missed if a side is torn off.
- **The corners are right to a tenth of a module on a flat, sharp symbol**, to half a module with blur, and mostly to about two on a curve, where now and then one is out by ten or more. Those of a symbol of four rows by four columns can be off by three modules if it is turned. Rows higher than two modules on a label that is bent aslant put the corners off by five modules and more.
- **It returns one symbol per image**, the first that reads.
- **The default 120ms is enough for a clean picture, but not for a hard one**: heavy grain and curves take up to half a second, and a photograph of twelve megapixels with much else in it up to one. For still images set a second or two.
- **The budget can be overrun by the length of one step.** Of a hundred images made to be slow, of up to twelve megapixels, nearly all ran over the default by 5ms at most and the worst by 12ms. What takes longer are images a few pixels high and very long: a single line of twelve million pixels ran over by 73ms, and a strip of a million by twelve by 47ms, once in five times.
- **Without a budget, an image made to waste time takes long.** The worst we made took 30 seconds at twelve megapixels and 6 at 1000 by 750.
- **In a camera loop, a frame without a symbol mostly uses up the whole budget.** Give the decoder a budget to match, or every other frame.
- **A column of labels of four or six rows with less than nine modules between them** can be missed, because the row patterns of one look like they go on in the next.

```bash
yarn corpus:blackbox                              # fetch the images
yarn bench:micropdf417                            # those worked on
yarn bench:micropdf417 --held-out                 # and those held out
yarn bench:micropdf417 --false-reads --sample 1500 # images without one
```

How it finds a symbol, and what was tried, is in [plan/micropdf417.md](plan/micropdf417.md).

## 📮 MaxiCode

`@saeris/handoku/maxicode` reads the square of dots with three rings in the middle that is on parcels. It has the same shape as the other decoders and is a separate entry point: 48 kB minified, 21 kB gzipped.

```ts
import { createMaxiCodeDecoder } from "@saeris/handoku/maxicode";
import { toGray } from "@saeris/handoku";

const decoder = createMaxiCodeDecoder();
const symbol = decoder.decode(toGray(rgba, width, height));

symbol?.value; // "[)>\u001E01\u001D96152382802\u001D840\u001D001\u001D1Z00004951\u001DUPSN"
symbol?.mode; // 2 or 3 on a parcel, 4 or 5 for any other text
symbol?.carrier; // { postcode: "152382802", country: "840", serviceClass: "001" }
symbol?.cornerPoints; // its outer corners, clockwise from its own top left
```

It is a `SymbolDecoder`, so it runs in the worker scanner alone or beside the others, as [above](#scanning-with-a-camera). Its `format` is `maxi_code`, as in [`barcode-detector`][barcode-detector], because the W3C `BarcodeDetector` has no name for it.

### What it reads

Modes 2 to 5, all five sets of characters, numbers, ECI and Structured Append, which is reported and not reassembled. Bytes that declare no character set are taken for UTF-8 if that is what they can be, and for Latin-1 otherwise. Turned any way, mirrored, seen at a slant, on a gentle curve, from about 1.7 pixels to a module. A symbol of mode 6, which holds settings for a scanner, returns `null`.

In modes 2 and 3 the postcode, country and service class are fields of their own in the symbol. They are in `carrier`, and in `value` as well with a group separator after each: after the header of a transport label if the message starts with one, and otherwise first. ZXing does the same, so what parses its text parses this.

**It looks for dark on light only, unless you ask for more.** The other decoders look for both by default. MaxiCode is described as dark on light, we found no other among 393 images of it, and looking for both takes about twice as long on an image that has none.

```ts
createMaxiCodeDecoder({
  polarity: "both", // or "light-on-dark". "dark-on-light" by default
  timeBudgetMs: 1000 // 120 by default, and 0 for no limit
});
```

`decodeMaxiCode` is exported as well, for modules you have sampled yourself: 33 rows of 30, upright, where the last of every odd row is not looked at.

### How well it reads

With no time budget. The first group was looked at while the decoder was written, so those figures flatter it, and it says little: 12 different pictures, all drawn by a program, and none of mode 3. The second was not looked at before the decoder was first finished, but it has been scored seven times as the decoder changed, and half of the photographs were looked at to find out why they no longer read, so it is no longer unseen. The figures are the last ones, and [the notes](plan/maxicode.md#held-out-sets) have all seven.

| Set                                                                     | Images | Symbols | Read    | Misread |
| ----------------------------------------------------------------------- | ------ | ------- | ------- | ------- |
| _Worked on:_ [ZXing][zxing], test images with a label                   | 9      | 9       | 9       | 0       |
| _Worked on:_ [zxing-cpp][zxing-cpp], test images with a label           | 9      | 9       | 9       | 0       |
| **Once held out:** [Dynamsoft][dynamsoft], made up                      | 342    | 470     | **435** | 0       |
| **Once held out:** [Dynamsoft][dynamsoft], photographs of parcel labels | 52     | 52      | **49**  | 0       |

**The photographs are 52 of only 10 different labels**, and the three that were missed are of the same one. So they say how well it copes with light and angles, and little about parcels in general. Two of them show a second parcel, whose label was read too. It is not in the annotations of those images, so it counts as neither read nor misread.

Dynamsoft's labels leave out the separators between the fields, so in those sets a wrong one would not be noticed. ZXing's and zxing-cpp's have them, and they are compared. Four photographs of parcels in ZXing's and zxing-cpp's folders come without their text and are not counted.

**Nothing was read that was not there** in 1,500 images picked from our other sets, which hold other symbols and product photographs, with a second for each. That is a sample, so it says that false reads are rare and not that there are none.

### Limits

- **Tight curves, creases, strong blur and anything over the middle are the weak spots.** Of 40 drawings on a curve that turned the symbol by 39 to 48 degrees from the middle to the edge, 23 read; up to 39 degrees all did. A symbol that is small and grainy as well hardly ever reads there. Of 40 drawings with strong blur, 18 read. The three photographs that were missed are of a creased, shiny label. Of the made-up images, a third of those missed have something over a part of the symbol.
- **The corners can be off by most of a module, and by three on a curve**, because the grid is laid by the rings and the marks round them, and those are all in the middle of the symbol. On our drawings the furthest corner was off by 0.3 of a module at the median, by 0.75 in the worst tenth, and on a curve it was off by more than one module in over a third of them. They suit drawing over the picture. Do not straighten the picture by them or measure in it.
- **The light middle of the rings has to be in view**, and most of what is round it. Error correction covers the data and not the rings. Rings that are partly covered are only looked for at three pixels a module and up.
- **It returns one symbol per image**, the first that reads.
- **The default 120ms is not enough for large photographs.** With it, on two threads of a desktop, it read 408 of the 470 made-up symbols, and 27 to 32 of the 52 photographs, which have twelve megapixels each, depending on what else the computer had to do. Make the image smaller first, or allow a second for still images.
- **The budget can be overrun by the length of one step.** Up to two megapixels that was 2ms at the most, for patterns made up to be slow. At twelve megapixels, thresholding the image is one step of 70 to 90ms: images of that size took up to 195ms with the default budget. So did images of a few pixels by millions.
- **Without a budget, an image made to waste time can take long.** The worst we know of is a sheet of light rings close to each other: 19 seconds at 640 by 480 pixels and 48 at 1280 by 960. A page of symbols whose middle is sound and whose rest is past reading takes 5. For still images set a second or two, not `0`, unless you know what they hold.

### Two labels over each other

**A label stuck on another, or a screen that changes its code while the picture is taken, can read as a mixture of the two:** the postcode, country and service class of one with the message of the other. The first are in a part of their own in the middle, with error correction of its own, and MaxiCode has nothing that ties that part to the rest. So no reader can rule this out. This one refuses a symbol when what is wrong with it looks more like two labels than like damage, which catches some and not all.

It takes two symbols that lie within about half a module, one or two degrees and 5% in size of each other. Of drawings of two parcel labels in mode 2, this many read as a mixture:

| What the upper one covers                 | How the two lie                    | Read as a mixture |
| ----------------------------------------- | ---------------------------------- | ----------------- |
| Only the middle, with a short text        | Up to 0.4 of a module apart        | 58%               |
| Only the middle, with a long text         | Up to 0.4 of a module apart        | 19%               |
| Some of the first rows, with a short text | Right on each other                | 11%               |
| The same                                  | 0.4, 0.5 and 0.7 of a module apart | 9%, 3% and 0.1%   |
| The same                                  | Turned by 1, 2 and 3 degrees       | 10%, 1% and 0     |
| The same                                  | 0.95, 0.97 and 1.05 times as large | 1%, 9% and 7%     |
| Some of the first rows, with a long text  | Right on each other                | 0                 |

Modes 4 and 5 are not much different, and there it is the first nine characters that come from the other label. Two labels of different modes hardly ever read as a mixture.

**If it matters where a parcel goes, compare the two parts.** Labels usually have the address in the message as well, so check `carrier.postcode` and `carrier.country` against it, and ask for another picture if they differ.

```bash
yarn corpus:blackbox                           # fetch the sets worked on
yarn corpus:dynamsoft && yarn corpus:maxicode  # and the ones held out
yarn bench:maxicode                            # the sets worked on
yarn bench:maxicode --held-out                 # the ones held out
yarn bench:maxicode --false-reads --sample 1000 # images without one
```

How it finds a symbol, and what was tried, is in [plan/maxicode.md](plan/maxicode.md).

## 🀄 Han Xin Code

`@saeris/handoku/hanxin` reads Han Xin Code, 汉信码, the square symbol made in China for text in Chinese. It has the same shape as the other decoders and is a separate entry point: 60 kB minified, 25 kB gzipped, of which 11 kB is new to an app that has the QR decoder already.

```ts
import { createHanXinDecoder } from "@saeris/handoku/hanxin";
import { toGray } from "@saeris/handoku";

const decoder = createHanXinDecoder();
const symbol = decoder.decode(toGray(rgba, width, height));

symbol?.value; // "汉信码 4207"
symbol?.version; // 7, of 84, and symbol.errorCorrectionLevel, "L1" to "L4"
symbol?.cornerPoints; // its outer corners, clockwise from its own top left
```

It is a `SymbolDecoder`, so it runs in the worker scanner alone or beside the others, as [above](#scanning-with-a-camera).

### What it reads

All 84 versions, from 23 to 189 modules along a side, at all four levels of error correction and with every mask. Digits, text, bytes, all four ways of packing Chinese, ECI and GS1. Text in GB 18030 is decoded by the platform's `TextDecoder`, so there is no table. Turned any way, mirrored, seen at a slant, on a gentle curve, dark on light or light on dark. A symbol that is alone in the picture also reads with one corner covered.

Two rarer ways of packing, for Unicode and for web addresses, are described in public but written by none of the encoders we have. There was nothing to check them against, so a symbol with either returns `null`.

```ts
createHanXinDecoder({
  polarity: "dark-on-light", // both by default
  undeclaredCharset: "iso-8859-1", // see below
  timeBudgetMs: 1000 // 120 by default, and 0 for no limit
});
```

**Text that does not say what it is in is a guess.** A symbol can declare a character set, and most do not. Bytes that declare none are read as UTF-8 if they are valid UTF-8, or else as GB 18030 if they are valid as that, or else as ISO-8859-1. Only that decides, and not whether the text makes sense, so these come out wrong:

| What was written, without saying so                       | Reads as                 | For example                                                         |
| --------------------------------------------------------- | ------------------------ | ------------------------------------------------------------------- |
| Latin-1 with a letter after each sign and accented letter | Chinese                  | `25°C` as `25癈`, `10µm` as `10祄`, `Größe` as `Gr鲞e`              |
| GB 18030 whose bytes are also valid UTF-8                 | other letters            | a lone `元` as `Ԫ`, and a pair like `医药` as `ҽҩ`                  |
| Shift JIS, Big5, EUC-KR, Windows-1251 or Windows-1252     | Chinese or Latin letters | `日本` in Shift JIS as `擔杮`, `Привет` in Windows-1251 as `橡桠弪` |

Latin-1 with a digit, a space or nothing after any of them, like `±5` and `café`, is mostly not valid GB 18030, and then comes out right. If you know what your symbols hold, set `undeclaredCharset` to `"gb18030"`, `"iso-8859-1"` or `"utf-8"`, and that is what such bytes are read as. Text that is not valid in it has U+FFFD in it and `textComplete: false`. The option cannot name the sets in the last row, but `bytes` always has what the symbol holds, and `charset` in each of the `segments` says what it was taken for. What is packed as Chinese is GB 18030 whatever you set, and so is everything undeclared beside it. Where the runtime's `TextDecoder` has no GB 18030, text that would be read as that has U+FFFD in it and `textComplete: false` too.

`decodeHanXin(matrix)` is exported as well, for modules you have sampled yourself. It guesses in the same way, and takes the same option: `decodeHanXin(matrix, undefined, { undeclaredCharset: "iso-8859-1" })`. The second argument is a mask of modules not to trust.

### How well it reads

**We found no photograph of a Han Xin symbol that may be used, so all of this is from made-up symbols**, and says little about how well it does before a camera. With no time budget. The first group was looked at while the decoder was written, so those figures flatter it. The second was not, and was scored when the decoder was finished.

| Set                                                                 | Symbols | Read    | Misread |
| ------------------------------------------------------------------- | ------- | ------- | ------- |
| _Worked on:_ little wrong with it                                   | 100     | 100     | 0       |
| _Worked on:_ seen at a slant                                        | 100     | 99      | 0       |
| _Worked on:_ in a mirror                                            | 100     | 100     | 0       |
| _Worked on:_ light on dark                                          | 100     | 100     | 0       |
| _Worked on:_ little contrast                                        | 100     | 100     | 0       |
| _Worked on:_ light that falls off across it                         | 100     | 100     | 0       |
| _Worked on:_ ink that ran, or did not cover                         | 100     | 96      | 0       |
| _Worked on:_ grain                                                  | 100     | 91      | 0       |
| _Worked on:_ modules of 1.5 to 2 pixels                             | 100     | 90      | 0       |
| _Worked on:_ a part covered                                         | 100     | 76      | 0       |
| _Worked on:_ on a curve                                             | 100     | 72      | 0       |
| _Worked on:_ out of focus                                           | 100     | 32      | 0       |
| **Held out:** a corner covered                                      | 100     | **100** | 0       |
| **Held out:** slanted, smeared, grainy and saved as JPEG            | 100     | **93**  | 0       |
| **Held out:** a shadow across it                                    | 100     | **90**  | 0       |
| **Held out:** modules of 1.6 to 2.4 pixels                          | 100     | **92**  | 0       |
| **Held out:** light on dark, and in a mirror                        | 100     | **85**  | 0       |
| **Held out:** on a curve that goes any way                          | 100     | **64**  | 0       |
| **Held out:** three to ten scratches                                | 100     | **53**  | 0       |
| **Held out:** ink that ran, a little blur, much grain, low contrast | 100     | **28**  | 0       |

That is 1,056 of 1,200 and 605 of 800. The second group had been scored twice before, with earlier versions that read 607 of it. Seven drawings that others published, by [HanXinCodec][hanxincodec] and [hanxin-sdk-demo][hanxin-sdk-demo], all read, but only three of them say what they hold.

**Nothing was read that was not there** in 1,500 images picked from our other sets, which hold QR codes, barcodes and product photographs. That is a sample, so it says that false reads are rare and not that there are none.

### Limits

- **It is untried on real photographs**, as said above. If you have some, we would like to know how it does.
- **It has to be in focus.** Most symbols that are more than slightly blurred are missed, and so are most with ink that ran on grainy paper.
- **Modules need about one and a half pixels**, and two to be safe.
- **Tight curves and scratches** are missed often, between three and five in ten.
- **The default 120ms is not enough for most of the largest symbols.** On a desktop, 187 of the 203 up to version 10 in the first group read within it, but only 38 of the 104 from version 58 on, where five in six do without a limit. For still images, or if you know that yours are large, set a second or two.
- **The budget can be overrun by the length of one step.** Patterns made up to be slow ran over by up to 18ms up to two megapixels, and by up to 64ms at twelve, because thresholding an image that large is a single step.
- **Without a budget** half of the images that hold no symbol took under 0.1s and the worst 7s.
- **Two labels in one grid can read as a mixture of both.** That takes one stuck over part of another of the same version, level and mask, and lined up with it module for module. Of 600,000 such mixtures made up, 42 read as a text that is on neither.
- **What bytes are in is a guess where a symbol does not say**, and a wrong one for much Latin-1 and some Chinese, as [above](#what-it-reads-9). An encoder that packs UTF-8 as if it were Chinese, as zint does when told to, makes an `é` read as `茅`.
- **A covered corner** is only made up for in a symbol that stands alone. Among others close by it is often not found.
- **It returns one symbol per image**, the first that reads.
- **Nothing was checked against the standard**, which is sold. What the format is was taken from public descriptions and from what three encoders write.

```bash
yarn corpus:hanxin                             # fetch the few that others published
yarn bench:hanxin                              # the ones worked on
yarn bench:hanxin --held-out                   # the ones held out
yarn bench:hanxin --false-reads --sample 1500  # images without one
```

How it finds a symbol, and what was tried, is in [plan/han-xin.md](plan/han-xin.md).

## ✉️ Postal barcodes

`@saeris/handoku/postal` reads the rows of tall and short bars that post offices print on letters. It has the same shape as the other decoders and is a separate entry point: 23 kB minified, 10 kB gzipped.

```ts
import { createPostalDecoder } from "@saeris/handoku/postal";
import { toGray } from "@saeris/handoku";

const decoder = createPostalDecoder();
const symbol = decoder.decode(toGray(rgba, width, height));

symbol?.format; // "usps_imb"
symbol?.value; // "0123456709498765432101234567891"
symbol?.cornerPoints; // its outer corners, clockwise from its own top left
```

It is a `SymbolDecoder`, so it runs in the worker scanner alone or beside the others, as [above](#scanning-with-a-camera).

### What it reads

| `format`         | What it is                         | `value`                                                  | By default |
| ---------------- | ---------------------------------- | -------------------------------------------------------- | ---------- |
| `usps_imb`       | Intelligent Mail, United States    | 20 digits, and the ZIP code if there is one              | yes        |
| `rm4scc`         | Royal Mail 4-State, United Kingdom | the postcode and two characters for the door             | yes        |
| `australia_post` | Australia Post, all three lengths  | the format and the sorting code, ten digits              | yes        |
| `japan_post`     | Japan Post                         | the postcode and the address                             | no         |
| `postnet`        | POSTNET, older American mail       | a ZIP code of 5, 9 or 11 digits, without the check digit | no         |
| `planet`         | PLANET, older American mail        | 11 or 13 digits, without the check digit                 | no         |

Either way up, turned any way, seen from the side, round a bottle, from about three pixels to a bar. KIX and Mailmark are not read, and [the notes](plan/postal.md#bars-to-text-what-was-built) say why.

```ts
createPostalDecoder({
  formats: ["usps_imb", "postnet"], // `usps_imb`, `rm4scc` and `australia_post` by default
  postnet: { lengths: [5, 9] }, // 5, 9 and 11 by default. `planet` has the same, with 11 and 13
  rm4scc: { anyText: true }, // false by default
  polarity: "both", // or "light-on-dark". "dark-on-light" by default
  timeBudgetMs: 1000 // 120 by default, and 0 for no limit
});
```

**POSTNET, PLANET and Japan Post have to be asked for by name**, because one digit or character is all that checks them:

- **A mirrored picture of one reads as another number about one time in ten.** The mirror image of such a symbol is a sound symbol, so no reader can tell. If your camera mirrors, turn the picture back first.
- **One with whole digits covered by something light can read as a sound shorter one**, once in some 700 to 1,000 times. Where what is left has exactly as many digits as another length that is accepted, it is one in 25. Name only the `lengths` in use. If there is just one, it can only happen to a symbol of a length that you did not name.
- **A Japan Post symbol with spots on two neighbouring characters can read as another address**, because the one check character can fit both. A cell of it has to be clearer than in the other formats. Of 72,589 drawings with two to eight spots of ink, or of something as light as paper, close together, 5,728 were then read right, some of them of the Royal Mail code, and none wrong. That does not show that it cannot happen: the version before read one wrong in 79,460.

**The Royal Mail code has to hold an address of the United Kingdom**: a postcode, and a digit and a letter for the door. The same characters are used for other things too, and the default refuses those. It also refuses GIR 0AA, the postcodes of the overseas territories, and a postcode without the two characters for the door. `anyText` accepts all of them, and with it a symbol of which an end is covered reads as a shorter text about once in 700 times.

**Australia Post** lets customers put something of their own into the longer symbols, in one of two tables or in none, and the symbol does not say which. It is in `customerInformation`, apart from the `value`: as `bars`, and as `digits` and `text` where each table allows it.

`decodePostalBars` is exported as well, for bars you have read yourself: a letter for each, `F` for a full one, `A` for one that goes up, `D` for one that goes down and `T` for one that does neither.

### How well it reads

An image counts as read when the text that comes back is one of those in it, because the decoder returns one. Half of each set was not looked at before the decoder was finished, and was scored then. It has been scored four times in all, because the decoder was changed in between, and nothing was changed for what came of it. All formats were asked for by name, and the Royal Mail code could hold any text, because many of Dynamsoft's hold letters that are no address. The limit of 120 ms was with sixteen decoders at work at once on a desktop, where each is slower than one alone.

| Set                                                        | Images | Read, no limit | Read, 120 ms | Misread |
| ---------------------------------------------------------- | ------ | -------------- | ------------ | ------- |
| _Worked on:_ [Dynamsoft][dynamsoft], POSTNET               | 142    | 129            | 113          | 0       |
| _Worked on:_ [Dynamsoft][dynamsoft], Royal Mail            | 144    | 128            | 114          | 0       |
| _Worked on:_ [Dynamsoft][dynamsoft], Intelligent Mail      | 155    | 134            | 99           | 0       |
| _Worked on:_ [Dynamsoft][dynamsoft], beside other barcodes | 32     | 28             | 21           | 0       |
| _Worked on:_ scans of American mail from Wikimedia Commons | 22     | 18             | 16           | 0       |
| **Held out:** Dynamsoft, POSTNET                           | 176    | **158**        | **135**      | 0       |
| **Held out:** Dynamsoft, Royal Mail                        | 174    | **158**        | **153**      | 0       |
| **Held out:** Dynamsoft, Intelligent Mail                  | 163    | **138**        | **105**      | 0       |
| **Held out:** Dynamsoft, beside other barcodes             | 26     | **20**         | **16**       | 0       |
| **Held out:** scans of American mail                       | 19     | **13**         | **10**       | 0       |

**Dynamsoft's images are made up**, from drawn symbols and photographs of parcels and tables. **The mail is real**: postcards and envelopes of about 1999 to 2018 with POSTNET, PLANET and Intelligent Mail barcodes, many of them sprayed on by sorting machines. But it is 41 pieces, scanned and not photographed, and most of them went to one of two places. Only the ZIP code of each could be compared, because that is what is written on it. **We found no pictures of Australia Post or Japan Post, one of PLANET, and none of the Royal Mail code that were not made up**, so how well those read is known from drawings alone.

**Of 36 drawings in every condition, all read** as they are printed, at three pixels to a bar, turned by any angle, seen from the side by 40 degrees, in a shadow with some grain, in grain alone, and with bars that lean by 5 degrees. [The notes](plan/postal.md#how-well-it-reads) have the conditions that are harder.

**No wrong text was seen from the three default formats** on drawings that were blurred, small, grainy, bent, mirrored, cut, spotted or had an end, both ends or a part of the bars under something light or a reflection, nor on those of noise, fences, combs, rulers, rows of random bars, narrow text and the edges of other barcodes. That is 32,312 drawings with an earlier version of the decoder and 8,928 with this one, a part of them of Japan Post. Neither did the earlier version read anything in 1,500 images picked from our other sets, or 319 of KIX, with every format asked for. Zero of some forty thousand says that it is rare, and not that it never happens. What the other formats and `anyText` get wrong is above.

### Limits

- **From three pixels to a bar.** At two and a half, 22 of 36 drawings read.
- **Blur of 0.3 of the distance between bars is too much**: 2 of 36 read. At a quarter 35 did.
- **Tight curves are hard for short symbols.** Bent by 30 degrees from the middle to the edge 32 of 36 read, and by 45 degrees 25.
- **Seen from far to the side** is what most of the made-up images that were missed have in common.
- **Every bar has to be seen**, except for one group of three in an Australia Post symbol. Ink or a fold over one of them, and writing that touches the bars, lose the whole symbol. That is what lost most of the cards that we looked into.
- **Bars that touch are not read**.
- **Bars that lean against the line that they stand on are lost when they lean by much**, because a column is taken to be square to it. At 5 degrees all of 36 drawings read, at 10 degrees 29, at 15 degrees 14 and at 20 three. The ends of a line that is bowed are the same: with its middle four bars higher than its ends 15 of 36 read, and with two all of them.
- **A bar and a half of clear paper is needed past each end.** An image that ends closer than that gives `null`.
- **It returns one symbol per image**, the first that reads.
- **The default 120 ms is enough for most pictures** and not for hard ones: with no limit, the slowest image took two and a half seconds. For still images set a second or two.
- **The budget was overrun by 4.6 ms at most** at 120 ms, with an earlier version, on images of up to 24 megapixels that were made to be slow. Making an image of that size smaller is one step that nothing interrupts, so a budget of 10 ms was overrun by 27 ms.
- **Without a budget, an image made to waste time takes long**: 31 seconds at 12 megapixels and 60 at 24 with an earlier version, both of them all bars two pixels wide, one every four.

```bash
yarn corpus:dynamsoft && yarn corpus:postal  # fetch the images
yarn bench:postal                            # those worked on
yarn bench:postal --held-out                 # and those held out
yarn bench:postal --false-reads --sample 1500 # images without one
```

How it finds a symbol, and what was tried, is in [plan/postal.md](plan/postal.md).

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

| What           | Command                      | Notes                                                              |
| -------------- | ---------------------------- | ------------------------------------------------------------------ |
| Everything     | `vp run ci`                  | What CI runs: build, check, test, then the two rows below.         |
| Package        | `yarn check:package`         | Packs, then checks the tarball, its types and its imports.         |
| Example        | `yarn check:example`         | Type-checks and builds the demo pages.                             |
| Tests          | `vp test`                    | Pure TypeScript.                                                   |
| Recognition    | `yarn bench:corpus`          | The 718-image corpus, sharded across workers.                      |
| Barcodes       | `yarn bench:barcodes`        | The ArTe-Lab corpus; reports misreads separately from recognition. |
| Every barcode  | `yarn bench:linear`          | Each format over every corpus; reports false positives as well.    |
| Data Matrix    | `yarn bench:datamatrix`      | Photographs and made-up images; lists every misread.               |
| Aztec          | `yarn bench:aztec`           | Photographs and made-up images; lists every misread.               |
| Micro QR       | `yarn bench:microqr`         | Photographs and made-up images; lists every misread.               |
| rMQR           | `yarn bench:rmqr`            | Mostly made-up images; lists every misread.                        |
| PDF417         | `yarn bench:pdf417`          | Photographs and made-up images; lists every misread.               |
| MicroPDF417    | `yarn bench:micropdf417`     | Eleven images, mostly made up; lists every misread.                |
| MaxiCode       | `yarn bench:maxicode`        | Photographs and made-up images; lists every misread.               |
| Han Xin        | `yarn bench:hanxin`          | Made-up images, drawn as it goes; lists every misread.             |
| Postal         | `yarn bench:postal`          | Made-up images and a few scans; lists every misread.               |
| Decode profile | `yarn bench`                 | Still images, for `deoptkit`.                                      |
| False reads    | `node bench/false-reads.mjs` | QR symbols read from photographs that have none.                   |

The benchmarks run the built output rather than the source, so run `vp pack` first. The corpora are downloaded on demand into a gitignored `.corpus/` and are never part of the published package:

```bash
yarn corpus           # the BoofCV QR benchmark (~251 MB)
yarn corpus:barcodes  # the ArTe-Lab barcode corpus (~226 MB, CC BY 3.0)
yarn corpus:blackbox  # the ZXing and zxing-cpp test images (~121 MB, Apache-2.0)
yarn corpus:datamatrix # three Data Matrix sets (CC BY 4.0 and CC BY-SA 2.5)
yarn corpus:aztec     # two Aztec sets (~524 MB, CC BY-SA 2.5)
yarn corpus:microqr   # two Micro QR sets (~5 MB, Apache-2.0 and CC BY 4.0)
yarn corpus:rmqr      # what few rMQR images there are (8 small sets, ~8 MB; most Apache-2.0, MIT or CC0, two without a stated licence)
yarn corpus:pdf417    # three small PDF417 sets (19 images, ~37 MB on disk after ~100 MB of downloads, of which 66 MB is the test sheet's archive; CC BY 4.0, CC BY-SA 2.5 and one without a stated licence)
yarn corpus:maxicode  # photographs of parcel labels (~290 MB, CC BY 4.0)
yarn corpus:hanxin    # seven drawings of Han Xin symbols (~0.2 MB, MIT)
yarn corpus:postal    # a few scans of American mail (47 MB, public domain, CC BY and CC BY-SA)
```

The design and coverage notes are in [`plan/`](plan): [the QR decoder's design](plan/qr-decoder.md), [QR coverage](plan/qr-coverage.md), [linear coverage](plan/linear-coverage.md), [Code 11, MSI, Telepen and the medicine numbers](plan/linear-older-codes.md), [DX film edge](plan/dx-film-edge.md), [Data Matrix](plan/data-matrix.md), [Aztec](plan/aztec.md), [Micro QR](plan/micro-qr.md), [rMQR](plan/rmqr.md), [PDF417](plan/pdf417.md), [MicroPDF417](plan/micropdf417.md), [MaxiCode](plan/maxicode.md), [Han Xin Code](plan/han-xin.md), [postal barcodes](plan/postal.md) and [the method](plan/method.md).

## 🥂 License

[MIT][license] © [Drake Costa][personal-website]

[boofcv]: https://boofcv.org/index.php?title=Performance:QrCode
[boofcv-microqr]: https://boofcv.org/notwiki/regression/fiducial/microqr_v1.zip
[zxing]: https://github.com/zxing/zxing
[zxing-cpp]: https://github.com/zxing-cpp/zxing-cpp
[karrach]: https://www.mdpi.com/2313-433X/7/9/163
[se-dmtx]: https://zenodo.org/records/18772915
[cobra]: https://zenodo.org/records/22656451
[rrmqr]: https://github.com/Safari77/rrmqr
[rmqr-payloads]: https://github.com/edoardottt/malicious-rMQR-Codes
[hanxincodec]: https://github.com/CPPU-ISA/HanXinCodec
[hanxin-sdk-demo]: https://github.com/barning2grace-hash/hanxin-sdk-demo
[dynamsoft]: https://github.com/Dynamsoft/datasets-from-dynamsoft
[dynamsoft-sheet]: https://www.dynamsoft.com/barcode-test-sheet
[se-barcode]: https://zenodo.org/records/18775177
[artelab]: http://artelab.dista.uninsubria.it/downloads/datasets/barcode/medium_barcode_1d/medium_barcode_1d.html
[personal-website]: https://saeris.gg
[barcode-detector]: https://github.com/Sec-ant/barcode-detector
[hanko]: https://github.com/Saeris/hanko
[ci_badge]: https://github.com/Saeris/handoku/actions/workflows/ci.yml/badge.svg
[ci]: https://github.com/Saeris/handoku/actions/workflows/ci.yml
[npm_badge]: https://img.shields.io/npm/v/@saeris/handoku.svg
[npm]: https://www.npmjs.com/package/@saeris/handoku
[license_badge]: https://img.shields.io/badge/license-MIT-blue.svg
[license]: https://github.com/Saeris/handoku/blob/main/LICENSE.md
