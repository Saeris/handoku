# rMQR

Built, in `src/rmqr`, and exported as `@saeris/handoku/rmqr`. rMQR, or Rectangular Micro QR, is a strip of 7 to 17 rows and 27 to 139 columns. The first half of this page is about turning modules into text, the second about finding a symbol in an image and what came of it.

**There is little to measure this on.** Five photographs that can be used were found, of three things by two people, and most of what is known about how well it reads comes from pictures of our own drawing. Figures on made-up symbols say how often something can go wrong, not how often it does.

Nothing here has been checked against ISO/IEC 23941, which is sold and which we have not read. What was relied on is the output of the two encoders the tests use, bwip-js and etiket, which were written independently of each other and are both read in every size and level, public descriptions of the format, and images made by other programs.

## Why an entry point of its own

For the reason Micro QR has one: an app that reads one kind should not ship the others. It shares the finder search, the error correction and the segments with QR, the way a finder is settled with Aztec, and with all of them the way one grid is laid over a whole symbol, so it adds 7 kB gzipped to an app that has the QR decoder. The QR decoder itself grew by 56 bytes gzipped, for letting the shared parts take a rectangle and other lengths of count.

`decoder.ts` is close to that of Micro QR, which was left as it is: the two differ in what they do with a finder and in how they treat an image that was cut out, and shared files were only to gain parameters. If a third kind with one finder comes along, that is the place to share more.

## Modules to text: what was built

- **All 32 sizes at both levels of error correction**, M and H, turned any way and mirrored. The layout is worked out from the size. What is tabled is how many codewords each has and how they are split into blocks.
- **Numeric, alphanumeric, byte and Kanji, ECI, and FNC1 in either position**, which is what GS1 uses. Where bytes are text, their character set is guessed as for QR, and `%` in FNC1 data is treated the same way. There is no Structured Append in rMQR.
- **One encoder in use makes symbols that cannot be read.** Its own issues say of the Python package `rmqrcode` that it leaves out a codeword where the blocks of a symbol differ in length, that some entries of its table are wrong, and that the app of the company behind the format does not read what comes of it. One of the held-out sets was drawn with it, and there the symbols of R11x43-M, R13x27-M and R15x99-M have the data that bwip-js gives them and quite different check codewords. They are not catered for: without the check codewords nothing vouches for the text.

## What vouches for a reading

- **A format may have three modules of a field wrong**, as any two differ in at least eight. There are two fields, one beside each finder. Of whatever fits the size, the one that goes best with both together counts, and if both levels go equally well neither does. Swapping one level for the other therefore takes eight wrong modules.
- **18 bits have to be left over** after a repair, as for every other symbol here, in each block. That is for the first try. A finder whose modules came to nothing may have them read again, with blur taken out and through up to twelve grids that curve. Each try is another chance for random modules to pass, so the floor goes up by the binary logarithm of how many there have been: to 19 bits at the second. The shape of a curved grid is a guess, so from the first of those on it is at least 24 bits, 6 more than for the first flat one, as in Micro QR, Data Matrix and Aztec. It is counted for each finder, and not for a whole image, which may have hundreds.
- **The decoder repairs errors alone**, and says nothing about which modules are likely to be wrong. Whoever calls `decodeRmqr` with modules of their own can mark those that are known to be damaged. The codewords they are in are left out and worked out from the others, the first that are marked, for as long as enough is left to vouch for the block.
- **What would be sound as level H is refused as level M.** In 11 of the 32 sizes the check codewords of level M are some of those of level H, so a sound symbol of level H whose fields both say M would pass, with check codewords read as text. When the rule was made, 728 of 300,000 symbols whose level was swapped in both fields read as something else without it, a figure of that time that was not measured again, and none with it.
- **A quarter of the modules that every symbol of the size has in common may be wrong**, for modules a caller has sampled, and no more.

Rates of wrong text, for modules made up from random numbers, spread evenly over the 64 formats. They were taken before one grid was laid over the whole of a strip, which did not touch how modules are turned into text:

