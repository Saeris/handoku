# Data Matrix

Built, in `src/datamatrix`, and exported as `@saeris/handoku/datamatrix`. The first half of this page is about turning modules into text, which encoders can prove with no pixels involved. The second is about finding a symbol in an image.

## Modules to text: what was built

- **Reed-Solomon in any field** (`src/qr/galois.ts`, `polynomial.ts`, `reed-solomon.ts`). A field is a value holding its size, its first root and its operations. Data Matrix's is the size of QR's with another polynomial, and its roots start one power later. The fields Aztec needs are tested as well. The repair uses only those operations and never XOR, so PDF417's prime field needs an implementation of `Field` and nothing else: a throwaway GF(929) repaired 500 of 500 blocks at the limit of the code. The files stayed in `src/qr` because moving them would have touched more than changing them did.
- **Every ECC 200 size**, 24 squares and 6 rectangles, and the 18 rectangles of DMRE (ISO/IEC 21471), which are table rows and nothing more.
- **All six modes**, GS1 and AIM marks, macros 05 and 06, ECI, and Structured Append, which is reported and not reassembled. Bytes without an ECI are read as UTF-8 if they are valid and some are above ASCII, and as Latin-1 otherwise. Shift JIS, which is guessed for QR, is not considered: it made half-width katakana of `ÀÁÂÃÄ` written in Latin-1. A reader programming symbol returns `null`, because it holds settings for a scanner and not text.

## Modules to text: what was measured

Two encoders, which disagree with each other:

| Subject                                                          | etiket 0.12.0                           | bwip-js 4.11.4                         | The decoder follows                                              |
| ---------------------------------------------------------------- | --------------------------------------- | -------------------------------------- | ---------------------------------------------------------------- |
| Data codewords over more than one block (52x52 and up)           | a run of consecutive ones to each block | dealt out in turn                      | bwip-js, as zxing-cpp does; etiket's symbols return `null`       |
| EDIFACT that unlatches in the first or second value of a triplet | fills the triplet with zero codewords   | ends at the codeword the unlatch is in | bwip-js; 0 is not a codeword, and etiket's symbols return `null` |
| 26x40 and 26x48                                                  | one or two modules missing              | complete                               | bwip-js; etiket's read as damaged                                |
| Characters above ASCII, no ECI                                   | ISO-8859-1                              | UTF-8                                  | either, by guessing                                              |

etiket also writes ISO-8859-1 bytes under a declared UTF-8 ECI when asked for ECI 26 with text such as `café`, which is reported with `textComplete: false`. bwip-js sometimes writes an empty Base 256 segment on its way from Text mode through digits to bytes above ASCII. Its length of 0 means "to the end of the symbol", so the text that comes out is wrong, and nothing in the symbol shows it: 7 of 9,088 random byte strings, all with such bytes.

Random modules, with nothing marked unreliable:

| Size  | Matrices   | Pass error correction | Decode to text |
| ----- | ---------- | --------------------- | -------------- |
| 10x10 | 50,000,000 | 78                    | 58             |
| 12x12 | 10,000,000 | 0                     | 0              |
| 14x14 | 5,000,000  | 0                     | 0              |
| 16x16 | 5,000,000  | 0                     | 0              |
| 8x18  | 10,000,000 | 0                     | 0              |
| 8x32  | 5,000,000  | 0                     | 0              |
| 12x26 | 1,000,000  | 0                     | 0              |

Real symbols damaged past what they can repair, which is what a bad sample looks like, had up to 3 × checks − 1 modules flipped, with and without the damage marked and with sound modules marked too. A 10x10 gave the wrong text 9 times in 8,000,000. The other five small sizes never did in 14,000,000 between them.

