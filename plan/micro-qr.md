# Micro QR

Built, in `src/microqr`, and exported as `@saeris/handoku/microqr`. The first half of this page is about turning modules into text, the second about finding a symbol in an image and what came of it.

Nothing here has been checked against ISO/IEC 18004, which is sold and which we have not read. What was relied on is the source of the two encoders the tests use, published descriptions of the format, and the test images of zxing-cpp with the text they come with.

## Why an entry point of its own

The other way was an option on the QR decoder. Two things decided it. An app that reads only QR should not ship this: it grew by 8 bytes gzipped, for sharing how segments are read, and would have grown by 7.3 kB. And the two have less in common than their names: what the QR decoder does with three finders, a second copy of the format and alignment patterns has no counterpart here, while laying a grid outwards from one square is what the Aztec reader does. It shares the finder search, the error correction and the segments with QR, and the grid with Aztec. An app that reads both runs both, side by side in the worker scanner.

rMQR is not built. It would fit beside this: its symbols have the same finder, and nothing but the layout and the format field assumes a square.

## Modules to text: what was built

- **M1 to M4 at every level of error correction**, all four masks, turned any way and mirrored. A layout is worked out from the size, so there is no table of modules.
- **Numeric, alphanumeric, byte and Kanji**, with the shorter mode indicators, counts and terminators of each version. Where bytes are text, their character set is guessed as for QR, because this has a Kanji mode as well.
- **The half codeword** at the end of the data of M1 and M3. The error correction works on whole ones, so its other half has to come out as zeros, which is one more check. One encoder in use works out the check codewords as if an unused one were 255 and prints it as zeros. Two of the nine photographs in the set of zxing-cpp are by it, so exactly that is let through too.
- **M1 only when asked for.** It has two check codewords, which find damage and repair none.

## What vouches for a reading

The format field says the version, the level and the mask. There is one, where QR has two, and it is all that says which way up the symbol is.

- **A format may have three modules wrong**, as any two differ in at least seven. That is generous: 56 of 100 random fields are that close to some format, and 81 if they may be mirrored. So a format found this way is only a suggestion, and the check codewords have to bear it out.
- **18 bits have to be left over** after a repair, as for every other symbol here. Everything that the standard lets be repaired leaves 20 or more. The limit is felt where modules are marked as doubtful, which cost less to repair. M1 has 16 bits at best.
- **An M1 has to have every module of its format right**, because the rest vouches for so little.
- **A symbol that would also read at the next higher level is refused if it says something else there.** The check codewords of a lower level are some of those of the higher one. So a sound M4-Q whose format was damaged into that of an M4-L passes as one, and its last check codewords come out as text. In M3 the half codeword is in another place at each level, which hides this in all but one symbol in 256. Before that was seen, 41 of 20,000 full M3-M symbols read as something else once their format was swapped, and after it none.

Rates of wrong text, with M1 asked for. Each row was made up from random numbers, spread evenly over the eight kinds:

| What was done to the modules                              | Symbols   | M1 read wrongly | M2 to M4 read wrongly |
| --------------------------------------------------------- | --------- | --------------- | --------------------- |
| Data at random, format sound                              | 4,000,000 | 2 (4 a million) | 0                     |
| The same, with up to 8% of the modules marked as doubtful | 2,000,000 | 1 (4 a million) | 0                     |
| Data and format at random, finder sound                   | 4,000,000 | 0               | 0                     |
| Sound symbols, 3 to 30% of the modules turned over        | 2,400,000 | 2 (7 a million) | 0                     |
| Sound symbols, a rectangle covered or at random           | 2,400,000 | 0               | 0                     |
| Sound symbols, format replaced by another of the size     | 800,000   | 0               | 77, all M2-M as M2-L  |
| The same, with one more module of the format turned over  | 800,000   | 0               | 0                     |
| The same, with one to three                               | 800,000   | 0               | 0                     |

A row with half a million symbols to a kind and none wrong says that the rate is below about six in a million, and not that it is zero.

