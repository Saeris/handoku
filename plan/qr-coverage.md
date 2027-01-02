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

| feature                 | support                                    | notes                                             |
| ----------------------- | ------------------------------------------ | ------------------------------------------------- |
| Versions 1-40           | **all 160** version x EC combinations pass |                                                   |
| EC levels L, M, Q, H    | full                                       |                                                   |
| Mask patterns 0-7       | full                                       |                                                   |
| Numeric, alphanumeric   | full                                       |                                                   |
| Byte mode               | full                                       | charset rule below                                |
| Kanji mode              | full                                       | Shift JIS bytes rebuilt, decoded by `TextDecoder` |
| Hanzi mode (GB/T 18284) | GB 2312 subset                             | the only subset defined                           |
| ECI                     | full parsing; text where the platform can  | Cp437 and UTF-32 have no `TextDecoder`            |
| FNC1 first and second   | full                                       | GS1 `%` rules applied; indicator prefixes text    |
| Structured Append       | header reported                            | reassembly is the caller's                        |
| Micro QR                | separate entry point                       | `@saeris/handoku/microqr`                         |
| rMQR                    | separate entry point                       | `@saeris/handoku/rmqr`                            |
| Model 1                 | **not supported**                          | needs different finder and format handling        |
| 1D symbologies          | separate entry point                       | `@saeris/handoku/linear`                          |

No charset tables are shipped: every mapping is the platform's `TextDecoder`, apart from ASCII and ISO-8859-1, which are the first code points of Unicode, and UTF-8, which is checked and decoded here because some runtimes have no strict decoder for it. A set the runtime cannot decode leaves U+FFFD in the text, sets `textComplete: false` and keeps the bytes exact, so a symbol is never lost and never read in a substitute set.

**Byte data with no ECI** is a guess, made once per symbol: UTF-8 if strictly valid; else Shift JIS if the bytes are valid Shift JIS and show either a byte in 0x80-0x9F with two adjacent double-byte characters, or five half-width katakana in a row, three of them different; else ISO-8859-1. ZXing's guess is looser (it takes a single windows-1252 apostrophe for a kanji, and `GRÖßE` for katakana). It also asks for only three katakana, which makes `ÄÖÜ` and `°±²` Japanese. The price is that a lone kanji in otherwise ASCII Shift JIS, or a half-width katakana word of up to four letters with nothing else to go by, reads as Latin-1.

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

The 718-image BoofCV benchmark (`node bench/corpus.mjs`), which is photographs rather than renders: **682 of 718, 95.0%**, with no time budget. The reader was developed against these images, so the figure is an upper bound. An earlier version of this note set it beside figures published for BoofCV, ZBar, ZXing and jsQR; the BoofCV and ZBar figures were a vendor's re-run that counts results overlapping a labelled outline, per code and averaged per category over 536 images, not payloads read per image over 718, and the ZXing figure is not on either page. They have been removed.

| category       | images | before | now | rate now |
| -------------- | ------ | ------ | --- | -------- |
| `nominal`      | 125    | 120    | 123 | 98.4%    |
| `curved`       | 67     | 46     | 65  | 97.0%    |
| `noncompliant` | 67     | 62     | 67  | 100.0%   |
| `glare`        | 56     | 36     | 49  | 87.5%    |
| `blurred`      | 53     | 41     | 51  | 96.2%    |
| `damaged`      | 48     | 28     | 32  | 66.7%    |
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
| **total**      | 718    | 558    | 682 | 95.0%    |

"Before" is the retry ladder with the payload modes added, at commit `0628459`.

