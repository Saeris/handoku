# MaxiCode

Built, in `src/maxicode`, and exported as `@saeris/handoku/maxicode`. The first half of this page is about turning modules into text, the second about finding a symbol in an image and what came of it.

Nothing here has been checked against ISO/IEC 16023, which is sold and which we have not read. What was relied on is what the two encoders the tests use write, published descriptions of the format, and the test images of ZXing and zxing-cpp with the text they come with. Where a rule rests on less than two of those, it is said below.

## Modules to text: what was built

- **The one size there is**, 33 rows of 30 and 29 hexagons in turn. The order of the bits goes by rule for all but the first nine codewords, so only those are a table.
- **Modes 2 and 3**, which are on parcels and have a postcode, a country and a service class as fields of their own, and **modes 4 and 5**, which are for any text. Mode 6 programs a reader and returns `null`, because it holds settings and not text.
- **All five character sets, with every latch and shift**, nine digits written as one number, and ECI. Structured Append is reported and not reassembled. Bytes without an ECI are read as UTF-8 if they are valid and some are above ASCII, and as Latin-1 otherwise, as in the Aztec decoder.
- **Error correction in GF(64)**, of three blocks: the primary message by itself, and the secondary message as two that alternate.

What is not defined is refused and not skipped: a code that no set has, a shift within a shift, a message that ends in the middle of a number or a shift, padding with something after it, a number of ten digits, a country or service class above 999, and a postcode with characters it cannot have. Neither encoder writes a shift within a shift, and what to go back to after one is not agreed on.

### Where the fields of a carrier go

`carrier` has them apart. `value` has them too, each with a group separator after it: behind the header of a transport label (`[)>`, `01` and the year) if the message starts with one, and first otherwise.

They could have been left out of `value`, which would then be only the secondary message. They are in it because the label is a list of fields that starts with these three, and the symbol takes them out only to save room and protect them better: with them back in place `value` is the message that was meant. ZXing and zxing-cpp do the same, so what parses their text parses this. The segments mark that part as `carrier`, so it can be taken out again.

The postcode in `value` is as long as it was encoded, filled up with spaces in mode 3, and in `carrier` the spaces are gone.

## Wrong text

**No block of the secondary message is accepted with less than 18 bits to vouch for it**, which a random one passes once in 262,144 tries. **The primary message needs 23**, which a random one passes at most once in 14 million tries. It has ten check codewords and not twenty or 28, so damage that is past repair ends up at the very floor far more often, and it holds what a parcel is sorted by.

