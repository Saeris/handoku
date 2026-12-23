# What the linear decoder supports

The same split as `qr-coverage.md`, for the same reason. **Symbology coverage** is which barcode families the decoder can represent at all. **Imaging coverage** is the conditions under which a photograph of one actually decodes. A gap in the first is a missing feature; a gap in the second is a robustness problem, and they are fixed by different work.

One difference from QR matters more than any other here, and most of the design follows from it: **a linear barcode has no error correction.** A QR symbol carries Reed-Solomon, so it either reconstructs or it does not, and a wrong read is essentially impossible. These have a check digit at best, which one wrong reading in ten passes by chance. The failure this decoder is built to avoid is therefore not "no result". It is a confident wrong number, which sends a caller to look up a product that does not exist. Zero misreads outranks recognition everywhere below.

## Symbology coverage

| family          | format     | default     | what is reported                                                     |
| --------------- | ---------- | ----------- | -------------------------------------------------------------------- |
| EAN-13          | `ean_13`   | **on**      | 13 digits; includes JAN, ISBN (978/979), ISSN (977)                  |
| UPC-A           | `upc_a`    | **on**      | 12 digits, as printed                                                |
| EAN-8           | `ean_8`    | **on**      | 8 digits                                                             |
| UPC-E           | `upc_e`    | opt in      | expanded to the GTIN-12 it means                                     |
| Code 128        | `code_128` | opt in      | text, all three code sets, shifts and FNC4 Latin-1; `]C0`            |
| GS1-128         | `code_128` | opt in      | as Code 128, `]C1`, leading FNC1 left out and later ones as `\u001d` |
| ITF, ITF-14     | `itf`      | opt in      | 14 digits with a valid check digit; other lengths by option          |
| Code 39         | `code_39`  | opt in      | text; check character and full ASCII by option                       |
| Codabar         | `codabar`  | opt in      | digits and punctuation, start and stop letters by option             |
| Code 93         | `code_93`  | opt in      | text, full ASCII always                                              |
| GS1 DataBar     | `databar`  | opt in      | 14-digit GTIN, from the Omnidirectional and Truncated forms          |
| DataBar, others | none       | not read    | Stacked and Stacked Omnidirectional, Limited, Expanded               |
| EAN supplements | none       | not read    | the main symbol beside them is                                       |
| Code 32, PZN    | `code_39`  | not decoded | the Code 39 they are made of comes back as it is                     |

The names are the W3C `BarcodeDetector` ones. That specification has none for DataBar; `databar` is what the ZXing-based polyfills of it use.

### What is on by default, and why

The default is still `ean_13`, `upc_a` and `ean_8`. Two questions decided it for each format.

**Would the evidence allow it?** This is how often ordinary picture content passes for the symbology.

| format     | structure                                             | integrity check              | rows that must agree | would the evidence allow it on by default?                                  |
| ---------- | ----------------------------------------------------- | ---------------------------- | -------------------- | --------------------------------------------------------------------------- |
| `code_128` | 11 modules in 6 elements, fixed bar parity, long stop | mod 103                      | 4                    | yes                                                                         |
| `code_93`  | 9 modules in 6 elements, 48 of 56 patterns            | two of mod 47                | 4                    | yes                                                                         |
| `databar`  | two finders, four characters in different alphabets   | mod 79, spelt by the finders | 4                    | yes                                                                         |
| `itf` (14) | two wide in five, short guards                        | mod 10, and the length       | 8                    | only at fourteen digits; at any length a part of a symbol is a valid symbol |
| `upc_e`    | six digits and a parity pattern                       | mod 10, spelt by the parity  | 8                    | no                                                                          |
| `code_39`  | three wide in nine, self-checking                     | none unless asked for        | 8                    | no                                                                          |
| `codabar`  | two or three wide in seven, self-checking             | none                         | 8                    | no; three characters at least, because one or two are what artwork spells   |

**Would a caller of today want it?** No. A default reader is a product lookup, and it would start receiving parcel tracking numbers from a frame that has both. Changing the default would change what existing code returns, so all of them are asked for by name, including the three strong ones. If a "read anything" preset is ever wanted, `code_128`, `code_93` and `databar` are the ones to put in it.

### Why UPC-E is off by default

Six digits plus a parity pattern is thin evidence, and a UPC-E's 33 runs fit inside a full EAN-13's 59, so it can match a fragment of a longer symbol. As version 0.1 stood, asked for alone, it reported 131 codes that were not there and about 105 misreads over the collections below. Clear space on both sides, the pair check and double agreement took those to none and one. The one is `zxing/upce-2/14.png`, read as `049040000014` where `04963406` is printed, and it is the reason the format stays opt-in.

The parity of its six digits encodes the **check** digit, the inverse of EAN-13 where it encodes the first.

## Imaging coverage

### ArTe-Lab

430 photographs of EAN-13 from camera phones (CC BY 3.0), split by whether the camera had autofocus. `yarn corpus:barcodes` fetches it and `yarn bench:barcodes` scores it.

