# MicroPDF417

Built, in `src/micropdf417`, and exported as `@saeris/handoku/micropdf417`. The first half of this page is about turning codewords into text, the second about finding a symbol in an image and what came of it. The tables of codewords, their error correction, the ways that text is packed and most of the reading of lines are those of [PDF417](pdf417.md), in `src/pdf417`.

Nothing here has been checked against ISO/IEC 24728, which is sold and which we have not read. What was relied on is what the encoders bwip-js and etiket write, which the tests use, the size table in the source of Zint, the notes in the source of zxing-cpp, the manuals of scanners, and zxing-cpp's test images. Where a rule rests on less than two of those, it is said below.

## The symbol

A row is a row address pattern of ten modules at the left, one to four codewords of seventeen, a pattern of ten at the right and a bar that ends it. With three columns there is another pattern after the first codeword, and with four after the second. There are 34 sizes, from 1 column of 11 rows to 4 of 44, and each has its own number of check codewords. Nothing in the symbol writes any of that down. What says it are the address patterns: there are 52 for the sides and 52 for the middle, they count up by one from row to row, and each size starts at others.

From one address pattern to the next a single edge moves by one module, so a line that crosses from one row to the next sees one of the two. All 104 are different by how far it is from the start of each element to the start of the next but one, which does not change when ink spreads.

## Codewords to text: what was built

- **All 34 sizes.** The number of codewords and of columns give the size, and with it how many of them are checks.
- **Text, bytes and numbers with every latch and shift, ECI, and messages in several symbols**, by the code that reads PDF417. A message in several symbols is reported in `structuredAppend` and not reassembled. Bytes without an ECI are read as UTF-8 if they are valid and some are above ASCII, and as Latin-1 otherwise.
- **What a first codeword says of the whole message.** 903 and 904 stand in for a GS1-128 barcode, 906 and 907 for one with the rest of its data in a linear barcode next to it, 908 and 909 for a Code 128 with FNC1 in the second position, and 910 and 911 for any other Code 128. They are reported in `fnc1`, `isLinked` and the symbology identifier, `]L3`, `]L4`, `]L5`, and `]L2` for all else. 916 and 917 stand for the header and the end of a message in format 05 or 06 of ISO/IEC 15434, and those are put back.

What each of those rests on, as nothing here was checked against the standard:

| First codeword | What it is read as                                                         | What says so                                                                                                                                                                                                                                                              |
| -------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 903, 904       | A GS1-128 barcode, starting as text or as numbers                          | The notes in zxing-cpp's source, the documentation of Aspose's encoder, and Zebra's manuals. zxing-cpp's reader itself refuses 903 to 911 as not supported                                                                                                                |
| 906, 907       | The same, linked to a linear barcode                                       | The notes in zxing-cpp's source and Aspose's documentation. Zebra's manuals name them as something their scanners do not read, so no source gives them `]L3`: that is taken from 903 and 904                                                                              |
| 908, 909       | A Code 128 with FNC1 in the second position, after a letter or two digits  | All three                                                                                                                                                                                                                                                                 |
| 910, 911       | Any other Code 128                                                         | All three                                                                                                                                                                                                                                                                 |
| 916, 917       | A message in format 05, starting as numbers, or 06, starting as mixed text | zxing-cpp's reader does the same, and Aspose encodes both                                                                                                                                                                                                                 |
| 903 to 905     | A group separator, inside of the text that a message with 917 starts with  | zxing-cpp's reader alone. It takes them so until another codeword says how what follows is packed, and refuses them after that, and so does this one. A shift to a single byte and a character set do not count as such a codeword, there or here. No encoder writes them |

A message in several symbols can start with 903 to 911 here. We know of no encoder that writes such parts and no reader that takes them. Both codewords mean what they do elsewhere, and the text is what it would be without either.

What is not defined is refused and not skipped. So is what we could not make sure of:

- **Data before any codeword that says how it is packed.** Public descriptions have a message start as bytes, etiket starts it as text and leaves the codeword out where a symbol is full to the last place, and bwip-js always writes it. A reader that takes a side reads the other one's symbols as other text.
- **905, 912, 914 and 915**, which imply an application identifier and leave out digits that can be worked out. No source we found spells out how.
- **918 and 920**, which are for GS1 Composite, and **921**, which holds settings for a scanner.
- **916 and 917 in a message in several symbols.** Nobody says whether each part has a header and an end or all parts share them, and zxing-cpp refuses these as well.

