# Aztec

Built, in `src/aztec`, and exported as `@saeris/handoku/aztec`. The first half of this page is about turning modules into text, the second about finding a symbol in an image and what came of it.

Nothing here has been checked against ISO/IEC 24778, which is sold and which we have not read. What was relied on is the source of the two encoders the tests use, published descriptions of the format, and the test images of ZXing and zxing-cpp with the text they come with.

## Modules to text: what was built

- **Compact symbols of 1 to 4 layers and full-range ones of 1 to 32**, with the reference grid. A layout is worked out from its kind and its layers, so there is no table of sizes.
- **The mode message**, repaired in GF(16). It says how many layers there are and how many codewords are data, so nothing about the data is guessed.
- **Codewords of 6, 8, 10 and 12 bits**, each in its own field, with the stuffing taken out that keeps a codeword from being all dark or all light.
- **All five character sets, with every latch and shift, and bytes** in short and long runs. FNC1 and ECI are read, and Structured Append is reported and not reassembled. Text without an ECI has its character set guessed as for QR.
- **Runes**, off by default. A symbol that programs a reader returns `null`, because it holds settings and not text.

No block is accepted with less than 18 bits to vouch for it. That costs the last three check codewords of a small symbol and the last two of a large one. A block is also refused if it has more check codewords than its mode message says, because then the message was misread and the rest of them would come out as text.

Grouping the bytes of a message by character set takes about forty lines that `src/datamatrix/codewords.ts` has too. They differ in what a segment holds, and sharing them was left for later so as not to change the Data Matrix decoder.

## Modules to text: what was measured

Where the two encoders disagree, bwip-js is right:

| Subject                 | etiket 0.12.0                                              | bwip-js 4.11.4                                         | The decoder follows                                      |
| ----------------------- | ---------------------------------------------------------- | ------------------------------------------------------ | -------------------------------------------------------- |
| The character NUL       | code 0 of the Mixed set, which is the shift to Punctuation | a byte                                                 | bwip-js; etiket's text comes out different or not at all |
| Bytes after digits      | the first of the two codes needed, without the second      | goes to another set first                              | bwip-js; the same                                        |
| Bytes after punctuation | a code that is not defined there                           | goes to another set first                              | bwip-js; the same                                        |
| Characters above ASCII  | UTF-8, declared by an ECI                                  | UTF-8, undeclared, or bytes when told the text is that | either; what is undeclared is guessed                    |

The first three are in what etiket writes and not in how it is read. In the first two, nothing in the symbol shows that the text is not what was meant.

Every layer count from both encoders reads, and 3,000 random strings from bwip-js came back as they were.

Random modules, to see how often something reads that says nothing. "Ring kept" means the mode message was left sound and only the data was random, as when a real symbol is sampled badly:

| Symbol                        | Matrices  | Read as something |
| ----------------------------- | --------- | ----------------- |
| 15x15, the smallest with text | 1,500,000 | 0                 |
| 19x19                         | 920,000   | 0                 |
| 15x15, ring kept              | 306,000   | 0                 |
| 19x19 full-range, ring kept   | 210,000   | 0                 |
| 19x19 compact, ring kept      | 114,000   | 0                 |
| 11x11, a rune                 | 2,462,000 | 2                 |

At 18 bits, one random block in 262,144 is to be expected at the most, so the rows with the ring kept agree with that and are too short to say more. A rune has only its orientation marks and 20 check bits, which is why it has to be asked for, may have no damage, and has to stand alone.

## Pixels to modules: how it works

1. **Threshold** at up to nine scales and settings, from one of at most 1.5 megapixels. One kind compares a pixel with its near surroundings, for blur, and one enlarges the image, for modules under two pixels. This only proposes places to look. Everything after it works on the grey image.
2. **Find bullseyes**: seven runs of like length along a row, the same down the column and across, and on both diagonals.
3. **Outline one**, by going out from the middle in 64 directions to the point halfway between two edges of a ring. Blur moves the two edges opposite ways, so halfway stays where it is.
4. **Settle a grid on the bullseye**, by moving sides and corners for as long as the rings stand out more. What does not look like a bullseye by then is dropped.
5. **Read the ring** round it, for either kind and all eight ways of lying. If it does not read, take out blur, and then bend the grid.
6. **Let the grid out from the middle**, half as far again each time, and settle it at each step on the reference grid, the ring, and on modules being of one colour throughout. A symbol on a cylinder is followed by two more values, how much it turns and which way its depth shows.
7. **Sample and decode**, with modules of unclear colour passed on as doubtful. If it does not read, take out blur, and then bend the grid by its boundaries, up to four times.

## What each change did

A run is the 84 symbols with text in the development sets, with no time budget and runes looked for. Nothing was misread in any.