| subset            | 0.1             | now                 | misread, 0.1 | misread, now |
| ----------------- | --------------- | ------------------- | ------------ | ------------ |
| With autofocus    | 197/215 = 91.6% | **198/215 = 92.1%** | 1            | 0            |
| Without autofocus | 57/215 = 26.5%  | **60/215 = 27.9%**  | 0            | 0            |
| Total             | 254/430 = 59.1% | **258/430 = 60.0%** | 1            | 0            |

The half without autofocus is the honest number for a phone in a shop. The gap between the two is almost entirely defocus blur.

### ZXing and zxing-cpp

The black-box test images of both projects, pinned to a commit each (Apache-2.0). `yarn corpus:blackbox` fetches them and `yarn bench:linear` runs each format **alone** over all 2,984 images of all three collections. Alone is the strict way to ask: a decoder that stops at its first answer hides the wrong ones it would have given next.

| format           | own sets                                                  | correct       | misread | false positives elsewhere |
| ---------------- | --------------------------------------------------------- | ------------- | ------- | ------------------------- |
| `ean_13`         | ArTe-Lab and nine others                                  | 425/651       | 0       | 0                         |
| `ean_8`          | zxing-cpp-1 8/9, zxing-1 8/8                              | 16/17         | 0       | 0                         |
| `upc_a`          | nine sets                                                 | 174/243       | 0       | 0                         |
| `upc_e`          | zxing-cpp-1 3/3, -2 16/26; zxing-1 3/3, -2 37/41, -3 8/11 | 67/84         | 1       | 0                         |
| `code_128`       | zxing-cpp-1 6/6, -2 15/16; zxing-1 7/7, -2 38/40, -3 2/2  | 68/71 = 95.8% | 0       | 0                         |
| `itf`, default   | zxing-cpp-1 2/14, -2 0/6; zxing-1 2/14, -2 1/14           | 5/48          | 0       | 0                         |
| `itf`, 6 to 20   | zxing-cpp-1 11/14, -2 6/6; zxing-1 14/14, -2 13/14        | 44/48 = 91.7% | 0       | 0                         |
| `code_39`        | zxing-cpp-1 4/4, -2 6/6; zxing-1 4/4, -3 17/17            | 31/31         | 0       | 0                         |
| `code_39`, ASCII | the same, and zxing-cpp-ext 2/3, zxing-2 2/2              | 35/36         | 0       | 0                         |
| `codabar`        | zxing-cpp-1 11/11, -2 4/4; zxing-1 11/11                  | 26/26         | 0       | 0                         |
| `code_93`        | zxing-cpp-1 3/3; zxing-1 3/3                              | 6/6           | 0       | 0                         |
| `databar`        | zxing-cpp-1 10/13; zxing-1 4/6, -2 6/23                   | 20/42 = 47.6% | 0       | 0                         |

All together in one decoder the numbers are the same, except that `itf` and `code_39` are then the wider variants.

How to read it:

- The `ean_13` row counts the default three together, because a UPC-A asked for as an EAN-13 is turned away. Asked for alone it is 418.
- Six of the `itf` images hold fourteen digits. The default reads five and misses a slanted one. The other 42 are other lengths, which it is right not to read.
- `zxing/rss14-1` and `-2` contain stacked symbols and heavy blur. `zxing/ean13-5` and `upca-6` are blurred past reading and score nothing.
- Many of the sets have fewer than ten images. Six Code 93s say that it works, not how often.
- `ALSO_PRESENT` in the bench lists the pictures that hold a barcode their collection does not mention, each checked by eye. Without it, correct reads of the barcode on a syrup bottle count as false positives.

## The module structure

- `symbology.ts` is the interface: a row of widths in, a match or nothing out. A match says how many times the usual agreement it needs (`caution`).
- `symbologies/` has one module per family, and `modules.ts` and `narrow-wide.ts` for what two or more share.
- `rows.ts` turns pixels into rows of widths, one row at a time.
- `compose.ts` is the sweep: which rows, in which order, how much agreement, the budget, the corners. It knows no symbology.
- `decoder.ts` maps format names to symbologies.

What each costs, minified and gzipped with esbuild, on top of the 5,474 bytes (2,503 gzipped) of the sweep:

| symbology | alone, bytes | alone, gzipped | added to the rest, bytes | added to the rest, gzipped |
| --------- | ------------ | -------------- | ------------------------ | -------------------------- |
| `eanUpc`  | 3,720        | 1,557          | 3,592                    | 1,394                      |
| `code128` | 3,248        | 1,564          | 2,202                    | 898                        |
| `itf`     | 1,758        | 862            | 1,345                    | 553                        |
| `code39`  | 2,038        | 1,075          | 865                      | 378                        |
| `codabar` | 1,410        | 703            | 521                      | 218                        |
| `code93`  | 2,631        | 1,288          | 1,295                    | 429                        |
| `databar` | 2,457        | 1,204          | 2,381                    | 1,057                      |

