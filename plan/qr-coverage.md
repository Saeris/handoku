# What this decoder supports

Two different questions, kept separate because they have different answers.

**Symbology coverage** is what the decoder can represent at all, and is
verified exhaustively against `etiket`-encoded matrices with no imaging
involved. **Imaging coverage** is the conditions under which a photograph of
such a symbol actually decodes, and is measured against synthetic renders at
known parameters plus the 718-image BoofCV benchmark.

A gap in the first is a missing feature. A gap in the second is a robustness
problem, and they are fixed by completely different work.

## Symbology coverage

Verified by round trip against `etiket`, by bitstreams laid out by hand from ISO/IEC 18004 for what `etiket` cannot emit, and against ZXing's black-box QR sets, which other encoders produced. No pixels are involved in the first two.

| feature                   | support                                    | notes                                             |
| ------------------------- | ------------------------------------------ | ------------------------------------------------- |
| Versions 1-40             | **all 160** version x EC combinations pass |                                                   |
| EC levels L, M, Q, H      | full                                       |                                                   |
| Mask patterns 0-7         | full                                       |                                                   |
| Numeric, alphanumeric     | full                                       |                                                   |
| Byte mode                 | full                                       | charset rule below                                |
| Kanji mode                | full                                       | Shift JIS bytes rebuilt, decoded by `TextDecoder` |
| Hanzi mode (GB/T 18284)   | GB 2312 subset                             | the only subset defined                           |
| ECI                       | full parsing; text where the platform can  | Cp437 and UTF-32 have no `TextDecoder`            |
| FNC1 first and second     | full                                       | GS1 `%` rules applied; indicator prefixes text    |
| Structured Append         | header reported                            | reassembly is the caller's                        |
| Micro QR / rMQR / Model 1 | **not supported**                          | need different finder and format handling         |
| 1D symbologies            | separate entry point                       | `@saeris/handoku/linear`                          |

No charset tables are shipped: every mapping is the platform's `TextDecoder`, apart from ASCII and ISO-8859-1, which are the first code points of Unicode. A set the runtime cannot decode leaves U+FFFD in the text, sets `textComplete: false` and keeps the bytes exact, so a symbol is never lost and never read in a substitute set.

**Byte data with no ECI** is a guess, made once per symbol: UTF-8 if strictly valid; else Shift JIS if the bytes are valid Shift JIS and show either a byte in 0x80-0x9F with two adjacent double-byte characters, or three differing half-width katakana in a row; else ISO-8859-1. ZXing's guess is looser (it takes a single windows-1252 apostrophe for a kanji, and `GRÖßE` for katakana). The price is that a lone kanji in otherwise ASCII Shift JIS, or a katakana word of one or two letters, reads as Latin-1.

**What it was costing.** On the BoofCV photographs, unchanged imaging went from 534 to 558 of 718 reads with no read lost or altered. The 11 of the 24 new ones inspected are a single UTF-8 byte segment behind ECI 26: ordinary URLs that had been decoded correctly and then thrown away.

### ZXing black-box QR sets

`node scripts/fetch-zxing-qr.mjs`, `vp pack`, then `node bench/zxing-qr.mjs`. ZXing commit `f43f8bb`, images at 0 degrees, no time budget: **179 of 179 correct, 0 wrong**. One expected file, `qrcode-2/13.txt`, disagrees with its own image and is corrected in the bench. The sets exercise numeric, alphanumeric, byte (UTF-8 and Shift JIS), Kanji and Hanzi; they contain no ECI, FNC1 or Structured Append symbols.

## Imaging coverage

Clean renders with one condition varied at a time, so that a limit is attributable. "Works" means a version 3 URL at error-correction level M decoded end to end with no time budget.

| condition             | works                              | limit                               |
| --------------------- | ---------------------------------- | ----------------------------------- |
| Module size           | 1px and up on a clean render       |                                     |
| Quiet zone            | none needed                        | reads at the very edge of the image |
| Polarity              | both                               |                                     |
| Rotation              | every angle, in steps of 5 degrees |                                     |
| Mirrored              | yes                                |                                     |
| Tilt                  | up to 70 degrees                   | 75 fails                            |
| Gaussian blur         | sigma up to 0.6 of a module        | 0.7 fails                           |
| Version at 4px/module | 3 through 40                       |                                     |

## Real-photograph coverage

The 718-image BoofCV benchmark (`node bench/corpus.mjs`), which is photographs rather than renders: **696 of 718, 96.9%**, with no time budget. On the same images BoofCV publishes 60.69% for itself, 38.95% for ZBar and 31.87% for ZXing, and jsQR reads 24.8%.