| Change                                                                                   | Read |
| ---------------------------------------------------------------------------------------- | ---- |
| First complete version                                                                   | 80   |
| The outline goes halfway between the edges of a ring                                     | 81   |
| The same bullseye is tried once, poor ones are dropped, and a threshold for blur         | 81   |
| The grid follows a cylinder, the ring can be bent to, and modules of one pixel are found | 83   |
| A rune may touch the edge of the image                                                   | 84   |
| Corners move diagonally as well, for accuracy: some had been five modules out            | 84   |

After the last one the work on reading stopped, and the held-out sets were scored.

## Held-out sets

| Set                                     | Images | Symbols | Read  | Misread | Median | Worst |
| --------------------------------------- | ------ | ------- | ----- | ------- | ------ | ----- |
| Dynamsoft, made up                      | 340    | 469     | 459   | 0       | 40 ms  | 0.3 s |
| CoBRA, photographs                      | 201    | 201     | 93    | 0       | 304 ms | 1.6 s |
| CoBRA, drawings of symbols on cylinders | 7,176  | 7,176   | 3,135 | 0       | 103 ms | 3.5 s |

Times are with no budget, on sixteen threads at low priority. With the default budget and on one thread, the first two gave 459 and 90. A sample of 1,000 of the third gave 419, which is 42% against 44% for the whole set without a limit.

**Six photographs gave a symbol that their label does not name.** The sheets that were photographed carry `CoBRA` once, three, six and nine times over, and many photographs show two whole symbols where the label names one. The bench counts a read of another symbol from the sheets as neither read nor misread, paints it over and decodes again for the labelled one, which in these six then did not read. The labelled symbol is in the picture too, so these are misses of it and not faults in the labels. With the default budget it is five photographs.

The drawings by kind, and by how far the cylinder was turned:

| Kind                                | 0 degrees  | 15 degrees | 30 degrees |
| ----------------------------------- | ---------- | ---------- | ---------- |
| Full-range                          | 267 of 914 | 388 of 902 | 465 of 872 |
| Compact                             | 272 of 754 | 413 of 752 | 506 of 738 |
| Compact, cropped at the last module | 174 of 754 | 288 of 752 | 362 of 738 |

**What goes wrong is the grid, and not the finding.** Of 40 misses taken at even steps through the list, the bullseye was found in all, the ring was read in 37, and in 36 the data was sampled and failed error correction. The fit does have a cylinder in it, but it was tried on gentler ones of our own drawing, bent along their rows and with no perspective, and these are bent more, at an angle and with perspective. Why the ones that are not turned do worst was not looked into. That is where to go next, and it needs a new set to be measured on, because this one has now been seen.

On 540 images of our own drawing, sixty to a kind, it read 512 and misread none: all 60 plain, noisy and faint, 59 at a slant, 58 on a curve and 58 partly covered, 56 with modules of 1.3 to 2.3 px, 51 on a tighter curve, and 50 with a blur whose spread is 0.3 to 0.65 of a module.

## False reads

1,000 images without an Aztec symbol, the first in the order of the MD5 of their path, gave no reading at all, with and without the budget and with runes looked for. Without it half took under 0.12 s and the worst 11 s.

## Time

The deadline is looked at in every loop whose length depends on what is in the image. What is not interrupted is making one copy of the image or thresholding it once, and at twelve megapixels the latter takes about 70 ms.

Patterns made up to be slow, seven runs of each on one thread:

| Pattern                                        | Budget 120 ms, median and worst | No budget |
| ---------------------------------------------- | ------------------------------- | --------- |
| Lines of 1 px, 2000x2000                       | 120, 124 ms                     | 0.1 s     |
| Lines of 3 px, 2000x2000                       | 125, 135 ms                     | 0.4 s     |
| Checks of 3 px, 2000x2000                      | 142, 146 ms                     | 8.9 s     |
| One set of square rings, 2000x2000             | 120, 120 ms                     | 0.3 s     |
| One set of round rings, 2000x2000              | 120, 120 ms                     | 2.8 s     |
| Bullseyes of 2 px modules, 2000x2000           | 121, 121 ms                     | 38 s      |
| Bullseyes of 4 px modules, 2000x2000           | 120, 120 ms                     | 4.6 s     |
| Compact symbols with spoilt data, 2000x2000    | 120, 120 ms                     | over 60 s |
| Full-range symbols with spoilt data, 2000x2000 | 148, 151 ms                     | over 60 s |
| Noise, 2000x2000                               | 120, 123 ms                     | 1.9 s     |
| Blank, 4000x3000                               | 120, 120 ms                     | 0.2 s     |
| Bullseyes of 4 px modules, 4000x3000           | 120, 120 ms                     | 14 s      |
| Bullseyes of 16 px modules, 4000x3000          | 120, 120 ms                     | 1.1 s     |

Where the deadline falls matters more than the pattern. On photographs of twelve megapixels it came in the middle of that threshold for some, and those took up to 217 ms: 1 in 100 of 201 timings over 200 ms, and the median 120 ms.
