# Independent datasets

Sets the reader was not developed on, scored to find out how far the figures in `qr-coverage.md` and `linear-coverage.md` carry to other people's pictures. Nothing under `src/` was changed to make any figure here, and at the first scoring the readers were run once, after the rules below were written down and before anyone looked at a failure. Once somebody tunes against a set, it stops being independent: note it here when that happens.

Every figure for the new build below is from `3e5ba60` on `feat/qr-recognition` (merged here as `a8d3a21`, with the same `src/`), scored on 2026-12-23, unless a table or sentence says it is from an earlier build. The 0.1.0 figures are from the first runs and were not scored again.

## Sources

| set               | source                                                                                                             | pin                                                                    | licence                                                         | ground truth                                                                                                 |
| ----------------- | ------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `jsqr`            | `github.com/cozmo/jsQR`, `tests/end-to-end/`                                                                       | `8e6a036beafa`                                                         | Apache-2.0                                                      | `output.json`: what jsQR itself read, so a disagreement needs checking by hand; `null` where it read nothing |
| `opencv-qr`       | `github.com/opencv/opencv_extra`, `testdata/cv/qrcode/`                                                            | `74abb8ed2d0c`                                                         | no licence file, so never commit these images or copies of them | `info` in each `dataset_config.json`; images without an entry have none                                      |
| `csqr-d`          | `github.com/Akula538/CSQR-D`, `data/qr/data1`, `data3`, `data4`                                                    | `424a2a313a3f`                                                         | MIT                                                             | `data3/manifest.json` gives the text of 20 folded prints; `data1` (169) and `data4` (68) have none           |
| `curved-surfaces` | `data.mendeley.com/datasets/m6mfwc52vk/1`, `flat` and `random`                                                     | archive SHA-256 `706352654a74…aae7523`                                 | CC BY 4.0                                                       | `bitmaps/1.json` gives the text; all 92 photographs are of that one symbol                                   |
| `qr-deb-trl`      | Google Drive folder `1tKBJlFb34EyO09QVZq4hT7_R2pXC0vUD`, `photos/`, linked from `github.com/zengzhi2015/qr-deblur` | SHA-256 of the metadata and of the list of hashes, in the fetch script | CC BY 4.0                                                       | `capture_metadata.csv`: payload of each pair, read from its still photograph                                 |
| `dynamsoft`       | `github.com/Dynamsoft/datasets-from-dynamsoft`, `synthetic-benchmark/dataset-by-format/`                           | `20116d3295d4`, and a SHA-256 per image                                | CC BY 4.0                                                       | `manifest.jsonl`: format and text of every symbol; synthetic renders, not photographs                        |

`yarn corpus:independent-qr`, `yarn corpus:dynamsoft` and `yarn corpus:qr-deb-trl` (about 8 GB) fetch them into `.corpus/`, which is ignored by git. Mendeley Data refuses Node's `fetch`, so that one archive is downloaded with `curl`.

Not fetched:

- BarBeR: needs an account and is licensed for non-commercial use only.

## Rules

- Every build gets the same pixels: flattened onto white, converted to sRGB, capped at 1600 pixels wide.
- A reading is correct when its text equals the text of any symbol recorded for the image, in a format the decoder was asked for. A leading byte order mark and trailing line breaks are ignored. GTINs are compared as 13 digits, with UPC-E expanded; Codabar without its start and stop letters; GS1-128 without brackets or separators.
- A `jsqr` image with bytes recorded but empty text is excluded: jsQR leaves the text empty when the bytes are not UTF-8.
- An `opencv-qr` image that lists a symbol as `SKIP` is excluded, its labels being incomplete.
- An image with no recorded text is counted only as decoded or not.
- `qr-deb-trl` is divided into a `tune` and a `held-out` half; see its section for the rule and what each half may be used for.
- 0.1.0 reads QR and EAN/UPC only, so it has no figure for the other symbologies.
- The MSI symbols of `dynamsoft`, which nothing here read, have since been divided into a half the MSI reader was worked on with and a half kept apart. See [`linear-older-codes.md`](linear-older-codes.md). The set is as independent as it was for every other symbology.
- A run with a time budget decodes the `opencv-qr` top-level images with no budget first, in every worker, so that the budget is not spent compiling. This rule was added after the first run; see below.

## What the figures say

- The new reader generalises for QR. On photographs it was not developed on it reads 201 of 203 `jsqr` images (0.1.0: 195), 54 of 55 `opencv-qr` (35), 88 of 92 `curved-surfaces` (41) and 6 of 20 `csqr-d` folded prints (0), with no time budget.
- No QR reading by either build was found to be a reader error. The two in `jsqr` are faults in the ground truth, below.
- The new build returned no wrong linear reading on the synthetic set and no false positive with any decoder. 0.1.0's default decoder had 123 false positives and its `upc_e` decoder 841.
- That is paid for in product codes read. Each decoder alone, the new build reads 258 EAN-13 where 0.1.0 read 268, 284 EAN-8 against 291 and 268 UPC-A against 271, with UPC-E level at 297. Most of the difference is at low resolution: 95 of 126 QR and EAN/UPC images against 112. It refuses small or ambiguous symbols.
- The weakest ground for QR is strong deformation: 20 of 68 in `csqr-d`'s `data4` decode at all, none of the 9 at deformation level 5, and 6 of the 20 folded prints in `data3`, falling to 1 within a second.
- The linear reader is weakest on rotation (41.1% of images with any rotation effect, over the symbologies it supports), then combined effects (46.8%), rotated frames (51.1%) and low resolution (53.2%). It sweeps rows only.
- `itf` reads none of the set's ITF symbols by default because they are 8, 10, 12 and 16 digits long and it reads 14 until told otherwise. Asked for every even length it reads 262 of 319 with no wrong text.
- On `qr-deb-trl` the new build reads every sharp photograph that 0.1.0 reads with no budget, and more of the motion-blurred ones (328 of 955 against 229). At the default budget of 120 ms it reads 1,391 of 1,428 sharp ones.

## Wrong text

Every reading by the new build that matches nothing recorded for its image. There are two, at every budget, and both are faults in the labels. They are the same text as at the first scoring, when the images were looked at; they were not opened again.

| file                 | expected                                         | got                                                  | fault                                                                                                                                 |
| -------------------- | ------------------------------------------------ | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `jsqr/170/input.png` | `[内側QRコード] … *ダブルQR* …` (the inner code) | `[外側QRコード] … *ﾀﾞﾌﾞﾙQR* …`                         | ground truth: one symbol is printed inside another, both are readable, and only the inner one is recorded                             |
| `jsqr/182/input.png` | `入り`                                           | `<ﾃﾞｻﾞｲﾝQR> … ｲﾗｽﾄ入りｶﾗｰQRｺｰﾄﾞ … http://d-qr.net/ex/ ` | ground truth: jsQR dropped two Shift JIS byte runs from its text. Its own `binaryData`, read as Shift JIS, equals the reading exactly |

