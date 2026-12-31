# Aztec

Built, in `src/aztec`, and exported as `@saeris/handoku/aztec`. The first half of this page is about turning modules into text, the second about finding a symbol in an image and what came of it.

Nothing here has been checked against ISO/IEC 24778, which is sold and which we have not read. What was relied on is the source of the two encoders the tests use, published descriptions of the format, and the test images of ZXing and zxing-cpp with the text they come with.

## Modules to text: what was built

- **Compact symbols of 1 to 4 layers and full-range ones of 1 to 32**, with the reference grid. A layout is worked out from its kind and its layers, so there is no table of sizes.
- **The mode message**, repaired in GF(16). It says how many layers there are and how many codewords are data, so nothing about the data is guessed.
- **Codewords of 6, 8, 10 and 12 bits**, each in its own field, with the stuffing taken out that keeps a codeword from being all dark or all light.
- **All five character sets, with every latch and shift, and bytes** in short and long runs. FNC1 and ECI are read, and Structured Append is reported and not reassembled. Bytes without an ECI are read as UTF-8 if they are valid and some are above ASCII, and as Latin-1 otherwise. Shift JIS, which is guessed for QR, is not considered: it made half-width katakana of `ÀÁÂÃÄ`, which etiket writes in Latin-1.
- **Runes**, off by default for images and for modules alike. A symbol that programs a reader returns `null`, because it holds settings and not text.