The two parts of a GS1 Composite that are printed in MicroPDF417, CC-A and CC-B, are not read. CC-A has sizes of its own with other address patterns in the same places. Adding it would take its sizes in `sizes.ts`, its way of packing next to `message.ts`, and a caller that puts the two parts together. The finder and the grid go by the size table alone.

## Wrong text

**No text is accepted with less than 18 bits to vouch for it**, which random codewords pass once in 262,144 tries, and before that they have to be a message. All codewords of a symbol are one block.

**A guess has to leave more.** The first grid that is read through is what the patterns say, if the two sides that it is laid by fit one size and no other. Any other grid, and any size that is one of several, is one more chance for random codewords to add up. So the grids that are read through are counted over a whole image, and each has to leave `max(6, ceil(log2(count)))` bits more than the 18.

No size is so small that it cannot meet that, so none is left out. This is what a guess costs, in codewords:

|                                                                                    | Without a guess     | With 6 bits more | With 12 bits more, after 2,048 grids |
| ---------------------------------------------------------------------------------- | ------------------- | ---------------- | ------------------------------------ |
| Codewords that may be missing, of `c` checks                                       | c − 2               | c − 3            | c − 4                                |
| Codewords that may be wrong, in 1x20, 1x24, 1x28, 2x8 and 4x4, which have 8 checks | 4                   | 4                | 3                                    |
| In all others                                                                      | c / 2, rounded down | the same         | the same                             |

(In sizes, the columns come first here, as in the symbol, and rows after.)

**A symbol taken for one of another size is the hazard that is particular to this symbology**, because it is not written down which size it is. The codewords of a small symbol with zeros after them satisfy the checks of a larger one, and gaps can be filled with anything. They would come out as other text, with bits to spare. It takes a size whose rows are all among those of a larger one, by the address patterns at both sides. There is none in the table, and a test goes through all pairs.

**A caller who hands codewords to `decodeMicroPdf417` says how many columns there are**, and there are seven pairs of sizes that differ in that and have as many codewords. The check codewords of all sizes are made alike, so those of a size with more of them satisfy one with fewer, and what is left over of them comes out as text. So the function refuses codewords that satisfy a size with more checks as well. Of 5,000 symbols for each pair, given with the columns of the other size, the wrong text that was left is this:

| Symbol, columns by rows | Given as  | Wrong before | Wrong now |
| ----------------------- | --------- | ------------ | --------- |
| 2x14                    | 1x28      | 4,804        | 0         |
| 3x8                     | 1x24      | 4,186        | 0         |
| 3x8                     | 4x6       | 4,694        | 0         |
| 3x20                    | 4x15      | 4,325        | 0         |
| 4x6                     | 1x24      | 4,498        | 0         |
| 4x10                    | 2x20      | 4,354        | 0         |
| 1x28                    | 2x14      | 6            | 6         |
| 2x8 or 4x4              | the other | 0            | 0         |

2x8 and 4x4 have as many checks and give the same text either way. What is left are the symbols of 1x28 that satisfy the ninth check of 2x14 by chance, one in 929. No rule can tell those from the other size. Given their own number of columns they are refused, which is what the refusal costs: 1,066 of 950,000 were. Of 50,000 each in 1x24, 2x20, 4x6 and 4x15 none was, because there at least two more checks would have to be satisfied by chance, once in 860,000 times.

A symbol that is found in an image does not go through this, because its address patterns say which size it is.

**Two labels over each other cannot mix**, because all codewords check each other. Half of the rows of each is more errors than any size can repair.

### What was measured

**Codewords.** 32 million sets in symbols of all sizes, five in six of them damaged past repair in five ways and the sixth made of two symbols, each with a part of the rows' codewords. None came out as other text, at 18 bits.

