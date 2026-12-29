# rMQR

Built, in `src/rmqr`, and exported as `@saeris/handoku/rmqr`. rMQR, or Rectangular Micro QR, is a strip of 7 to 17 rows and 27 to 139 columns. The first half of this page is about turning modules into text, the second about finding a symbol in an image and what came of it.

**There is little to measure this on.** Five photographs that can be used were found, of three things by two people, and most of what is known about how well it reads comes from pictures of our own drawing. Figures on made-up symbols say how often something can go wrong, not how often it does.

Nothing here has been checked against ISO/IEC 23941, which is sold and which we have not read. What was relied on is the output of the two encoders the tests use, bwip-js and etiket, which were written independently of each other and are both read in every size and level, public descriptions of the format, and images made by other programs.

## Why an entry point of its own

For the reason Micro QR has one: an app that reads one kind should not ship the others. It shares the finder search, the error correction and the segments with QR and the way a grid is settled with Aztec, so it adds 8 kB gzipped to an app that has the QR decoder. The QR decoder itself grew by 56 bytes gzipped, for letting the shared parts take a rectangle and other lengths of count.

`decoder.ts` is close to that of Micro QR, which was left as it is: the two differ in what they do with a finder and in how they treat an image that was cut out, and shared files were only to gain parameters. If a third kind with one finder comes along, that is the place to share more.

## Modules to text: what was built

- **All 32 sizes at both levels of error correction**, M and H, turned any way and mirrored. The layout is worked out from the size. What is tabled is how many codewords each has and how they are split into blocks.
- **Numeric, alphanumeric, byte and Kanji, ECI, and FNC1 in either position**, which is what GS1 uses. Where bytes are text, their character set is guessed as for QR, and `%` in FNC1 data is treated the same way. There is no Structured Append in rMQR.
- **One encoder in use makes symbols that cannot be read.** Its own issues say of the Python package `rmqrcode` that it leaves out a codeword where the blocks of a symbol differ in length, that some entries of its table are wrong, and that the app of the company behind the format does not read what comes of it. One of the held-out sets was drawn with it, and there the symbols of R11x43-M, R13x27-M and R15x99-M have the data that bwip-js gives them and quite different check codewords. They are not catered for: without the check codewords nothing vouches for the text.

## What vouches for a reading

- **A format may have three modules of a field wrong**, as any two differ in at least eight. There are two fields, one beside each finder. Of whatever fits the size, the one that goes best with both together counts, and if both levels go equally well neither does. Swapping one level for the other therefore takes eight wrong modules.
- **18 bits have to be left over** after a repair, as for every other symbol here, in each block.
- **What would be sound as level H is refused as level M.** In half of the sizes the check codewords of level M are some of those of level H, so a sound symbol of level H whose fields both say M would pass, with check codewords read as text. Without this rule 728 of 300,000 symbols whose level was swapped in both fields read as something else, and with it none.
- **A quarter of the modules that every symbol of the size has in common may be wrong**, for modules a caller has sampled, and no more.

Rates of wrong text, for modules made up from random numbers, spread evenly over the 64 formats:

| What was done to the modules                                             | Symbols   | Read rightly | Read wrongly |
| ------------------------------------------------------------------------ | --------- | ------------ | ------------ |
| Data at random, everything else sound                                    | 2,000,000 |              | 0            |
| The same, only the smallest sizes                                        | 2,000,000 |              | 0            |
| The same in every size, with up to 10% of the modules marked as doubtful | 1,000,000 |              | 0            |
| Sound symbols, 3 to 30% of the data modules turned over                  | 600,000   | 119,059      | 0            |
| Sound symbols, a rectangle of the data covered or at random              | 600,000   | 289,034      | 0            |
| Sound symbols, the other level in both fields                            | 600,000   | 0            | 0            |
| The same, with one to three more modules of each field turned over       | 600,000   | 0            | 0            |
| Sound symbols, the other level in one field only, each                   | 600,000   |              | 0            |
| Sound symbols, a random format in both fields                            | 600,000   |              | 0            |
| Sound symbols, a random format in the field beside the finder            | 600,000   | 590,711      | 0            |
| The same at the far end, with modules turned over                        | 600,000   | 440,156      | 0            |

Two million symbols and none wrong says that the rate is below about 1.5 in a million, and 600,000 that it is below about 5. Neither says that it is zero.

## Pixels to modules: how it works

