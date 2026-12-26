# Data Matrix

The first half is built: the modules of a symbol to its text, in `src/datamatrix`, proven against encoders with no pixels involved. Nothing exports it. The second half, finding a symbol in an image and sampling it, is next.

## What was built

- **Reed-Solomon in any field** (`src/qr/galois.ts`, `polynomial.ts`, `reed-solomon.ts`). A field is a value holding its size, its first root and its operations. Data Matrix's is the size of QR's with another polynomial, and its roots start one power later. The fields Aztec needs are tested as well. The repair uses only those operations and never XOR, so PDF417's prime field needs an implementation of `Field` and nothing else: a throwaway GF(929) repaired 500 of 500 blocks at the limit of the code. The files stayed in `src/qr` because moving them would have touched more than changing them did.
- **Every ECC 200 size**, 24 squares and 6 rectangles, and the 18 rectangles of DMRE (ISO/IEC 21471), which are table rows and nothing more.
- **All six modes**, GS1 and AIM marks, macros 05 and 06, ECI, and Structured Append, which is reported and not reassembled. Text without an ECI has its character set guessed as for QR. A reader programming symbol returns `null`, because it holds settings for a scanner and not text.

## What was measured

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

## What the detector needs to know

- **Orientation.** `decodeDataMatrix` wants the solid edges of the finder on the left and at the bottom, `width` columns by `height` rows, no quiet zone. It does not look at the finder or the timing edges, so checking those is the detector's to do, and is evidence the decoder does not have.
- **Mirrored symbols are the detector's to retry**, by flipping over the diagonal from bottom left to top right. The flip leaves the finder where it is, so a square one shows no sign of being mirrored until it fails to decode. A rectangle comes out standing on end, and is not a known size.
- **Each grid tried is another chance of a false read**, about one in 860,000 for a 10x10. Any count of grids tried on a photograph multiplies that.
- **Doubtful modules go in the second argument.** Each block is tried without them first. With them, a repair has to leave 18 bits of certainty, as for QR, so erasures alone can use all but three of a block's check codewords. All of them would make every grid a valid symbol.
- **144x144 is tried with two interleavings**, because encoders disagree on which block the check codewords start from. bwip-js's comes first. The second was tested only on symbols rearranged from bwip-js's.
- **The size has to be exact.** Nothing in a symbol says what size it is, so a count that is out by one region is a different size or none.