**A guess has to leave more.** Only one grid is what the rings and marks say. Every other one is a guess, and each is one more chance for damage to add up to a text. So the guesses in an image are counted, and what is read through the first has to leave 1 bit more than those floors, through the third 2 more, and through the one numbered `n` the logarithm to base 2 of `n + 1`. It is counted over all symbols and turns in an image together, and there are at most some 370 guesses to a symbol, which is 8.5 bits, and [5,000 to an image](#time), which is 12.3. What that leaves room for, in codewords that may be wrong:

| Block                               | Checks | Without a guess | First guesses | After that |
| ----------------------------------- | ------ | --------------- | ------------- | ---------- |
| Primary message                     | 10     | 4               | 3, up to 458  | 2          |
| Secondary, each block, modes 2 to 4 | 20     | 10              | 10, up to 39  | 9          |
| Secondary, each block, mode 5       | 28     | 14              | 14            | 14         |

The even and the odd block of the secondary message are of one size, so there is no difference between them. In mode 5 error correction runs out before the bits do, so there the guesses cost nothing. The sum of the chances still grows with the number of guesses, but only as its logarithm does: over 370 of them it is under six times that of one at the floor.

**Modules are never left out for looking unsure.** Which codewords to do without is guessed by where they are, in the two ways that the QR and Data Matrix decoders have in `src/patches.ts`. If one block of the secondary message was repaired, the other is tried without what is beside the places that were wrong in the first. That leaves 8 bits more, and those for the grid as well. If that does not read, the symbol is tried as if a square or a strip lay over it, at one place after another. All guesses of that kind in one image share one chance of 2<sup>-18</sup>, through whichever grid they are made, so there none has to leave more for the grid. The primary message is not guessed at: it is too small.

`decodeMaxiCode` still takes a mask of modules not to trust from a caller who knows more than the image shows. The decoder has none.

Five more things can go wrong. Each has an answer:

- **A mode that was repaired into another.** The primary message is ten data codewords and ten check codewords, and the mode is in the first. Damage within what can be repaired gives the right mode back, and damage past it has to pass the 23 bits.
- **Mode 5 read as another mode.** It has 28 check codewords to a block and the others 20, and what satisfies the 28 satisfies the 20 as well: the other eight would come out as text. So a block in another mode is refused if it satisfies all of 28.
- **A blank block.** Codewords of zero satisfy any number of checks, so a symbol whose rings and primary message are sound and whose rest is white or painted over would come out as nine characters and 68 carriage returns. A block of nothing but zeros is refused.
- **A primary message that belongs to nothing.** Nothing in a symbol ties the primary message to the rest, so one that error correction makes up goes with any secondary message. What is noticed is a country or service class above 999, a postcode that cannot be one, and in modes 4 and 5 anything in the two bits in front of the mode. Those are the end of the postcode of a carrier, and four encoders (bwip-js, etiket, Zint and Okapi, by their source) leave them empty where there is none. No description we found says that the bits have to be empty, and neither ZXing nor zxing-cpp looks at them.
- **Two labels in one symbol**, when a screen changes its code while the picture is taken, or one label is stuck on another. Two checks refuse some of them, and [neither can rule it out](#two-labels-over-each-other).

**What was measured.** With the decision above and no picture at all, 113.7 million matrices of modules, damaged or made up in ten ways in every mode, gave no wrong text: 54.0 million as if read without a guess, 54.0 million as if through one of the first 400 guesses and 5.7 million with codewords left out by where they are. That was before the two checks for two labels were made stricter, and so was the table below.

With drawings, turned, tilted, bent and grainy at random, half of them with rings of another size than they should be, and no time limit, each kind in all four modes as far as it goes:

| Drawn                                      | Images     | Right     | Nothing    | Wrong  | Tries without a guess | Guesses at the grid | With a part left out |
| ------------------------------------------ | ---------- | --------- | ---------- | ------ | --------------------- | ------------------- | -------------------- |
| Secondary message of random codewords      | 2,279      |           | 2,279      | 0      | 5,094                 | 1,138,741           | 42,727               |
| Primary message of random codewords        | 2,277      |           | 2,277      | 0      | 5,158                 | 45,589              | 0                    |
| All modules random, rings and marks sound  | 571        |           | 571        | 0      | 1,246                 | 11,029              | 0                    |
| Secondary message blank, all or in part    | 2,286      | 0         | 2,286      | 0      | 5,210                 | 1,156,416           | 43,668               |
| Secondary message all dark, all or in part | 2,280      | 0         | 2,280      | 0      | 5,106                 | 1,149,257           | 42,305               |
| 8 modules flipped                          | 2,280      | 2,097     | 183        | 0      | 2,881                 | 100,802             | 3,641                |
| 20 modules flipped                         | 2,284      | 1,402     | 882        | 0      | 3,606                 | 347,009             | 11,108               |
| 40 modules flipped                         | 2,288      | 9         | 2,279      | 0      | 5,159                 | 531,396             | 12,229               |
| A square over it                           | 2,286      | 383       | 1,903      | 0      | 4,539                 | 89,894              | 1,127                |
| Two damaged ones side by side              | 569        | 421       | 148        | 0      | 1,564                 | 153,638             | 2,353                |
| One over a part of another, lined up       | 570        | 261       | 298        | 11     | 1,050                 | 72,000              | 2,239                |
| **Together**                               | **19,970** | **4,573** | **15,386** | **11** | **40,613**            | **4,795,771**       | **161,397**          |

All eleven are two labels lined up exactly on each other, with the primary message of one and the rest of the other. Nine of them read without a guess, so what a guess has to leave over does not help there. Of the 4,573 that read rightly, 3,748 did without a guess, 724 through one and 112 with a part left out, if the eleven are counted with them.

Once the checks for two labels were stricter and the rings were pulled to size, 9,643 more of the same kinds were drawn, with 19,560 tries without a guess, 2,168,707 guesses at the grid and 77,327 with a part left out. Of the 9,372 that were not one label over another, none read as anything it did not say. Of the 271 that were, 3 did.

### Two labels over each other

The two blocks of the secondary message alternate all over the symbol, so they are always repaired to the same label. But the primary message is all in the middle, has error correction of its own, and can come from the other label. **MaxiCode has nothing that ties the two parts together**, so if the middle of one label lies whole over another there is nothing wrong to see, and no reader can tell. A disc with a radius of about 8.5 modules is enough for that.

What can be seen is what was wrong before it was repaired, and both checks go by that. They refuse a symbol and do nothing else:

- **What is wrong goes by blocks and not by place** (`src/agreement.ts`, as in the other decoders). Damage spoils the module beside a wrong one as easily in another block as in the same codeword, and two labels do not. The other decoders refuse a symbol above 10 bits of that round about and 5 up and down, and after a guess above 6 round about. Here it is always 6 round about.
- **Next to nothing is wrong in the primary message, and much right beside it** (`src/maxicode/two-labels.ts`). Each module of the primary message is taken to be as likely to be wrong as the secondary ones within 2.5 modules were. If far fewer were than that comes to, by more than 10 bits, the symbol is refused. If more were, that says nothing.

Of about 2,430 symbols of each kind with a patch over them, 4 were lost to the two, and 5 of as many with a patch and on a tube. Of those that were flat, slanted, curved or grainy, none was.

What is left, of drawings of two labels over each other. The upper one covers some of the first rows, or only the middle:

| Two labels of one mode                                  | Images | Without the two changes | Now   |
| ------------------------------------------------------- | ------ | ----------------------- | ----- |
| Mode 2, short text, rows, right on each other           | 844    | 109                     | 92    |
| Mode 2, short text, rows, 0.4 of a module apart         | 823    | 96                      | 72    |
| Mode 2, short text, rows, 0.5 of a module apart         | 787    | 35                      | 23    |
| Mode 2, short text, rows, 0.7 of a module apart         | 876    | 1                       | 1     |
| Mode 2, short text, rows, turned by 1°                  | 629    | 88                      | 63    |
| Mode 2, short text, rows, turned by 2°                  | 658    | 8                       | 7     |
| Mode 2, short text, rows, turned by 3°                  | 652    | 0                       | 0     |
| Mode 2, short text, rows, 0.95 times as large           | 1,100  | 18                      | 11    |
| Mode 2, short text, rows, 0.97 times as large           | 1,144  | 151                     | 98    |
| Mode 2, short text, rows, 1.05 times as large           | 1,118  | 95                      | 75    |
| Mode 2, long text, rows, right on each other            | 828    | 0                       | 0     |
| Mode 4, 20 characters, rows, right on each other        | 2,609  | 244                     | 181   |
| Mode 5, 20 characters, rows, right on each other        | 3,520  | 180                     | 110   |
| Mode 2, short text, middle, up to 0.4 of a module apart | 3,987  | 2,340                   | 2,332 |
| Mode 2, long text, middle, up to 0.4 of a module apart  | 2,145  | 974                     | 418   |
| Mode 4, long text, middle, up to 0.4 of a module apart  | 2,855  | 1,610                   | 1,306 |
| Mode 5, long text, middle, up to 0.4 of a module apart  | 1,557  | 853                     | 221   |

So it takes two labels within about half a module, one or two degrees and 5% in size of each other, and the checks catch a part of them. **With a short text and only the middle of the other label they catch nothing**: the rest of both symbols is the same padding, so hardly anything round the middle is wrong. Two labels of different modes gave 7 of 2,899, all with a short text in mode 4.

A stricter limit for the second check, of 8 bits, was tried, and so was giving up on every other guess once a symbol had been refused. The latter took away another 12 to 17% of the mixtures, and 2% of the symbols with a patch over them, which read right. It was left out. Whoever has to be sure compares the postcode and country with the address in the message, as [the README](../README.md#two-labels-over-each-other) says.

### A sound symbol that says something else

If the primary message is not damaged but _written_ with another mode, all its checks included, the result is a sound symbol that says something else, and reads if its fields make sense: from 2 to 3 and to 4, and between 3 and 4. A symbol of mode 5 written as another, and any other written as 5, is refused.

## What the encoders disagree on

The tests use bwip-js and etiket. 75,895 texts written by one or the other came back as they were. No difference was found that a reader has to take sides on, as there was for Aztec. What did differ, or was missing:

- **How large the light middle of the rings is.** bwip-js draws it with a radius of 0.58 modules, and in some of ZXing's test images it is 1.09. The outside of the rings is the same in both, so the three dark rings and the two between them share what is left. The decoder measures it for each symbol.
- **How a long number is divided.** After `ABC `, bwip-js writes twenty digits as two characters and two numbers of nine, and etiket as two numbers and two characters.
- **A carrier with no message** is refused by both: bwip-js stops with a type error and etiket says so. So nothing here has read one that an encoder made.

## Pixels to modules: how it works

1. **Threshold** at up to four scales, from one of at most 1.5 megapixels. If nothing reads, look again for bullseyes with something over a part of them, then with a threshold that compares a pixel with its near surroundings, for blur, and then in the image at twice its size, for modules under two pixels. This only proposes places to look. Everything after step 3 works on the grey image.
2. **Find bullseyes**: the light middle, all three rings on one side of it and the innermost on the other, in even runs along a row, and then across in all eight directions. The second time five of the eight will do, but the modules have to be three pixels and the runs more even.
3. **Follow the rings** in 64 directions, by the middle of each dark and light one. Blur and spread ink move the two edges of a ring opposite ways, so its middle stays where it is. Directions in which the rings are not evenly apart are left out, which is what makes a scratch or a sticker harmless. One fit to all points gives the slant and the perspective, for circles that share a middle do not look as if they did from the side.
4. **Check the rings in the grey image**, and drop what does not explain at least 0.35 of the differences there.
5. **Turn the grid**, 240 steps round and mirrored as well, until the 18 marks round the rings agree. Four of the 18 may be wrong, and up to four ways to turn it are followed up.
6. **Lay one grid over the whole symbol.** One camera is moved, four times over, until the edges that are printed on every symbol are where the image has them: the six edges of the rings, at 48 places round each, and the sides that a dark mark and a light one share. Ink that has spread moves all of them the same way, which is allowed for. So is [the size of the rings](#how-large-the-rings-are). The outermost edge is only looked at where no module comes near it, and the sides of marks only where no data does, so nothing that a symbol says has a part in where its modules are taken to be.
7. **Sample and decode**, first as it is and then with blur taken out. How light falls on the symbol and how blurred it is are made out once, through this grid.
8. **Guess at the rest, from a fixed list.** All of what a grid is laid by is within seven modules of the middle, and the corners are twenty away. So how much a flat symbol leans hardly shows, and neither does it show whether it is flat. First come the grid that has the rings as large as they should be, for blurred images in which there is no telling, and the eight leans nearest to each of the two, by 0.45 modules at the edge of the symbol. If the primary message cannot be read through any of those, that way to turn it is given up. Otherwise the symbol is laid on surfaces that curve one way, from the list that the other decoders use (`src/shapes.ts`): all 16 ways to curve and eight of the turns, 128 in all, in four rounds with the likeliest first. Each has its camera moved once to the same edges, with the size of the rings left open again, and is put in order by how well the rings and marks show through it. They show about as well through one that is somewhat off, so all of them have their turn. In between come the leans that are left, 32 in all, and last the best 24 surfaces again, with eight leans each.

The hexagons are never looked for as such, and no part of the grid is placed by what is near that part. Error correction says which grid is right.

With `SHAPES.isOn` in `src/shapes.ts` set to `false` there are no surfaces, and the leans are what is left to guess at.

### How large the rings are

**The rings do not say how large the modules are.** Printers draw them to a size of their own: on the photographs of parcel labels they are about 5% wider and 1.5% higher than they should be next to the modules, and in some of ZXing's test images 2.5% and 1.4%. The rings are most of what a grid is laid by. If they set its size as well, 5% too much is three quarters of a module at the edge of a symbol, and nothing reads.

So how much wider and higher they are is settled along with the camera. They count for where the symbol is and how it leans, and the marks round them for how large its modules are. A weak pull, 3% of what the edges of the rings weigh themselves, keeps them near the size they should be. Where the marks show, it moves nothing by more than half a percent, and in a blurred image it is what keeps the size from wandering off: of 6,778 hard drawings it read 53 more. A symbol round a tube looks narrower than it is, which the size of the rings would otherwise make up for, so every surface settles it anew.

The images worked on do not show this, because all of them read either way. Our own drawings have rings of different sizes for it, and so do the tests.

## What it reads

The sets worked on are small, say little, and were all read early:

- **26 images are 16 different pictures.** Six are the same in ZXing and zxing-cpp, pixel for pixel, and four photographs are there twice, once cut out and once with more round them.
- **The twelve pictures with a label were all drawn by a program**, straight and clean. The four photographs come without their text, and what they say is only what this reader made of it. So they prove nothing about what it reads. The bench lists them by themselves and leaves them out of the total, which is 18 images.
- **None is of mode 3.** The one called MODE3 is a symbol of mode 2, and so are the ones called MODE4, MODE5 and MODE6. Of the twelve, six are of mode 2, five of mode 4 and one of mode 5, and the photographs are of mode 2. Mode 3 has only been read as the two encoders write it.

All of them read. So most of the work went by images of our own drawing. These had not been drawn before, 40 of each kind, and none was misread:

| Kind                                                                                                | Read of 40 | With 120 ms |
| --------------------------------------------------------------------------------------------------- | ---------- | ----------- |
| Plain, small, at a slant of up to 57°, with ink that has spread, mirrored, faint, glare, compressed | 40 each    | 40 each     |
| With a covered corner, motion blur                                                                  | 40 each    | 40 each     |
| On a gentle curve (21° to 39° at the sides)                                                         | 40         | 33          |
| Light on dark                                                                                       | 40         | 36          |
| With print around it                                                                                | 40         | 39          |
| Grainy                                                                                              | 39         | 34          |
| 1.7 to 2.5 pixels to a module                                                                       | 37         | 35          |
| Rings partly covered                                                                                | 24         | 20          |
| On a tight curve (39° to 48° at the sides)                                                          | 23         | 17          |
| Strong blur, by 0.35 to 0.65 of a module                                                            | 18         | 11          |
| A stripe across the middle                                                                          | 18         | 12          |
| Small, grainy and on a tight curve at once                                                          | 4          | 2           |
| **Together, of 840**                                                                                | **723**    | **679**     |

The last column depends on how busy the computer is. The version before the review read 720 of the same drawings without a limit, and 677 with 120 ms in the same run as these.

How tight a curve may be depends on how clear the picture is. Of 60 grainy drawings of 2.3 to 4.3 pixels to a module, round a tube that turned them by 34° to 57° at the sides, 24 read.

### What the grid costs

**Symbols round a tight tube are read half as often as they could be.** Of the 60 drawings above, 34° to 57° at the sides and grainy, 24 read. An earlier grid, which bent as it went out from the middle and went by the edges of the data, read 54 of them. That is a loss, and it comes with going by nothing but what is printed on every symbol: so near the middle that hardly says how tight a curve is.

**Blurred symbols are read less often too.** Of 1,572 blurred drawings in a review, 578 read with this grid and 737 with the earlier one. The edges of data modules are most of what a blurred picture has to go by, and this grid does not look at them. What was changed after that review, the weak pull on [the size of the rings](#how-large-the-rings-are), read 498 of 1,346 others where the version it looked at read 478, which is a small part of the loss.

**The corners are less exact than the modules.** They are twenty modules from the middle, and everything a grid is laid by is within seven. On the drawings, the furthest corner was off by 0.3 of a module at the median and by 0.75 or more in the worst tenth. The worst are all on a curve, where 3.8 modules is the most that was seen and more than a third are off by over one. That does for drawing over the picture. It does not for straightening the picture or measuring in it.

**Tight, small and grainy together is the weak spot**, because then the marks do not say which surface it is, and there are more surfaces to go through than there is time for.

### How small it reads

Of 40 symbols turned at random and slightly blurred:

| Pixels to a module | Read |
| ------------------ | ---- |
| 1.4                | 4    |
| 1.5                | 17   |
| 1.6                | 31   |
| 1.7                | 35   |
| 1.8                | 40   |
| 2                  | 40   |

None was misread. A symbol is 30 modules wide, so 1.7 pixels to a module is about 50 pixels across.

## Held-out sets

Dynamsoft's made-up images and its photographs of UPS labels were not looked at until the decoder was first finished. **They are no longer unseen**: they have been scored seven times, and the last three after something was learned from half of the photographs.

1. When it was finished.
2. After the [blank block](#wrong-text) was refused.
3. After a review: more asked of the primary message, rings given up on early, dark on light only.
4. With one grid for the whole symbol and guesses from a list, and no modules left out for looking unsure. It took the rings to be as large as they should be, and 39 photographs that had been read were lost.
5. With [the size of the rings](#how-large-the-rings-are) left open. To find out what was wrong, the 27 photographs of five of the ten labels were looked at, those with the lowest tracking numbers. The 25 of the other five were not, and are counted by themselves.
6. After another review: two labels refused sooner, the rings pulled to size, and without the leans that are further off, which hardly read anything more on drawings. One photograph was lost, one of the 25. We looked up which guess had read it, and it was such a lean.
7. As it is now, with those leans back.

| Set                              | Images | Symbols | 1   | 2   | 3   | 4   | 5   | 6   | Now | Misread, each time |
| -------------------------------- | ------ | ------- | --- | --- | --- | --- | --- | --- | --- | ------------------ |
| Dynamsoft, made up               | 342    | 470     | 454 | 454 | 453 | 449 | 435 | 435 | 435 | 0                  |
| Dynamsoft, photographs of labels | 52     | 52      | 48  | 48  | 49  | 10  | 49  | 48  | 49  | 0                  |

All 27 photographs that were looked at read, and 22 of the other 25.

**Leaving the size of the rings open cost 14 of the made-up symbols and gave back 39 of the photographs.** The made-up ones have rings as large as they should be, and where something covers a part of them or of the marks there is less to settle two more numbers by. Pulling the rings to size did not change that: it read four other images and lost four. The three photographs that are missed are all of one label, which is creased and shiny.

With no budget the median was 37 ms and the worst 4.2 s, on twelve threads at low priority. With the default 120 ms, on two threads, 408 and 27 were read, with none misread and 142 ms at the worst. How many photographs that is depends on how busy the computer is: 32 were read the time before. On one thread and in turn, the version before that review and this one read as many as each other.

**It is a narrower set than it looks.** The 52 photographs are of 10 different labels. Dynamsoft's labels also leave out the separators, so nothing here checks those. Two of the photographs show a second parcel, whose label is read too and is not in the annotations. The bench counts those apart, and looks for the annotated one as well.

What was missed among the made-up images, by the name of what was done to them:

| Done to them                     | Images | Missed |
| -------------------------------- | ------ | ------ |
| Something over a part of them    | 25     | 11     |
| Several things at once           | 31     | 6      |
| Blur repeated, the two strongest | 7      | 4      |
| Blur, the strongest of three     | 9      | 2      |
| Motion blur, the strongest       | 2      | 1      |
| Seven others, one image each     |        | 7      |

That is all 31 images, with 35 symbols.

## False reads

1,500 images from the other sets, the first in the order of the MD5 of their path, with a second for each, gave no reading at all. Among them are Aztec symbols, whose bullseye is square but has the same rhythm along a row.

The first run ever made listed two from ZXing's folder of unsupported formats. They are photographs of MaxiCode symbols, rightly read, and are in the sets worked on now.

## Light on dark

**It is only looked for if it is asked for**, which is not what the other decoders do. MaxiCode is printed on labels by the carrier, and what descriptions of it we have read show it dark on light.

No real one the other way round was found. Looking only for light on dark, with 600 ms for each, nothing read in 393 images that have a symbol. Those are the sets worked on and the held-out ones, without the four images from the folder of unsupported formats and the 23 that have symbols of several formats.

Looking for both takes a second search of each view where the first finds nothing, so it is the image without a symbol that pays for it: over 70 from our other sets, with no budget, the median was 270 ms with both and 81 ms with dark on light alone. That was measured before the grid was made anew, which an image without a bullseye never gets to. `polarity` can still ask for either or both, and all 40 of our own drawings of light on dark read that way.

## Time

The deadline is looked at at every row while bullseyes are looked for, and every 50,000 pixels along one that is longer, before every grid that is laid or read, after blur is taken out, and within the error correction. What is not interrupted, longest first, is thresholding the image once, making a smaller copy or the negative of it, and turning the grid. A test goes through all of these and fails if two follow each other without a look at the clock.

The worst of five times with the default budget of 120 ms, on one thread at low priority, for blank and grainy images, noise, checks, sheets of rings, sheets of symbols with spoilt data, and sheets of a symbol on a tight curve:

| Size                 | Worst  | Pattern |
| -------------------- | ------ | ------- |
| 200x150 to 1920x1080 | 122 ms | blank   |
| 4000x3000            | 148 ms | blank   |
| 12,000,000x1         | 176 ms | blank   |
| 1x12,000,000         | 174 ms | noise   |

**At twelve megapixels the overrun is that of thresholding**, which is 70 to 90 ms in one step, shared with the other readers. How far it goes over depends on when that starts: a review measured 129 to 195 ms for plain images of 4000 by 3000. With that review's patterns the code as it is now took 121 ms at the most up to 1920x1080, 123 at 4000x3000 and 162 for 1x12,000,000.

**Bent symbols take the time.** To lay a surface and look at how the rings and marks show through it takes about 0.6 ms on one thread of a desktop, and to read through one about 0.5 ms, however large the symbol is in the image. A symbol whose primary message is sound and whose rest is past reading goes through all of the guesses, and that takes 0.4 to 0.8 s for each, several times the default budget. Of the drawings above, half took under 25 ms without a budget, nine in ten under 200 ms, and the worst 2.9 s, on fourteen threads.

Two things keep that to symbols. A way to turn the grid that shows no primary message through its first eighteen grids is given up, and so is every other way but the best one after its second grid. And the light and the blur are made out once for each way to turn it, and not again for every guess.

**With no budget, an image made to waste time can take many seconds.** No more than 5,000 guesses are made in one image, whichever symbols they are for. The most that any of our own drawings came to is 1,404, and the most that one needed to read is 1,350, so that takes nothing away. What takes no guess is still looked at after that: every place that looks like rings has a grid laid on it and read twice, and that is what grows with the size of the image. A review found the worst case, sheets of light rings on a dark ground whose centres are ten modules apart. Between them is much that looks like rings again.

| Three pixels to a module, no budget                 | Before the limit | Now    |
| --------------------------------------------------- | ---------------- | ------ |
| Light rings ten modules apart, 320x240              | 15 s             | 7.2 s  |
| Light rings ten modules apart, 640x480              | 75.5 s           | 18.6 s |
| Light rings ten modules apart, 1280x960             |                  | 47.9 s |
| Symbols whose secondary message is spoilt, 640x480  | 13.7 s           | 4.8 s  |
| Symbols whose secondary message is spoilt, 1280x960 |                  | 5.4 s  |
| Symbols with one block of that spoilt, 640x480      |                  | 4.1 s  |
| Dark rings, 640x480                                 |                  | 3.5 s  |
| Noise, 640x480                                      |                  | 1.3 s  |

The two figures for light rings before the limit are the review's.

## Limits

- **The light middle has to be in view**, and so have most of the rings. They are all there is to find a symbol by.
- **Rings that are partly covered are looked for at three pixels to a module and up.**
- **Very faint print under a shadow is missed.** The check of the rings compares them with one level for dark and one for light. If the shadow changes the image by more than the print does, it takes the rings for none.
- **Tight curves.** The surfaces on the list bulge and curve one way. Hollow ones are left out, because no label lies on the inside of a tube, and creases are on no list: they are not smooth, and nothing here follows them.
- **Marks that are covered** leave less to lay the grid by, and what is left has to do for the whole symbol. Of drawings with a stripe or a patch over the middle, about half read.
- **Two labels over each other** can read as a mixture, as said [above](#two-labels-over-each-other).