The first scoring, on `79257ff`, also had four wrong linear readings on `dynamsoft`. None is returned now, at any budget:

| file                                  | expected                                | read then                                    | read now                                                          |
| ------------------------------------- | --------------------------------------- | -------------------------------------------- | ----------------------------------------------------------------- |
| `EAN_13/syn4-00922.jpg`               | EAN-13 `4979480198735`                  | EAN-13 `4919480192135` (`default`, `ean_13`) | the right value (`default`, `ean_13`)                             |
| `GS1_128/syn4-00527.jpg`              | GS1-128 `(01)04871795294969(10)WR70658` | UPC-A `637745977009` (`default`, `upc_a`)    | the right value (`code_128`), and nothing from the other decoders |
| `CODABAR/syn4-00690.jpg`              | Codabar `A9387055599A`                  | UPC-E `166200000438` (`upc_e`)               | the right value (`codabar`), and nothing from the other decoders  |
| `PHARMACODE_ONE_TRACK/syn4-00892.jpg` | Pharmacode `112778` (not supported)     | UPC-E `122000002027` (`upc_e`)               | nothing                                                           |

0.1.0 had no wrong QR text either, and read neither of those two `jsqr` images. On `dynamsoft` it has 977 distinct wrong readings, nearly all UPC-E and EAN-8 found in other symbologies, counted per decoder in the false positive table; two are UPC-A symbols read as EAN-8 by the default decoder (`UPC_A/syn2-06775.jpg`, `UPC_A/syn4-00365.jpg`), which the new build does not do. `node bench/independent-report.mjs --wrong-only` lists all of them with the expected and returned text.

## Limits of these figures

- `curved-surfaces` is 92 photographs of one version 7 symbol, and `csqr-d` is four symbols printed many times. They measure geometry, not variety of symbols.
- `csqr-d`'s `data1` and `data4` have no recorded text, so their counts are of images decoded. All readings of one printed symbol agreed, across images and builds.
- `jsqr`'s labels are one decoder's output over images that decoder could read, plus 40 it could not.
- `dynamsoft` is rendered. Its `rotation`, `blur` and `occlusion` are a generator's, not a camera's.
- On a 32-core desktop processor, the runs without a budget used 16 workers and those with one used a single worker after the warm-up. Another job was using the machine for at least part of the time, and the 1000 ms pass over `qr-deb-trl` took 1.8 times as long as the one before it, so treat every budgeted figure as noisy. 0.1.0 was not run with a budget, except where the `qr-deb-trl` section says so.
- The first budgeted runs gave each worker nothing to compile against beforehand, which on the small sets measured compiling more than reading. The table below is from that first scoring, on `79257ff`, and is why the warm-up rule exists. Every figure under Results is warmed.

| set             | scored | cold 1000 ms | warm 1000 ms | cold 120 ms | warm 120 ms |
| --------------- | ------ | ------------ | ------------ | ----------- | ----------- |
| jsqr            | 203    | 201          | 201          | 166         | 194         |
| opencv-qr       | 55     | 54           | 54           | 36          | 54          |
| csqr-d          | 20     | 1            | 1            | 1           | 1           |
| curved-surfaces | 92     | 85           | 86           | 38          | 79          |

## Results

Cells are correct / wrong text / not decoded unless the table says otherwise. In the QR tables `wrong` counts the ground truth faults above, because the rules were fixed before the run. In the tables over all supported symbologies the 0.1.0 column covers only the images it can be asked about, so compare builds in the `QR and EAN/UPC only` tables.

### jsqr

254 images: 203 scored, 40 with no recorded text, 11 excluded. Cells are correct / wrong / not decoded.

#### Scored

| group      | images | 0.1.0       | new no budget | new 1000    | new 120     |
| ---------- | ------ | ----------- | ------------- | ----------- | ----------- |
| all scored | 203    | 195 / 0 / 8 | 201 / 2 / 0   | 201 / 2 / 0 | 201 / 2 / 0 |

#### No recorded text: images decoded

| group          | images | 0.1.0 | new no budget | new 1000 | new 120 |
| -------------- | ------ | ----- | ------------- | -------- | ------- |
| all unlabelled | 40     | 25    | 40            | 40       | 38      |

### opencv-qr

70 images: 55 scored, 14 with no recorded text, 1 excluded. Cells are correct / wrong / not decoded.

#### Scored

| group      | images | 0.1.0       | new no budget | new 1000   | new 120    |
| ---------- | ------ | ----------- | ------------- | ---------- | ---------- |
| all scored | 55     | 35 / 0 / 20 | 54 / 0 / 1    | 54 / 0 / 1 | 54 / 0 / 1 |
| close      | 5      | 1 / 0 / 4   | 5 / 0 / 0     | 5 / 0 / 0  | 5 / 0 / 0  |
| curved     | 8      | 3 / 0 / 5   | 7 / 0 / 1     | 7 / 0 / 1  | 7 / 0 / 1  |
| monitor    | 5      | 1 / 0 / 4   | 5 / 0 / 0     | 5 / 0 / 0  | 5 / 0 / 0  |
| multiple   | 7      | 0 / 0 / 7   | 7 / 0 / 0     | 7 / 0 / 0  | 7 / 0 / 0  |
| top level  | 30     | 30 / 0 / 0  | 30 / 0 / 0    | 30 / 0 / 0 | 30 / 0 / 0 |

#### No recorded text: images decoded

| group          | images | 0.1.0 | new no budget | new 1000 | new 120 |
| -------------- | ------ | ----- | ------------- | -------- | ------- |
| all unlabelled | 14     | 9     | 11            | 11       | 11      |
| flipped        | 2      | 0     | 2             | 2        | 2       |
| multiple       | 2      | 2     | 2             | 2        | 2       |
| top level      | 10     | 7     | 7             | 7        | 7       |

### csqr-d

257 images: 20 scored, 237 with no recorded text, 0 excluded. Cells are correct / wrong / not decoded.

#### Scored

| group      | images | 0.1.0      | new no budget | new 1000   | new 120    |
| ---------- | ------ | ---------- | ------------- | ---------- | ---------- |
| all scored | 20     | 0 / 0 / 20 | 6 / 0 / 14    | 1 / 0 / 19 | 1 / 0 / 19 |
| data3      | 20     | 0 / 0 / 20 | 6 / 0 / 14    | 1 / 0 / 19 | 1 / 0 / 19 |

#### No recorded text: images decoded

| group          | images | 0.1.0 | new no budget | new 1000 | new 120 |
| -------------- | ------ | ----- | ------------- | -------- | ------- |
| all unlabelled | 237    | 43    | 171           | 168      | 145     |
| data1          | 169    | 41    | 151           | 148      | 130     |
| data4          | 68     | 2     | 20            | 20       | 15      |
| data1 d0       | 12     | 10    | 12            | 12       | 12      |
| data1 d1       | 53     | 20    | 52            | 52       | 52      |
| data1 d2       | 92     | 11    | 85            | 84       | 66      |
| data1 d3       | 12     | 0     | 2             | 0        | 0       |
| data4 d2       | 22     | 2     | 14            | 14       | 11      |
| data4 d3       | 25     | 0     | 5             | 5        | 4       |
| data4 d4       | 12     | 0     | 1             | 1        | 0       |
| data4 d5       | 9      | 0     | 0             | 0        | 0       |