1. **Threshold** at up to eight scales and settings, beginning with one of at most 1.5 megapixels, as for Micro QR. This only proposes places to look. Everything after it works on the grey image.
2. **Find finder patterns** with the search the QR decoder uses, and settle a grid on each and the light modules round it. The same finder is only gone into again if it settles elsewhere.
3. **Look round it.** Two sides have to be paper, and what is beside a third has to be within three modules of a format, in all four ways of lying and mirrored. If that does not lead to text, blur is taken out and it is looked at again.
4. **Lay a grid over the first 15 columns**, by letting it out from the finder and settling it on the alternating edges, the format field, the paper above and below, and modules being of one colour throughout.
5. **Let it out to the far end**, to twice its length at each step. If the last 15 columns go with it, the smaller finder and the second format field included, the strip is flat and is read.
6. **If they do not, follow the strip.** From the first 15 columns on, a piece of the same length is laid five columns further along each time, starts where the one before it would put it, and settles on the two alternating edges. Each module is then taken from the piece whose middle is nearest. Up to three pieces on end may have nothing of the symbol under them, for what is covered.
7. **If no format was found beside the finder, go to the far end for the other.** The edges say how high the symbol is, by how far apart they are. The grid is let out along them to the length of each size of that height in turn, until the end of one reads as that size.
8. **Sample and decode**, as it is and then with blur taken out. Modules of unclear colour are passed on as doubtful.

How well a grid fits is judged without the finder. Every QR code has one, and with it counted a grid over any QR code looks half right.

An image without any margin is laid on paper and tried once more, if it is at least 1.7 times as long as high and at most a megapixel.

## What each change did

- **Following the strip** is what reads curves. Fitting one arc to the whole strip was tried first and read 78 of 98 gently curved symbols, where following reads them all.
- **Checking the far end** is for the corners. On gentle curves error correction made up for a flat grid that missed the end, so the text was right and the corners were up to 14 modules out.
- **Going to the far end for the format** is what reads symbols whose finder is whole and whose format field is not.
- **Giving up sooner**, by judging a grid without the finder, with fewer points on the way, and by refusing a strip that the image has no room for, took 24 photographs with nothing to find from 111 s to 13 s.
- **Tried and taken out again**, because leaving them out read as much: bending the grid to the modules after it is laid, as for Aztec; laying a flat grid a second time after blur is taken out; going between two pieces and not to the nearest; and asking for the alternating edges beside the finder before anything is laid, which read less of what is heavily blurred.

## Symbols of our own drawing

1,900 of them, 100 to a kind, each with a size, level, text and encoder picked at random, and modules of 4 to 9 pixels unless it says otherwise. None was misread. With no time budget:

| Kind                                                                                                                                            | Read of 100 |
| ----------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| Plain, turned, at a slant, at a steep one, noisy, faint, mirrored, light on dark, modules of 2 to 3.5 pixels, or with one module of paper, each | 100         |
| Along a cable, by 0.3 to 0.7 radians from the middle to either end                                                                              | 100         |
| Round a cable the short way                                                                                                                     | 100         |
| Blur with a spread of 0.35 to 0.65 of a module                                                                                                  | 97          |
| A disc 3 to 6 modules across gone from one of the format fields                                                                                 | 96          |
| Modules of 1.2 to 2.1 pixels                                                                                                                    | 94          |
| A disc 3 to 7 modules across gone from anywhere but the first column                                                                            | 94          |
| The hard edge of a shadow across the image                                                                                                      | 94          |
| Along a cable, by 0.7 to 1.1 radians                                                                                                            | 74          |
| Blur with a spread of 0.65 to 0.85 of a module                                                                                                  | 21          |

The corners it gives were within 0.7 of a module for 95 of 100 of every kind, and 2 modules out at the worst, on a tight curve.

With the default budget of 120 ms, on two threads, it read 445 of 480 others: all but four of 240 that were plain, turned, at a slant, noisy, light on dark or gently curved, 34 of 40 with the lesser blur and 25 of 40 on tight curves.

## Images made by others

Everything that was found, split before any of the second group was looked at. `scripts/fetch-rmqr.mjs` has the sources and licences.

| Set                                                                   | Images | Symbols | Read | Misread |
| --------------------------------------------------------------------- | ------ | ------- | ---- | ------- |
| _Worked on:_ zxing-cpp, drawings from its tests and from an issue     | 5      | 5       | 5    | 0       |
| _Worked on:_ Wikimedia Commons, drawings                              | 7      | 7       | 7    | 0       |
| _Worked on:_ zxing-cpp, a photograph of 25 labelled bins              | 1      | 25      | 25   | 0       |
| **Held out:** zxing-cpp, a sheet of 8 labels in black and white       | 1      | 8       | 8    | 0       |
| **Held out:** the same sheet in colour, and a wall of bins            | 2      | 89      | 83   | 0       |
| **Held out:** rrmqr, 63 formats, four distorted ones and a photograph | 67     | 68      | 68   | 0       |
| **Held out:** malicious-rMQR-Codes, drawings that can be read         | 303    | 303     | 303  | 0       |

That is with no time budget. The six drawings of Commons that say nothing about their text are labelled with what this reader made of them, so they show that they read and not that they read rightly. Two more pictures in rrmqr have no label. Both are the same drawing turned two ways, and read as the same text.

## Held-out sets

