# Micro QR

Built, in `src/microqr`, and exported as `@saeris/handoku/microqr`. The first half of this page is about turning modules into text, the second about finding a symbol in an image and what came of it.

Nothing here has been checked against ISO/IEC 18004, which is sold and which we have not read. What was relied on is the source of the two encoders the tests use, published descriptions of the format, and the test images of zxing-cpp with the text they come with.

## Why an entry point of its own

The other way was an option on the QR decoder. Two things decided it. An app that reads only QR should not ship this: it grew by 8 bytes gzipped, for sharing how segments are read, and would have grown by about 7.5 kB. And the two have less in common than their names: what the QR decoder does with three finders, a second copy of the format and alignment patterns has no counterpart here, while laying a grid outwards from one square is what the Aztec reader does. It shares the finder search, the error correction and the segments with QR, and the grid with Aztec. An app that reads both runs both, side by side in the worker scanner.

rMQR, which has the same finder and is not square, has [an entry point of its own](rmqr.md) as well.

## Modules to text: what was built

- **M1 to M4 at every level of error correction**, all four masks, turned any way and mirrored. A layout is worked out from the size, so there is no table of modules.
- **Numeric, alphanumeric, byte and Kanji**, with the shorter mode indicators, counts and terminators of each version. Where bytes are text, their character set is guessed as for QR, because this has a Kanji mode as well.
- **The half codeword** at the end of the data of M1 and M3. The error correction works on whole ones, so its other half has to come out as zeros, which is one more check. One encoder in use works out the check codewords as if an unused one were 255 and prints it as zeros. Two of the nine photographs in the set of zxing-cpp are by it, so exactly that is let through too, in M3. In M1 it is not: to the check codewords that codeword is damaged, and an M1 has no repairs to spend on it.
- **M1 only when asked for.** It has two check codewords, which find damage and repair none.

## What vouches for a reading

The format field says the version, the level and the mask. There is one, where QR has two, and it is all that says which way up the symbol is.

- **A format may have three modules wrong**, as any two differ in at least seven. A format and the mirror image of another differ in as few as three, though, so a field can be close to one each way round. And it is generous: 56 of 100 random fields are that close to some format, and 81 if they may be mirrored. So a format found this way is only a suggestion, and the check codewords have to bear it out.
- **18 bits have to be left over** after a repair, as for every other symbol here. Everything that the standard lets be repaired leaves 20 or more. The limit is felt where codewords are left out, by a caller's marks or because [something is taken to lie over the symbol](qr-decoder.md#what-lies-over-a-symbol). They cost less to repair. M1 has 16 bits at best.
- **An M1 has to have every module of its format right**, because the rest vouches for so little.
- **A symbol that would also read at a higher level is refused if it says something else there.** The check codewords of a lower level are some of those of the higher one. So a sound M4-Q whose format was damaged into that of an M4-L passes as one, and its last check codewords come out as text. In M3 the half codeword is in another place at each level, which hides this in all but one symbol in 256. Before that was seen, 41 of 20,000 full M3-M symbols read as something else once their format was swapped, and after it none.
- **If the reading at the higher level breaks off, it does not count.** That is what tells an M2-M from an M2-L that passes for one. M2-M has only one check codeword more, so one in 256 sound M2-L symbols satisfies it by chance. What really is an M2-M always says something as one. An M2-L that says something else as an M2-M has to be longer than an M2-M has room for, and then it nearly always breaks off there in the middle of a segment.

Rates of wrong text, with M1 asked for. Each row was made up from random numbers, spread evenly over the eight kinds:

| What was done to the modules                                | Symbols   | M1 read wrongly | M2 to M4 read wrongly |
| ----------------------------------------------------------- | --------- | --------------- | --------------------- |
| Data at random, format sound                                | 4,000,000 | 2 (4 a million) | 0                     |
| The same, with up to 8% of the modules marked by the caller | 2,000,000 | 1 (4 a million) | 0                     |
| Data and format at random, finder sound                     | 4,000,000 | 0               | 0                     |
| Sound symbols, 3 to 30% of the modules turned over          | 2,400,000 | 2 (7 a million) | 0                     |
| Sound symbols, a rectangle covered or at random             | 2,400,000 | 0               | 0                     |
| Sound symbols, format replaced by another of the size       | 800,000   | 0               | 0, and 77 at first    |
| The same, with one more module of the format turned over    | 800,000   | 0               | 0                     |
| The same, with one to three                                 | 800,000   | 0               | 0                     |