| Codewords                                            | Sets      | Right     | Refused   | Wrong |
| ---------------------------------------------------- | --------- | --------- | --------- | ----- |
| Random                                               | 5,378,703 | none is   | 5,378,703 | 0     |
| Random, with up to as many missing as may be         | 5,378,759 | none is   | 5,378,759 | 0     |
| One more wrong than can be repaired                  | 5,374,930 | 0         | 5,374,930 | 0     |
| Two to four more                                     | 5,378,680 | 0         | 5,378,680 | 0     |
| Some missing and one more wrong than can be repaired | 5,370,840 | 0         | 5,370,840 | 0     |
| The first of one symbol and the rest of another      | 5,383,088 | 2,325,870 | 3,057,218 | 0     |

If nothing goes wrong in 32 million, the rate is likely below one in ten million. That is of what was damaged in these ways. The repair has changed a little since, and with the code as it is now a sample of 5.4 million more came out the same: none wrong.

**A small symbol that is handed over as a larger one.** Whoever calls `decodeMicroPdf417` says how many codewords there are by how many are handed over, with -1 for those that nobody has read. If the rows of a small symbol are handed over with some more behind them that are all -1, that is a whole symbol of the larger size with its last rows missing, as far as error correction can tell: zeros on either side of sound codewords leave them sound, and some sizes have as many to check them as a smaller one. 11x1, 14x1 and 17x1 have seven, 20x1, 24x1 and 28x1 eight, and 11x2 and 14x2 nine. The repair fills the gaps with zeros, and what checked the small symbol comes out as text behind its own. Where the larger size has one more, that happens once in 929 times. So codewords are refused if what is within the zeros at both ends satisfies the checks of a smaller size, and some of those zeros were not read as such. A symbol whose own last two codewords are zeros, as one in 860,000 is by chance, can be refused for that if one of the two was not read.

Of some 17,600 calls of each sort, with a symbol that was not damaged unless it says so:

| What was handed over as a larger size           | Other text before | Now   |
| ----------------------------------------------- | ----------------- | ----- |
| The symbol, and -1 behind it                    | 856               | 0     |
| One of those a wrong codeword                   | 819               | 0     |
| Half of them wrong codewords                    | 767               | 0     |
| -1 behind it, and one or two of its own damaged | 541               | 0     |
| -1 for whole rows before and behind it          | 176               | 0     |
| -1 for whole rows in it or at its end           | 44                | 0     |
| -1 before it                                    | 0                 | 0     |
| -1 behind it, with the columns of another size  | 2,511             | 0     |
| Zeros behind it                                 | 1,055             | 1,055 |

**The last is left as it is.** A zero is a codeword like any other, and a symbol may end in some. So whoever fills up what was not read with zeros gets text that is made up in some six of a hundred calls, and the doc of the function says so. Symbols with one to three whole rows of their own missing read as often as before, 19,531 of 19,999. The decoder of images does not ask for any of this, because no size has its rows among those of another by their address patterns.

**Pictures.** 7,540 drawings of all sizes, with no limit, at random slants and sizes of 1.5 to 3 pixels a module, some of them bent, blurred or grainy. On half of them the PDF417 decoder was run as well.

| Drawing                                        | Pictures | Right   | Nothing | Wrong | Seen by the PDF417 decoder | Read by it |
| ---------------------------------------------- | -------- | ------- | ------- | ----- | -------------------------- | ---------- |
| Sound                                          | 820      | 770     | 50      | 0     | 421                        | 0          |
| Sound address patterns and random codewords    | 842      | none is | 842     | 0     | 435                        | 0          |
| One or two more wrong than can be repaired     | 807      | 13      | 794     | 0     | 407                        | 0          |
| 1 to 9 in 100 modules flipped                  | 794      | 230     | 564     | 0     | 415                        | 0          |
| 1 to 7 in 10 address patterns made a neighbour | 876      | 813     | 63      | 0     | 466                        | 0          |
| A dark or a light box over part of it          | 809      | 593     | 216     | 0     | 431                        | 0          |
| Some rows of another label                     | 863      | 384     | 479     | 0     | 424                        | 0          |
| A box of another label                         | 875      | 422     | 453     | 0     | 422                        | 0          |
| PDF417 of 1 to 4 columns, some of them compact | 854      | none is | 854     | 0     | not run                    |            |

These were drawn before the last changes to the reader. With the code as it is now, a sample of 2,879 more had 1,232 right and none wrong, and the PDF417 decoder read none of them.