| What was done to the modules                                                 | Symbols   | Read rightly | Read wrongly |
| ---------------------------------------------------------------------------- | --------- | ------------ | ------------ |
| Data at random, everything else sound                                        | 2,000,000 |              | 0            |
| The same, only the smallest sizes                                            | 2,000,000 |              | 0            |
| The same in every size, with up to 10% of the modules marked                 | 1,000,000 |              | 0            |
| Sound symbols, 3 to 30% of the data modules turned over, half of them marked | 600,000   | 118,995      | 0            |
| Sound symbols, a rectangle of the data covered or at random                  | 600,000   | 288,980      | 0            |
| Sound symbols, the other level in both fields                                | 600,000   | 0            | 0            |
| The same, with one to three more modules of each field turned over           | 600,000   | 1            | 0            |
| Sound symbols, the other level in one field only, each                       | 600,000   |              | 0            |
| Sound symbols, a random format in both fields                                | 600,000   |              | 0            |
| Sound symbols, a random format in the field beside the finder                | 600,000   | 590,778      | 0            |
| The same at the far end, with modules turned over                            | 600,000   | 440,164      | 0            |

Two million symbols and none wrong says that the rate is below about 1.5 in a million, and 600,000 that it is below about 5. Neither says that it is zero.

**Parts of two symbols can read as a text that neither says.** Each block vouches for itself and nothing vouches for the symbol, so where two labels of one size and level lie over each other module for module, one block can be repaired to the one and the next to the other. Of 400,000 pairs made up as modules, one part from one and the rest from the other, cut at a random place, 24 read as a mixture. In about half of the pairs up to 10% of the modules were marked at random as well, and 22 of the 24 were in the other half, so without marks it is about 110 in a million. The worst was R15x43-H, with 9 of 6,240. All 24 were in formats with more than one block. Drawn as clean images, 23 of the 24 still read as the mixture. As images of one label beside or above another that covers part of it, 1 of 6,000 did in an independent run, and none of 3,000 in this one. The QR decoder does the same: an independent review of this reader measured 1 of 40 in a like trial of version 10-H. It is left as it is, and is among the limits in the README.

## Pixels to modules: how it works

