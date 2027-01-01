# Han Xin Code

Built, in `src/hanxin`, and exported as `@saeris/handoku/hanxin`. Han Xin Code, 汉信码, is a square symbol of 23 to 189 modules along a side with a pattern at each corner, made in China to hold text in Chinese. The first half of this page is about turning modules into text, the second about finding a symbol in an image and what came of it.

**No photograph of a Han Xin symbol was found that may be used, so every figure here is from made-up symbols.** Most are of our own drawing, seven were published by others, and a program drew those too. They say how often something can go wrong, and not how often it does before a camera.

Nothing here has been checked against ISO/IEC 20830 or GB/T 21049, which are sold and which we have not read. What was relied on is the output of three encoders, bwip-js, etiket and zint, public descriptions of the format, and how open-source readers behave.

## Why an entry point of its own

For the reason Micro QR has one: an app that reads one kind should not ship the others. It shares the error correction, the search for alignment patterns and the character sets with QR, and with every square or oblong kind the way one grid is laid over a whole symbol.

## Modules to text: what was built

- **All 84 versions at all four levels of error correction, with all four masks**, turned any way and mirrored.
- **What a symbol says about itself is there twice**, beside opposite pairs of corners: its version, level and mask in 28 modules. The version is known from the size, so what is looked for is which of sixteen the rest is.
- **A symbol in a mirror looks the same but for that.** The corner patterns and the lines are their own mirror image, about the diagonal from the bottom left to the top right. So both ways are tried.
- **Text that declares no character set** is read as UTF-8 if it is valid UTF-8, or else as GB 18030 if it is valid as that, or else as ISO-8859-1. The other readers go from UTF-8 straight to ISO-8859-1. GB 18030 comes before that here because it is the symbology's own, and encoders write it without saying so. No order is right for everything: `Größe` in ISO-8859-1 is valid GB 18030, and `10元` in GB 18030 is valid UTF-8. An earlier version went by how many bytes in a row were not ASCII, and was wrong both ways, as Chinese dates have one character at a time and German has `ÄÖÜß`. So the order is plain, and `undeclaredCharset` is there for who knows better. Where the runtime has no decoder for GB 18030, bytes put together as it is are still taken for it, and the text is reported as incomplete.
- **A message with anything packed as Chinese is in GB 18030 throughout**, whatever a caller says, where it declares nothing. Encoders that pack Chinese have the whole text in that set, and write a lone character of it as two plain bytes. There is no table: the platform's `TextDecoder` has GB 18030.

| How a segment is packed                                | What it was compared with                                                                                                    |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| Numeric                                                | Symbols by bwip-js, by etiket and by zint                                                                                    |
| Text, both sets                                        | Symbols that zint's own tests expect, and the test file of BWIPP                                                             |
| Binary                                                 | Symbols by bwip-js, by etiket and by zint                                                                                    |
| Chinese, regions 1 and 2, two bytes and four bytes     | Symbols that zint's own tests expect, and the test file of BWIPP                                                             |
| ECI, with numbers of one to three bytes                | The same                                                                                                                     |
| GS1                                                    | Symbols by bwip-js. Public descriptions allow digits and text in it. bwip-js writes what is short as bytes, and that is read |
| Unicode (mode 1001) and web addresses (mode 1110 0010) | **Nothing, so they are refused.** Two public readers describe them, and no encoder we have writes them                       |

## What vouches for a reading

- **What a symbol says about itself may have four of its 28 modules wrong** in one of the two places, as any two that a symbol of one size can say differ in at least nine. What goes best with both places together counts, and if two go equally well neither does.
- **18 bits have to be left over** after a repair, in every block, as for every other symbol here. That is for the first try. A symbol that came to nothing may be read again through other grids, and each try is another chance for random modules to pass, so the floor goes up by the binary logarithm of how many there have been in the image. The shape of a curved grid is a guess, so from the first of those on it is at least 24 bits, as in the other readers.
- **What would be sound at a higher level is refused at a lower one.** In some small versions the check codewords of one level are the last of those of the next. A sound symbol whose two places both came to say the lower level would pass for one, with check codewords read as text. Without the rule 12 of 7,821 full small symbols did.
- **All of the bits have to make sense.** What follows the last segment has to be zeros, and a segment cannot be empty.
- **A quarter of the modules that every symbol of the size has in common may be wrong**, and no more.