#### Distinct texts read from each printed symbol

- data1 v2 H big: "GANYU_MY_WIFE" (26 of 29)
- data1 v2 H small: "GANYU_MY_WIFE" (14 of 14)
- data1 v2 L big: "GANYU_MY_WIFE_____" (23 of 28)
- data1 v2 L small: "GANYU_MY_WIFE_____" (14 of 15)
- data1 v2 M big: "GANYU_MY_WIFE__" (24 of 30)
- data1 v2 M small: "GANYU_MY_WIFE__" (13 of 13)
- data1 v2 Q big: "GANYU_MY_WIFE" (25 of 28)
- data1 v2 Q small: "GANYU_MY_WIFE" (12 of 12)
- data4 v2 H big: "GANYU_MY_WIFE" (3 of 15)
- data4 v2 H small: "GANYU_MY_WIFE" (1 of 2)
- data4 v2 L big: "GANYU_MY_WIFE_____" (2 of 15)
- data4 v2 L small: "GANYU_MY_WIFE_____" (1 of 2)
- data4 v2 M big: "GANYU_MY_WIFE__" (4 of 15)
- data4 v2 M small: "GANYU_MY_WIFE__" (2 of 2)
- data4 v2 Q big: "GANYU_MY_WIFE" (6 of 15)
- data4 v2 Q small: "GANYU_MY_WIFE" (1 of 2)

### curved-surfaces

92 images: 92 scored, 0 with no recorded text, 0 excluded. Cells are correct / wrong / not decoded.

#### Scored

| group            | images | 0.1.0       | new no budget | new 1000   | new 120    |
| ---------------- | ------ | ----------- | ------------- | ---------- | ---------- |
| all scored       | 92     | 41 / 0 / 51 | 88 / 0 / 4    | 86 / 0 / 6 | 83 / 0 / 9 |
| flat             | 42     | 39 / 0 / 3  | 42 / 0 / 0    | 42 / 0 / 0 | 42 / 0 / 0 |
| random           | 50     | 2 / 0 / 48  | 46 / 0 / 4    | 44 / 0 / 6 | 41 / 0 / 9 |
| flat perspective | 42     | 39 / 0 / 3  | 42 / 0 / 0    | 42 / 0 / 0 | 42 / 0 / 0 |
| random cylindric | 36     | 2 / 0 / 34  | 32 / 0 / 4    | 30 / 0 / 6 | 29 / 0 / 7 |
| random surface   | 14     | 0 / 0 / 14  | 14 / 0 / 0    | 14 / 0 / 0 | 12 / 0 / 2 |

### qr-deb-trl

QR_DEB_TRL_DATASET, Copyright (c) 2026 Zhi Zeng, CC BY 4.0: the data for Zeng et al., "Decoding Motion-Blurred QR Codes: Motion-Parameter Error Tolerance and Model-Based Recovery", arXiv:2610.34788. It holds 1,195 pairs of handheld photographs of printed QR cards, each a still reference and an observation, taken with four phone models in eight sessions. It was added after the other sets and first scored on the build at `cc13373`.

- 2,389 files, 8,061,774,442 bytes. One pair, `s03_translation_021`, has no reference, so its payload was read from the blurred photograph itself. 1,192 pairs have a payload, all distinct and all of the form `RID-0697|AGENCY`; the other three pairs have none.
- `blurred` is the observation of a translation, zoom, rotation or free motion pair: 955 with a payload, the authors' own evaluation set. `sharp` is every reference, and both shots of a `static` pair. The names follow from how a photograph was taken, and nobody checked how it looks.
- The metadata has no measure of blur. The nearest are the kind of motion and the shutter time, and the shutter is tied to the phone, so its rows are not a scale of severity.
- The split: a symbol is in `tune` when the first byte of the SHA-256 of its payload is even, and in `held-out` otherwise, using the pair id where there is no payload. All photographs of one symbol are on the same side. The rule is `splitOf` in `bench/independent.mjs`, and it was committed before the set was scored. It puts 569 of the 1,195 pairs in `tune`.
- `tune` may be looked at and developed against. `held-out` may only be scored: do not open its images or study its individual failures. When this was written no image of either half had been opened.
- `sharp` favours any ordinary decoder: the authors kept a payload only where the still could be decoded, and confirmed it with two decoders. 1,428 of 1,428 for 0.1.0 has to be read with that in mind.
- No build has returned wrong text on it.

#### Before and after the finder search was reordered

The first scoring, on `cc13373`, missed 27 sharp photographs that 0.1.0 reads (all from `session_03`, iQOO 7, 20 in `tune` and 7 in `held-out`) and ran out of time on most sharp photographs at 120 ms. The cause was the cloth under the cards: its weave resembles a finder pattern thousands of times in a photograph. Over 6,000 matches a view was thrown away whole, and below that every match was examined before the symbol was. `qr-coverage.md` has the details. The fix, at `2e9af51`, was developed against `tune`, whose sharp photographs were looked at and profiled, so figures for `tune` are no longer independent.

`before` is `cc13373`, as measured then. `after` is `3e5ba60`, which has that fix. The budgeted columns of the two were measured at different times under different loads.

Tune, developed against:

| group        | images | 0.1.0         | before, no budget | after, no budget | before, 1000  | after, 1000   | before, 120   | after, 120    |
| ------------ | ------ | ------------- | ----------------- | ---------------- | ------------- | ------------- | ------------- | ------------- |
| tune sharp   | 681    | 681 / 0 / 0   | 661 / 0 / 20      | 681 / 0 / 0      | 659 / 0 / 22  | 681 / 0 / 0   | 249 / 0 / 432 | 667 / 0 / 14  |
| tune blurred | 454    | 103 / 0 / 351 | 139 / 0 / 315     | 141 / 0 / 313    | 132 / 0 / 322 | 135 / 0 / 319 | 87 / 0 / 367  | 93 / 0 / 361  |
| tune         | 1135   | 784 / 0 / 351 | 800 / 0 / 335     | 822 / 0 / 313    | 791 / 0 / 344 | 816 / 0 / 319 | 336 / 0 / 799 | 760 / 0 / 375 |

Held-out, only ever scored, with no image opened and no failure looked at:

| group            | images | 0.1.0         | before, no budget | after, no budget | before, 1000  | after, 1000   | before, 120   | after, 120    |
| ---------------- | ------ | ------------- | ----------------- | ---------------- | ------------- | ------------- | ------------- | ------------- |
| held-out sharp   | 747    | 747 / 0 / 0   | 740 / 0 / 7       | 747 / 0 / 0      | 739 / 0 / 8   | 747 / 0 / 0   | 291 / 0 / 456 | 724 / 0 / 23  |
| held-out blurred | 501    | 126 / 0 / 375 | 186 / 0 / 315     | 187 / 0 / 314    | 178 / 0 / 323 | 179 / 0 / 322 | 114 / 0 / 387 | 124 / 0 / 377 |
| held-out         | 1248   | 873 / 0 / 375 | 926 / 0 / 322     | 934 / 0 / 314    | 917 / 0 / 331 | 926 / 0 / 322 | 405 / 0 / 843 | 848 / 0 / 400 |