The 13 of the third row are right presumably because some of the wrong codewords could not be read in them, and a missing one costs half as much.

**Sizes.** Every size was drawn with the address patterns of every other size of as many columns, once on all sides, once on the left alone and once on all but the left: 816 drawings, no limit. 221 read as what they say, by the patterns that were left alone, 595 gave nothing and none read as other text.

**Images of other things.** 1,500 images picked from our other sets, which hold QR codes, Data Matrix, Aztec, MaxiCode, linear barcodes and photographs, and all 143 images of PDF417 that we have but those of Dynamsoft's large set. No limit. None read as MicroPDF417. Two of the 1,500 and 18 of the 143 are the same as another.

That is a sample. None in 1,500 says that the rate is likely below one in 500, and no more.

## Pixels to codewords: how it works

1. **Follow lines in eight directions**, along the rows and columns of pixels, a quarter of the way between and half of it, and look at every three bars on them. A row is as low as two modules, so a line can lean by little more than one part in five from the rows and still see whole patterns. Nearly any three bars make an address pattern. What tells the real ones is that a codeword ends next to them, and that they count up as the lines go down the symbol. This is done up to three times: for what is clear, for what is grainy with three lines averaged, and for what is faint, blurred or small.
2. **Pair up sides that can be of one symbol.** Two sides fit a size if both have rows that it has, count the same way and are as far apart as it is wide. Points on the two of them are what the grid is laid by. If they fit several sizes, each is tried, as a guess.
3. **Lay one flat grid over the whole symbol.** It is a camera, fitted to the points on the two sides. With the size, all address patterns of all rows are known, the middle one too, and the camera is moved to where all of them show best, and then to where their edges are. How well they show through it, up to 1, is what grids are ordered by from then on. One through which they show clearly is read at once.
4. **Read through it, by edges.** One line goes along the middle of each row where the grid has it. The edges on it are put into modules by the grid alone, so that a codeword is as wide at the far end of a slanted symbol as at the near one. A codeword is read from the bar that starts nearest to its place, if that is within a fixed distance, as in PDF417, and eight edges in a row are matched as they are. If that bar starts none, the codeword is missing. What was found has no say in where the next codeword is looked for, nor the next line. Every row uses one of three sets of patterns in turn, and a codeword from another set than its row's is taken for missing.
5. **Then by looks**, through the two grids that show best, for blur and grain that leave no edges: as many lines as the row is pixels high are averaged, and compared with what each of the 929 codewords looks like with a blur of half a module.
6. **Then through bent shapes**, from the fixed list in `src/shapes.ts` that the other readers use. The camera is moved to the address patterns for each entry, and the entry through which the patterns show best is read through. How near an entry comes to the points it was laid by is never looked at. Up to two symbols are gone into after each pass, by up to three pairs of sides each.
7. **Error correction decides.** The first grid whose codewords pass is the one that is reported. A codeword that matched nothing is missing, and none is left out for looking unsure.
8. **The corners** are those of the grid that was read through. If the patterns show badly through it, which happens where a bent symbol reads through a flat grid with what was missed repaired, the shapes are laid for them alone. That changes nothing in the text.

A large image is tried at a smaller size first, from at most 1.5 megapixels.

With `SHAPES.isOn` in `src/shapes.ts` set to `false`, steps 6 and the second half of 8 are gone and the rest works as it does with it.

### What the rows are taken to be

How high rows are is up to who prints a symbol. In a flat grid it makes no difference, because the camera can stretch the symbol. Round a tube it does: a symbol twice as high turns twice as far. `src/shapes.ts` lets a symbol be higher the way that it stays straight, which is right for a tube along its rows or across them, and not for one that lies aslant. So the rows are taken to be two modules high, as encoders draw them, and a symbol with higher rows that is bent aslant has its corners wrong. Of 17 sizes drawn round a tube at 34 degrees to the rows, turned by 0.55 radians from the middle to the edge, all 17 read with rows of two modules and of three. The furthest corner was off by 0.3 of a module at the median with two, and by 5.6 with three.

## How well it reads