Scored when the decoder was finished, and it was not changed after. **The labels were, though.** The first time, it read 352 of 480, with 26 of the rest counted as misread and 102 as missed. Every one of them was looked at:

- **26 misread, all right.** The labels of malicious-rMQR-Codes come from tables that escape some characters and have backticks and spaces out of place. Drawing what we had read with bwip-js gives the same modules as the image in all 26, so the text was right and the label was not. The labels are corrected in the script.
- **99 missed that cannot be read.** They are the three formats [above](#modules-to-text-what-was-built) whose check codewords are wrong. The bench still counts them, and so says 303 of 402.
- **3 missed that were a barcode.** A set from libqrean turned out to be a photograph of an EAN-13 in three orientations. It is left out.
- The six pictures from the pull request of zxing-cpp had no labels. Three have the readings of another decoder drawn over the symbols, and one shows the photograph that was worked on, so those are left out as well. The other two were labelled by eye with the numbers printed beside each symbol. All that had been read agreed.

Scored again with those labels, it read 462 of the 468 that can be read, and misread none.

**The six missed are all on the wall of bins,** which has modules of just over two pixels. Two are in full view, and the edge of a lid lies over part of the other four. One more, which is all glare, was not counted.

**These sets are easy, and not quite independent.** Three quarters of the symbols are clean drawings. 23 of the bins on the wall are in the photograph that was worked on, though that was taken closer. None of the photographs has a curve, a steep slant or blur to speak of.

With the default budget and on one thread it found a symbol in every one of these images, and every one that is alone in its image. Of the 89 on the sheet and the wall it found 24, because the bench looks for the next until a frame gives none.

## False reads

None, without a budget, in either of these:

- 1,500 images without an rMQR symbol, the first of all our sets in the order of the MD5 of their path. Half took under 0.12 s and the worst 3.1 s.
- All 1,202 images of four sets of QR and Micro QR codes, which have the same finder and so are the likeliest to be taken for one. Half took under 0.4 to 0.7 s, depending on the set, and the worst are under [Time](#time).

Two images of the zxing-cpp sets do hold rMQR, the ones that `bins` and `more-bins` are copies of. The bench leaves them out here.

## Time

The deadline is looked at between steps, and in every loop whose length depends on what is in the image.

Patterns made up to be slow, the worst of four runs on one thread with a budget of 120 ms, and one run without:

| Pattern                                              | 1280x720 | 2000x1500 | 4000x3000 | 1280x720, no budget |
| ---------------------------------------------------- | -------- | --------- | --------- | ------------------- |
| Noise                                                | 127 ms   | 120 ms    | 120 ms    | 1.2 s               |
| Noise of 3 px                                        | 133 ms   | 120 ms    | 120 ms    | 0.6 s               |
| Stripes of 2 px                                      | 143 ms   | 79 ms     | 151 ms    | 0.2 s               |
| Checks of 2 px                                       | 139 ms   | 81 ms     | 133 ms    | 0.2 s               |
| Checks of 8 px                                       | 138 ms   | 66 ms     | 129 ms    | 0.2 s               |
| Round rings                                          | 120 ms   | 137 ms    | 123 ms    | 0.5 s               |
| Finders side by side                                 | 122 ms   | 121 ms    | 122 ms    | 2.4 s               |
| Finders with noise between them                      | 122 ms   | 121 ms    | 129 ms    | 3.7 s               |
| R17x139 with spoilt data, side by side, modules 3 px | 127 ms   | 121 ms    | 121 ms    | 9.0 s               |
| The same, cut off after 60 columns                   | 121 ms   | 121 ms    | 120 ms    | 10.7 s              |
| R11x27 with spoilt data, side by side, modules 3 px  | 122 ms   | 124 ms    | 132 ms    | 5.9 s               |
| Blank                                                | 123 ms   | 61 ms     | 120 ms    | 0.2 s               |
| A slope from dark to light                           | 133 ms   | 58 ms     | 132 ms    | 0.2 s               |

**A longer budget is overrun by more on a large image,** as for Micro QR, because it runs out in a longer step. Of 14 budgets from 20 to 1,000 ms at twelve megapixels, the worst was 70 ms over, at 800 ms.

**A tiny image that claims the largest symbol costs little.** Images of 30 to 60 pixels with the first columns of an R17x139 take under 0.1 s without a budget, because a strip that the image has no room for is not gone into. A single R17x139 with spoilt data takes 0.5 to 0.7 s.

**Without a budget nothing keeps it short.** The worst seen was not made up: a photograph of a sheet with hundreds of Micro QR symbols, whose finders all look right, took 52 s. For still images set a budget of a second or two and not 0, unless you know what they hold.

## What is left

- **Heavy blur and tight curves**, as the drawings show.
- **A finder that is damaged.** Everything starts from it. The smaller finder at the far end could be looked for as well, and is not.
- **Photographs.** What it does with real curves, shadows and blur is inferred from drawings of them.