1. **Threshold** at up to eight scales and settings, beginning with one of at most 1.5 megapixels, as for Micro QR. This only proposes places to look. Everything after it works on the grey image.
2. **Find finder patterns** with the search the QR decoder uses, and settle a grid on each and the light modules round it. The same finder is only gone into again if it settles elsewhere.
3. **Look round it.** Two sides have to be paper, and what is beside a third has to be within three modules of a format, in all four ways of lying and mirrored. If that does not lead to text, blur is taken out and it is looked at again.
4. **Lay a flat grid over the first 15 columns**, by the finder, and let it out over them in steps. At each it settles on what is printed there on every symbol of the size: the finder, the alternating edges and the paper beside them. If more than 0.3 of the modules whose colour is known then have the other one, the format field included, there is no such strip.
5. **Lay a flat grid over the whole strip**, by those columns, and let it out along the strip, 1.15 times as far at each step. It settles on the finder, both alternating edges, the alternating columns and the small squares on them, the smaller finder, the corner marks and the paper, all of them together and by at most 100 places at a time, and ends each step by lining up with their edges. No module of data has a say in it.
6. **Sample and decode**, as it is and then with blur taken out.
7. **If that does not read, take it for a strip that is not flat**, once everything else that was found in this view of the image has been read flat. The whole strip is laid over surfaces that curve one way, [from a fixed list](qr-decoder.md#symbols-that-are-not-flat), those that curve along it first, and let out in the same way, 1.3 times as far at each step. The best twelve are read, by how well the patterns show through them.
8. **Where the corners are.** Error correction makes up for a grid that does not quite lie on the strip, flat or curved. So if the patterns do not show clearly through the one that read, [others are laid](qr-decoder.md#symbols-that-are-not-flat), and the corners are taken from one of those if the patterns show better through it all over. If the last 15 columns are not where that grid has them, shapes are let out from the finder too, by the steps of a flat strip. A short text needs only the first part of a long strip to read, and a grid that holds just there says little about where the far end is.
9. **If no format was found beside the finder, go to the far end for the other**, with a flat grid. The edges say how high the symbol is, by how far apart they are. The grid is let out along them to the length of each size of that height in turn, until the end of one reads as that size or the image has no room for the next. A finder whose symbol already had a flat grid with all of its far end in its place is done with, and does not come to this.

How well a grid fits is judged without the finder. Every QR code has one, and with it counted a grid over any QR code looks half right.

An image without any margin is laid on paper and tried once more, if it is at least 1.7 times as long as high and at most a megapixel.

## What each change did

- **One grid over the whole strip** has taken the place of following it piece by piece, each piece laid from the one before and settled by itself. It reads more, 1,787 for 1,768 of the drawings below and 2,368 for 2,285 of 2,800 harder ones, most of them heavily blurred or on tight curves. What it gives up is a strip that bends in more than one way, or lies in waves. Following it may have read those. Neither version was tried on one.
- **A step of 1.15 along a flat strip.** With 1.3 long flat strips were lost. With shapes that is enough.
- **At most 100 places to settle on.** With 400, as the other readers have, it took longer and read no more, and fewer within 120 ms.
- **Looking for a better outline after every read** whose patterns do not show clearly. It used to be left out when the far end was in its place, and when the grid that read was a curved one. The first missed strips that curve across, and the second gave corners up to 3.5 modules off when the wrong curve had read. Of 4,035 drawings that this version and the one that followed a strip piece by piece both read, 7 have a corner more than one module off where 5 had, the worst by 2.5. All 7 go round a cable by more than 40 degrees to either side, where a grid can slip along the alternating edges by two modules.
- **Checking the far end** says whether a finder is done with, and whether the corners have to be looked for from the finder outwards. On gentle curves error correction makes up for a flat grid that misses the end, so the text is right and the corners would be many modules out.
- **Going to the far end for the format** is what reads symbols whose finder is whole and whose format field is not.
- **Refusing a strip that the image has no room for**, beside its finder or on the way to the far end, keeps small images of large symbols quick.
- **Leaving the paper out** when a grid is let out along the edges alone. There is paper beside anything narrow, and with it counted the edges could be all wrong and still pass.
- **Tried and taken out again**, in earlier versions, because leaving them out read as much: asking for the alternating edges beside the finder before anything is laid, which read less of what is heavily blurred; trying the formats beside a finder in order of how well they go; looking at the far end again after blur is taken out; and asking more of a finder once its grid is settled.
- **Leaving out the codewords whose modules were of unclear colour** was measured in an earlier version and gained too little to keep: 1,770 for 1,768 of the 1,900 drawings, 2,301 for 2,285 of the 2,800 harder ones, and nothing on the images made by others.

## Symbols of our own drawing

1,900 of them, 100 to a kind, each with a size, level, text and encoder picked at random, and modules of 4 to 9 pixels unless it says otherwise. None was misread. With no time budget:

| Kind                                                                                                                                            | Before | Now   |
| ----------------------------------------------------------------------------------------------------------------------------------------------- | ------ | ----- |
| Plain, turned, at a slant, at a steep one, noisy, faint, mirrored, light on dark, modules of 2 to 3.5 pixels, or with one module of paper, each | 100    | 100   |
| Along a cable, by 0.3 to 0.7 radians from the middle to either end                                                                              | 100    | 100   |
| Round a cable the short way                                                                                                                     | 100    | 100   |
| Blur with a spread of 0.35 to 0.65 of a module                                                                                                  | 97     | 99    |
| A disc 3 to 6 modules across gone from one of the format fields                                                                                 | 96     | 96    |
| Modules of 1.2 to 2.1 pixels                                                                                                                    | 94     | 96    |
| A disc 3 to 7 modules across gone from anywhere but the first column                                                                            | 94     | 94    |
| The hard edge of a shadow across the image                                                                                                      | 93     | 93    |
| Along a cable, by 0.7 to 1.1 radians                                                                                                            | 74     | 79    |
| Blur with a spread of 0.65 to 0.85 of a module                                                                                                  | 20     | 30    |
| **Of 1,900**                                                                                                                                    | 1,768  | 1,787 |

"Before" is the version that followed a strip piece by piece. Of 2,800 others, 400 to a kind and only of the seven hard ones, 2,368 read now and 2,285 did before, and none of either was misread.

The corners it gives were within 0.21 of a module for 95 of 100, and 1.2 modules out at the worst. On the harder ones it was 0.32 and 2.9. That is with no limit: where time runs out before a strip that read has been laid over a surface, its corners stay as the flat grid has them, and one within 120 ms was 7 modules out.

With the default budget of 120 ms it read 696 of 760 others, 40 to a kind, where the version before read 680 in the same run: all but 3 of the 240 that were plain, turned, at a slant, noisy, light on dark or gently curved, 39 of 40 with the lesser blur and 28 of 40 on tight curves. That depends on what else the machine is doing.

## Images made by others

Everything that was found, split before any of the second group was looked at. `scripts/fetch-rmqr.mjs` has the sources and licences.

| Set                                                                   | Images | Symbols | Read | Misread |
| --------------------------------------------------------------------- | ------ | ------- | ---- | ------- |
| _Worked on:_ zxing-cpp, drawings from its tests and from an issue     | 5      | 5       | 5    | 0       |
| _Worked on:_ Wikimedia Commons, drawings                              | 7      | 7       | 7    | 0       |
| _Worked on:_ zxing-cpp, a photograph of 25 labelled bins              | 1      | 25      | 25   | 0       |
| **Held out:** zxing-cpp, a sheet of 8 labels in black and white       | 1      | 8       | 8    | 0       |
| **Held out:** the same sheet in colour, and a wall of bins            | 2      | 89      | 84   | 0       |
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

**Scored again after a review.** The bench used to leave out spaces at the ends of what it compared, and 14 labels of malicious-rMQR-Codes had lost the space that their string begins with. The labels were put right, by drawing the strings with bwip-js as above, the bench now compares every character, and the decoder was changed as [above](#what-each-change-did). These sets were not looked at for that. It read the same 462 of 468, and misread none. They were scored once more when the decoder stopped [leaving out codewords of its own accord](#what-each-change-did), with the same result.

**Scored again with one grid over the whole of a strip,** once, when that was finished, and how a strip is read was not changed after. It read 463 of the 468, one more than before, and misread none. With the default budget and two threads it read 423, where the version before read 408.

**The six that were missed before are all on the wall of bins,** which has modules of just over two pixels. The five that are missed now are in the same two pictures; which ones was not looked up. Two of the six are in full view, and the edge of a lid lies over part of the other four. One more, which is all glare, was not counted.

**These sets are easy, and not quite independent.** Three quarters of the symbols are clean drawings. 23 of the bins on the wall are in the photograph that was worked on, though that was taken closer. None of the photographs has a curve, a steep slant or blur to speak of. The wall goes on below the rows that were labelled: about 35 more symbols in the lower three rows are partly covered, and they are not counted, neither as read nor as missed.

With the default budget and on one thread it found a symbol in every one of these images, and every one that is alone in its image. Of the 89 on the sheet and the wall it found 29, because the bench looks for the next until a frame gives none, and finds 44 now.

## False reads

None, without a budget, in either of these:

- 1,500 images without an rMQR symbol, the first of all our sets in the order of the MD5 of their path. Half took under 0.12 s and the worst 3.7 s.
- All 1,202 images of four sets of QR and Micro QR codes, which have the same finder and so are the likeliest to be taken for one. Half took under 0.40 to 0.83 s, depending on the set, and the worst are under [Time](#time).

Two images of the zxing-cpp sets do hold rMQR, the ones that `bins` and `more-bins` are copies of. The bench leaves them out here.

## Time

The deadline is looked at between steps, and in every loop whose length depends on what is in the image.

Patterns made up to be slow, the worst of four runs on one thread with a budget of 120 ms, and one run without:

| Pattern                                              | 1280x720 | 2000x1500 | 4000x3000 | 1280x720, no budget |
| ---------------------------------------------------- | -------- | --------- | --------- | ------------------- |
| Noise                                                | 120 ms   | 121 ms    | 120 ms    | 1.1 s               |
| Noise of 3 px                                        | 122 ms   | 120 ms    | 120 ms    | 0.6 s               |
| Stripes of 2 px                                      | 136 ms   | 78 ms     | 131 ms    | 0.2 s               |
| Checks of 2 px                                       | 145 ms   | 71 ms     | 135 ms    | 0.2 s               |
| Checks of 8 px                                       | 138 ms   | 60 ms     | 122 ms    | 0.2 s               |
| Round rings                                          | 122 ms   | 135 ms    | 126 ms    | 0.5 s               |
| Finders side by side                                 | 120 ms   | 120 ms    | 120 ms    | 2.5 s               |
| Finders with noise between them                      | 120 ms   | 120 ms    | 129 ms    | 3.5 s               |
| R17x139 with spoilt data, side by side, modules 3 px | 122 ms   | 121 ms    | 120 ms    | 3.4 s               |
| The same, cut off after 60 columns                   | 123 ms   | 121 ms    | 120 ms    | 8.8 s               |
| R11x27 with spoilt data, side by side, modules 3 px  | 121 ms   | 120 ms    | 121 ms    | 3.5 s               |
| Blank                                                | 125 ms   | 58 ms     | 120 ms    | 0.2 s               |
| A slope from dark to light                           | 126 ms   | 55 ms     | 120 ms    | 0.2 s               |

**The worst overrun is the longest step, and that grows with the image.** It is the threshold over the whole image, which every reader here shares and which does not look at the clock. With the budget set to end just after it begins, on one thread:

| Image             | 4032x3024 | 8000x6000 |
| ----------------- | --------- | --------- |
| Noise             | 93 ms     | 407 ms    |
| Like a photograph | 82 ms     | 418 ms    |
| Blank             | 64 ms     | 206 ms    |

The figure for a photograph at 48 megapixels is from an earlier run, as this one missed the step there. No change since touched that step. An independent review measured a blank image of 48 megapixels overrunning the default budget by up to 79 ms. Budgets that are not aimed at it do better: of 14 from 20 to 1,000 ms at twelve megapixels, the worst was 55 ms over, at 60 ms. Handing over a smaller image is what helps. The figures move from run to run: an earlier one had 39 ms over the default budget at one megapixel, and this one 25 ms.

**A tiny image that claims the largest symbol costs little.** Images of 30 to 60 pixels with the first columns of an R17x139 take under 0.1 s without a budget, because a strip that the image has no room for is not gone into, beside its finder or on the way to the far end. A single R17x139 with spoilt data takes 0.2 to 0.4 s.

**Without a budget nothing keeps it short.** The time goes up with the number of finders that lead somewhere, and small symbols side by side put many into a small image. The worst of twelve such patterns at each size, on one thread:

| Image   | Worst  | Before | Pattern                                    |
| ------- | ------ | ------ | ------------------------------------------ |
| 640x480 | 22.8 s | 33.0 s | R7x139 at 1.5 px, cut off after 45 columns |
| 220x200 | 16.2 s | 21.5 s | the same                                   |
| 160x120 | 9.7 s  | 12.7 s | the same                                   |
| 60x60   | 1.5 s  | 1.5 s  | R7x43 with spoilt data at 1.5 px           |

"Before" is the version that followed a strip piece by piece, in the same run.

Larger images can take longer than any of these, and there may be worse patterns. Of real ones, a photograph of a sheet with hundreds of Micro QR symbols, whose finders all look right, took 23 s, and 52 s in an early version. For still images set a budget of a second or two and not 0, unless you know what they hold.

## What is left

- **Heavy blur and tight curves**, as the drawings show, and strips that lie in waves.
- **A finder that is damaged.** Everything starts from it. The smaller finder at the far end could be looked for as well, and is not.
- **Photographs.** What it does with real curves, shadows and blur is inferred from drawings of them.