- Every sharp photograph that 0.1.0 reads is read with no budget, in both halves, and there is still no wrong text.
- Among the sharp photographs the figures at 120 ms depend on what else the machine is doing. Two runs of `2e9af51` with one worker read 603 and 636 of the 681 tune sharp ones; this one read 667.
- Of every sixth tune sharp photograph, 114 in all, read by 0.1.0, `cc13373` and `2e9af51` in turn in one process with a budget of 400 ms: 0.1.0 read 96, 58 of them within 120 ms, at a median of 96 ms; `cc13373` 81, 26 and 146 ms; `2e9af51` 114, 109 and 55 ms. This was not run again.

#### Every group

2389 images: 2383 scored, 6 with no recorded text, 0 excluded. Cells are correct / wrong / not decoded.

#### Scored

| group                      | images | 0.1.0          | new no budget  | new 1000       | new 120        |
| -------------------------- | ------ | -------------- | -------------- | -------------- | -------------- |
| all scored                 | 2383   | 1657 / 0 / 726 | 1756 / 0 / 627 | 1742 / 0 / 641 | 1608 / 0 / 775 |
| held-out                   | 1248   | 873 / 0 / 375  | 934 / 0 / 314  | 926 / 0 / 322  | 848 / 0 / 400  |
| tune                       | 1135   | 784 / 0 / 351  | 822 / 0 / 313  | 816 / 0 / 319  | 760 / 0 / 375  |
| blurred                    | 955    | 229 / 0 / 726  | 328 / 0 / 627  | 314 / 0 / 641  | 217 / 0 / 738  |
| sharp                      | 1428   | 1428 / 0 / 0   | 1428 / 0 / 0   | 1428 / 0 / 0   | 1391 / 0 / 37  |
| held-out blurred           | 501    | 126 / 0 / 375  | 187 / 0 / 314  | 179 / 0 / 322  | 124 / 0 / 377  |
| held-out sharp             | 747    | 747 / 0 / 0    | 747 / 0 / 0    | 747 / 0 / 0    | 724 / 0 / 23   |
| tune blurred               | 454    | 103 / 0 / 351  | 141 / 0 / 313  | 135 / 0 / 319  | 93 / 0 / 361   |
| tune sharp                 | 681    | 681 / 0 / 0    | 681 / 0 / 0    | 681 / 0 / 0    | 667 / 0 / 14   |
| blurred free               | 236    | 24 / 0 / 212   | 47 / 0 / 189   | 46 / 0 / 190   | 32 / 0 / 204   |
| blurred rotation           | 239    | 73 / 0 / 166   | 113 / 0 / 126  | 107 / 0 / 132  | 68 / 0 / 171   |
| blurred translation        | 241    | 43 / 0 / 198   | 49 / 0 / 192   | 45 / 0 / 196   | 36 / 0 / 205   |
| blurred zoom               | 239    | 89 / 0 / 150   | 119 / 0 / 120  | 116 / 0 / 123  | 81 / 0 / 158   |
| sharp reference            | 954    | 954 / 0 / 0    | 954 / 0 / 0    | 954 / 0 / 0    | 932 / 0 / 22   |
| sharp static               | 474    | 474 / 0 / 0    | 474 / 0 / 0    | 474 / 0 / 0    | 459 / 0 / 15   |
| blurred HUAWEI Mate 60 Pro | 117    | 26 / 0 / 91    | 42 / 0 / 75    | 40 / 0 / 77    | 23 / 0 / 94    |
| blurred HUAWEI Mate 80     | 362    | 84 / 0 / 278   | 128 / 0 / 234  | 123 / 0 / 239  | 94 / 0 / 268   |
| blurred iQOO 7             | 236    | 61 / 0 / 175   | 77 / 0 / 159   | 75 / 0 / 161   | 50 / 0 / 186   |
| blurred OnePlus Ace 6T     | 240    | 58 / 0 / 182   | 81 / 0 / 159   | 76 / 0 / 164   | 50 / 0 / 190   |
| sharp HUAWEI Mate 60 Pro   | 176    | 176 / 0 / 0    | 176 / 0 / 0    | 176 / 0 / 0    | 176 / 0 / 0    |
| sharp HUAWEI Mate 80       | 517    | 517 / 0 / 0    | 517 / 0 / 0    | 517 / 0 / 0    | 515 / 0 / 2    |
| sharp iQOO 7               | 355    | 355 / 0 / 0    | 355 / 0 / 0    | 355 / 0 / 0    | 320 / 0 / 35   |
| sharp OnePlus Ace 6T       | 357    | 357 / 0 / 0    | 357 / 0 / 0    | 357 / 0 / 0    | 357 / 0 / 0    |
| sharp unknown phone        | 23     | 23 / 0 / 0     | 23 / 0 / 0     | 23 / 0 / 0     | 23 / 0 / 0     |
| blurred 1/15               | 357    | 84 / 0 / 273   | 123 / 0 / 234  | 116 / 0 / 241  | 74 / 0 / 283   |
| blurred 1/20               | 237    | 62 / 0 / 175   | 78 / 0 / 159   | 76 / 0 / 161   | 50 / 0 / 187   |
| blurred 1/25               | 361    | 83 / 0 / 278   | 127 / 0 / 234  | 122 / 0 / 239  | 93 / 0 / 268   |

#### No recorded text: images decoded

| group          | images | 0.1.0 | new no budget | new 1000 | new 120 |
| -------------- | ------ | ----- | ------------- | -------- | ------- |
| all unlabelled | 6      | 3     | 4             | 4        | 2       |

### dynamsoft

8000 images. Cells are correct / wrong / not decoded, using the decoder for the labelled symbology alone.

#### Against the first scoring

The linear reader changed the most between `79257ff` and now. Each decoder alone, no budget, correct / wrong / not decoded:

| symbology              | `79257ff`     | `3e5ba60`     |
| ---------------------- | ------------- | ------------- |
| CODABAR                | 260 / 0 / 59  | 259 / 0 / 60  |
| CODE_39                | 214 / 0 / 105 | 208 / 0 / 111 |
| CODE_93                | 236 / 0 / 83  | 218 / 0 / 101 |
| CODE_128               | 221 / 0 / 98  | 201 / 0 / 118 |
| EAN_8                  | 289 / 0 / 30  | 284 / 0 / 35  |
| EAN_13                 | 269 / 1 / 49  | 258 / 0 / 61  |
| GS1_128                | 204 / 0 / 115 | 178 / 0 / 141 |
| ITF                    | 0 / 0 / 319   | 0 / 0 / 319   |
| UPC_A                  | 271 / 0 / 47  | 268 / 0 / 50  |
| UPC_E                  | 296 / 0 / 22  | 297 / 0 / 21  |
| ITF, every even length | 264 / 0 / 55  | 262 / 0 / 57  |
| QR                     | 317 / 0 / 1   | 317 / 0 / 1   |

