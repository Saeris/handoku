# Postal barcodes

Built, in `src/postal`, and exported as `@saeris/handoku/postal`. These are the rows of tall and short bars that post offices print on letters. Nothing in them is in how wide a bar is. The first half of this page is about turning bars into text, the second about finding a symbol in an image and what came of it.

Nothing here has been checked against a standard that is sold. What was relied on is what post offices publish, the encoders bwip-js and etiket, which the tests use and which share no code, and the test vectors of Zint.

## The symbols

Every bar crosses a strip in the middle. It may also go up from there, down, or both, so there are four kinds: full (`F`), ascending (`A`), descending (`D`) and neither (`T`, for tracker). POSTNET and PLANET have only the tall and the short ones, which are `A` and `T` here.

| Format           | Bars                     | What frames it                          | What checks it                                      |
| ---------------- | ------------------------ | --------------------------------------- | --------------------------------------------------- |
| `usps_imb`       | 65                       | Nothing                                 | 11 bits over the whole number, and ten codewords    |
| `postnet`        | 32, 52 or 62             | A tall bar at each end                  | One digit, and two or three tall bars to a digit    |
| `planet`         | 62 or 72                 | The same                                | The same                                            |
| `rm4scc`         | 38 and up, in steps of 4 | An ascending bar first, a full one last | One character, and two bars up and two down to each |
| `australia_post` | 37, 52 or 67             | Two bars at each end                    | Four codewords of Reed-Solomon over GF(64)          |
| `japan_post`     | 67                       | Two bars at each end                    | One character out of 19                             |

The names are those that the post offices use, or the one that encoders agree on where that is long.

## Bars to text: what was built

`decodePostalBars` takes a letter for each bar and tries the formats asked for, both ways up. It is exported, for bars that you have read yourself.