`createLinearDecoder` went from 6,692 bytes (2,738 gzipped) to 20,487 (8,952), because names are only known when it runs. A caller of today who wants the old size uses `composeLinearDecoder({ symbologies: [eanUpc()] })`, at 9,194 (4,060).

## The time budget

`timeBudgetMs` is enforced inside a pass, and the stated tolerance is 10 ms. It is checked before every row that is read and every eight rows of pixels while a pass is prepared. A test holds it on 12 megapixels of noise.

The earlier version of this file said the budget was only checked between passes and that enforcing it cost 6 points. By 0.1 the first half was no longer true: rows were checked. What overran was preparing a pass, which thresholded the whole image first, and at 12 megapixels that alone took 100 ms. Rows are now thresholded as they are visited, so there is much less to overrun, and it costs no recognition: ArTe-Lab reads the same 258 at 120 ms as with no limit.

Milliseconds per frame, median and worst, on one desktop (`yarn bench:linear-cost`):

| frames                 | budget | 0.1             | now, default formats | now, all formats |
| ---------------------- | ------ | --------------- | -------------------- | ---------------- |
| no barcode (QR photos) | none   | 100.0 / 1301.9  | 37.2 / 127.1         | 42.1 / 218.4     |
| barcode                | none   | 14.9 / 585.9    | 9.9 / 77.5           | 12.6 / 153.6     |
| blurred barcode        | none   | 316.3 / 566.6   | 47.3 / 97.0          | 76.6 / 128.0     |
| noise                  | none   | 1426.4 / 1532.7 | 266.3 / 289.4        | 530.3 / 544.8    |
| noise, 12 megapixels   | none   | 3752.0 / 3757.5 | 820.0 / 832.3        | 1529.4 / 1549.3  |
| no barcode (QR photos) | 120    | 97.2 / 149.7    | 36.5 / 116.3         | 42.0 / 120.5     |
| noise, 12 megapixels   | 30     | 99.5 / 102.1    | 30.1 / 30.1          | 30.0 / 30.1      |

Asking for every format costs 13% on an ordinary frame and doubles pure noise, which is still a third of what three formats used to cost.

### Which budget to give a worker

Correct reads by budget, each format alone, on the same desktop:

| budget   | ArTe-Lab, with and without autofocus | `ean_13` | `code_128` | every other format |
| -------- | ------------------------------------ | -------- | ---------- | ------------------ |
| 15 ms    | 77, 42                               |          |            |                    |
| 30 ms    | 152, 57                              | 407      | 67         | no loss            |
| 60 ms    | 191, 60                              | 418      | 68         | no loss            |
| 120 ms   | 198, 60                              | 418      | 68         | no loss            |
| no limit | 198, 60                              | 418      | 68         | no loss            |

With all formats in one decoder, 120 ms loses one `ean_13` of the 651 and nothing else; 30 ms loses 20, with 3 `upc_a`, 5 `code_128` and 4 `codabar`.

**Give a worker 500 ms.** 120 ms is enough here, but a phone is several times slower, and at a quarter of the speed 120 ms there is the 30 ms row. 500 ms keeps the last row at that speed and still ends the worst frame. That factor is an assumption: nothing here has been timed on a phone.

## Tried and rejected

- **Requiring the clear space the specifications ask for**, 7 to 11 modules. Packaging does not leave it. For a full EAN, 2.5 modules rejects everything that 3 does and keeps two more photographs; at 2 the first QR code gets through (4 false positives over the collections).
- **Requiring none at the edge of the frame for ITF.** Its guards are four narrow elements, so a cropped fourteen-digit symbol would be a valid shorter one.
- **Rejecting a digit whose width differs from its neighbours'**, as a guard on EAN. It cost 11 of the 198 focused photographs and prevented nothing the pair check does not.
- **A looser pattern tolerance.** At 0.85 the default formats read 270 of ArTe-Lab instead of 258 and report 3 codes that are not there.
- **Two agreeing rows.** 269 of ArTe-Lab instead of 258, and 2 codes that are not there, both read out of Code 39 symbols. One row: 7 misreads and 9 codes that are not there.
- **A tighter pair check.** 0.6 of a module instead of 0.75 costs 13 of the UPC-A images.
- **Reading UPC-E and discarding it when it was not asked for.** That is what 0.1 did, and a fragment that passed for a UPC-E outvoted the EAN-13 it was part of. It caused the one known misread, `Dataset1/PICT00daw23.JPG`, which now reads correctly.

## What to do next

- **DataBar Expanded, then Stacked.** Expanded carries weights and dates on fresh food and coupons. Stacked is the same characters over two rows, and needs the sweep to pair rows, which nothing here does yet.
- **Blur.** 155 of the 172 misses on ArTe-Lab are the half without autofocus. Every pass thresholds before it measures, and at this blur a narrow bar never crosses a threshold. Matching the grey profile against the expected digits is the way past that, and it needs its own misread budget.
- **A phone.** Budgets and rates above are one desktop and still images.
- **The EAN supplements**, for magazines.