| category       | images | before | now | rate now |
| -------------- | ------ | ------ | --- | -------- |
| `nominal`      | 125    | 120    | 123 | 98.4%    |
| `curved`       | 67     | 46     | 67  | 100.0%   |
| `noncompliant` | 67     | 62     | 66  | 98.5%    |
| `glare`        | 56     | 36     | 50  | 89.3%    |
| `blurred`      | 53     | 41     | 51  | 96.2%    |
| `damaged`      | 48     | 28     | 44  | 91.7%    |
| `rotations`    | 44     | 39     | 44  | 100.0%   |
| `perspective`  | 43     | 29     | 39  | 90.7%    |
| `close`        | 42     | 39     | 42  | 100.0%   |
| `high_version` | 34     | 8      | 34  | 100.0%   |
| `bright_spots` | 33     | 24     | 33  | 100.0%   |
| `brightness`   | 28     | 23     | 28  | 100.0%   |
| `pathological` | 26     | 18     | 25  | 96.2%    |
| `monitor`      | 25     | 20     | 23  | 92.0%    |
| `shadows`      | 19     | 17     | 19  | 100.0%   |
| `lots`         | 8      | 8      | 8   | 100.0%   |
| **total**      | 718    | 558    | 696 | 96.9%    |

"Before" is the retry ladder with the payload modes added, at commit `0628459`. One image it read is lost: `blurred/image005`.

The bench counts any text as a read, so the text was checked separately against what `zxing-wasm` reads from the same image. Where they differ, the photograph holds several symbols and each decoder reported a different one, except for `damaged/image047`, whose undeclared bytes are valid as both GB 2312 and Shift JIS.

### Misreads

`node bench/false-reads.mjs` runs the QR decoder over 1,834 photographs of other barcodes, with no time budget: **none reads as a QR symbol**. That matters more than it did, because the decoder now makes many attempts at each Reed-Solomon block and each is a chance to land on a valid block that is not the one printed. `isCredible` in `soft-decode.ts` is what prevents it:

- A repair counts its own evidence in bits: 8 for each check codeword, less what the erasures and errors used up. In simulation the rate of false repairs falls as 2 to the power of minus that number, as it should.
- Under 18 bits is refused. The weakest repair the standard allows, three errors in version 1-L, is 20.7.
- From 18 to 28 bits it also has to agree with the image: a true repair overturns modules that were doubtful anyway, and a chance one overturns confident ones too.
- What is left in simulation is about 1 grid in 60,000, on a version 1-L symbol with three errors. That is the limit of the code itself, and the old decoder had it too.

### Where the remaining 22 stop

| furthest stage reached                                       | images | which                                                                                 |
| ------------------------------------------------------------ | ------ | ------------------------------------------------------------------------------------- |
| No two or three finders that fit together                    | 4      | `pathological` 010; `perspective` 016, 034, 035                                       |
| Finders posed, but no timing or format pattern between them  | 4      | `glare` 032, 055; `nominal` 043, 044                                                  |
| Timing and format seen, but no grid whose format is readable | 6      | `blurred` 047; `glare` 053, 054; `monitor` 018; `noncompliant` 026; `perspective` 015 |
| Grid and format good, too many codewords wrong               | 8      | `blurred` 005; `damaged` 016, 027, 029, 043; `glare` 019, 028; `monitor` 022          |

Given hand-marked corners from the corpus, only four more would read: `glare` 032 and 055, `pathological` 010 and `perspective` 016. For the rest the information does not survive in the photograph as this decoder reads it, and `zxing-wasm` reads none of the 22 either.

`nominal` 043 and 044 are photographs of a symbol with three finders and neither a timing nor an alignment pattern where Model 2 has them. It is not Micro QR or rMQR, which have one finder. It may be Model 1, which was not confirmed.

## How it reads

Each step was kept because the corpus number moved. The totals are from the prototype that this was rewritten from, in order.

| step                                                                                        | reads |
| ------------------------------------------------------------------------------------------- | ----- |
| The ladder this replaced                                                                    | 558   |
| Finders posed on grey levels, a mesh grown over the symbol, soft modules, erasures by doubt | 630   |
| Undo blur between neighbouring modules, realign the mesh to what was read, mirrored symbols | 658   |
| Rank trios of finders by the timing pattern between them                                    | 662   |
| Look for a missing finder from the other two, enlarge small symbols, finders at the edge    | 684   |
| Come back to symbols that nearly read, and keep the blocks each attempt solved              | 693   |
| A threshold that ignores low contrast, nine samples a module, finer bends                   | 696   |

The lesson from the first line to the second: thresholding pixels before the grid is known was the constraint that held everything else down. Earlier rounds here tested soft decisions, erasures, alignment patterns, supplied corners and supplied sizes against the ladder, found each worth nothing, and concluded that the geometric search was exhausted and `high_version` was over its error budget. Each of those was right about the ladder and wrong about the photographs. `high_version` now reads 34 of 34.

### Tried and rejected

Measured on the whole corpus unless noted, against the version of the day.