#### By symbology

| group    | images | 0.1.0        | new no budget | new 1000      | new 120       |
| -------- | ------ | ------------ | ------------- | ------------- | ------------- |
| CODABAR  | 319    | n/a          | 259 / 0 / 60  | 259 / 0 / 60  | 259 / 0 / 60  |
| CODE_39  | 319    | n/a          | 208 / 0 / 111 | 208 / 0 / 111 | 208 / 0 / 111 |
| CODE_93  | 319    | n/a          | 218 / 0 / 101 | 218 / 0 / 101 | 218 / 0 / 101 |
| CODE_128 | 319    | n/a          | 201 / 0 / 118 | 201 / 0 / 118 | 201 / 0 / 118 |
| EAN_8    | 319    | 291 / 0 / 28 | 284 / 0 / 35  | 284 / 0 / 35  | 284 / 0 / 35  |
| EAN_13   | 319    | 268 / 0 / 51 | 258 / 0 / 61  | 258 / 0 / 61  | 258 / 0 / 61  |
| GS1_128  | 319    | n/a          | 178 / 0 / 141 | 178 / 0 / 141 | 178 / 0 / 141 |
| ITF      | 319    | n/a          | 0 / 0 / 319   | 0 / 0 / 319   | 0 / 0 / 319   |
| QR_CODE  | 318    | 314 / 0 / 4  | 317 / 0 / 1   | 317 / 0 / 1   | 313 / 0 / 5   |
| UPC_A    | 318    | 271 / 0 / 47 | 268 / 0 / 50  | 268 / 0 / 50  | 268 / 0 / 50  |
| UPC_E    | 318    | 297 / 0 / 21 | 297 / 0 / 21  | 297 / 0 / 21  | 297 / 0 / 21  |

#### By symbology, images with one symbol

| group    | images | 0.1.0        | new no budget | new 1000      | new 120       |
| -------- | ------ | ------------ | ------------- | ------------- | ------------- |
| CODABAR  | 270    | n/a          | 217 / 0 / 53  | 217 / 0 / 53  | 217 / 0 / 53  |
| CODE_39  | 271    | n/a          | 173 / 0 / 98  | 173 / 0 / 98  | 173 / 0 / 98  |
| CODE_93  | 271    | n/a          | 186 / 0 / 85  | 186 / 0 / 85  | 186 / 0 / 85  |
| CODE_128 | 270    | n/a          | 173 / 0 / 97  | 173 / 0 / 97  | 173 / 0 / 97  |
| EAN_8    | 269    | 244 / 0 / 25 | 241 / 0 / 28  | 241 / 0 / 28  | 241 / 0 / 28  |
| EAN_13   | 269    | 224 / 0 / 45 | 219 / 0 / 50  | 219 / 0 / 50  | 219 / 0 / 50  |
| GS1_128  | 271    | n/a          | 153 / 0 / 118 | 153 / 0 / 118 | 153 / 0 / 118 |
| ITF      | 269    | n/a          | 0 / 0 / 269   | 0 / 0 / 269   | 0 / 0 / 269   |
| QR_CODE  | 270    | 266 / 0 / 4  | 269 / 0 / 1   | 269 / 0 / 1   | 265 / 0 / 5   |
| UPC_A    | 268    | 226 / 0 / 42 | 224 / 0 / 44  | 224 / 0 / 44  | 224 / 0 / 44  |
| UPC_E    | 269    | 250 / 0 / 19 | 251 / 0 / 18  | 251 / 0 / 18  | 251 / 0 / 18  |

#### ITF asked for every even length, no check digit

| group | images | 0.1.0 | new no budget | new 1000     | new 120      |
| ----- | ------ | ----- | ------------- | ------------ | ------------ |
| ITF   | 319    | n/a   | 262 / 0 / 57  | 262 / 0 / 57 | 262 / 0 / 57 |

#### Default decoder (EAN-13, UPC-A, EAN-8)

| group  | images | 0.1.0        | new no budget | new 1000     | new 120      |
| ------ | ------ | ------------ | ------------- | ------------ | ------------ |
| EAN_8  | 319    | 291 / 0 / 28 | 284 / 0 / 35  | 284 / 0 / 35 | 284 / 0 / 35 |
| EAN_13 | 319    | 268 / 0 / 51 | 258 / 0 / 61  | 258 / 0 / 61 | 258 / 0 / 61 |
| UPC_A  | 318    | 270 / 2 / 46 | 268 / 0 / 50  | 268 / 0 / 50 | 268 / 0 / 50 |
| UPC_E  | 318    | 0 / 0 / 318  | 0 / 0 / 318   | 0 / 0 / 318  | 0 / 0 / 318  |

#### All supported symbologies, by scenario