A row with half a million symbols to a kind and none wrong says that the rate is below about six in a million, and not that it is zero. All of the rows were run again after the review, and only the one with the swapped format came out differently.

These are `decodeMicroQr`, which repairs on errors alone or leaves out what the caller marks. The reader of pictures also guesses at [what lies over a symbol](qr-decoder.md#what-lies-over-a-symbol). With that, data at random gave a wrong text once in 1,314,000 grids of M4-L, and a square of another symbol's modules over an M4-M once in 1,589,000, where the reader as it was before guesses gave none.

**The swapped formats were measured twice.** The first time 77 of the 800,000 in that row read wrongly, all of them M2-M as M2-L, and this page said that they had to be let through: to refuse whatever passes for an M2-M would refuse one in 256 full M2-L symbols too. A review showed that the two can be told apart, by the rule above. It costs almost nothing:

- Of 120,000 full M2-L symbols with one module of the format wrong, none is refused. Before, 456 were.
- Of the 261 ways to cut an M2-L into segments of digits and letters, 33 can be refused, one in 256 symbols of each. In those a later segment begins right where an M2-M ends, with zeros. In 29 of them two segments of a kind follow each other. The other four are of up to six letters and digits in three or four segments, and fit in one segment that takes less room. Neither encoder that the tests use cut any of 4,000 such texts that way.
- Every one of the 72 ways to cut an M2-M was tried 600 times with the format of M2-L, a third of them with a module of a codeword wrong and a fifth with one of the format. None read wrongly.

The review also led to a second case, which is mended as well. In a full M3-M whose format says M3-L, a check codeword of 255 in one place was taken for the odd padding above and set to zero, which hid that the rest was a sound M3-M. It takes three codewords marked as unreadable besides, and then 32 of 224 such symbols read wrongly. Now none do.

## Pixels to modules: how it works

1. **Threshold** at up to eight scales and settings, beginning with one of at most 1.5 megapixels. One kind is for faint print and one enlarges the image, for modules under two pixels. This only proposes places to look. Everything after it works on the grey image.
2. **Find finder patterns** with the search the QR decoder uses, those that stand out most first.
3. **Outline one**, by going out from the middle in 64 directions to the middle of its dark ring, and settle a grid on the finder and the light modules round it. The same finder is found at most scales, and is only gone into again if it settles elsewhere.
4. **Look round it.** Two sides have to be paper, and the other two have to have the first module of a timing pattern and a format field. Of whatever the field could mean, in all four ways of lying and mirrored, the three with the least damage are tried. If it does not read, blur is taken out and it is looked at again.
5. **Let the grid out from the finder**, by at most 1.4 times at each step, and settle it on the finder, as much of the timing patterns as it has reached, and the paper beside them. Each step ends by lining the grid up with the edges between dark and light, since nothing is printed near the corner opposite the finder, and what is a little off at the finder is far off there.
6. **Check for paper** on the far sides as well. With a finder in the corner and no paper beyond the far sides it is more likely a piece of something larger.
7. **Sample and decode**, as the modules look and with blur taken out, and in the end [as if something lay over the symbol](qr-decoder.md#what-lies-over-a-symbol). If it does not read, take it for one that is not flat: grids that curve one way, [from a fixed list](qr-decoder.md#symbols-that-are-not-flat), are let out in the same way, and the best twelve read.

An image without any margin is laid on paper and tried once more, if it is about square and at most a megapixel. Encoders write such files. Only finders in its corners are looked at then.

## What each change did

There are only 17 images to develop on, so most of the work was judged on symbols of our own drawing. Nothing was misread in any run.

- **Accepting an encoder's odd padding** brought the last two of the 17 images, both photographs.
- **Settling the grid once more on what the modules seem to be**, and taking out blur before a second try, is what read blurred symbols. The first of the two has gone since, and lining the grid up with the edges of the timing patterns does its work.
- **Laying paper round an image without a margin** reads 79 or 80 of 80 such symbols at 1 to 8 pixels to a module.
- **Going into each finder once** is for speed alone. The same one used to be tried about 47 times, and an ordinary QR code of version 2 took 0.6 to 1 s without a budget before anything gave up on it. It takes about 0.1 s now.
- **Tried and taken out again**, while grids were still bent from one side to the other: letting each step of the grid bow, which read 267 of 490 curved symbols instead of 262 and was not worth 45 more lines; bowing the finder before the format is read, which read no more; and beginning to bend by a whole step, which was worth 5 of the 490 as well.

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

That was before it guessed at [what lies over a symbol](qr-decoder.md#what-lies-over-a-symbol) and was not drawn again. On other drawings, 100 to a kind, that took those that are partly covered from 48 to 56 and those with a grey disc on them from 65 to 67, and those with the edge of a shadow across them from 59 down to 55. The other fourteen kinds read as they did, or one more, and none was misread. Then the way it reads [a symbol that is not flat](qr-decoder.md#symbols-that-are-not-flat) changed. Of those 1,700 drawings 1,559 read before that and 1,562 since, and none was misread.

On cylinders at any angle to the symbol an earlier version read 257 of 490. This one reads all of 40 at half a radian and at 0.65, 36 at 0.8, 26 at 0.95 and 12 at 1.1, where the version before it read 38, 33, 20, 5 and none of the same drawings.

## Held-out sets

Scored when the decoder was finished, and once more after a review, which led to the rule for M2-M above and to the limit of three readings to a finder. With no time budget and M1 looked for. Decoding was not changed after the second.

| Set                           | Images | Symbols | Read at first | Read after the review | Misread, both times | Median | Worst |
| ----------------------------- | ------ | ------- | ------------- | --------------------- | ------------------- | ------ | ----- |
| Dynamsoft, made up            | 341    | 479     | 471           | 471                   | 0                   | 31 ms  | 0.4 s |
| BoofCV, photographs of sheets | 8      | 1,041   | 1,029         | 1,029                 | 0                   | 36 ms  | 0.1 s |

The ones missed were the same both times. Times are of the second, for the first symbol of an image, on up to sixteen threads at low priority.

**Of the eight missed in the first,** five have a patch over the format field or the corner of the finder beside it, two have one over their data, and one is faint and shiny.

**All twelve missed in the second** are cut off by the edge of the picture or end within two pixels of it. So nothing in full view was missed. The sheets are easy, though: four of the photographs hold nearly all of the symbols, and those are the same symbol over and over.

**The labels of the second say where a symbol is and not what it says.** To see misreads, everything read was listed: all 1,015 on the four large photographs are `COPIES`, and the 15 on the others are seven texts, `1`, `2`, `3`, `LOTS`, `LOTS OF`, `LOTS OF STUFF 2` and `LOTS OF STUFF HERE`, of which every one was read from at least two photographs. On one of them the first letters of each text are printed under its symbol, and agree. The bench now holds what it reads against those texts, so that a misread shows as one. Among the 1,015 is a whole symbol at the edge of a sheet that the label leaves out and that says what its neighbours do. The bench names it, and counts it as neither read nor wrong.

With the default budget and on one thread, the first gave 470, and none misread. That was before the review and was not run again. The 17 images that were worked on all read, before and after, the slowest in 65 ms on one thread before.

## False reads

None, without a budget and with M1 looked for, in either of these:

- 1,500 images without a Micro QR symbol, the first of all our sets in the order of the MD5 of their path. Half took under 0.12 s and the worst 2.5 s.
- All 1,504 images of five sets of QR codes, which have the same finder and so are the likeliest to be taken for one. Half took under 0.34 s and the worst 4.5 s.

After the review a sample of 300 images was run again, and none read either.

An earlier version of the decoder also read nothing in 9,800 drawings of QR codes of versions 1 to 4.

## Time

The deadline is looked at between steps, and in every loop whose length depends on what is in the image. What is left is a step that is not interrupted, and the longest are thresholding a large image and making it smaller.

Patterns made up to be slow, the worst of four runs on one thread with a budget, and one run without. All times in this section are of a version before guesses and curved grids, but for those named at the end:

| Pattern                                | 1280x720, 120 ms | 2000x1500, 120 ms | 4000x3000, 120 ms | 1280x720, no budget |
| -------------------------------------- | ---------------- | ----------------- | ----------------- | ------------------- |
| Noise                                  | 121 ms           | 125 ms            | 125 ms            | 0.7 s               |
| Noise of 3 px                          | 120 ms           | 120 ms            | 120 ms            | 0.4 s               |
| Stripes of 2 px                        | 104 ms           | 83 ms             | 128 ms            | 0.1 s               |
| Checks of 2 px                         | 101 ms           | 75 ms             | 123 ms            | 0.1 s               |
| Checks of 8 px                         | 91 ms            | 60 ms             | 120 ms            | 0.1 s               |
| Round rings                            | 120 ms           | 135 ms            | 130 ms            | 0.3 s               |
| Finders side by side                   | 121 ms           | 128 ms            | 121 ms            | 0.7 s               |
| Finders with noise between them        | 122 ms           | 122 ms            | 127 ms            | 2.3 s               |
| Symbols with spoilt data, modules 3 px | 125 ms           | 121 ms            | 120 ms            | 4.3 s               |
| The same, modules 6 px                 | 121 ms           | 121 ms            | 122 ms            | 7.8 s               |
| Blank                                  | 88 ms            | 51 ms             | 124 ms            | 0.1 s               |
| A slope from dark to light             | 81 ms            | 50 ms             | 132 ms            | 0.1 s               |

An earlier run of the same, before the review, had one of 182 ms: the stripes at 4000 by 3000.

**A longer budget is overrun by more on a large image,** because it runs out in steps that 120 ms does not get to. Of all budgets from 20 to 900 ms the worst on noise of twelve megapixels was 110 ms over, at 731 ms, and at 48 megapixels a blank image was 222 ms over, at 202 ms. Those steps are single passes over the whole image: making it smaller, thresholding it and turning it over. None begins after the time is up, for which there is a test.

**Without a budget nothing keeps it short.** What takes the time is laying a grid, about 25 ms for each that does not read. How many are laid depends on what the image holds:

- No more than 48 finders are gone into for each view and each polarity. It is also why a symbol among more than 48 other finder patterns may not be found.
- For each finder at most three readings of what is round it, and up to three more once blur is taken out.

A sheet of spoilt symbols takes 8 s, whether it has 0.9 or 3 megapixels, because most of the finders gone into in one view are the same as in the last, and those are not gone into again. That is not the worst. Finders with modules round them that read as two formats from each side used to have eight grids laid each. These are such sheets, in one run each:

| Sheet                                                | All readings | Three at most |
| ---------------------------------------------------- | ------------ | ------------- |
| 800x800                                              | 10 s         | 4 s           |
| 800x800, with noise                                  | 14 s         | 6 to 7 s      |
| 1280x720, with noise                                 | 18 s         | 7 to 8 s      |
| 2000x1500, with noise, half of it light on dark      | 50 s         | 19 to 23 s    |
| 2100x1500, the same with three sizes of module in it | 23 s         | 9 to 13 s     |

The version with curved grids was timed on one spoilt M4 alone. With no budget it took 179 ms where the version before took 112 in the same run, and with 120 ms it went over by up to 5 ms at twelve megapixels, for 19 before.

Larger images, or ones made with more care, may take longer. So for still images set a budget of a second or two and not 0, unless you know what they hold.

**The limit of three costs next to nothing.** Of 3,519 symbols of our own drawing that were read, most of them blurred, partly covered, under a shadow or tiny, the right reading was the first in all but 11, and the third in one. With it and without it the same number was read, of every kind, in 3,000 other drawings, the 17 images worked on and the held-out sets.