| idea                                                     | result                                                 |
| -------------------------------------------------------- | ------------------------------------------------------ |
| Undo blur over 5x5 modules instead of 3x3                | no gain, twice the cost of the step                    |
| Hold the quiet zone light while growing every mesh       | 647 against 650 on the tuning set; kept as a retry     |
| A finer mesh, a node every 3.3 modules, for every symbol | 647 against 650 on the tuning set; kept as a retry     |
| Move the fourth corner by 3.6 modules as well            | no gain                                                |
| Try the shifted corners without subdividing the mesh     | 4 lost                                                 |
| Pose 30 trios a view instead of 12                       | no gain                                                |
| Come back to 10 symbols, or 3                            | no gain, or 4 lost                                     |
| Realign the mesh from two samples a module               | 2 lost                                                 |
| Average modules over a wider or narrower area            | no gain at 0.15, 0.33 or 0.38 of a module against 0.28 |
| Threshold modules over 9 to 13 of them instead of 7      | no gain                                                |
| Local-mean threshold over 33 or 49 pixels instead of 25  | fewer reads                                            |
| Discard a frame with over 2,000 or 1,000 finder matches  | 14 or 31 lost; the limit is 6,000                      |

### How far to trust the score

There is no held-out set. The reader was developed on the same 718 images it is scored on: every step was kept or dropped by its corpus total, failures were looked at one by one, and the tuning set mentioned above is 665 symbols from those same photographs. The ZXing sets are not independent either, since a fault they exposed at the edge of the frame was fixed. The photographs of other barcodes were used to set the evidence gate. Expect a lower rate on photographs from elsewhere, and trust the order of the figures more than their size.

What can be said is that the score does not hang on fine tuning. With 60-odd of the constants moved at random and all together, by up to 15% each, eight trials read 690 to 693 of 718. By up to 30%, another eight read 687 to 693.

Which leaves the choices that jitter does not test: what steps exist, how many retries there are and in what order, all of which were chosen here. The last 12 reads are the most suspect. They come from retries that each rescue one or two images.

### The next lever

Little is left in this corpus: 8 of the 22 have a good grid and more damage than their error correction holds. What would move real scanning now is the camera and not the photograph.

- **Combining frames.** Successive frames of one symbol have glare and blur in different places. Reed-Solomon blocks solved in one frame could be kept for the next, as `RepairedBlocks` already does between attempts on one image, or the soft modules could be averaged. Either needs a way to tell that two frames show the same symbol.
- **A new corpus.** At 96.9% this one no longer tells good changes from bad. Frames recorded from a phone, with the misses kept, would.

## Performance

Desktop figures, on the built output.

| bench                                      | before  | now     |
| ------------------------------------------ | ------- | ------- |
| `decode.mjs`, still photographs, per frame | 133ms   | 15ms    |
| `decode.mjs`, frames read                  | 27 / 36 | 36 / 36 |
| `video.mjs`, 120ms budget, per frame       | 186ms   | 40ms    |
| `video.mjs`, frames read                   | 19 / 36 | 33 / 36 |
| `noise.mjs`, six frames of grain           | 18.8s   | 5.0s    |
| `corpus.mjs`, all 718                      | 137s    | 29s     |

With no budget most images take well under a second, but one that looks like a symbol and cannot be read costs up to about 10 seconds, because every retry gets its turn.

### The time budget

`timeBudgetMs` is checked inside every step that can run long: every 16 rows of a finder scan, every node of a mesh and every attempt at a grid. What is left uninterrupted is a single pass over the whole image, such as thresholding it. Over the corpus with four workers, a 120ms budget overran by 26ms or less in 99 of 100 images and by 37ms at most. The old ladder overran by up to 10 seconds. On a slower device a step takes proportionally longer.

| budget    | before | now   |
| --------- | ------ | ----- |
| 40ms      |        | 36.9% |
| 120ms     | 57.7%  | 75.5% |
| 250ms     |        | 85.1% |
| 500ms     | 63.1%  | 92.8% |
| 1000ms    | 69.5%  | 95.1% |
| 2000ms    |        | 96.1% |
| unlimited | 77.7%  | 96.9% |

These come from `corpus.mjs --budget`, with 16 workers sharing the machine and each compiling the decoder as it starts, so a single warm decoder does somewhat better: 120ms read 583 to 587 images (81%) with four. Re-measure them on the machine at hand and never compare a new figure with one recorded here.

For a worker, 1000ms is a better setting than none. It costs under 2 points and turns the 10-second worst case into one, which is time the worker would otherwise spend on a frame the camera has long since replaced.

### No GPU

`gpu.ts` scored candidate corners on the GPU, for a search that no longer exists. Nothing used it and it was removed. No step of the present decoder suits one: each is a few milliseconds, or depends on the result of the one before.