| group              | images | 0.1.0                       | new no budget                | new 1000                     | new 120                      |
| ------------------ | ------ | --------------------------- | ---------------------------- | ---------------------------- | ---------------------------- |
| blur               | 284    | 107 / 0 / 21 (83.6% of 128) | 188 / 0 / 96 (66.2% of 284)  | 188 / 0 / 96 (66.2% of 284)  | 188 / 0 / 96 (66.2% of 284)  |
| blur_stack         | 88     | 31 / 0 / 9 (77.5% of 40)    | 51 / 0 / 37 (58.0% of 88)    | 51 / 0 / 37 (58.0% of 88)    | 50 / 0 / 38 (56.8% of 88)    |
| clean              | 186    | 84 / 0 / 0 (100.0% of 84)   | 152 / 0 / 34 (81.7% of 186)  | 152 / 0 / 34 (81.7% of 186)  | 152 / 0 / 34 (81.7% of 186)  |
| combined           | 280    | 84 / 0 / 43 (66.1% of 127)  | 131 / 0 / 149 (46.8% of 280) | 131 / 0 / 149 (46.8% of 280) | 130 / 0 / 150 (46.4% of 280) |
| frame_crop         | 88     | 40 / 0 / 0 (100.0% of 40)   | 76 / 0 / 12 (86.4% of 88)    | 76 / 0 / 12 (86.4% of 88)    | 76 / 0 / 12 (86.4% of 88)    |
| frame_low_contrast | 88     | 40 / 0 / 0 (100.0% of 40)   | 78 / 0 / 10 (88.6% of 88)    | 78 / 0 / 10 (88.6% of 88)    | 78 / 0 / 10 (88.6% of 88)    |
| frame_padding      | 88     | 37 / 0 / 3 (92.5% of 40)    | 62 / 0 / 26 (70.5% of 88)    | 62 / 0 / 26 (70.5% of 88)    | 62 / 0 / 26 (70.5% of 88)    |
| frame_perspective  | 88     | 40 / 0 / 0 (100.0% of 40)   | 71 / 0 / 17 (80.7% of 88)    | 71 / 0 / 17 (80.7% of 88)    | 71 / 0 / 17 (80.7% of 88)    |
| frame_rotation     | 88     | 33 / 0 / 7 (82.5% of 40)    | 45 / 0 / 43 (51.1% of 88)    | 45 / 0 / 43 (51.1% of 88)    | 45 / 0 / 43 (51.1% of 88)    |
| glare              | 88     | 40 / 0 / 0 (100.0% of 40)   | 75 / 0 / 13 (85.2% of 88)    | 75 / 0 / 13 (85.2% of 88)    | 75 / 0 / 13 (85.2% of 88)    |
| high_density       | 88     | 40 / 0 / 0 (100.0% of 40)   | 79 / 0 / 9 (89.8% of 88)     | 79 / 0 / 9 (89.8% of 88)     | 79 / 0 / 9 (89.8% of 88)     |
| jpeg_compression   | 88     | 40 / 0 / 0 (100.0% of 40)   | 75 / 0 / 13 (85.2% of 88)    | 75 / 0 / 13 (85.2% of 88)    | 75 / 0 / 13 (85.2% of 88)    |
| low_contrast       | 284    | 126 / 0 / 2 (98.4% of 128)  | 224 / 0 / 60 (78.9% of 284)  | 224 / 0 / 60 (78.9% of 284)  | 223 / 0 / 61 (78.5% of 284)  |
| low_resolution     | 280    | 112 / 0 / 14 (88.9% of 126) | 149 / 0 / 131 (53.2% of 280) | 149 / 0 / 131 (53.2% of 280) | 149 / 0 / 131 (53.2% of 280) |
| module_size        | 88     | 40 / 0 / 0 (100.0% of 40)   | 80 / 0 / 8 (90.9% of 88)     | 80 / 0 / 8 (90.9% of 88)     | 80 / 0 / 8 (90.9% of 88)     |
| motion_blur        | 88     | 33 / 0 / 7 (82.5% of 40)    | 56 / 0 / 32 (63.6% of 88)    | 56 / 0 / 32 (63.6% of 88)    | 56 / 0 / 32 (63.6% of 88)    |
| noise              | 283    | 129 / 0 / 0 (100.0% of 129) | 237 / 0 / 46 (83.7% of 283)  | 237 / 0 / 46 (83.7% of 283)  | 237 / 0 / 46 (83.7% of 283)  |
| occlusion          | 285    | 127 / 0 / 1 (99.2% of 128)  | 235 / 0 / 50 (82.5% of 285)  | 235 / 0 / 50 (82.5% of 285)  | 234 / 0 / 51 (82.1% of 285)  |
| perspective        | 286    | 131 / 0 / 0 (100.0% of 131) | 232 / 0 / 54 (81.1% of 286)  | 232 / 0 / 54 (81.1% of 286)  | 232 / 0 / 54 (81.1% of 286)  |
| rotation           | 282    | 87 / 0 / 44 (66.4% of 131)  | 116 / 0 / 166 (41.1% of 282) | 116 / 0 / 166 (41.1% of 282) | 116 / 0 / 166 (41.1% of 282) |
| uneven_lighting    | 88     | 40 / 0 / 0 (100.0% of 40)   | 76 / 0 / 12 (86.4% of 88)    | 76 / 0 / 12 (86.4% of 88)    | 76 / 0 / 12 (86.4% of 88)    |

#### QR and EAN/UPC only, by scenario

| group              | images | 0.1.0                       | new no budget               | new 1000                    | new 120                     |
| ------------------ | ------ | --------------------------- | --------------------------- | --------------------------- | --------------------------- |
| blur               | 128    | 107 / 0 / 21 (83.6% of 128) | 106 / 0 / 22 (82.8% of 128) | 106 / 0 / 22 (82.8% of 128) | 106 / 0 / 22 (82.8% of 128) |
| blur_stack         | 40     | 31 / 0 / 9 (77.5% of 40)    | 33 / 0 / 7 (82.5% of 40)    | 33 / 0 / 7 (82.5% of 40)    | 32 / 0 / 8 (80.0% of 40)    |
| clean              | 84     | 84 / 0 / 0 (100.0% of 84)   | 84 / 0 / 0 (100.0% of 84)   | 84 / 0 / 0 (100.0% of 84)   | 84 / 0 / 0 (100.0% of 84)   |
| combined           | 127    | 84 / 0 / 43 (66.1% of 127)  | 85 / 0 / 42 (66.9% of 127)  | 85 / 0 / 42 (66.9% of 127)  | 84 / 0 / 43 (66.1% of 127)  |
| frame_crop         | 40     | 40 / 0 / 0 (100.0% of 40)   | 40 / 0 / 0 (100.0% of 40)   | 40 / 0 / 0 (100.0% of 40)   | 40 / 0 / 0 (100.0% of 40)   |
| frame_low_contrast | 40     | 40 / 0 / 0 (100.0% of 40)   | 40 / 0 / 0 (100.0% of 40)   | 40 / 0 / 0 (100.0% of 40)   | 40 / 0 / 0 (100.0% of 40)   |
| frame_padding      | 40     | 37 / 0 / 3 (92.5% of 40)    | 36 / 0 / 4 (90.0% of 40)    | 36 / 0 / 4 (90.0% of 40)    | 36 / 0 / 4 (90.0% of 40)    |
| frame_perspective  | 40     | 40 / 0 / 0 (100.0% of 40)   | 40 / 0 / 0 (100.0% of 40)   | 40 / 0 / 0 (100.0% of 40)   | 40 / 0 / 0 (100.0% of 40)   |
| frame_rotation     | 40     | 33 / 0 / 7 (82.5% of 40)    | 33 / 0 / 7 (82.5% of 40)    | 33 / 0 / 7 (82.5% of 40)    | 33 / 0 / 7 (82.5% of 40)    |
| glare              | 40     | 40 / 0 / 0 (100.0% of 40)   | 40 / 0 / 0 (100.0% of 40)   | 40 / 0 / 0 (100.0% of 40)   | 40 / 0 / 0 (100.0% of 40)   |
| high_density       | 40     | 40 / 0 / 0 (100.0% of 40)   | 40 / 0 / 0 (100.0% of 40)   | 40 / 0 / 0 (100.0% of 40)   | 40 / 0 / 0 (100.0% of 40)   |
| jpeg_compression   | 40     | 40 / 0 / 0 (100.0% of 40)   | 40 / 0 / 0 (100.0% of 40)   | 40 / 0 / 0 (100.0% of 40)   | 40 / 0 / 0 (100.0% of 40)   |
| low_contrast       | 128    | 126 / 0 / 2 (98.4% of 128)  | 126 / 0 / 2 (98.4% of 128)  | 126 / 0 / 2 (98.4% of 128)  | 125 / 0 / 3 (97.7% of 128)  |
| low_resolution     | 126    | 112 / 0 / 14 (88.9% of 126) | 95 / 0 / 31 (75.4% of 126)  | 95 / 0 / 31 (75.4% of 126)  | 95 / 0 / 31 (75.4% of 126)  |
| module_size        | 40     | 40 / 0 / 0 (100.0% of 40)   | 40 / 0 / 0 (100.0% of 40)   | 40 / 0 / 0 (100.0% of 40)   | 40 / 0 / 0 (100.0% of 40)   |
| motion_blur        | 40     | 33 / 0 / 7 (82.5% of 40)    | 33 / 0 / 7 (82.5% of 40)    | 33 / 0 / 7 (82.5% of 40)    | 33 / 0 / 7 (82.5% of 40)    |
| noise              | 129    | 129 / 0 / 0 (100.0% of 129) | 129 / 0 / 0 (100.0% of 129) | 129 / 0 / 0 (100.0% of 129) | 129 / 0 / 0 (100.0% of 129) |
| occlusion          | 128    | 127 / 0 / 1 (99.2% of 128)  | 126 / 0 / 2 (98.4% of 128)  | 126 / 0 / 2 (98.4% of 128)  | 125 / 0 / 3 (97.7% of 128)  |
| perspective        | 131    | 131 / 0 / 0 (100.0% of 131) | 129 / 0 / 2 (98.5% of 131)  | 129 / 0 / 2 (98.5% of 131)  | 129 / 0 / 2 (98.5% of 131)  |
| rotation           | 131    | 87 / 0 / 44 (66.4% of 131)  | 89 / 0 / 42 (67.9% of 131)  | 89 / 0 / 42 (67.9% of 131)  | 89 / 0 / 42 (67.9% of 131)  |
| uneven_lighting    | 40     | 40 / 0 / 0 (100.0% of 40)   | 40 / 0 / 0 (100.0% of 40)   | 40 / 0 / 0 (100.0% of 40)   | 40 / 0 / 0 (100.0% of 40)   |