**The 77 are let through on purpose.** An M2-M whose format was damaged into that of an M2-L with the same mask, at least seven modules, and with nothing in it that looks damaged, says something else in 1 of 190. M2-M has one check codeword more than M2-L, so by chance one in 256 sound M2-L symbols passes as an M2-M. To refuse those would lose sound symbols to guard against damage that no real symbol is likely to have. If a single module of the format is wrong, they are refused.

## Pixels to modules: how it works

1. **Threshold** at up to eight scales and settings, beginning with one of at most 1.5 megapixels. One kind is for faint print and one enlarges the image, for modules under two pixels. This only proposes places to look. Everything after it works on the grey image.
2. **Find finder patterns** with the search the QR decoder uses, those that stand out most first.
3. **Outline one**, by going out from the middle in 64 directions to the middle of its dark ring, and settle a grid on the finder and the light modules round it. The same finder is found at most scales, and is only gone into again if it settles elsewhere.
4. **Look round it.** Two sides have to be paper, and the other two have to have the first module of a timing pattern and a format field. Whatever the field could mean, in all four ways of lying and mirrored, is tried in order of how much of it is damaged. If it does not read, blur is taken out and it is looked at again.
5. **Let the grid out from the finder**, by at most 1.4 times at each step, and settle it on the timing patterns, the format field, the paper round the symbol, and modules being of one colour throughout. Where that goes badly because of blur, it is settled once more on what the modules seem to be.
6. **Check for paper** on the far sides as well. With a finder in the corner and no paper beyond the far sides it is more likely a piece of something larger.
7. **Sample and decode**, with modules of unclear colour passed on as doubtful. If it does not read, take out blur, lay the grid again, and then bend it up to three times.

An image without any margin is laid on paper and tried once more, if it is about square and at most a megapixel. Encoders write such files. Only finders in its corners are looked at then.

## What each change did

There are only 17 images to develop on, so most of the work was judged on symbols of our own drawing. Nothing was misread in any run.

- **Accepting an encoder's odd padding** brought the last two of the 17 images, both photographs.
- **Settling the grid once more on what the modules seem to be**, and taking out blur before a second try, is what reads blurred symbols.
- **Laying paper round an image without a margin** reads 79 or 80 of 80 such symbols at 1 to 8 pixels to a module.
- **Going into each finder once** is for speed alone. The same one used to be tried about 47 times, and an ordinary QR code of version 2 took 0.6 to 1 s without a budget before anything gave up on it. It takes about 0.1 s now.
- **Tried and taken out again:** letting each step of the grid bow, which read 267 of 490 curved symbols instead of 262 and was not worth 45 more lines; bowing the finder before the format is read, which read no more; and beginning to bend by a whole step, which was worth 5 of the 490 as well.

On 1,500 symbols of our own drawing, 100 to a kind, it reads 1,369 and misreads none:

| Kind                                                                                                       | Read of 100 |
| ---------------------------------------------------------------------------------------------------------- | ----------- |
| Plain, turned, at a slant, noisy, small, faint, mirrored, light on dark, or with one module of paper, each | 100         |
| At a steep slant, or on a gentle curve, each                                                               | 99          |
| Modules of 1.2 to 2.1 pixels                                                                               | 96          |
| Blur with a spread of 0.35 to 0.8 of a module                                                              | 77          |
| The hard edge of a shadow across the image, which takes 60% of the light                                   | 58          |
| A disc 3 to 7 modules across gone from it, but not from its finder                                         | 40          |

Most of those that are covered and not read are past what their error correction can repair, even if every module that is not covered were read correctly.

On cylinders at any angle to the symbol it reads 257 of 490: nearly all that go round by half a radian from the middle of the symbol to its edge, about 60 of 98 at 0.8, few at 0.95 and none at 1.1. That is where to go next.

## Held-out sets

Scored once, when the decoder was finished, with no time budget and M1 looked for. Decoding was not changed after.