Rates of wrong text, for modules made up from random numbers, in versions 1 to 10 unless it says otherwise:

| What was done to the modules                                  | Symbols   | Read rightly | Read wrongly |
| ------------------------------------------------------------- | --------- | ------------ | ------------ |
| Data at random, everything else sound                         | 2,000,000 |              | 0            |
| The same, with up to 8% of the modules marked                 | 600,000   |              | 0            |
| Data and what a symbol says about itself at random            | 600,000   |              | 0            |
| Sound symbols, 3 to 30% of the modules turned over            | 600,000   | 43,647       | 0            |
| Sound symbols, a rectangle covered or at random               | 600,000   | 419,001      | 0            |
| Sound symbols that say another level and mask, in both places | 600,000   | 37,470       | 0            |
| The same in one place                                         | 600,000   | 37,465       | 0            |
| Data at random, versions 1 to 84                              | 40,000    |              | 0            |
| Sound symbols of versions 1 to 84, 3 to 30% turned over       | 40,000    | 653          | 0            |
| Sound symbols of versions 1 to 84, a rectangle covered        | 40,000    | 28,706       | 0            |
| Parts of two symbols of one version, level and mask           | 600,000   | 361,543      | 42           |

Two million symbols and none wrong says that the rate is below about 1.5 in a million, 600,000 that it is below about 5, and 40,000 only that it is below about 75. None says that it is zero. In the two rows about another level and mask, the symbols that read are those for which the random one was the right one.

**Parts of two symbols can read as a text that neither says**, as in the QR decoder and in rMQR. Each block vouches for itself and nothing vouches for the symbol. So where two labels of one version, level and mask lie over each other module for module, one block can be repaired to the one and the next to the other. The last row is made of such pairs, cut at a random place, and about 70 in a million of them read as a mixture. It is among the limits in the README.

## Pixels to modules: how it works