The version before this one read 688. Twelve of those are lost since [one grid is laid over the whole of a symbol](qr-decoder.md#symbols-that-are-not-flat), and ten of them are crumpled: `damaged` 012, 013, 014, 017, 021, 023, 024, 025 and 031, which are photographs of two receipts that had been crushed and smoothed out again, and `curved/image053`, a plastic bag with creases across the symbol. The other two are `curved/image055` and `blurred/image020`. Six are gained: `blurred/image005`, `curved` 012, 013 and 014, `damaged/image029`, and `noncompliant/image026`.

The bench counts any text as a read, so the text was checked separately against what `zxing-wasm` reads from the same image. Where they differ, the photograph holds several symbols and each decoder reported a different one, except for `damaged/image047`, whose undeclared bytes are valid as both GB 2312 and Shift JIS.

### Misreads

`node bench/false-reads.mjs` runs the QR decoder over 1,834 photographs of other barcodes, with no time budget: **none reads as a QR symbol**. That matters more than it did, because the decoder now makes many attempts at each Reed-Solomon block and each is a chance to land on a valid block that is not the one printed. What prevents it:

- A repair counts its own evidence in bits: 8 for each check codeword, less what the erasures and errors used up. In simulation the rate of false repairs falls as 2 to the power of minus that number, as it should.
- Versions 1 to 3 hold some check codewords back, as ISO/IEC 18004 requires, and spend none of them on repairs: 3 of 7 in 1-L, 2 of 10 in 1-M and 2-L, 1 in 1-Q, 1-H and 3-L. So 1-L repairs two errors and not three, or four erasures. `decodeMatrix` keeps the same limit. This cost one read of the corpus, and allowing more on the strength of the certainty below was not found to be worth arguing with the standard over.
- Under 18 bits is refused, by `decodeMatrix` as well if the modules that a caller marks leave less. Within the standard's limits an error-only repair always has more, 30.9 at the least, in version 2-L. It is leaving codewords out that reaches this low.
- A repair by a guess at [what lies over the symbol](qr-decoder.md#what-lies-over-a-symbol) needs 6 or 8 bits more, and so does one that goes by what a repaired block shows. All guesses in one image together may be no likelier to go wrong than a single repair is allowed to be. After that there are none.
- What is left in simulation is about 1 in 9 million grids with a square of another symbol's modules over part of a small symbol: 1 wrong text in 8.5 million, over versions 1-L, 1-M, 1-Q, 2-L, 2-M and 3-L, at 0.7 to 1.9 million each. It was in 3-L. The same grids gave none when codewords were left out by how doubtful they looked. An earlier run with stickers of random modules, before the rules for guesses were given their present form, gave 6 in 55 million, and 5 in 72 million for leaving out by looks, which is too few either way to say which is better. If a guess needed no more to vouch for it than a repair without one, there would have been 139 there. Of larger symbols, 5-H gave none in 284,000 grids with a square of another symbol's modules over them, where the first version of guessing gave 2. Many grids are laid on one picture, and each is another chance, so a rate per picture is higher than one per grid.
- An earlier version of this page put it at 1 in 60,000, for three errors in 1-L. That could not be reproduced, and the repair it blamed is no longer made.

### Where the 30 stopped that did not read before

This was looked up when 688 read, before one grid was laid over the whole of a symbol. Which photographs were lost and gained by that is [above](#real-photograph-coverage), and how far the lost ones get was not looked into one by one.

| furthest stage reached                                       | images | which                                                                                                                    |
| ------------------------------------------------------------ | ------ | ------------------------------------------------------------------------------------------------------------------------ |
| No two or three finders that fit together                    | 4      | `pathological` 010; `perspective` 016, 034, 035                                                                          |
| Finders posed, but no timing or format pattern between them  | 4      | `glare` 032, 055; `nominal` 043, 044                                                                                     |
| Timing and format seen, but no grid whose format is readable | 6      | `blurred` 047; `glare` 053, 054; `monitor` 018; `noncompliant` 026; `perspective` 015                                    |
| Grid and format good, too many codewords wrong               | 15     | `blurred` 005; `curved` 013, 014; `damaged` 016, 027, 028, 029, 040, 041, 042, 043; `glare` 019, 023, 028; `monitor` 022 |

Given hand-marked corners from the corpus, only four more would read: `glare` 032 and 055, `pathological` 010 and `perspective` 016. For the rest the information does not survive in the photograph as this decoder reads it, and `zxing-wasm` reads none of these 22 either. Of the other eight, `curved/image012`, above, has more damage than a small symbol may repair. `curved` 013 and 014 are version 1 at level M, and read when a guess was held only to the other guesses at the same grid. That was at the 1,155th and the 435th reading of the image that was guessed at, and that many tries at so small a symbol are too likely to come to other text. `damaged` 028, 040, 041 and 042 and `glare` 023 did read when codewords were left out by how doubtful their modules looked, and are what was lost with that. They were not tried with `zxing-wasm`.

`nominal` 043 and 044 are photographs of a symbol with three finders and neither a timing nor an alignment pattern where Model 2 has them. It is not Micro QR or rMQR, which have one finder. It may be Model 1, which was not confirmed.

## How it reads

Each step was kept because the corpus number moved. The totals are from the prototype that this was rewritten from, in order.

| step                                                                                         | reads |
| -------------------------------------------------------------------------------------------- | ----- |
| The ladder this replaced                                                                     | 558   |
| Finders posed on grey levels, a mesh grown over the symbol, soft modules, erasures by doubt  | 630   |
| Undo blur between neighbouring modules, realign the mesh to what was read, mirrored symbols  | 658   |
| Rank trios of finders by the timing pattern between them                                     | 662   |
| Look for a missing finder from the other two, enlarge small symbols, finders at the edge     | 684   |
| Come back to symbols that nearly read, and keep the blocks each attempt solved               | 693   |
| A threshold that ignores low contrast, nine samples a module, finer bends                    | 696   |
| Guesses at what lies over a symbol instead of erasures by doubt                              | 689   |
| Going by what the blocks already repaired show, before guessing                              | 690   |
| One guess for all blocks, no more of them than an image can vouch for, and blocks that agree | 688   |
| One grid laid over the whole symbol, flat or by a short list of shapes, instead of a mesh    | 685   |
| The surfaces of the list fixed, where the image had a say in how deep they bend              | 682   |

The lesson from the first line to the second: thresholding pixels before the grid is known was the constraint that held everything else down. Earlier rounds here tested soft decisions, erasures, alignment patterns, supplied corners and supplied sizes against the ladder, found each worth nothing, and concluded that the geometric search was exhausted and `high_version` was over its error budget. Each of those was right about the ladder and wrong about the photographs. `high_version` now reads 34 of 34.

### Corner points

They are the corners of the grid through which the symbol read, after it was lined up with the edges of the finders, the timing patterns and the alignment patterns. What was read has no say in them.

Lining up moves each pattern to the nearest edge. On a symbol that goes far round something the modules at its sides are seen narrower than the grid is out by, and then the nearest edge is the next module's. So where lining up makes the patterns show worse by more than a tenth, the grid that was read through keeps its corners. Of 400 symbols drawn on tight curves, turned by 70 to 90 degrees from the middle of the label to its edge, 295 read. Four of those have better corners for it and none has worse, and the worst corner is off by 9% of a side where it was 43%. On 568 gentler ones and 336 photographs with hand-marked corners nothing changed.

A symbol can read correctly through a grid that is wrong at a corner, for two reasons:

- **A false finder.** A piece of data that resembles one, posed at a correlation of about 0.46 where a real one scores 0.98, takes the place of the top-right or bottom-left finder. A finder holds no data, so few enough modules are lost for Reed-Solomon to repair. From version 7 on there are alignment patterns all over the symbol, and a finder that does not fit in with them is left out, like an alignment pattern that does not.
- **A symbol that is not quite flat.** Error correction makes up for a flat grid on a gentle curve, and the corners of that grid are then modules off. So if the patterns do not show clearly through the grid that read, [shapes are laid as well](qr-decoder.md#symbols-that-are-not-flat), and if they show better through one of those, the corners are the ones that shape has.

The second remedy can go wrong the other way, and in an earlier version it did. With something over the alignment pattern of a flat symbol, a dot beside it can pass for that pattern through a curved grid. The text had been read through the right grid, and the search then replaced its corners with ones up to 11.5 modules off. So a shape has to show better with any one of nine parts of the symbol left out, and with every part left out in which the patterns do not show through the grid that read. It also has to lie nowhere farther from that grid than a quarter of the symbol's side. In 200 drawings of flat symbols with a patch over the alignment pattern, the worst corner is now 1.35 modules off, as it is without the search, and the median 0.05.

How far off the worst of the four corners is, in modules, on 48 drawings of each kind, of those that read:

| Drawings               | Before: median, worst | Now: median, worst |
| ---------------------- | --------------------- | ------------------ |
| At a slant             | 0.15, 0.52            | 0.01, 0.08         |
| With patches over them | 0.22, 0.96            | 0.02, 1.12         |
| Round a cylinder       | 0.45, 9.34            | 0.37, 4.44         |

With patches 44 read, and 1.12 is one of them; the next worst is within half a module. An earlier version had 9.30 there, by the fault described above.

Against the corners that are marked by hand in the corpus, in the 344 photographs that have such marks and that both read: the worst of the four is off by 0.92% of the symbol's side at the median, where it was 1.30%, and by 7.5% in the 99th of 100, as it was. Ten are closer than before by more than 2% of the side, and nine are farther off by as much. The worst three are among those: `curved/image054` with 11.9% for 4.6%, `curved/image051` with 11.7% for 4.5% and `curved/image015` with 10.0% for 5.0%.

### Tried and rejected

Measured on the whole corpus unless noted, against the version of the day. Those about a mesh are of the versions that had one.

| idea                                                                                            | result                                                          |
| ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| Undo blur over 5x5 modules instead of 3x3                                                       | no gain, twice the cost of the step                             |
| Hold the quiet zone light while growing every mesh                                              | 647 against 650 on the tuning set; kept as a retry              |
| A finer mesh, a node every 3.3 modules, for every symbol                                        | 647 against 650 on the tuning set; kept as a retry              |
| Move the fourth corner by 3.6 modules as well                                                   | no gain                                                         |
| Try the shifted corners without subdividing the mesh                                            | 4 lost                                                          |
| Move the fourth corner by 1.2 and 2.4 modules, with curved grids                                | no gain, so it was removed                                      |
| Leave the alignment patterns of a large symbol to settling, without looking for each            | no gain, and at 120ms 21 of the 34 `high_version` where 29 read |
| Pass over curved grids that the patterns show poorly through, or flat ones that nearly coincide | no gain, so both were removed                                   |
| Pose 30 trios a view instead of 12                                                              | no gain                                                         |
| Come back to 10 symbols, or 3                                                                   | no gain, or 4 lost                                              |
| Realign the mesh from two samples a module                                                      | 2 lost                                                          |
| Average modules over a wider or narrower area                                                   | no gain at 0.15, 0.33 or 0.38 of a module against 0.28          |
| Threshold modules over 9 to 13 of them instead of 7                                             | no gain                                                         |
| Local-mean threshold over 33 or 49 pixels instead of 25                                         | fewer reads                                                     |
| Discard a frame with over 2,000 or 1,000 finder matches                                         | 14 or 31 lost; no frame is discarded now, see below             |

### Textured backgrounds

An independent set of phone photographs (`qr-deb-trl`, in `independent-datasets.md` on the `test/independent-datasets` branch) lay its symbols on embossed cloth, and showed two faults that the corpus had not. They had one cause, in the search for finders. A weave of dark and light threads passes the test for a finder's middle, 1:3:1 along a row and down the column, thousands of times in one photograph. The most seen was some 19,000 at half size, against a few hundred on a plain table.

- **Symbols lost.** A view with over 6,000 matches was taken for sensor grain and dropped whole, with the symbol in it. On the worst cloth that happened at full, half and quarter size, which left an eighth, where these modules are under a pixel wide. The finders themselves were never in doubt: they scored 13 to 15 and the best of the cloth about 10.
- **Time lost.** Under the limit, every match was compared with every other still open near its row, examined along 16 rays twice over, and the best 48 were weighed three at a time, up to 1,000 trios. All of it came before the first look at a symbol that then read at the first attempt.

What changed is the order of work and not what counts as evidence:

1. Matches are filed by column, so a row is compared only with what is above it.
2. Places crossed by 1.5 rows or more per pixel of module size are examined first. A whole finder has three, and two thirds of the matches have fewer.
3. Examining stops once the score cannot come to enough.
4. The best 12 of those are tried as trios first, and the best 48 of everything only if they do not read.
5. Over 6,000 matches no longer discards a view. It only means the fainter matches are not examined, since none could be picked out of that much texture.

Nothing after the finder search was touched, so the certainty a reading needs is what it was. The corpus reads the same 695, with every category unchanged.

### How far to trust the score

There is no held-out set. The reader was developed on the same 718 images it is scored on: every step was kept or dropped by its corpus total, failures were looked at one by one, and the tuning set mentioned above is 665 symbols from those same photographs. The ZXing sets are not independent either, since a fault they exposed at the edge of the frame was fixed. The photographs of other barcodes were used to set the evidence gate. Expect a lower rate on photographs from elsewhere, and trust the order of the figures more than their size.

What can be said is that the score does not hang on fine tuning. With 60-odd of the constants moved at random and all together, by up to 15% each, eight trials read 690 to 693 of 718. By up to 30%, another eight read 687 to 693.

Which leaves the choices that jitter does not test: what steps exist, how many retries there are and in what order, all of which were chosen here. The last 12 reads are the most suspect. They come from retries that each rescue one or two images.

### The next lever

Little is left in this corpus: of the 36 that do not read, ten are crumpled, and ten more had a good grid and more damage than their error correction holds when that was last looked into. What would move real scanning now is the camera and not the photograph.

- **Combining frames.** Successive frames of one symbol have glare and blur in different places. Reed-Solomon blocks solved in one frame could be kept for the next, as `RepairedBlocks` already does between attempts on one image, or the soft modules could be averaged. Either needs a way to tell that two frames show the same symbol.
- **A new corpus.** At 95.0% this one no longer tells good changes from bad. Frames recorded from a phone, with the misses kept, would.

## Performance

Desktop figures, on the built output. The last row is of the present version, and the others are of earlier ones.

| bench                                      | before  | now     |
| ------------------------------------------ | ------- | ------- |
| `decode.mjs`, still photographs, per frame | 133ms   | 15ms    |
| `decode.mjs`, frames read                  | 27 / 36 | 36 / 36 |
| `video.mjs`, 120ms budget, per frame       | 186ms   | 40ms    |
| `video.mjs`, frames read                   | 19 / 36 | 33 / 36 |
| `noise.mjs`, six frames of grain           | 18.8s   | 5.0s    |
| `corpus.mjs`, all 718                      | 137s    | 29s     |

With no budget most images take well under a second, but one that looks like a symbol and cannot be read costs up to about 5 seconds, because every retry gets its turn, where it took 11 with the version before in the same run. A made-up version 40 at level H of which nothing can be read takes 14 seconds, where that took 63, and one at level L 14 for 76.

**The same photograph can come back with other corners than before.** Of the 688 that read both before there were guesses and since, 20 do. One, `bright_spots/image020`, has several symbols and returns another of them. The other 19 have the same text, and in 15 of them the corner that is furthest from the one marked by hand is as close as it was, to half a pixel, or closer. Four are further off, the worst of them `curved/image055`, 56 px where it was 23 on a side of 805, and `curved/image011`, 14 where it was 7 on 359. That was when guesses came in, and how corners are worked out has changed since; see [Corner points](#corner-points).

### The time budget

`timeBudgetMs` is checked inside every step that can run long: every 16 rows of a finder scan, every trio of finders weighed, every alignment pattern looked for, every grid laid, every round of undoing blur and every block that fails. `time-budget.spec.ts` counts the looks at the clock, so none of them can quietly go. What is left uninterrupted is a single pass over the whole image, such as thresholding it, and settling one grid and reading it.

Over the corpus at up to 1600 pixels wide, on a desktop with half or more of its processor busy with other work, a 120ms budget overran by 42ms or less in 99 of 100 images that used it up and by 48ms at most; a 40ms budget by 13ms and 26ms. Before realigning, undoing blur and weighing trios looked at the clock, the same run gave 95ms and 110ms, and 84ms and 100ms. An unreadable version 40 symbol at 1600x1200, which used to be the worst case at up to 74ms over, was up to 25ms over. A frame of 12 megapixels takes longer to prepare than 40ms allows for: up to about 40ms over. The old ladder overran by up to 10 seconds. All of these are of the version before one grid was laid over a whole symbol. With that, on four workers in each of three runs, 99 of 100 photographs that used up 120ms ran over by 32ms or less, and the worst of all by 72ms, which took no longer than its budget in the other two. The version before ran over by up to 39ms in the same runs. An unreadable version 40 ran over by 39ms at nearly 14 megapixels and by 11ms at 0.3. On a slower device a step takes proportionally longer.

The progressive scanner decides whether a symbol is in view from the finders the decoder has already looked for. Only where it ran out of time to look does it look again, for up to half the budget, so on a frame of grain at a 40ms budget it takes about 65ms, where it took 150ms. In 12 megapixels it took up to 111ms, where it took 300ms.

The first decode in a process takes several times as long as the tenth, 70 to 120ms against 20 to 25ms, while the engine compiles. Decoding a tiny symbol four times beforehand cuts that by half or more but costs about as much itself, on the same thread, so nothing is warmed up on the caller's behalf.

| budget    | before | now   |
| --------- | ------ | ----- |
| 40ms      |        | 63.2% |
| 120ms     | 57.7%  | 76.6% |
| 250ms     |        | 85.7% |
| 500ms     | 63.1%  | 92.8% |
| 1000ms    | 69.5%  | 94.3% |
| 2000ms    |        | 95.0% |
| unlimited | 77.7%  | 95.0% |

These come from `corpus.mjs --budget`, with 16 workers sharing the machine and each compiling the decoder as it starts, so a single warm decoder does somewhat better: with four, 120ms read 603 to 611 images (84%), where the version before [one grid was laid over a whole symbol](qr-decoder.md#symbols-that-are-not-flat) read 591 to 597 in the same runs. The column "now" was run again with that change. Re-measure them on the machine at hand and never compare a new figure with one recorded here.

The finder search was reordered after that table was made; see [Textured backgrounds](#textured-backgrounds). Read by both builds in turn, in one warm process with a limit of two seconds, the corpus images were done within:

| time   | before the reordering | after |
| ------ | --------------------- | ----- |
| 40ms   | 324                   | 524   |
| 80ms   | 537                   | 565   |
| 120ms  | 576                   | 583   |
| 250ms  | 634                   | 642   |
| 500ms  | 677                   | 677   |
| 1000ms | 685                   | 685   |
| 2000ms | 690                   | 690   |

`corpus.mjs --budget 120` with its 16 workers, on a machine that other work kept over 85% busy, read 415 and 427 before and 512 and 525 after. At 500ms the same run gave anything from 579 to 659 for either build, so it cannot tell them apart there.

For a worker, 1000ms is a better setting than none. It costs about 1 point, and saves the seconds that a frame which cannot be read may take, 14 of them for a made-up one of the largest size. The camera has long since replaced such a frame.

### No GPU

`gpu.ts` scored candidate corners on the GPU, for a search that no longer exists. Nothing used it and it was removed. No step of the present decoder suits one: each is a few milliseconds, or depends on the result of the one before.