#### All supported symbologies, by blur

| group   | images | 0.1.0                         | new no budget                  | new 1000                       | new 120                        |
| ------- | ------ | ----------------------------- | ------------------------------ | ------------------------------ | ------------------------------ |
| blur    | 574    | 197 / 0 / 60 (76.7% of 257)   | 338 / 0 / 236 (58.9% of 574)   | 338 / 0 / 236 (58.9% of 574)   | 336 / 0 / 238 (58.5% of 574)   |
| no blur | 2932   | 1244 / 0 / 91 (93.2% of 1335) | 2150 / 0 / 782 (73.3% of 2932) | 2150 / 0 / 782 (73.3% of 2932) | 2148 / 0 / 784 (73.3% of 2932) |

#### QR and EAN/UPC only, by blur

| group   | images | 0.1.0                         | new no budget                  | new 1000                       | new 120                        |
| ------- | ------ | ----------------------------- | ------------------------------ | ------------------------------ | ------------------------------ |
| blur    | 257    | 197 / 0 / 60 (76.7% of 257)   | 200 / 0 / 57 (77.8% of 257)    | 200 / 0 / 57 (77.8% of 257)    | 198 / 0 / 59 (77.0% of 257)    |
| no blur | 1335   | 1244 / 0 / 91 (93.2% of 1335) | 1224 / 0 / 111 (91.7% of 1335) | 1224 / 0 / 111 (91.7% of 1335) | 1222 / 0 / 113 (91.5% of 1335) |

#### All supported symbologies, by rotation

| group       | images | 0.1.0                         | new no budget                  | new 1000                       | new 120                        |
| ----------- | ------ | ----------------------------- | ------------------------------ | ------------------------------ | ------------------------------ |
| no rotation | 3010   | 1292 / 0 / 65 (95.2% of 1357) | 2292 / 0 / 718 (76.1% of 3010) | 2292 / 0 / 718 (76.1% of 3010) | 2288 / 0 / 722 (76.0% of 3010) |
| rotation    | 496    | 149 / 0 / 86 (63.4% of 235)   | 196 / 0 / 300 (39.5% of 496)   | 196 / 0 / 300 (39.5% of 496)   | 196 / 0 / 300 (39.5% of 496)   |

#### QR and EAN/UPC only, by rotation

| group       | images | 0.1.0                         | new no budget                 | new 1000                      | new 120                       |
| ----------- | ------ | ----------------------------- | ----------------------------- | ----------------------------- | ----------------------------- |
| no rotation | 1357   | 1292 / 0 / 65 (95.2% of 1357) | 1272 / 0 / 85 (93.7% of 1357) | 1272 / 0 / 85 (93.7% of 1357) | 1268 / 0 / 89 (93.4% of 1357) |
| rotation    | 235    | 149 / 0 / 86 (63.4% of 235)   | 152 / 0 / 83 (64.7% of 235)   | 152 / 0 / 83 (64.7% of 235)   | 152 / 0 / 83 (64.7% of 235)   |

#### All supported symbologies, by symbols in the image

| group   | images | 0.1.0                          | new no budget                  | new 1000                       | new 120                        |
| ------- | ------ | ------------------------------ | ------------------------------ | ------------------------------ | ------------------------------ |
| one     | 2967   | 1210 / 0 / 135 (90.0% of 1345) | 2106 / 0 / 861 (71.0% of 2967) | 2106 / 0 / 861 (71.0% of 2967) | 2102 / 0 / 865 (70.8% of 2967) |
| several | 539    | 231 / 0 / 16 (93.5% of 247)    | 382 / 0 / 157 (70.9% of 539)   | 382 / 0 / 157 (70.9% of 539)   | 382 / 0 / 157 (70.9% of 539)   |

#### QR and EAN/UPC only, by symbols in the image

| group   | images | 0.1.0                          | new no budget                  | new 1000                       | new 120                        |
| ------- | ------ | ------------------------------ | ------------------------------ | ------------------------------ | ------------------------------ |
| one     | 1345   | 1210 / 0 / 135 (90.0% of 1345) | 1204 / 0 / 141 (89.5% of 1345) | 1204 / 0 / 141 (89.5% of 1345) | 1200 / 0 / 145 (89.2% of 1345) |
| several | 247    | 231 / 0 / 16 (93.5% of 247)    | 220 / 0 / 27 (89.1% of 247)    | 220 / 0 / 27 (89.1% of 247)    | 220 / 0 / 27 (89.1% of 247)    |

#### QR alone, by scenario