No block is accepted with less than 18 bits to vouch for it. That costs the last three check codewords of a small symbol and the last two of a large one. A block is also refused if it has more check codewords than its mode message says, because then the message was misread and the rest of them would come out as text. How many more it takes depends on whether the message had to be repaired, for the reasons [below](#mode-messages-that-are-repaired-into-another). And it is refused if a codeword of its data is all dark or all light, which the stuffing rules out.

Grouping the bytes of a message by character set takes about forty lines that `src/datamatrix/codewords.ts` has too. They differ in what a segment holds, and sharing them was left for later so as not to change the Data Matrix decoder.

## Modules to text: what was measured

Where the two encoders disagree, bwip-js is right:

| Subject                 | etiket 0.12.0                                                            | bwip-js 4.11.4                                         | The decoder follows                                      |
| ----------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------ | -------------------------------------------------------- |
| The character NUL       | code 0 of the Mixed set, which is the shift to Punctuation               | a byte                                                 | bwip-js; etiket's text comes out different or not at all |
| Bytes after digits      | the first of the two codes needed, without the second                    | goes to another set first                              | bwip-js; the same                                        |
| Bytes after punctuation | a code that is not defined there                                         | goes to another set first                              | bwip-js; the same                                        |
| Characters above ASCII  | Latin-1, undeclared, or if any is above U+00FF UTF-8, declared by an ECI | UTF-8, undeclared, or bytes when told the text is that | either; what is undeclared is guessed                    |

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

### Mode messages that are repaired into another

The mode message has five or six check words and no way to show that a repair went wrong. Damage past what it can repair is now and then "repaired" into another message that fits the size of the symbol. If that claims too much data, the data is sound and the first check codewords come out as a letter or two after it. A review found this in the first version, which took enough further roots to add up to 18 bits before it refused: a claim of one or two words too many leaves only one or two.

After a message that was repaired, one further root is now enough to refuse. Of symbols with random text whose mode message was replaced by one of these claims and then damaged by a module, so that it has to be repaired:

| Claim                     | Symbols | Wrong text before | Wrong text now | Not read, and was before |
| ------------------------- | ------- | ----------------- | -------------- | ------------------------ |
| One word too many         | 13,300  | 2,804             | 0              |                          |
| Two words too many        | 13,300  | 2,316             | 0              |                          |
| One word too few          | 13,300  | 36                | 36             |                          |
| Two words too few         | 13,300  | 0                 | 0              |                          |
| Right, codewords of 6 bit | 7,500   | 0                 | 0              | 100, or 1 in 75          |
| Right, codewords of 8 bit | 5,000   | 0                 | 0              | 19, or 1 in 263          |
| Right, longer codewords   | 800     | 0                 | 0              | 3                        |

- **What it costs** is the last three rows: the root after the last one is zero by chance in 1 of 64 symbols with codewords of 6 bits. Only symbols whose mode message was damaged pay it.
- **A claim of one word too few is still possible.** The same chance makes the last word of the data pass for a check word, and then the text comes out short. Nothing in the symbol shows that. It takes a wrong repair to just that claim and then 1 in 64, or less with longer codewords, and a cut that falls where the text can end.
- **A message that needed no repair can be wrong as well**, if six of its seven words or seven of its ten were damaged into another valid message. Then only claims of three words too many or more are caught, or two with codewords of 10 or 12 bits. Refusing on one root there would lose 1 in 64 of all small symbols to guard against that.

**Two labels in one grid lead to the same thing.** With one symbol stuck over part of another of the same size, the ring can be of the one, clear and valid, and the data can be repaired to what the other says. If the other has a word less of data, its first check word comes out as a letter after its text. Of 118,400 mixtures of symbols of 5 layers, 1,165 read so before there were guesses at what lies over a symbol, and 1,666 with them, because guesses repair more of the mixtures. A symbol that is repaired by a guess is now refused on one further root, like one whose message was repaired, and it is 1,149, the same as without guesses. That costs 1 in 64 of what is read by a guess with codewords of 6 bits, and 1 in 256 or less with longer ones. The rest are repaired without a guess and have a sound message, and to refuse those as well would cost as much of all symbols.

Guesses at what lies over a symbol gave no wrong text in 121,000 compact symbols of 2 layers with data at random, nor in 303,000 with a square of another symbol's modules over them. That is too few to show a rate below about ten in a million.

Turning over each module of the mode message of sound 15x15 and 19x19 compact symbols at random, at rates of 5 to 30 in 100, gave 27 wrong texts in 1.88 million before and 1 in 1.85 million after, which is the short one.

## Pixels to modules: how it works

1. **Threshold** at up to nine scales and settings, from one of at most 1.5 megapixels. One kind compares a pixel with its near surroundings, for blur, and one enlarges the image, for modules under two pixels. This only proposes places to look. Everything after it works on the grey image.
2. **Find bullseyes**: seven runs of like length along a row, the same down the column and across, and on both diagonals.
3. **Outline one**, by going out from the middle in 64 directions to the point halfway between two edges of a ring. Blur moves the two edges opposite ways, so halfway stays where it is.
4. **Settle a grid on the bullseye**, by moving sides and corners for as long as the rings stand out more. What does not look like a bullseye by then is dropped. Then the grid of the middle 15 modules is settled on the orientation marks and the lines beside the bullseye as well, for the few ways of lying that show best.
5. **Read the ring** round it, for either kind and all eight ways of lying. If it does not read, take out blur.
6. **Let the grid out from the middle**, half as far again each time, and settle it at each step on the bullseye, the marks round it and as much of the reference grid as it has reached. A compact symbol has nothing of that outside its ring, so its grid is laid by the ring alone.
7. **Sample and decode**, as the modules look and with blur taken out, and in the end [as if something lay over the symbol](qr-decoder.md#what-lies-over-a-symbol). If it does not read, take it for one that is not flat: grids that curve one way, [from a fixed list](qr-decoder.md#symbols-that-are-not-flat), are let out in the same way, and the best eight read.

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

They were scored twice: when the decoder was finished, and again after a review of it led to fixes, which are the rule for [mode messages that are repaired](#mode-messages-that-are-repaired-into-another), the limits on [time](#time), the character set of bytes, and runes. None of the fixes was made for these sets or tried on them, and decoding was not changed after the second scoring.

| Set                                     | Images | Symbols | Read at first | Read after the fixes | Misread, both times | Median, after | Worst, after |
| --------------------------------------- | ------ | ------- | ------------- | -------------------- | ------------------- | ------------- | ------------ |
| Dynamsoft, made up                      | 340    | 469     | 459           | 459                  | 0                   | 41 ms         | 0.4 s        |
| CoBRA, photographs                      | 201    | 201     | 93            | 93                   | 0                   | 302 ms        | 1.5 s        |
| CoBRA, drawings of symbols on cylinders | 7,176  | 7,176   | 3,135         | 3,128                | 0                   | 109 ms        | 3.2 s        |

Which of the drawings were lost was not looked into. A few were to be expected, because a symbol whose mode message had to be repaired is now refused by chance now and then.

Times are with no budget, on sixteen threads at low priority. The rest of this section is from the first scoring and was not measured again. With the default budget and on one thread, the first two gave 459 and 90. A sample of 1,000 of the third gave 419, which is 42% against 44% for the whole set without a limit.

**Six photographs gave a symbol that their label does not name.** The sheets that were photographed carry `CoBRA` once, three, six and nine times over, and many photographs show two whole symbols where the label names one. The bench counts a read of another symbol from the sheets as neither read nor misread, paints it over and decodes again for the labelled one, which in these six then did not read. The labelled symbol is in the picture too, so these are misses of it and not faults in the labels. With the default budget it is five photographs.

The drawings by kind, and by how far the cylinder was turned:

| Kind                                | 0 degrees  | 15 degrees | 30 degrees |
| ----------------------------------- | ---------- | ---------- | ---------- |
| Full-range                          | 267 of 914 | 388 of 902 | 465 of 872 |
| Compact                             | 272 of 754 | 413 of 752 | 506 of 738 |
| Compact, cropped at the last module | 174 of 754 | 288 of 752 | 362 of 738 |

**What goes wrong is the grid, and not the finding.** Of 40 misses taken at even steps through the list, the bullseye was found in all, the ring was read in 37, and in 36 the data was sampled and failed error correction. The fit does have a cylinder in it, but it was tried on gentler ones of our own drawing, bent along their rows and with no perspective, and these are bent more, at an angle and with perspective. Why the ones that are not turned do worst was not looked into. That is where to go next, and it needs a new set to be measured on, because this one has now been seen. Since then grids that curve any one way, seen in perspective, are tried [from a list](qr-decoder.md#symbols-that-are-not-flat). The set was not scored again with that.

On 540 images of our own drawing, sixty to a kind, an earlier version read 512 and misread none: all 60 plain, noisy and faint, 59 at a slant, 58 on a curve and 58 partly covered, 56 with modules of 1.3 to 2.3 px, 51 on a tighter curve, and 50 with a blur whose spread is 0.3 to 0.65 of a module.

## False reads

1,000 images without an Aztec symbol, the first in the order of the MD5 of their path, gave no reading at all, with and without the budget and with runes looked for. Without it half took under 0.12 s and the worst 11 s. That was before the fixes that followed the review. After them the first 300 of the same images gave none either, without a budget and with runes looked for.

## Time

The deadline is looked at in every loop whose length depends on what is in the image, and within the error correction, which for the largest symbols takes up to 50 ms a try. What is not interrupted, longest first: thresholding the image once, 61 to 104 ms at twelve megapixels; taking blur out of a large symbol, 20 to 40 ms; and making one copy of the image or its negative, about 17 ms at twelve megapixels.

A symbol that could not have a quarter of itself in the image is turned down as soon as its mode message is read. Before that, one 15x15 middle that claimed 151 modules, in an image of 63 by 63 pixels, took 11 s without a budget, and now takes 0.06 s. With 120 ms, one in 84 by 84 pixels took 256 ms, and now 9 ms. Symbols cut off by the frame do read, down to about half their area if they have little to say, so the limit is well below that.

Patterns made up to be slow, seven runs of each on one thread. They were drawn again for these figures and are not the same to the pixel as those that were measured first. "Over" means that the run was stopped there:

| Pattern, before there were guesses             | Budget 120 ms, median and worst | No budget |
| ---------------------------------------------- | ------------------------------- | --------- |
| Lines of 1 px, 2000x2000                       | 120, 123 ms                     | 0.1 s     |
| Lines of 3 px, 2000x2000                       | 120, 123 ms                     | 0.4 s     |
| Checks of 3 px, 2000x2000                      | 144, 145 ms                     | 8.8 s     |
| One set of square rings, 2000x2000             | 120, 120 ms                     | 0.2 s     |
| One set of round rings, 2000x2000              | 120, 120 ms                     | 2.6 s     |
| Bullseyes of 2 px modules, 2000x2000           | 120, 120 ms                     | over 60 s |
| Bullseyes of 4 px modules, 2000x2000           | 120, 121 ms                     | 8.3 s     |
| Compact symbols with spoilt data, 2000x2000    | 120, 121 ms                     | over 30 s |
| Full-range symbols with spoilt data, 2000x2000 | 120, 120 ms                     | over 30 s |
| The largest symbols, spoilt, 2000x2000         | 153, 162 ms                     | over 30 s |
| Middles that claim the largest size, 2000x2000 | 123, 135 ms                     | over 30 s |
| Noise, 2000x2000                               | 120, 120 ms                     | 1.8 s     |
| Noise, 4000x3000                               | 120, 120 ms                     | 5.5 s     |
| Blank, 4000x3000                               | 120, 120 ms                     | 0.2 s     |
| Bullseyes of 4 px modules, 4000x3000           | 122, 122 ms                     | 27.6 s    |
| Bullseyes of 16 px modules, 4000x3000          | 120, 120 ms                     | 2.0 s     |

**With no budget there is no useful limit.** The worst that was found is a sheet of the middles of large symbols with noise between them, each claiming as much as the image has room for. One of them took 0.3 s, four 2.7 s, nine 16.7 s and sixteen, in 136 by 136 pixels, 69 s. One that claims the largest size took 12 s then. With guesses at what lies over a symbol it takes 13 s, where the version before them took 11 in the same run, and one with half of its data readable 11 s for 8. And 2000 by 2000 pixels have room for more than a thousand, so by that rate it would be hours. That was worked out and not run.

With one grid for the whole of a symbol, one of 32 layers that cannot be read takes 5 s with no budget, where the version before took 11 in the same run, and one of 8 layers 0.6 s for 1.0. With 120 ms the larger went over by up to 25 ms at twelve megapixels, for 12 before, and by up to 18 ms at 477 by 477 pixels, for 26. The sheets above were not timed again.

Where the deadline falls matters more than the pattern. On sixteen photographs of twelve megapixels and more it came in the middle of a threshold for most, and the worst of seven runs of each took from 120 to 200 ms. The longest single step in them was that threshold, at up to 103 ms.