All of that is error correction alone, which is what `decodeDataMatrix` does. The reader of pictures also guesses at [what lies over a symbol](qr-decoder.md#what-lies-over-a-symbol), and that can go wrong where error correction alone would have refused. Modules at random gave a wrong text once in 1,312,000 grids of 8x18 and never in 868,000 of 14x14, and the reader as it was before guesses gave none in either. A square of another symbol's modules over a 14x14 gave none in 1,714,000. Texts of the other symbol came out 19 times there, for 17 before.

## What the detector had to know

- **Orientation.** `decodeDataMatrix` wants the solid edges of the finder on the left and at the bottom, `width` columns by `height` rows, no quiet zone. It does not look at the finder or the timing edges, so checking those is the detector's to do, and is evidence the decoder does not have.
- **Mirrored symbols are the detector's to retry**, by flipping over the diagonal from bottom left to top right. The flip leaves the finder where it is, so a square one shows no sign of being mirrored until it fails to decode. A rectangle comes out standing on end, and is not a known size.
- **Each grid tried is another chance of a false read**, about one in 860,000 for a 10x10. Any count of grids tried on a photograph multiplies that.
- **Modules that could not be read go in the second argument.** Each block is tried without them first. The image reader does not use it. With them, a repair has to leave 18 bits of certainty, as for QR, so erasures alone can use all but three of a block's check codewords. All of them would make every grid a valid symbol.
- **144x144 is tried with two interleavings**, because encoders disagree on which block the check codewords start from. bwip-js's comes first. The second was tested only on symbols rearranged from bwip-js's.
- **The size has to be exact.** Nothing in a symbol says what size it is, so a count that is out by one region is a different size or none.

## Pixels to modules: how it works

1. **Threshold** at up to nine scales and settings, from one of at most 1.5 megapixels. This only proposes places to look. Everything after it works on the grey image.
2. **Trace each dark connected shape and take its convex hull.** The two solid edges are long straight edges of the hull that meet and are dark along the inside. The outline itself is searched as well, for a symbol joined to something else.
3. **Follow the two alternating edges**, by sweeping a ray from the end of each solid one and keeping the direction in which the alternation goes on longest. The number of changes is the size, and the two edges place the far corner. One of them has to be followed to its end.
4. **Fit a grid** for up to four likely sizes, moving corners and whole sides for as long as neighbours that must be one dark and one light differ more. Roughly first, and finely only for sizes that could still win.
5. **Sample, judge each module against its neighbourhood, and check the finder.** No more than 12% of its modules may have the wrong colour: 4 of 36 in a 10x10, 7 of 60 in a 16x16. Only then is it decoded, as the modules look and with blur taken out, and in the end [as if something lay over it](qr-decoder.md#what-lies-over-a-symbol).
6. **If it does not read, take it for one that is not flat**, once everything else in this view of the image has been read flat. Grids that curve one way are laid by the corners, the counted boundaries and the finder, [from a fixed list](qr-decoder.md#symbols-that-are-not-flat), and the best four read. No more than 5% of the finder may have the wrong colour through one of those, because the best of many grids makes a wrong finder look right: with 12%, a 10x10 to 14x14 with a solid line where an alternating edge belongs was read.
7. **A square gets one more try, mirrored.** A mirrored rectangle shows itself by lying the wrong way.

Shapes and hulls were chosen because a published comparison found that connected shapes did best on laser-marked metal, and because they did well from the start: 242 of the 266 development symbols on the first complete run, and 102 of Karrach's 111 on the second. No other way of finding the solid edges was built, so there is no figure of ours to compare it with.

## What each change did

A run is all 266 symbols of the development sets, with no time budget.

| Change                                                                                         | Read | Misread | Median, worst  |
| ---------------------------------------------------------------------------------------------- | ---- | ------- | -------------- |
| First complete version                                                                         | 242  | 0       | not comparable |
| Slanted rays cost more, and edges are followed again with the measured module                  | 246  | 0       | not comparable |
| Outlines as well as hulls, whole sides moved together, and the grid bent                       | 255  | 0       | 237 ms, 14.3 s |
| Rough fit first, on fewer points                                                               | 255  | 0       | 84 ms, 5.0 s   |
| An edge has to be followed to its end; hopeless grids dropped sooner; large images start small | 254  | 0       | 41 ms, 1.1 s   |

Since then the grid is no longer bent module by module. In the 214 symbols of the first two sets it read 205 before that and 206 since, with no limit, and 188 and 194 within 120 ms, on four threads that had decoded a few images before. All 266 were scored again too: 255 read and none was misread, where 254 did before.

**Within 120 ms the bench finds less than before, because its threads start cold.** It shares the 266 out over 16 threads, so each decodes some thirteen images, all of them while the engine is still compiling, and there is more code to compile than there was. Twelve runs read 177 at the mean where the version before read 189, and 182 if the corners are not [looked for](qr-decoder.md#symbols-that-are-not-flat). Once a thread is warm it is the other way round. With every thread having decoded its images twice beforehand it read 228 for 221 in six runs, and with four threads and so four times as many images to each 235 for 230. So on a device that decodes one image and stops, a Data Matrix may run out of time more often than before, and in a camera loop less often.

**What it reads less of** is a symbol that curves and was also printed longer one way. See [the drawings](qr-decoder.md#symbols-that-are-not-flat).

The first two runs listed three misreads, all the same label with its line breaks spelt as spaces, and the bench now takes those for the same. Times were taken on a machine doing other work, and only show the direction.

Dimming glints before judging modules was tried in the last step and taken out again: it read one more symbol when that was cropped out, and none in whole images.

Of the 266, two cannot be read by design: a label nobody knows, and a symbol that programs a reader. The rest of the misses are five symbols under glare on metal, two on curved bottles, one with every module out of line, one with no margin at the edge of the image, and one faint with a leg that touches its surroundings.

## What the finder check is worth

2,000 images without a labelled Data Matrix, out of 15,698: the first 2,000 in the order of the MD5 of their path. Three real symbols turned up on packaging and nothing else read. For the second thousand, every grid the check turned away was decoded all the same, as it was and mirrored:

| Share of the finder that is wrong | Grids   | Read as something |
| --------------------------------- | ------- | ----------------- |
| under 5%                          | 1,931   | the real symbol   |
| 5 to 10%                          | 6,828   | 0                 |
| 10 to 15%, let through up to 12%  | 17,451  | 0                 |
| 15% and more                      | 206,685 | 0                 |

So nothing was read falsely with the check or without it, and what it is worth has to be worked out. It lets through fewer than one grid in ten. A random 10x10 passes error correction one time in 860,000, and about 10,000 of the 10x10 grids in those thousand images got that far, so a false read is to be expected about once in 60,000 to 90,000 images like them, and without the check about once in 3,000 to 7,000. The lower figures count the mirrored tries. Grids on photographs are not random, so take both for an order of magnitude. Of 205 symbols that read, 202 had under 10% of the finder wrong at the first look, so a stricter limit was possible and would have cost little.

That is why 10x10 is on by default. `sizes` leaves it out.

A 144x144 that cannot be read takes 1.1 s with no budget, for 0.9 before the grid was laid in one piece, and a 52x52 0.3 s for 0.4. With 120 ms neither went over by more than 5 ms.

An image without a symbol is the slow case. With no budget, those thousand took 0.8 s each at the median and 37 s at the worst, on sixteen threads at low priority. Nearly all of that goes on fitting grids to shapes that are not symbols, which is where to look first if it has to be faster.