| group              | images | 0.1.0                     | new no budget             | new 1000                  | new 120                   |
| ------------------ | ------ | ------------------------- | ------------------------- | ------------------------- | ------------------------- |
| blur               | 26     | 26 / 0 / 0 (100.0% of 26) | 26 / 0 / 0 (100.0% of 26) | 26 / 0 / 0 (100.0% of 26) | 26 / 0 / 0 (100.0% of 26) |
| blur_stack         | 8      | 8 / 0 / 0 (100.0% of 8)   | 8 / 0 / 0 (100.0% of 8)   | 8 / 0 / 0 (100.0% of 8)   | 7 / 0 / 1 (87.5% of 8)    |
| clean              | 17     | 17 / 0 / 0 (100.0% of 17) | 17 / 0 / 0 (100.0% of 17) | 17 / 0 / 0 (100.0% of 17) | 17 / 0 / 0 (100.0% of 17) |
| combined           | 25     | 23 / 0 / 2 (92.0% of 25)  | 24 / 0 / 1 (96.0% of 25)  | 24 / 0 / 1 (96.0% of 25)  | 23 / 0 / 2 (92.0% of 25)  |
| frame_crop         | 8      | 8 / 0 / 0 (100.0% of 8)   | 8 / 0 / 0 (100.0% of 8)   | 8 / 0 / 0 (100.0% of 8)   | 8 / 0 / 0 (100.0% of 8)   |
| frame_low_contrast | 8      | 8 / 0 / 0 (100.0% of 8)   | 8 / 0 / 0 (100.0% of 8)   | 8 / 0 / 0 (100.0% of 8)   | 8 / 0 / 0 (100.0% of 8)   |
| frame_padding      | 8      | 8 / 0 / 0 (100.0% of 8)   | 8 / 0 / 0 (100.0% of 8)   | 8 / 0 / 0 (100.0% of 8)   | 8 / 0 / 0 (100.0% of 8)   |
| frame_perspective  | 8      | 8 / 0 / 0 (100.0% of 8)   | 8 / 0 / 0 (100.0% of 8)   | 8 / 0 / 0 (100.0% of 8)   | 8 / 0 / 0 (100.0% of 8)   |
| frame_rotation     | 8      | 8 / 0 / 0 (100.0% of 8)   | 8 / 0 / 0 (100.0% of 8)   | 8 / 0 / 0 (100.0% of 8)   | 8 / 0 / 0 (100.0% of 8)   |
| glare              | 8      | 8 / 0 / 0 (100.0% of 8)   | 8 / 0 / 0 (100.0% of 8)   | 8 / 0 / 0 (100.0% of 8)   | 8 / 0 / 0 (100.0% of 8)   |
| high_density       | 8      | 8 / 0 / 0 (100.0% of 8)   | 8 / 0 / 0 (100.0% of 8)   | 8 / 0 / 0 (100.0% of 8)   | 8 / 0 / 0 (100.0% of 8)   |
| jpeg_compression   | 8      | 8 / 0 / 0 (100.0% of 8)   | 8 / 0 / 0 (100.0% of 8)   | 8 / 0 / 0 (100.0% of 8)   | 8 / 0 / 0 (100.0% of 8)   |
| low_contrast       | 27     | 26 / 0 / 1 (96.3% of 27)  | 27 / 0 / 0 (100.0% of 27) | 27 / 0 / 0 (100.0% of 27) | 26 / 0 / 1 (96.3% of 27)  |
| low_resolution     | 26     | 26 / 0 / 0 (100.0% of 26) | 26 / 0 / 0 (100.0% of 26) | 26 / 0 / 0 (100.0% of 26) | 26 / 0 / 0 (100.0% of 26) |
| module_size        | 8      | 8 / 0 / 0 (100.0% of 8)   | 8 / 0 / 0 (100.0% of 8)   | 8 / 0 / 0 (100.0% of 8)   | 8 / 0 / 0 (100.0% of 8)   |
| motion_blur        | 8      | 8 / 0 / 0 (100.0% of 8)   | 8 / 0 / 0 (100.0% of 8)   | 8 / 0 / 0 (100.0% of 8)   | 8 / 0 / 0 (100.0% of 8)   |
| noise              | 25     | 25 / 0 / 0 (100.0% of 25) | 25 / 0 / 0 (100.0% of 25) | 25 / 0 / 0 (100.0% of 25) | 25 / 0 / 0 (100.0% of 25) |
| occlusion          | 25     | 24 / 0 / 1 (96.0% of 25)  | 25 / 0 / 0 (100.0% of 25) | 25 / 0 / 0 (100.0% of 25) | 24 / 0 / 1 (96.0% of 25)  |
| perspective        | 25     | 25 / 0 / 0 (100.0% of 25) | 25 / 0 / 0 (100.0% of 25) | 25 / 0 / 0 (100.0% of 25) | 25 / 0 / 0 (100.0% of 25) |
| rotation           | 26     | 26 / 0 / 0 (100.0% of 26) | 26 / 0 / 0 (100.0% of 26) | 26 / 0 / 0 (100.0% of 26) | 26 / 0 / 0 (100.0% of 26) |
| uneven_lighting    | 8      | 8 / 0 / 0 (100.0% of 8)   | 8 / 0 / 0 (100.0% of 8)   | 8 / 0 / 0 (100.0% of 8)   | 8 / 0 / 0 (100.0% of 8)   |

#### Mixed-symbology images, QR decoder

| group           | images | 0.1.0      | new no budget | new 1000   | new 120    |
| --------------- | ------ | ---------- | ------------- | ---------- | ---------- |
| mixed with a QR | 26     | 25 / 0 / 1 | 25 / 0 / 1    | 25 / 0 / 1 | 25 / 0 / 1 |

#### False positives

Cells are false positives on the 200 negatives + on images of other symbologies, out of every image with nothing for the decoder to read.

| decoder        | 0.1.0           | new no budget | new 1000      | new 120       |
| -------------- | --------------- | ------------- | ------------- | ------------- |
| qr             | 0 + 0 of 7656   | 0 + 0 of 7656 | 0 + 0 of 7656 | 0 + 0 of 7656 |
| default        | 0 + 123 of 6980 | 0 + 0 of 6980 | 0 + 0 of 6980 | 0 + 0 of 6980 |
| itf:any-length | n/a             | 0 + 0 of 7661 | 0 + 0 of 7661 | 0 + 0 of 7661 |
| ean_13         | 0 + 29 of 7652  | 0 + 0 of 7652 | 0 + 0 of 7652 | 0 + 0 of 7652 |
| ean_8          | 0 + 72 of 7663  | 0 + 0 of 7663 | 0 + 0 of 7663 | 0 + 0 of 7663 |
| upc_a          | 0 + 35 of 7654  | 0 + 0 of 7654 | 0 + 0 of 7654 | 0 + 0 of 7654 |
| upc_e          | 0 + 841 of 7658 | 0 + 0 of 7658 | 0 + 0 of 7658 | 0 + 0 of 7658 |
| code_128       | n/a             | 0 + 0 of 7316 | 0 + 0 of 7316 | 0 + 0 of 7316 |
| itf            | n/a             | 0 + 0 of 7661 | 0 + 0 of 7661 | 0 + 0 of 7661 |
| code_39        | n/a             | 0 + 0 of 7662 | 0 + 0 of 7662 | 0 + 0 of 7662 |
| codabar        | n/a             | 0 + 0 of 7661 | 0 + 0 of 7661 | 0 + 0 of 7661 |
| code_93        | n/a             | 0 + 0 of 7653 | 0 + 0 of 7653 | 0 + 0 of 7653 |
| databar        | n/a             | 0 + 0 of 8000 | 0 + 0 of 8000 | 0 + 0 of 8000 |