- **The Intelligent Mail barcode** gives its 20 digits and the ZIP code after them, which has none, 5, 9 or 11. The tables of codewords are worked out from the published description of how they are made. All 8,128 cases that the Postal Service publishes for its encoder read right.
- **POSTNET** is read with 5, 9 or 11 digits and **PLANET** with 11 or 13, and the check digit is left out. One digit over and over, the one that checks it included, is refused. That is what a ruler gives whose longer marks are every five, if light bars are looked for: the gaps on either side of a long mark are two tall ones of five. It costs two ZIP codes of five digits, 00000 and 55555.
- **The Royal Mail code** has to hold what Royal Mail puts there: a postcode of the United Kingdom, and a digit and a letter for the door. Neither those letters nor the last two of a postcode are ever C, I, K, M, O or V. Anything else is refused unless `anyText` is set. That includes GIR 0AA, the overseas territories, whose postcodes have four letters and no digit before the space, and a postcode without its two characters for the door.
- **Australia Post** gives the ten digits that are certain, the format and the sorting code, as its `value`. What customers put into the two longer symbols comes apart from that in `customerInformation`: the bars as they are, and the digits and the text that they stand for by either table, where that table has them all. The symbol does not say which table was used. One group of three bars that could not be read is filled in from the check codewords. A group that is wrong is not repaired, though it could be, because worse damage would be repaired into another address. Format 00 is refused.
- **Japan Post** gives the postcode and the address. It is on only when asked for by name, [for the reason below](#wrong-text). bwip-js draws one symbol in nineteen with its start code where check character 0 belongs. The manual, etiket and Zint agree that it is a 0, so those symbols are refused.

**KIX, the code of the Netherlands, is left out.** It has the characters of Royal Mail without a start, a stop or a check, so one whose right end is covered by something light reads as another address that looks as good (9.7% of them did, with a whole number of characters covered), and nothing in the symbol shows it. Turned upside down, 43 in a million addresses read as another one too.

**Mailmark is left out** because there was no time for it.

## Wrong text

No text is accepted with less than 18 bits to vouch for it, counting what frames a symbol, which bars its characters can have, its length and its checks.

**On bars alone**, without a picture, wrong text for each million of 200,000 symbols that were damaged in one way each. None came out with one or three half-bars wrong, and none from random bars but for 25 in a million with 5 digits of POSTNET.

| Format, and digits    | 2 half-bars wrong | 4                 | 8              | Mirrored                   | Left end covered | Right end covered |
| --------------------- | ----------------- | ----------------- | -------------- | -------------------------- | ---------------- | ----------------- |
| `usps_imb`            | 10                | 5                 | 0              | 0                          | 0                | 0                 |
| `postnet`, 5 / 9 / 11 | 0                 | 1,350 / 645 / 445 | 540 / 140 / 55 | 82,540 / 103,450 / 101,235 | 0 / 985 / 1,395  | 0 / 955 / 1,505   |
| `planet`, 11 / 13     | 0                 | 480 / 430         | 60 / 25        | 102,190 / 98,780           | 0 / 1,020        | 0 / 965           |
| `rm4scc`, `anyText`   | 10                | 170               | 5              | 0                          | 1,205            | 1,685             |
| `australia_post`      | 0                 | 0                 | 0              | 0                          | 0                | 0                 |
| `japan_post`          | 0                 | 25                | 0              | 0                          | 0                | 0                 |

"Covered" is the worst case for these codes: something as light as paper lies over whole characters, so what is left is a symbol with its frame missing or, if bars at its new end happen to fit, a sound shorter one.

**The Royal Mail code has to look like an address** because of the last two columns. Of 400,000 symbols with an end covered, those that read as something shorter went from 1,595 in a million to none at the right, and from 1,295 to none at the left. This was measured with a rule a little looser than the one built.

**POSTNET, PLANET and Japan Post are read only when asked for by name.** One digit or character is all that checks them.

- **A mirror image reads as another number about one time in ten**, because it is a sound symbol in itself. No reader can tell. If a camera mirrors its picture, turn that back first.
- **One with whole digits covered at an end can read as a sound shorter one.** `lengths` says which lengths to expect. Where only one is in use and only that one is named, it cannot happen. The figures above are of any number of digits covered. Where what is left has exactly the length of one that is accepted, 1 in 25 comes back: 23,764 of 600,000 symbols of 9 and 11 digits that were cut to 5.
- **Spots on two neighbouring characters of a Japan Post symbol can make two others whose sum is the same**, and then the check character fits. Six of nine points were enough for a cell at first, and 11 of 10,681 that read were another address, of 85,635 drawings with two to eight spots of ink or paper within seven columns. Eight of nine are asked for now. Of 72,589 such drawings 5,728 were read right and none as another address. The version before, which asks for eight as well, read one wrong and 6,345 right of 79,460. So none in fewer drawings does not show that the weakness is gone, and the format stays off by default. Of the Royal Mail code, which the same spots were drawn on, none was wrong.

**On pictures**, drawn and decoded with 120 ms or, for the formats asked for by name, 400 ms. All but the last row are of an earlier version of the layout, and with Japan Post among the default formats. With the present one and 400 ms, 8,928 drawings of forty such kinds gave no wrong text with the same four formats, and 3,233 none with all six and `anyText`. The two versions before gave none either on the same kinds, in 9,107 and 9,916 with the four and 3,358 and 3,516 with all.

| What                                                                                  | Drawings | Default formats | `postnet`, `planet`, `anyText` |
| ------------------------------------------------------------------------------------- | -------- | --------------- | ------------------------------ |
| Noise, fences, combs, rulers, random bars, narrow text, edges of linear barcodes      | 10,400   | 0               | 0 of 5,200                     |
| Blurred, small, grainy, dim, slanted, round a bottle, spotted, a stripe over the bars | 10,400   | 0               | 0 of 2,600                     |
| One end under something as light as paper, or both                                    | 4,600    | 0               | 2 of 1,117                     |
| A reflection that whitens one end, or both                                            | 3,500    | 0               | 2 of 863                       |
| The image ends in the symbol                                                          | 1,150    | 0               | 0 of 312                       |
| Upside down                                                                           | 1,150    | 0               | 0 of 278                       |
| Mirrored                                                                              | 1,150    | 0               | 14 of 183                      |
| Two to eight spots of ink or paper within seven columns, mostly on Japan Post         | 72,589   | 0               | `japan_post`: 0                |

The last column is of other drawings, of which there were fewer, and its figures are of the formats that it names. The mirrored ones are of `postnet` and `planet` alone, because none of `rm4scc` was read. The symbols that were read wrong are those described above: a shorter one that is sound, and a mirror image. All of these are with dark bars looked for. With light ones looked for on 1,500 drawings of rulers, random bars and sound symbols, a ruler with a longer mark every five was `777777777` in POSTNET, which is why one digit over and over is refused now. Nothing else was read.

**On images of other things**, with an earlier version too, nothing was read in 1,500 that were picked from our other sets, neither with the default formats and no time limit nor with every format, `anyText` and a second for each. Neither was anything in Dynamsoft's 319 images of KIX, whose characters are those of the Royal Mail code.

## The detector

It reads a symbol as a matrix of three rows and as many columns as there are bars. The middle row is dark in every column, and the other two say which kind each bar is.

1. **Ink** (`ink.ts`). Each pixel, averaged over three by three, is compared with a small square round it. The shared threshold goes by blocks that are mostly paper, and calls the blurred gaps between bars ink. On blurred drawings and on grain this one was much the better.
2. **An even pitch** (`finder.ts`). Lines are followed across the image in sixteen directions, four pixels apart. Of each dark run only the middle is kept. Sixteen middles in a row are taken together: each is an arrow that says where in a pitch it is, and if the arrows add up to one that is nearly as long as all of them, the middles stand at that pitch. A bar that the line missed is an arrow less. A few changes of pitch along the line are tried as well, for symbols seen from the side.
3. **The line** (`layout.ts`). A scan line leans from the symbol. So trial lines are laid through the place at steps of a degree, each with its columns square to it, and for each distance from a trial line it is counted in how many columns there is ink. Along the right one that is all of them in the middle row, a part above and below, and none beyond. Along any other it is smeared out. The one with the sharpest counts is taken. It is then turned and bent by parts of a pitch for as long as the counts get sharper, which is how a bent symbol is followed. A column is always at a right angle to the line where it crosses it, so there is one direction and not two. How far beside the line the middle row is follows from the same counts. Nothing is decoded to choose.
4. **All columns.** The places of all columns are fitted to the middles of what is dark along the middle row, in one least-squares fit that may bend twice. Then the columns that are there are counted again a little way out on both sides, and the fit and the line are made anew from all of them, until there are no more. Nothing is asked of the symbol until then.
5. **The rows.** Once, when all columns are known, the counts over them give the edges of the three rows, where they step from nearly all to a part and from there to none. They hold for the whole symbol. Without such steps it is no symbol. The places of the columns are then fitted once more, to what is dark in all three rows. That changes the places alone, and it is worth 14 of 936 drawings: more are read that are bowed or have bars that lean, and a few less with much grain or blur, or at two and a half pixels.
6. **The cells.** Nine points round the middle of each cell, the same for every column, are looked up. Six of them dark is a yes, three or fewer a no, and anything between is a bar that was not read. For Japan Post it takes eight, and one or none. Australia Post can do without one or a few of its bars. The Intelligent Mail barcode takes one that was not read for a short one, and its checks say whether it was. The others need all of them.
7. **Room.** Nearly all places halfway between columns have to be free of ink, and so have those up to a column and a half past each end.

An image is looked at five times: as it is, at half its size and at twice its size, with three thresholds between them. One of more than 1.5 megapixels is made smaller first, and is then looked at with two thresholds at each size up to its own. The second threshold is what reads a card with a picture printed behind the bars.

Lines are searched four pixels apart. The smallest drawings that read, with an earlier version, were of a PLANET symbol five pixels high and, of the default formats, one of the Intelligent Mail barcode six pixels high, both with 2.6 pixels from bar to bar. At 2.4 none did, however high they were.

### What was tried

- **The shared threshold**: see above.
- **Eight directions instead of sixteen, with 24 middles.** A line that leans by up to 11 degrees leaves the symbol before it has met so many bars.
- **One straight fit to the columns.** A symbol seen from the side, or round a tube, was lost in about three cases of four. Nearly all of them read with the fit that bends and with smaller steps outwards.
- **Places noted at the first point past an edge**, for both edges, without taking the half step off again. It put every column a little late. That was hidden on drawings and lost real scans.
- **The middle row looked for anywhere within four and a half pitches of the line.** Whatever was printed above or below pulled the line away, and 48 of 441 images were lost. It is looked for within a pitch and a half.
- **Larger turns of the line.** The steps by which a line is turned once grew with the size of the picture. Now they are the same part of a pitch in any. With that the drawings that read went from 648 to 665 of 936, and the images worked on from 442 to 437 of 495 with no limit, and from 357 to 363 with 120 ms. Some images were gained and more were lost. We kept the smaller turns because what is read should not hang on how large the picture is, and did not choose the steps again to win the lost ones back.
- **Looking for a missing bar a little to either side** while going outwards. It found things past the ends.

## How well it reads

| Set                                                        | Images | Read, no limit | Read, 120 ms | Misread |
| ---------------------------------------------------------- | ------ | -------------- | ------------ | ------- |
| _Worked on:_ [Dynamsoft][dynamsoft], POSTNET               | 142    | 129            | 113          | 0       |
| _Worked on:_ [Dynamsoft][dynamsoft], Royal Mail            | 144    | 128            | 114          | 0       |
| _Worked on:_ [Dynamsoft][dynamsoft], Intelligent Mail      | 155    | 134            | 99           | 0       |
| _Worked on:_ [Dynamsoft][dynamsoft], beside other barcodes | 32     | 28             | 21           | 0       |
| _Worked on:_ scans of American mail from Wikimedia Commons | 22     | 18             | 16           | 0       |
| **Held out:** Dynamsoft, POSTNET                           | 176    | **158**        | **135**      | 0       |
| **Held out:** Dynamsoft, Royal Mail                        | 174    | **158**        | **153**      | 0       |
| **Held out:** Dynamsoft, Intelligent Mail                  | 163    | **138**        | **105**      | 0       |
| **Held out:** Dynamsoft, beside other barcodes             | 26     | **20**         | **16**       | 0       |
| **Held out:** scans of American mail                       | 19     | **13**         | **10**       | 0       |

Each set was split in two by a hash before any image was opened, and the second half was scored when the decoder was finished. An image counts as read when the text that comes back is one of those in it. Before, the bench counted symbols, and the decoder then read 603 of the 705 that were held out, in two runs with the rule that one digit over and over is refused in between. Then the line, the columns and the rows were settled in the way described above, which was tried on drawings and on the images worked on, and the third run read 483 of the 558 images with no limit and 419 with 120 ms. The fourth, in the table, came after the line was given smaller turns and the clearer cells of Japan Post were looked up only where that format is asked for. It read 487 and 419. Nothing was changed for what any of the four showed, but a set that was scored four times says less than one that was scored once. The limit of 120 ms was with sixteen decoders at work at once, where each is slower than one alone. Of the 441 images of Dynamsoft's with one kind of barcode that were worked on, a script apart from the bench counted 396 before the line, the columns and the rows were settled in this way, 395 after it, and 393 with the smaller turns. All formats were asked for by name, with `anyText`, because 233 of the 445 texts in Dynamsoft's Royal Mail symbols are not the shape of an address. With its default formats, the decoder refuses those.

Of 140 of Dynamsoft's images in which an earlier version missed something, 57 are seen at a slant, 27 have something over the bars and 26 are several of those things at once. In some there are a good many symbols. The bench takes any one of them for an image that was read, because that is what the decoder returns.

**What pictures there are.** Dynamsoft's sets are made by a program. Of real mail, Wikimedia Commons has postcards that the Digital Public Library of America scanned, and envelopes that were collected for their franking marks: 41 pieces with POSTNET or Intelligent Mail barcodes, one of them with a PLANET barcode as well. Most were sent to one of two places, so they are less varied than their number suggests. Only the ZIP code could be checked, because that is what is written on them. The number of the PLANET barcode is not, so no real PLANET symbol was checked against a printed number. BarBeR, a collection of photographs that is said to hold some of these codes, needs an account and was not used. Of Australia Post and Japan Post we found nothing at all, and of the Royal Mail code nothing but Dynamsoft's.

**Drawings**, 36 in each of 24 conditions, six of each format, seven pixels from bar to bar unless it says otherwise, and with no time limit. All of them read as they are printed, at three pixels from bar to bar, turned between two of the directions that are looked in, seen from the side by 40 degrees, from the side by 20 degrees and from above by 40, with nine tenths less light on one side and some grain, with grey levels off by up to 40, bowed with the middle two bars higher than the ends, and with bars that lean by 5 degrees. None was misread. These are the others:

| Of 36                                                                                                   | Read |
| ------------------------------------------------------------------------------------------------------- | ---- |
| 2.5 pixels from bar to bar                                                                              | 22   |
| Seen from the side by 55 degrees                                                                        | 23   |
| From the side by 50 degrees and from above by 30                                                        | 33   |
| Bent by up to 30 degrees from the middle to the edge                                                    | 32   |
| By up to 45 degrees                                                                                     | 25   |
| Bowed, with the middle four bars higher than the ends                                                   | 15   |
| Blur, with a standard deviation of 0.25 of a pitch                                                      | 35   |
| 0.3                                                                                                     | 2    |
| Grey levels off by up to 80                                                                             | 28   |
| Bars that lean against the line by 10 degrees                                                           | 29   |
| By 15 degrees                                                                                           | 14   |
| By 20 degrees                                                                                           | 3    |
| One bar missing: all six of Australia Post, and two Intelligent Mail barcodes whose bar was a short one | 8    |

Short symbols are the worst on a curve: the Royal Mail code has 42 bars or so and the shortest POSTNET 32, and the same turn over fewer bars changes the pitch faster.

**Time.** All of this was measured with an earlier version. With the default 120 ms, patterns made to be slow, from 40 by 12 pixels to 24 megapixels, were over by 4.6 ms at most, looking for both polarities or for one. Halving a large image is one step that nothing interrupts, and at 24 megapixels it is the longest: with a limit of 10 ms, that was overrun by 27 ms. It is shared with the other decoders and was left as it is. With no limit the slowest was an image full of bars two pixels wide, one every four. It took 60 seconds at 24 megapixels and 31 at twelve. So give a limit to a decoder that gets images from strangers. A clean picture takes 2 to 40 ms.

## Limits

- **Every bar has to be seen.** There is no error correction to speak of, or it is left alone because it would repair worse damage into another address.
- **Bars that touch are not read**, and bars that lean against the line are lost when they lean by much. Of 36 drawings with bars leaning by 5 degrees all read, by 10 degrees 29, by 15 degrees 14, and by 20 three. Some of the sprayed ones on real mail do lean.
- **Something printed within a bar and a half of either end**, in the height of any of the three rows, loses the symbol.
- **Two symbols over each other** do not read.
- **Blur of a third of a pitch**, and less than three pixels to a bar.
- **It returns one symbol per image**, the first that reads.

[dynamsoft]: https://github.com/Dynamsoft/datasets-from-dynamsoft