Drawings of all 34 sizes, two of each with different text, at three pixels to a module and rows of two modules unless it says otherwise. No text was wrong. On one thread, with several others at work, no limit and then the default of 120 ms. Corners are how far the worst of the four is off, in modules, with no limit.

| Drawing                                                           | Read of 68, no limit | Read of 68, 120 ms | Corners, median | 90th percentile | Worst |
| ----------------------------------------------------------------- | -------------------- | ------------------ | --------------- | --------------- | ----- |
| Square on                                                         | 68                   | 68                 | 0.06            | 0.06            | 0.06  |
| 8 pixels to a module                                              | 68                   | 68                 | 0.00            | 0.00            | 0.00  |
| 1.5 pixels to a module                                            | 68                   | 68                 | 0.12            | 0.34            | 0.40  |
| 1.2 pixels                                                        | 51                   | 48                 | 0.22            | 0.47            | 4.20  |
| 1 pixel                                                           | 66                   | 62                 | 0.46            | 0.57            | 5.16  |
| Rows of 3 modules                                                 | 68                   | 68                 | 0.06            | 0.08            | 0.08  |
| Rows of 5 modules                                                 | 68                   | 68                 | 0.06            | 0.08            | 0.08  |
| Turned by 5 degrees                                               | 68                   | 68                 | 0.02            | 0.02            | 0.04  |
| 10                                                                | 68                   | 68                 | 0.02            | 0.03            | 0.93  |
| 17                                                                | 68                   | 68                 | 0.02            | 0.02            | 0.03  |
| 25                                                                | 68                   | 68                 | 0.02            | 0.03            | 0.05  |
| 35                                                                | 68                   | 68                 | 0.02            | 0.03            | 0.05  |
| 45                                                                | 68                   | 68                 | 0.03            | 0.04            | 0.06  |
| 70                                                                | 68                   | 68                 | 0.01            | 0.03            | 0.05  |
| 90                                                                | 68                   | 68                 | 0.06            | 0.06            | 0.06  |
| 180                                                               | 68                   | 68                 | 0.06            | 0.08            | 0.09  |
| 213                                                               | 68                   | 68                 | 0.02            | 0.03            | 0.38  |
| 300                                                               | 68                   | 68                 | 0.02            | 0.03            | 0.28  |
| From the side, by 30 degrees                                      | 68                   | 68                 | 0.04            | 0.05            | 0.08  |
| From the side, by 50                                              | 68                   | 64                 | 0.03            | 0.04            | 0.06  |
| From below, by 30, rows of 3                                      | 68                   | 68                 | 0.03            | 0.06            | 0.07  |
| From below, by 45, rows of 3                                      | 68                   | 68                 | 0.04            | 0.06            | 0.08  |
| From a corner, by 25 and 25                                       | 68                   | 68                 | 0.01            | 0.03            | 0.04  |
| By 30 and 30 and turned by 20, rows of 3                          | 68                   | 62                 | 0.03            | 0.05            | 0.09  |
| From close up, by 35                                              | 65                   | 60                 | 0.02            | 0.04            | 0.07  |
| Bent along its rows, by 0.4 radians                               | 68                   | 63                 | 0.13            | 0.51            | 2.60  |
| By 0.7                                                            | 64                   | 38                 | 0.30            | 2.27            | 3.74  |
| By 1                                                              | 10                   | 6                  | 1.96            | 4.41            | 4.41  |
| Bent across its rows, by 0.4 radians                              | 68                   | 64                 | 0.11            | 0.45            | 0.73  |
| By 0.7                                                            | 68                   | 63                 | 0.13            | 0.36            | 0.59  |
| By 1                                                              | 68                   | 61                 | 0.12            | 0.53            | 0.98  |
| Bent at 34 degrees to its rows, by 0.7 radians                    | 68                   | 54                 | 0.40            | 1.68            | 15.77 |
| Bent along its rows by 0.7 and turned by 15 degrees               | 68                   | 53                 | 0.23            | 0.76            | 2.38  |
| Bent along its rows by 0.8, from a corner by 15 and 20, rows of 3 | 54                   | 37                 | 3.11            | 6.50            | 7.69  |
| Bent along its rows by 0.5 and blurred by 0.6 modules             | 25                   | 12                 | 0.36            | 0.73            | 0.92  |
| Bent across its rows by 0.6 and blurred by 0.6, rows of 3         | 42                   | 40                 | 0.61            | 1.23            | 3.09  |
| Bent along its rows by 0.6 and grain of 60                        | 66                   | 11                 | 0.21            | 0.60            | 2.11  |
| Bent across its rows by 0.6 and grain of 90                       | 68                   | 36                 | 0.11            | 0.32            | 0.49  |
| Grain of 20                                                       | 68                   | 68                 | 0.06            | 0.06            | 0.17  |
| 40                                                                | 68                   | 43                 | 0.06            | 0.07            | 0.09  |
| 60                                                                | 68                   | 37                 | 0.07            | 0.09            | 0.12  |
| 90                                                                | 68                   | 30                 | 0.08            | 0.12            | 0.17  |
| Blur of 0.4 modules                                               | 68                   | 68                 | 0.08            | 0.12            | 0.20  |
| 0.6                                                               | 66                   | 61                 | 0.19            | 0.30            | 0.48  |
| 0.8                                                               | 1                    | 1                  | 0.44            | 0.44            | 0.44  |
| 1                                                                 | 0                    | 0                  | –               | –               | –     |
| 0.5 at 2 pixels to a module                                       | 68                   | 68                 | 0.10            | 0.22            | 0.36  |
| 0.6 and grain of 20                                               | 66                   | 61                 | 0.26            | 0.41            | 1.14  |
| 0.4 and turned by 20 degrees                                      | 68                   | 66                 | 0.07            | 0.14            | 0.23  |
| Bars wider by 0.4 modules                                         | 68                   | 67                 | 0.12            | 0.18            | 0.22  |
| 0.7                                                               | 68                   | 67                 | 0.28            | 0.37            | 0.82  |
| Bars narrower by 0.4 modules                                      | 68                   | 67                 | 0.12            | 0.21            | 0.74  |
| 0.7                                                               | 68                   | 67                 | 0.26            | 0.40            | 1.14  |
| Grey 110 on 150                                                   | 68                   | 68                 | 0.06            | 0.06            | 0.06  |
| Grey 100 on 160 and grain of 10                                   | 68                   | 59                 | 0.06            | 0.07            | 0.09  |
| Light on dark                                                     | 68                   | 68                 | 0.06            | 0.06            | 0.06  |
| In a mirror                                                       | 68                   | 68                 | 0.06            | 0.06            | 0.06  |
| In a mirror and turned by 30 degrees                              | 68                   | 68                 | 0.02            | 0.03            | 0.05  |
| A margin of 1 module                                              | 68                   | 68                 | 0.06            | 0.06            | 0.06  |
| **All**, of 4,012                                                 | 3,704                | 3,364              |                 |                 |       |