1. **Threshold** at up to four scales, beginning with those of at most 1.5 megapixels. It is `binarize`, which the QR decoder starts with.
2. **Find corner patterns** wherever they are, by how long the runs of dark and light are along rows and columns. From one side to the other a pattern has runs of 3, 1, 1, 1 and 1 modules. Each place where that is so is looked at by itself. How far it is from the middle to the edge of the dark square, in 32 directions, says where the square lies and how it is turned, and that gives the pattern two axes of its own. Along those, five walks go out from each side of the square. The lines have to be there on two sides that meet, and which two they are is what the pattern is known by. Where two other sides look nearly as much like it, as they can beside a stain, they are a candidate too.
3. **Group them by the sides of the symbol.** Two patterns are neighbours if the line from one to the next goes the way that both of them lie, and if their own lines are on the sides of it where those of two neighbours are: outside for three of the corners, and the other way about for the one at the bottom left. A side says how many modules there are along it, by its length and the size of a module at both ends. Four sides that go round and agree on that make a symbol, and so do two that share a corner, for one whose fourth pattern is covered.
4. **Settle each pattern in the grey image**, look for the fourth if it is missing, and work out the sizes the symbol could have.
5. **Lay a flat grid through the corners** for each size, and see how well what is printed on every symbol of that size shows through it. Up to three sizes are gone into.
6. **Find where the stepped lines meet**, from version 4 on. They are looked for as the alignment patterns of a QR code are, by the same code: each near where the grid through the corner patterns has it. Then the grid is laid through all of them and settled on everything that is printed on each symbol of the size. No module of data has a say in it.
7. **Sample each module once**, from the thresholded image, and decode.
8. **If that does not read, take it for a symbol that is not flat**, once everything else that was found in this view of the image has been read flat. It is laid over surfaces that curve one way, [from a fixed list](qr-decoder.md#symbols-that-are-not-flat), and the best twelve are read.
9. **Where the corners are** is worked out as for the other kinds, from the edges of what is printed.

It works at a scale where a module has four pixels or more, if there is one: small ones are enlarged, and large ones averaged, which takes out grain.

## What each part does

Each was taken out by itself, and 480 pictures were read without it, 40 of each of the sets that were worked on, from another seed. With all of them it read 418, and none of the versions misread one. A picture or two more or less says little. This was measured while patterns were still grouped in another way, and has not been measured again.

| Without                                                                   | Read | What it is for otherwise                                                             |
| ------------------------------------------------------------------------- | ---- | ------------------------------------------------------------------------------------ |
| Looking along columns as well as rows                                     | 411  | Symbols that lean far back                                                           |
| The places where stepped lines meet                                       | 415  |                                                                                      |
| Preferring clean corner patterns when they are grouped                    | 416  |                                                                                      |
| Enlarging small modules before they are read                              | 416  | Modules under one and a half pixels                                                  |
| Shapes for a symbol whose size does not show while it is taken to be flat | 416  |                                                                                      |
| The smaller of the two estimates of its size for those                    | 416  |                                                                                      |
| Counting a pair of modules in the stepped lines for three                 | 417  |                                                                                      |
| Settling the outline on the edges                                         | 418  | Corners within 0.2 of a pixel where they were up to 1.1 off, on six blurred drawings |
| Refusing a grid that few of the known modules go with                     | 418  | 93 ms at the median and not 106                                                      |
| Looking for a corner pattern that is missing                              | 419  | The corners of small symbols                                                         |

- **Trying three corners where the fourth shows badly** was added after that, for a spot on one of the patterns, which can seem to be elsewhere then. It read the same 418.
- **Searching at twice the size** was taken out again. It found nothing that the search at full size had not, and each image without a symbol took longer for it.
- **A module at three pixels or at five** where four is asked for now read as many: 127 and 129 of 144 for 128.

## Symbols of our own drawing

A pinhole camera before a sheet of paper, 100 pictures to a set. Each has a version from one of five bands, a level, a mask and a text picked at random. `bench/hanxin.mjs` says what is done to each set. The first group was looked at while the decoder was written, so those figures flatter it. The second is drawn by another encoder and has other things wrong with it. It was fixed before the decoder was first tried, not looked at, and scored when the decoder was finished.

| Group              | What is wrong with it                                 | Symbols | Read     | Misread | Median | Worst |
| ------------------ | ----------------------------------------------------- | ------- | -------- | ------- | ------ | ----- |
| Worked on          | Little wrong with it                                  | 100     | 100      | 0       | 56 ms  | 0.6 s |
| Worked on          | Seen at a slant                                       | 100     | 99       | 0       | 57 ms  | 0.7 s |
| Worked on          | In a mirror                                           | 100     | 100      | 0       | 51 ms  | 0.4 s |
| Worked on          | Light on dark                                         | 100     | 100      | 0       | 99 ms  | 3.5 s |
| Worked on          | Little contrast                                       | 100     | 100      | 0       | 60 ms  | 1.2 s |
| Worked on          | Light that falls off across it                        | 100     | 100      | 0       | 89 ms  | 1.2 s |
| Worked on          | Ink that ran, or did not cover                        | 100     | 96       | 0       | 84 ms  | 1.4 s |
| Worked on          | Grain                                                 | 100     | 91       | 0       | 171 ms | 5.1 s |
| Worked on          | Modules of 1.5 to 2 pixels                            | 100     | 90       | 0       | 57 ms  | 4.4 s |
| Worked on          | A part covered                                        | 100     | 76       | 0       | 100 ms | 5.4 s |
| Worked on          | On a curve                                            | 100     | 72       | 0       | 186 ms | 3.9 s |
| Worked on          | Out of focus                                          | 100     | 32       | 0       | 88 ms  | 6.3 s |
| **Worked on, all** |                                                       | 1200    | **1056** | 0       | 84 ms  | 6.3 s |
| Held out           | A corner covered                                      | 100     | 100      | 0       | 62 ms  | 0.6 s |
| Held out           | Slanted, smeared, grainy and saved as JPEG            | 100     | 93       | 0       | 80 ms  | 3.6 s |
| Held out           | A shadow across it                                    | 100     | 90       | 0       | 120 ms | 3.6 s |
| Held out           | Modules of 1.6 to 2.4 pixels                          | 100     | 92       | 0       | 47 ms  | 4.7 s |
| Held out           | Light on dark, and in a mirror                        | 100     | 85       | 0       | 101 ms | 5.7 s |
| Held out           | On a curve that goes any way                          | 100     | 64       | 0       | 325 ms | 3.6 s |
| Held out           | Three to ten scratches                                | 100     | 53       | 0       | 124 ms | 6.6 s |
| Held out           | Ink that ran, a little blur, much grain, low contrast | 100     | 28       | 0       | 83 ms  | 1.8 s |
| **Held out, all**  |                                                       | 800     | **605**  | 0       | 95 ms  | 6.6 s |

With no time budget. By version, and with the default budget:

| Versions | Worked on  | Held out   | Worked on, 40 to a set, within 120 ms |
| -------- | ---------- | ---------- | ------------------------------------- |
| 1 to 3   | 237 of 257 | 119 of 147 | 97 of 103                             |
| 4 to 10  | 211 of 235 | 129 of 167 | 90 of 100                             |
| 11 to 31 | 182 of 218 | 112 of 149 | 65 of 79                              |
| 32 to 57 | 209 of 235 | 119 of 160 | 59 of 94                              |
| 58 to 84 | 217 of 255 | 126 of 177 | 38 of 104                             |

**The second group was scored three times.** After the first time the character set of undeclared bytes was changed, and nothing else, and the same 607 of 800 read. After that the way patterns are examined and grouped was changed, which the first group was measured on. What is above is from the last time. The pictures that were missed were not looked at.

- **Blur and bleeding ink with grain are the weak spot.** Of the symbols that were out of focus 32 in 100 read, and of those in the last set of the second group 28.
- **Curves are the next.** 72 and 64 in 100 read, and what is missed is mostly tight curves and large versions.
- **Scratches take more than covering does**, as each of them crosses many blocks.
- **Small modules read down to about one and a half pixels.** Full symbols of version 84 read at that size, in an image of 341 by 349 pixels, upright, turned by 7, 23 and 45 degrees and at a slant. At 1.2 pixels none did. From two pixels on, all that were tried did, in five versions from 5 to 84.

## Images made by others

Seven drawings, three from [HanXinCodec](https://github.com/CPPU-ISA/HanXinCodec) and four from [hanxin-sdk-demo](https://github.com/barning2grace-hash/hanxin-sdk-demo), both under the MIT licence. `yarn corpus:hanxin` fetches them. All seven read. The three say what they hold, and that is what was read. The four, which were held out, do not: one is curved, one marked and covered in places, one pale with a shadow on it and one turned. What was read in each is Chinese that makes sense on a label, but nothing says that it is right.

## False reads

Of 1,500 images picked from all our other sets, which hold QR codes, barcodes, other square symbols and product photographs, none was read as a Han Xin symbol. They took 70 ms at the median and 7.1 s at worst, with no budget. That is a sample, so it says that false reads are rare and not that there are none.

## Time

On a desktop, in one thread. Symbols without data that can be repaired, and patterns made up to be slow, of up to twelve megapixels:

- **With the default 120 ms** it stopped within 6 ms in all of 25 images.
- **With other budgets**, from 5 to 700 ms, it was over by up to 64 ms at twelve megapixels, because thresholding an image so large is a single step, and by up to 118 ms in an earlier version. Up to two megapixels it was over by 18 ms at most.
- **Without a budget** noise of twelve megapixels took 9.5 s, and the other images less than 5 s. The slowest picture of the sets above took 6.6 s.
- **The default is not enough for many large symbols.** The table above has what it costs: small versions hardly notice, and of the largest about one in three read within it.
- **Of 24 sheets of four or nine labels close together**, all but one of them spoilt, 17 read, within 120 ms and with no limit alike. Where the good one had a corner covered 6 of 12 did, because patterns of its neighbours can take the place of its own.

## What it does not do

- **It does not take blur out**, and it has nothing to say about which modules are doubtful. A module is dark or light by the threshold of the image, and where blur takes a lone one to the colour of its neighbours it is wrong.
- **One grid covers the whole symbol**, flat or curved one way. Paper that is creased or lies in waves reads only as far as error correction makes up for it.
- **Lone dark modules in pale print on an empty ground can be lost.** `binarize` takes a block of pixels without much contrast for paper unless what is round it says otherwise. The masks are there to keep such grounds out of a symbol, so it takes one whose mask was forced.
