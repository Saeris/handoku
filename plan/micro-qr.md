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