From one run to the next, the same code reads up to some 25 more or fewer of all of them within 120 ms. A symbol that is cut out with nothing round it reads in all sizes as well.

Blur is given by its standard deviation, bends by the angle from the middle of the symbol to the end of its longer side, and grain by the most that a pixel is off by, of 215 between light and dark.

**What limits it is the finder.** Through a grid that is right, blur of 0.85 modules still reads by looks in nearly all sizes. The narrow bars of the address patterns run together somewhere between 0.6 and 0.8, and with nothing found there is no grid. The same goes for modules of 1.2 pixels and less, where which sizes are lost depends on how the pixels fall.

**Symbols of one column on a tight tube** are lost because both sides are all there is of their patterns, and they are at the edges, where the tube turns away.

**Four rows of four columns** say little of how the symbol leans: it is twelve times as wide as it is high. Turned, its corners can be off by two or three modules, and with blur it is missed.

**It needs two columns of address patterns to be in view**, at least three rows of each. That is all there are in the sizes of one and two columns, so one of those that has lost a side is not found. The others have three.

**A column of low labels with little between them.** If the margins together are lower than nine modules, the row patterns of one label go on in the next, as they do across a scratch. Taller labels have enough rows to be told apart all the same. Of 2 to 20 equal labels one above another, 6x3 was missed from three on with margins of eight modules between them, 4x4 nearly always, and both were read with twelve.

### Images