| Set                           | Images | Symbols | Read  | Misread | Median | Worst |
| ----------------------------- | ------ | ------- | ----- | ------- | ------ | ----- |
| Dynamsoft, made up            | 341    | 479     | 471   | 0       | 34 ms  | 0.4 s |
| BoofCV, photographs of sheets | 8      | 1,041   | 1,029 | 0       | 104 ms | 0.1 s |

Times are for the first symbol of an image, on up to sixteen threads at low priority.

**Of the eight missed in the first,** five have a patch over the format field or the corner of the finder beside it, two have one over their data, and one is faint and shiny.

**All twelve missed in the second** are cut off by the edge of the picture or end within two pixels of it. So nothing in full view was missed. The sheets are easy, though: four of the photographs hold nearly all of the symbols, and those are the same symbol over and over.

**The labels of the second say where a symbol is and not what it says.** The bench reported one reading as wrong because it was in a place without a label. It is a whole symbol at the edge of the sheet that the label leaves out, and it says what its neighbours do. To see misreads, everything read was listed: all 1,015 on the four large photographs are `COPIES`, and the 15 on the others are seven texts, `1`, `2`, `3`, `LOTS`, `LOTS OF`, `LOTS OF STUFF 2` and `LOTS OF STUFF HERE`, of which every one was read from at least two photographs. A misread would have shown there as a text of its own.

With the default budget and on one thread, the first gave 470, and none misread. The 17 images that were worked on all read, the slowest in 65 ms.

## False reads

None, without a budget and with M1 looked for, in either of these:

- 1,500 images without a Micro QR symbol, the first of all our sets in the order of the MD5 of their path. Half took under 0.12 s and the worst 2.5 s.
- All 1,504 images of five sets of QR codes, which have the same finder and so are the likeliest to be taken for one. Half took under 0.34 s and the worst 4.5 s.

An earlier version of the decoder also read nothing in 9,800 drawings of QR codes of versions 1 to 4.

## Time

The deadline is looked at between steps, and in every loop whose length depends on what is in the image. What is left is a step that is not interrupted, and the longest are thresholding a large image and making it smaller.

Patterns made up to be slow, the worst of four runs on one thread with a budget, and one run without:

| Pattern                                | 1280x720, 120 ms | 2000x1500, 120 ms | 4000x3000, 120 ms | 1280x720, no budget |
| -------------------------------------- | ---------------- | ----------------- | ----------------- | ------------------- |
| Noise                                  | 121 ms           | 121 ms            | 120 ms            | 0.7 s               |
| Noise of 3 px                          | 120 ms           | 121 ms            | 120 ms            | 0.4 s               |
| Stripes of 2 px                        | 117 ms           | 73 ms             | 182 ms            | 0.1 s               |
| Checks of 2 px                         | 111 ms           | 73 ms             | 154 ms            | 0.1 s               |
| Checks of 8 px                         | 97 ms            | 56 ms             | 120 ms            | 0.1 s               |
| Round rings                            | 120 ms           | 132 ms            | 129 ms            | 0.3 s               |
| Finders side by side                   | 120 ms           | 139 ms            | 125 ms            | 0.7 s               |
| Finders with noise between them        | 120 ms           | 120 ms            | 129 ms            | 2.3 s               |
| Symbols with spoilt data, modules 3 px | 120 ms           | 120 ms            | 122 ms            | 4.2 s               |
| The same, modules 6 px                 | 120 ms           | 120 ms            | 120 ms            | 7.7 s               |
| Blank                                  | 80 ms            | 47 ms             | 127 ms            | 0.1 s               |
| A slope from dark to light             | 120 ms           | 59 ms             | 131 ms            | 0.1 s               |

**Without a budget the worst that was found is 8 s,** for a sheet of spoilt symbols, and it hardly grows with the image: 7.9 s and 8.0 s at 2000 by 1500 pixels, with modules of 6 and 12 px. That is because no more than 48 finders are gone into in each view. It is also why a symbol among more than 48 other finder patterns may not be found.