There are next to none. zxing-cpp's test images have eleven, most of them drawn by a program, and we found no others: none in the rest of our sets, and none that is published on the web with its text. They were split by name before any was opened: the numbered ones and the drawing that they come from to work on, and four to hold out.

| Set       | Images | Read, no limit | Read, 120 ms | Wrong |
| --------- | ------ | -------------- | ------------ | ----- |
| Worked on | 7      | 7              | 7            | 0     |
| Held out  | 4      | 4              | 3            | 0     |

The held-out ones were scored when the decoder was finished, and nothing was changed for them. They were scored once more after changes to how codewords and the edges of an image are read, with the same result. The one that was missed within 120 ms took about 200 ms on a machine that was busy with other work, and was missed on a quiet one too. So few images say little about labels in the wild.

### Time

Images made to waste time, on one thread with two others at work: grain of single pixels and of three, combs of bars, bars of random widths, sheets of symbols with sound address patterns and random codewords, and sheets of address patterns that all count.

| Pixels         | Longest with 120 ms  | Longest with no limit                        |
| -------------- | -------------------- | -------------------------------------------- |
| 1000 x 750     | 131 ms               | 6 s, address patterns of a pixel to a module |
| 4000 x 3000    | 121 ms               | 30 s, grain                                  |
| 1,000,000 x 12 | 127 ms, and 167 once | 14 s, grain                                  |
| 12,000,000 x 1 | 193 ms               | 6 s, grain                                   |

The 193 ms were a comb of bars two pixels wide. The other lines of twelve million took up to 129. The 167 ms were seen once in five decodes of a sound symbol in a strip, whose median was 122.

**On sheets of address patterns that all count**, up to a thousand patterns are followed at once, and at the end of the image each is made into a side. The clock is looked at for every one, because all of them together can take more than a quarter of a second. Of 48 such sheets, from 2,000 by 60 to 16,000 by 150 pixels, none took more than 124 ms with the default, and none went longer than 8 ms without a look. With three seconds to spend, the longest was 43 ms. It comes at another place each time, which looks like the memory being cleared up and was not looked into.

With no limit the work is bounded by counts: three passes, 160 patterns followed at once of each kind, 40 sides to pair up, 24 grids laid flat after each search and two read by looks after each pass, and two symbols by three pairs of sides laid over the shapes. What is left grows with the number of pixels.

**A photograph without a symbol takes all of the default budget**, because there is always something in the texture that has to be ruled out. That is no different with most of the other decoders. Of 58 photographs in which none of them finds anything, at 1,280 pixels to the longer side, the median was 120 ms for this one and for QR, Aztec and Data Matrix as well, 76 ms for PDF417 and 41 ms for linear barcodes. With no limit this one took a second at the median. Of the 1,500 images above, half took more than 0.7 s with no limit, with fourteen being decoded at once.

**It does not give up early on such a photograph**, because there is no sign to go by that is both safe and soon enough. Of 130 photographs, 94 have two sides in them that could belong together after the first of the three passes, by chance, so for most there is something to go into. For the other 36 it could stop. But with 1,280 pixels that pass alone takes 176 ms at the median, so with the default budget nothing would be saved. And symbols would be lost: of one drawing of each size in each of the conditions above, 1,855 read, and 118 of those had no such pair in the first pass, most of them behind grain. Stopping after two passes would lose 12, and would help only callers who allow more than half a second. This was counted and not built.

## What was tried and is not there

Each of these was built, measured on the drawings above, and taken out because it changed nothing or made it worse. The figures are of one drawing of each of the 34 sizes in 13 hard conditions, 442 in all.

- **Three lines to a row that vote**, as in PDF417: 386, and 386 with one. The grid is laid on patterns in every row, so the middle of a row is known to a fraction of its height.
- **Finding out how blurred a symbol is** from its address patterns, to compare codewords with that much blur. One blur for all reads what 30 kinds of it read, up to blur of 0.85 modules.
- **The four bent grids that show best** in place of the one: 386 for 386.
- **Trying again a row farther up or down**, in case the sides had been counted wrong. It never helped.
- **Telling apart grids that are nearly the same**, to read through one of them only. 386 with it and 387 without.
- **Pairing sides that were seen along the pixels with sides that were seen aslant.** 902 of 918 both ways.
