# What the linear decoder supports

The same split as `qr-coverage.md`, for the same reason. **Symbology coverage** is which barcode families the decoder can represent at all. **Imaging coverage** is the conditions under which a photograph of one actually decodes. A gap in the first is a missing feature; a gap in the second is a robustness problem, and they are fixed by different work.

One difference from QR matters more than any other here, and most of the design follows from it: **a linear barcode has no error correction.** A QR symbol carries Reed-Solomon, so it either reconstructs or it does not, and a wrong read is essentially impossible. These have a check digit at best, which one wrong reading in ten passes by chance. The failure this decoder is built to avoid is therefore not "no result". It is a confident wrong number, which sends a caller to look up a product that does not exist. Zero misreads outranks recognition everywhere below.

## Symbology coverage

| family           | format             | default  | what is reported                                                                               |
| ---------------- | ------------------ | -------- | ---------------------------------------------------------------------------------------------- |
| EAN-13           | `ean_13`           | **on**   | 13 digits; includes JAN, ISBN (978/979), ISSN (977)                                            |
| UPC-A            | `upc_a`            | **on**   | 12 digits, as printed                                                                          |
| EAN-8            | `ean_8`            | **on**   | 8 digits                                                                                       |
| UPC-E            | `upc_e`            | opt in   | expanded to the GTIN-12 it means                                                               |
| Code 128         | `code_128`         | opt in   | text, all three code sets, shifts and FNC4 Latin-1; `]C0`                                      |
| GS1-128          | `code_128`         | opt in   | as Code 128, `]C1`, leading FNC1 left out and later ones as `\u001d`                           |
| ITF, ITF-14      | `itf`              | opt in   | digits; fourteen of them unless other lengths are named                                        |
| Code 39          | `code_39`          | opt in   | text; check character and full ASCII by option                                                 |
| Codabar          | `codabar`          | opt in   | digits and punctuation, start and stop letters by option                                       |
| Code 93          | `code_93`          | opt in   | text, full ASCII always                                                                        |
| GS1 DataBar      | `databar`          | opt in   | 14-digit GTIN, from Omnidirectional, Truncated, Stacked and Stacked Omnidirectional; `]e0`     |
| DataBar Expanded | `databar_expanded` | opt in   | element strings run together, `\u001d` between them, from Expanded and Expanded Stacked; `]e0` |
| DataBar Limited  | `databar_limited`  | opt in   | 14-digit GTIN; `]e0`                                                                           |
| Telepen          | `telepen`          | opt in   | ASCII text, or digits by option; `]B0`, `]B1`, `]B2`, `]B4`                                    |
| Code 11          | `code_11`          | opt in   | digits and dashes, without one or two check characters                                         |
| MSI              | `msi`              | opt in   | digits, without the check digits; which ones by option; `]M1`                                  |
| Code 32          | `code_32`          | opt in   | `A` and nine digits, from a Code 39; without the name, the Code 39 as it is                    |
| PZN              | `pzn`              | opt in   | seven or eight digits, from a Code 39; without the name, the Code 39 as it is                  |
| EAN supplements  | none               | not read | the main symbol beside them is                                                                 |
| Pharmacode       | none               | not read | it has no start, no stop and no check                                                          |
| DX film edge     | `dx_film_edge`     | opt in   | film, and the picture beside it, `115-10/11A`; [notes](dx-film-edge.md)                        |

The names are the W3C `BarcodeDetector` ones. That specification has none for the DataBars, and these three are our own. A symbol on several rows is reported under the name of the same symbol on one, so there are no names for the stacked kinds. It has none for the last five that are read either. [`linear-older-codes.md`](linear-older-codes.md) is about those five, and about why Pharmacode is not one of them.

### What is on by default, and why

The default is still `ean_13`, `upc_a` and `ean_8`. Two questions decided it for each format.

**Would the evidence allow it?** This is how often ordinary picture content passes for the symbology.

| format             | structure                                                               | integrity check                                | rows that must agree | would the evidence allow it on by default?                                  |
| ------------------ | ----------------------------------------------------------------------- | ---------------------------------------------- | -------------------- | --------------------------------------------------------------------------- |
| `code_128`         | 11 modules in 6 elements, fixed bar parity, long stop                   | mod 103                                        | 4                    | yes                                                                         |
| `code_93`          | 9 modules in 6 elements, 48 of 56 patterns                              | two of mod 47                                  | 4                    | yes                                                                         |
| `databar`          | two finders, four characters in different alphabets                     | mod 79, spelt by the finders                   | 4                    | yes                                                                         |
| `databar_expanded` | finders in an order that the length decides, characters of one alphabet | mod 211, and text that has to parse to the end | 4                    | yes                                                                         |
| `databar_limited`  | 45 runs that fit, paper on the right, one of 89 patterns in the middle  | mod 89                                         | 4                    | yes                                                                         |
| `itf` (14)         | two wide in five, short guards                                          | mod 10, and the length                         | 8                    | only at fourteen digits; at any length a part of a symbol is a valid symbol |
| `upc_e`            | six digits and a parity pattern                                         | mod 10, spelt by the parity                    | 4                    | no                                                                          |
| `code_39`          | three wide in nine, self-checking                                       | none unless asked for                          | 8                    | no                                                                          |
| `codabar`          | two or three wide in seven, self-checking                               | none                                           | 8                    | no; three characters at least, because one or two are what artwork spells   |
| `telepen`          | two sizes over the whole symbol, one start and stop of three            | mod 127, and a parity bit to a character       | 4                    | perhaps; no photographs to say so                                           |
| `code_11`          | one or two wide in five, two sizes over the whole symbol                | one or two of mod 11                           | 8                    | no                                                                          |
| `msi`              | pairs of narrow and wide, any row of which is a number                  | mod 10, or another that is named               | 8                    | no                                                                          |
| `code_32`, `pzn`   | a Code 39 of one length                                                 | mod 10; mod 11                                 | 8                    | no; one in ten or eleven of such Code 39s is right by chance                |

**Would a caller of today want it?** No. A default reader is a product lookup, and it would start receiving parcel tracking numbers from a frame that has both. Changing the default would change what existing code returns, so all of them are asked for by name, including the five strong ones. If a "read anything" preset is ever wanted, `code_128`, `code_93` and the three DataBars are the ones to put in it.

### Why UPC-E is off by default

Six digits plus a parity pattern is thin evidence, and a UPC-E's 33 runs fit inside a full EAN-13's 59, so it can match a fragment of a longer symbol. As version 0.1 stood, asked for alone, it reported 131 codes that were not there and about 105 misreads over the collections below. Clear space on both sides, digits of even width, digits that have to fit and double agreement took those to none and none. It is still the one product format that errs when a single row is enough: three different fragments of ArTe-Lab's EAN-13s, in four photographs. That is why it stays opt-in.

The parity of its six digits encodes the **check** digit, the inverse of EAN-13 where it encodes the first.

## Imaging coverage

### ArTe-Lab

Photographs of EAN-13 from camera phones (CC BY 3.0), split by whether the camera had autofocus. `yarn corpus:barcodes` fetches it and `yarn bench:barcodes` scores it.

| subset            | 0.1             | four rows agreeing | widths alone    | now                 | misread, 0.1 | misread, now |
| ----------------- | --------------- | ------------------ | --------------- | ------------------- | ------------ | ------------ |
| With autofocus    | 197/214 = 92.1% | 197/214 = 92.1%    | 200/214 = 93.5% | **198/214 = 92.5%** | 1            | 0            |
| Without autofocus | 57/213 = 26.8%  | 60/213 = 28.2%     | 70/213 = 32.9%  | **70/213 = 32.9%**  | 0            | 0            |
| Total             | 254/427 = 59.5% | 257/427 = 60.2%    | 270/427 = 63.2% | **268/427 = 62.8%** | 1            | 0            |

**The total used to be 430, and is now 427.** The rule is that a photograph whose truth file is empty is not scored, because no answer to it can be right or wrong; there are three, and the bench prints how many it left out. One truth is corrected: `Dataset2/Foto(839).jpg` shows `7321925005431`. Over the old 430 the first three totals are 59.1%, 59.8% and 62.8%. The first two columns are the earlier counts over the new number of images, not a new run.

The gain of the third column is from the rules for small symbols below, which make each row surer of itself, so that fewer have to agree. The 2 lost in the last are the price of [weighing the ink where edges are soft](#when-the-edges-are-soft). Asking for rows that share no pixels costs 2 photographs and asking for two rows and not four gives back about 6.

The half without autofocus is the honest number for a phone in a shop. The gap between the two is almost entirely defocus blur.

### ZXing and zxing-cpp

The black-box test images of both projects, pinned to a commit each (Apache-2.0). `yarn corpus:blackbox` fetches them and `yarn bench:linear` runs each format **alone** over all 2,984 images of all three collections. Alone is the strict way to ask: a decoder that stops at its first answer hides the wrong ones it would have given next.

| format             | own sets                                                                                                      | correct         | misread | false positives elsewhere |
| ------------------ | ------------------------------------------------------------------------------------------------------------- | --------------- | ------- | ------------------------- |
| `ean_13`           | ArTe-Lab and nine others                                                                                      | 406/651         | 0       | 0                         |
| `ean_8`            | zxing-cpp-1 5/9, zxing-1 5/8                                                                                  | 10/17           | 0       | 0                         |
| `upc_a`            | nine sets                                                                                                     | 157/243         | 0       | 0                         |
| `upc_e`            | zxing-cpp-1 3/3, -2 18/26; zxing-1 3/3, -2 37/41, -3 10/11                                                    | 71/84           | 0       | 0                         |
| `code_128`         | zxing-cpp-1 4/6, -2 12/16; zxing-1 4/7, -2 38/40, -3 0/2                                                      | 58/71 = 81.7%   | 0       | 0                         |
| `itf`, default     | zxing-cpp-1 2/14, -2 0/6; zxing-1 2/14, -2 1/14                                                               | 5/48            | 0       | 0                         |
| `itf`, 6 to 20     | zxing-cpp-1 11/14, -2 6/6; zxing-1 14/14, -2 13/14                                                            | 44/48 = 91.7%   | 0       | 0                         |
| `code_39`          | zxing-cpp-1 3/4, -2 6/6; zxing-1 3/4, -3 17/17                                                                | 29/31           | 0       | 0                         |
| `code_39`, ASCII   | the same, and zxing-cpp-ext 0/3, zxing-2 0/2                                                                  | 29/36           | 0       | 0                         |
| `codabar`          | zxing-cpp-1 5/11, -2 4/4; zxing-1 7/11                                                                        | 16/26           | 0       | 0                         |
| `code_93`          | zxing-cpp-1 2/3; zxing-1 2/3                                                                                  | 4/6             | 0       | 0                         |
| `databar`          | zxing-cpp-1 10/13, -Stk 5/7; zxing-1 6/6, -2 10/23                                                            | 31/49 = 63.3%   | 0       | 0                         |
| `databar_expanded` | zxing-cpp-1 36/37, -2 7/7, -3 80/84, -Stk 59/64; zxing-1 35/35, -2 23/23, -3 114/117, stacked-1 62/65, -2 6/8 | 422/440 = 95.9% | 0       | 0                         |
| `databar_limited`  | zxing-cpp-1 2/2                                                                                               | 2/2             | 0       | 0                         |

All together in one decoder the numbers are the same, except for `ean_13` and that `itf` and `code_39` are then the wider variants.

How to read it:

- The `ean_13` row is that format asked for alone, like the others. Some of its pictures are of a UPC-A, which is then turned away. Both it and the next figure are from before refused rows could be outvoted and the paper began half a module away, which together gave back 3 photographs of ArTe-Lab. With every format asked for together it was 413. Before the ink of soft symbols was weighed it was 431 together and 424 alone.
- Many of these pictures are cropped to the bars, and are not read on purpose: see the next section. With the edge of the frame let through as clear space, and before the rules for small symbols, `ean_8` read 16, `code_128` 68, `code_39` 31 and 35, `codabar` 26 and `code_93` 6.
- Six of the `itf` images hold fourteen digits. The default reads five and misses a slanted one. The other 42 are other lengths, which it is right not to read.
- `zxing/rss14-1` and `-2` contain stacked symbols and heavy blur. `zxing/ean13-5` and `upca-6` are blurred past reading and score nothing.
- Many of the sets have fewer than ten images. Six Code 93s say that it works, not how often.
- `upc_a` was 171 and `ean_8` 12 before the rules for small symbols. At least six of the `upc_a` are between 1.35 and 1.5 pixels per module.
- `ALSO_PRESENT` in the bench lists the pictures that hold a barcode their collection does not mention, each checked by eye. Without it, correct reads of the barcode on a syrup bottle count as false positives.

## Photographs nothing was tuned on

Two collections are kept for checking only. They are scored once when a piece of work is finished, and what they miss is not looked at, because after that they would be one more set the decoder was fitted to. A wrong value is looked at, being a bug.

**DEAL** (KAIST, CC BY 4.0), `yarn corpus:deal` and `yarn bench:deal`:

| set                 | images | four rows agreeing | now   | wrong, before | wrong, now |
| ------------------- | ------ | ------------------ | ----- | ------------- | ---------- |
| EAN-13 (test split) | 2,000  | 1,478              | 1,444 | 1             | 0          |
| EAN-8               | 90     | not run            | 70    | not run       | 0          |

Four of its labels disagree with the number printed in the photograph, and are corrected in the bench with what each one shows; its record says that up to 25 are wrong. The one real misread, `5029730074254` as `6122238072254`, is what [the section on small symbols](#small-symbols-and-the-right-kind-with-the-wrong-digits) is about. The price is 34 photographs. How much of that is each rule was not measured, because measuring it would be tuning. Both rows are from before the ink of soft symbols was weighed. Scored once more with that, on the build before how soft an edge is was measured as it is now, 1,378 of the EAN-13 read and 69 of the EAN-8, none of them wrong. That is 66 and 1 fewer, and no wrong number was there for the check to stop, because the build before it returns none here either.

**Dynamsoft's synthetic set**, 8,000 images, each symbology alone. `yarn corpus:dynamsoft` fetches it, and [`independent-datasets.md`](independent-datasets.md) has how it is scored.

| symbology       | images | before | product codes surer | every format surer |
| --------------- | ------ | ------ | ------------------- | ------------------ |
| EAN-13          | 319    | 269    | 258                 | 258                |
| EAN-8           | 319    | 289    | 284                 | 284                |
| UPC-A           | 318    | 271    | 268                 | 268                |
| UPC-E           | 318    | 296    | 297                 | 297                |
| Codabar         | 319    | 260    | 260                 | 259                |
| Code 93         | 319    | 236    | 234                 | 218                |
| Code 128        | 319    | 221    | 221                 | 201                |
| GS1-128         | 319    | 204    | 202                 | 178                |
| Code 39         | 319    | 214    | 208                 | 208                |
| ITF, any length | 319    | 264    | 263                 | 262                |

Nothing in it is read wrong in either of the last two columns, and there are no false positives, for any format. There were four wrong answers before. For the second column it was scored twice, because the first time, with two rows for every format, one Code 93 came back wrong. For the third, once.

The rules for the other formats cost 20 of the Code 128s here, 24 of the GS1-128s and 16 of the Code 93s, where they cost none of the photographs above. DEAL, which has only product codes, reads the same.

## Symbols that do not fit the frame

A camera held too close sees part of a symbol, and part of one symbol can be the whole of another. Nothing in the photographs above shows this, because hardly any of them is cut. `yarn bench:cropped` makes symbols of every format, cuts them, and gives the pieces to every reader. Every row is cut in the same place, so agreement is no defence.

Times read as something else in 2,000,000 symbols of each of the ten formats, every reader alone, at one to six pixels per module. "0.1" is from an earlier run of 200,000 at one and a half to six, times ten; "the frame rules" are the two below, and "now" adds the rules for small symbols, in every format. In 0.1 whole symbols with the right kind and the wrong content came to 300, over every format:

| what was cut   | what it was read as                                                | 0.1   | with the frame rules | now |
| -------------- | ------------------------------------------------------------------ | ----- | -------------------- | --- |
| both ends      | UPC-A as `ean_8`                                                   | 1,120 | 0                    | 0   |
| both ends      | anything as `upc_e`                                                | 8,120 | 0                    | 0   |
| both ends      | everything else                                                    | 530   | 1                    | 0   |
| one end        | UPC-A as `ean_8`                                                   | 540   | 0                    | 0   |
| one end        | anything as `upc_e`                                                | 8,850 | 0                    | 0   |
| one end        | everything else                                                    | 460   | 2                    | 0   |
| nothing, whole | a product code as another product code                             |       | 1,532                | 0   |
| nothing, whole | another kind as a product code                                     | 5,180 | 17                   | 0   |
| nothing, whole | `code_128`, `code_39`, `code_93`, `databar` with the wrong content |       | 313                  | 0   |
| nothing, whole | another kind as `codabar`                                          |       | 6                    | 0   |

Two rules did it.

**The edge of the frame is not clear space**, on either side, for any symbology. It was let through because a tight crop would read and because start and stop patterns seemed enough. They are not: a frame cuts between characters as well, and bars from two neighbouring Code 39 characters spell a start. A check character helps, but Code 128 and Code 93 each read part of themselves about once in 750,000. DataBar asks for no clear space, has a fixed number of runs, and was never caught. The cost is every picture cropped to the bars.

**Digits are as wide as their neighbours**, within a fifth and a pixel. A product code was never checked for this, so four runs of anything were a digit, and a whole ITF or Code 128 passed for an EAN-13. It costs 3 of the 894 EAN-13 and UPC-A photographs, one of them in ArTe-Lab.

**What is covered and not cut** cannot be settled here. If something light lies over both ends of a symbol, the piece between has clear space like any other, and nothing in the row says otherwise: a UPC-A comes back as an `ean_8` once in 7,500 of those, where it was once in 2,800, and with `upc_e` asked for an EAN-13 does once in 12,400. A Code 39 comes back as part of itself once in 200,000 and an ITF as a Code 39 once in 330,000. In a later run of 600,000 of each of the twelve formats, with `databar_limited` asked for, one EAN-13 and two UPC-As came back as that. With the last end alone covered and `upc_e` asked for, one EAN-13 in 280 came back as a UPC-E, in 200,000; the other end gave none.

These are not near misses that a stricter limit would catch. Drawn at 40 to 60 pixels per module, where rounding is nothing, the same pieces read at the same rate, and nearly all fit to a hundredth of a module: the bars between the strips _are_ that other symbol. Refusing a `code_39` of one character would remove half of its share and every real one. What could tell is other rows, if the strip does not cover the whole height, or the digits printed underneath, and neither is in a row of widths. What did not fit exactly, some 40 in 20 million as `codabar` and `code_39`, went with the rules for small symbols.

## Small symbols, and the right kind with the wrong digits

A product code used to come back as another of the same kind, check digit and all. Of what the bench found, 95% was drawn at 2.25 pixels per module or less, and nearly all with bars at least a tenth of a module too wide or narrow. In 73% the wrong digits were a 1 for a 7 or a 2 for an 8 and back, which have their edges in the same places and differ only in how thick the bars are; the rest were one edge off by a module. A check digit catches any single wrong digit, so it took two at once, and it always did.

The photograph that showed it, in DEAL, is a sandwich label at 1.19 pixels per module. Seven neighbouring rows of it had the very same widths, because a compressed picture repeats itself, so any number of them would have agreed. **More rows are no defence where the rows are copies.** What a row says has to be good enough alone.

So once a whole symbol has been read, run by run, it is read again as one:

- **The spread of the ink is measured and taken off.** Bars all grow or shrink alike. The guards and the digits that have no twin have bars of known width, and give the amount. Without the guards, a symbol made mostly of 1, 2, 7 and 8 fooled itself.
- **Every digit is compared by its runs and by the distance between edges of the same kind**, in which the spread cancels. That is what the reference algorithm of ISO/IEC 15420 does.
- **The two closest runners-up have to be 6 squared pixels behind in all.** Two, because one wrong digit never passes the check. In pixels, because rounding an edge to one is the error.
- **A module has to be one and a half pixels.**
- **The digits and the guards have to fit.** Four runs of anything are nearest to some digit, but in a Code 128 not near. This is what turned away the other kinds.

With that in place a single run may be a whole module out, where it was 0.7, and two rows have to agree, where it was four. An `ean_8` and a `upc_e` need four, where it was eight. The other formats still need four or eight: when they were tried at two, before the rules below, a Code 93 of 1.16 pixels per module in Dynamsoft's set came back as another one. Two averaged rows count as two only if they have no pixel in common.

In the worst band there is, 1.45 to 1.8 pixels per module, one in 32 million is still wrong: twins, with the bars as far out as the bench goes. Over one to six pixels nothing was in 8 million.

### When the edges are soft

All of that is about rows of widths rounded to pixels, and a blurred symbol is not one. In pictures of them, one product code in 1,200 that was read still came back with a 1 for a 7 or a 2 for an 8, twice over, and one number, `4738624453877`, came back as `4738624453211` in 239 of 400 drawings.

**The threshold is not level.** `localThresholds` in `rows.ts` takes the mean of five by five blocks of eight pixels, so it is higher beside paper, and beside digits that are mostly paper, than in the middle of a symbol. In that number it goes from between 100 and 130 in the middle to 170 and more at the right end, where 877 is next to the clear space. A soft edge has grey pixels on both sides, and there they all count as dark: each bar comes out about a pixel and a half too wide, which at two to three pixels per module is most of a module, and only in those digits. The spread taken off above is one amount for the whole symbol, and over the whole symbol it is about nothing. So a 7 whose two bars are both a module too wide is a perfect 1. Every row says the same.

So a product code that has been read by its widths is held against its own grey pixels before it is believed (`light.ts`). The digits are not looked for again, and no edge is moved: the reading stands or it is refused. A refused one is still handed to the sweep, marked. It is never returned, counts for nothing towards agreement and does not extend the outline, but a different reading of the same bars is then not accepted either, in that pass or a later one, whichever symbology read it in a row, until more than twice as many rows agree on it as were refused. A row counts once, however many thresholds it was refused at, and of averaged rows, which share pixels, only as many count as share none, among the refused and among those that agree. What is compared is where along the line the two lie and not which rows they are on, so a refused reading also stops [another symbol above or below it](#what-to-do-next). A symbol put together from several printed rows, as of a stacked DataBar, is not held against refused readings at all. Under glare most rows of a symbol can be refused for the right number, and the few that are left then agreed on a wrong one. The same number from rows whose light agrees is accepted as ever.

A single refused row was enough at first, and for good. One thin bar rubbed out in one of the 60 rows of an EAN-13 then lost it, if `upc_e` was asked for, and of 1,200 blurred ones of 1, 2, 7 and 8 seven were lost to one row that stood against 164 to 289. With more agreeing rows than refused ones, in the same build otherwise, the second generator below gave 597,114 right and 45 wrong, 3 of them right before any of this. With more than twice as many it is 596,751 and 42, and 1: `12172122` as `12172788`, under a reflection, where 11 rows were refused for the right number at the first threshold and 32 agreed on the wrong one at a later one.

- **The ink in every digit is weighed**, between the edges the threshold found. However a digit is blurred, and wherever a threshold puts its two ends, how dark it is on average says how many of its modules are dark. A 1 and a 7 are always two apart: four and two in the right half, and in the left four and two or three and five. The digits without a twin, the guards and the paper beside the symbol say how bright paper is, how dark ink is and how much every bar has gained. A digit may be a module out, half of what lies between twins. In drawings that were read right the worst digit of a row was out by 0.2 as a median and by 0.6 in one row of twenty, and in nearly all that were read as a twin by more than 1.3.
- **So is every bar with the space beside it**, which may be 0.6 of a module out. One edge that is a whole module from its place turns one digit into another with one dark module more or less, or none, and the digit as a whole does not show that. Without this 10 of 196,212 blurred symbols read by the first build came back wrong.
- **The paper weighed with them begins half a module from the symbol**, or two pixels if that is more, and twice that much of it is looked at. An edge that is a module wide reaches that far. With two pixels always, every row of a symbol at 20 pixels to a module with edges of 0.8 to 1 module was refused at the first threshold, and a later one read it after 200 ms and more, too late for the usual budget of 120. Now it is read at the first, in about 40.
- **The clear space after a UPC-E has to be paper**: no pixel in it darker than another by 0.4 of the way from light to dark. The left half of an EAN-13 looks like a UPC-E if the thin bar after its centre guard is too faint to cross the threshold. The spaces of the symbol are no measure for paper here, because in a symbol this soft none of them gets as light, and two of those halves passed when they were. The space before it is not looked at, because the half begins where the EAN-13 does. Looking there too changed no wrong text in 1,090,400 drawings of product codes, and there was none to change in 52,800 of `code_128`, `itf`, `code_39`, `code_93` and `codabar`.

**A shadow is taken out before a number is refused for it.** The light is fitted as one smooth curve, and the edge of a shadow is not one, so symbols that lay half in a shadow were refused for the right number on every row. Ink gives back the same share of whatever light falls on it. So if the light does not bear a reading out, the row is divided by how light the paper is, taken from the lightest pixel of every space and along a straight line between them, and weighed once more (`evened`). That second look has three conditions:

- **There has to be a shadow.** The spaces wide enough to get as light as paper, which are those wider than a module and one and a half times how soft the edges are, have to differ by a quarter of the way from light to dark once the curve is taken off (`isShadowed`). In a symbol whose edges are a module wide the narrow spaces are darker than paper by the blur alone, and dividing by them bears out whatever the widths say. With neither this condition nor the next `722877172870`, blurred and evenly lit, came back as `722211172870`. Either of them refuses it, and with the next one alone nothing came back wrong in 240,000 such drawings. This one is kept because it can only refuse, and because without it the light checks nothing in a symbol that soft.
- **The ink may be out by three quarters of what is allowed otherwise**, because the light between two spaces is a guess. With all of it 4 of 238,800 drawings came back as another number that had been refused before. All four were out by more than nine tenths of what is allowed.
- **It cannot be a UPC-E**, which is short and has its check digit only in the parity of the others. In 80,000 of those with the edge of a shadow 19,040 read for 14,872 when they were let in, and 12 were wrong for 9, so they are refused as before.

A third generator, written for this and not in the repository, drew 142,800 EAN-13, EAN-8 and UPC-A, more than half of them of 1, 2, 7 and 8, on seeds that nothing was chosen on. Right and wrong in the same drawings, before this and with it:

| condition                   | drawn   | right, before | wrong, before | right, now | wrong, now |
| --------------------------- | ------- | ------------- | ------------- | ---------- | ---------- |
| even light                  | 14,800  | 6,985         | 0             | 6,985      | 0          |
| lit from one side           | 17,800  | 7,374         | 0             | 7,374      | 0          |
| the edge of a shadow        | 31,800  | 6,397         | 0             | 9,562      | 0          |
| one to three bars of shadow | 31,800  | 4,921         | 6             | 7,669      | 6          |
| a reflection over a part    | 31,800  | 2,780         | 1             | 3,319      | 1          |
| in focus at one end only    | 14,800  | 8,961         | 0             | 9,052      | 0          |
| **all**                     | 142,800 | 37,418        | 7             | 43,961     | 7          |

The seven are the same in both, and no drawing that read before stopped reading. Of the 993 photographs of product codes in ArTe-Lab, ZXing and zxing-cpp 664 read, where it was 651. Most of the 13 are of one glossy book. It takes no more time that could be measured.

Symbols whose edges spread over less than 0.55 of a module are not weighed, and single bars only from 0.66 on. That is how soft the edges are, in pixels, and half a pixel more because an edge is found at a whole one, as a share of the pixels in a module. In a smooth picture a threshold cannot move an edge far enough there, and large focused symbols are lit less evenly than the weighing allows for. Without that limit it cost 5 to 10 more photographs of ArTe-Lab. It is not set higher because a symbol lit from one side can have a threshold just under the paper at its darker end: `888888727888` came back as `828822727888` that way, with edges spread over 0.77 of a module.

How soft an edge is was first taken from its steepest step. In a picture of few shades, or one enlarged, there is a steep step in the softest edge, so blurred symbols passed for sharp ones and were not weighed. It is now a sum over the greys of the two runs beside it. A pixel that is a share `s` of the way from the lightest or darkest value of the one run to that of the other counts for `s(1 − s)` to the fifth power, which is most halfway between them and nothing at either, and the sum is scaled so that an edge that goes evenly from light to dark over some pixels comes to that many. The high power is for the wide bars of large photographs, which are never one shade. With the first or second power their shading counted as blur, and 639 to 642 of 995 photographs were read, where 651 are with the fifth. The half pixel is for large photographs too. Without it, and with limits of 0.37 and 0.42, wrong text was the same and 650 were read, but with 64 rows to a picture and not 256 it was 593, and with it 600. In a picture of two shades there is no grey to measure at all, and in one of three or four not much.

What came of it, in the pictures of `bench/blurred.mjs`, 105,600 of each kind and the same ones for both, with what was read right as read. The limits were changed three times after earlier batches of this bench, and these seeds had been used for the last two builds before this one, so it is not independent of them. Both of the wrong ones came back from the first build too: `7427303679475` as `142700000307`, a UPC-E made of its left half, and `7878277228723` as `4878027228723`.

| symbols                   | read, before | wrong, before | read, now | wrong, now |
| ------------------------- | ------------ | ------------- | --------- | ---------- |
| `ean_13`                  | 37,219       | 36            | 37,064    | 1          |
| `upc_a`                   | 37,240       | 49            | 37,144    | 0          |
| `ean_8`                   | 37,952       | 28            | 37,816    | 0          |
| `upc_e`                   | 38,326       | 0             | 36,026    | 0          |
| `ean_13` of 1, 2, 7 and 8 | 37,127       | 239           | 32,376    | 1          |
| `upc_a` of 1, 2, 7 and 8  | 36,198       | 714           | 31,317    | 0          |
| `ean_8` of 1, 2, 7 and 8  | 37,618       | 473           | 33,428    | 0          |

**Product codes can still come back wrong.** A second generator, with its own encoder and camera and nothing in common with that bench, was written to look for it. It is not in the repository. About half of the drawings are of ordinary numbers in the four formats, the others are made of 1, 2, 7 and 8 or are `4738624453877`, at 1.2 to 4 pixels per module and in thirteen conditions, with more drawings of those that went wrong. Correct and wrong text in the same 1,090,400 drawings, before, in the first build of this change, and now:

| condition                      | right, before | wrong, before | right, first build | wrong, first build | right, now | wrong, now |
| ------------------------------ | ------------- | ------------- | ------------------ | ------------------ | ---------- | ---------- |
| sharp                          | 37,958        | 3             | 37,943             | 0                  | 37,941     | 0          |
| blurred, evenly                | 23,013        | 239           | 23,048             | 0                  | 23,016     | 0          |
| blurred, as a lens does        | 41,933        | 242           | 41,656             | 0                  | 41,626     | 0          |
| 2 to 15 shades of grey         | 95,621        | 652           | 94,608             | 12                 | 94,433     | 1          |
| lit from one side              | 48,946        | 494           | 48,793             | 0                  | 48,727     | 0          |
| a reflection over a part       | 61,140        | 666           | 27,357             | 45                 | 26,773     | 25         |
| the edge of a shadow           | 93,797        | 1,340         | 40,426             | 21                 | 39,223     | 11         |
| turned and tilted              | 17,405        | 132           | 17,343             | 0                  | 17,337     | 0          |
| in focus at one end only       | 77,610        | 236           | 47,761             | 1                  | 45,691     | 0          |
| sharpened afterwards           | 38,911        | 440           | 38,677             | 0                  | 38,587     | 0          |
| enlarged or reduced afterwards | 108,603       | 722           | 107,739            | 22                 | 107,532    | 5          |
| grain                          | 37,876        | 132           | 36,825             | 0                  | 36,958     | 0          |
| print close by                 | 39,303        | 372           | 38,947             | 0                  | 38,907     | 0          |
| **all**                        | 722,116       | 5,670         | 601,123            | 101                | 596,751    | 42         |

The rates belong to that mix and are not what a camera in a shop would give. What is left wrong is 36 under a reflection or a shadow edge, where the light bends more sharply than what is fitted to it, 5 in enlarged or reduced pictures and 1 in few shades. All but the one named above were wrong before as well. In 32 of the 101 drawings the first build got wrong the text had been right before, and not accepting other readings of refused bars is what ended that: it left 66 wrong, none of them right before. A new measure of how soft an edge is took that to 39, with 590,092 right, and the one used now kept it at 39, with 591,571 right. Beginning the paper half a module away made it 38 and 591,675, and letting more than twice as many rows outvote the refused ones 42 and 596,751. On other seeds of the same generator, looked at for earlier builds too but not used to choose a limit, 12 of 246,117 were wrong, from 2,341 of 301,988. Those, and the table by size below, are from the build with 591,571.

By size, in pictures drawn apart from both: 2,000 of each kind, upright, turned and tilted, sharp or blurred by up to 1.6 pixels, or put together from three samples as a coarse scaler does.

| symbols                   | pixels per module | read, before | wrong, before | read, now | wrong, now |
| ------------------------- | ----------------- | ------------ | ------------- | --------- | ---------- |
| `ean_13`                  | 1.2 to 1.6        | 41           | 0             | 41        | 0          |
| `ean_13`                  | 1.6 to 2          | 321          | 0             | 321       | 0          |
| `ean_13`                  | 2 to 2.5          | 364          | 1             | 363       | 0          |
| `ean_13`                  | 2.5 to 3          | 396          | 0             | 395       | 0          |
| `ean_13`                  | 3 to 4            | 400          | 0             | 400       | 0          |
| `ean_13` of 1, 2, 7 and 8 | 1.2 to 1.6        | 34           | 0             | 34        | 0          |
| `ean_13` of 1, 2, 7 and 8 | 1.6 to 2          | 310          | 1             | 303       | 0          |
| `ean_13` of 1, 2, 7 and 8 | 2 to 2.5          | 368          | 3             | 361       | 0          |
| `ean_13` of 1, 2, 7 and 8 | 2.5 to 3          | 392          | 4             | 391       | 0          |
| `ean_13` of 1, 2, 7 and 8 | 3 to 4            | 399          | 1             | 397       | 0          |
| `ean_8`                   | 1.2 to 1.6        | 69           | 0             | 69        | 0          |
| `ean_8`                   | 1.6 to 2          | 317          | 0             | 312       | 0          |
| `ean_8`                   | 2 to 2.5          | 364          | 1             | 362       | 0          |
| `ean_8`                   | 2.5 to 3          | 396          | 0             | 396       | 0          |
| `ean_8`                   | 3 to 4            | 399          | 1             | 399       | 0          |
| `ean_8` of 1, 2, 7 and 8  | 1.2 to 1.6        | 61           | 0             | 61        | 0          |
| `ean_8` of 1, 2, 7 and 8  | 1.6 to 2          | 315          | 2             | 308       | 0          |
| `ean_8` of 1, 2, 7 and 8  | 2 to 2.5          | 359          | 3             | 347       | 0          |
| `ean_8` of 1, 2, 7 and 8  | 2.5 to 3          | 395          | 2             | 388       | 0          |
| `ean_8` of 1, 2, 7 and 8  | 3 to 4            | 398          | 2             | 397       | 0          |
| `upc_a`                   | 1.2 to 1.6        | 36           | 0             | 36        | 0          |
| `upc_a`                   | 1.6 to 2          | 307          | 1             | 307       | 0          |
| `upc_a`                   | 2 to 2.5          | 367          | 2             | 365       | 0          |
| `upc_a`                   | 2.5 to 3          | 396          | 1             | 395       | 0          |
| `upc_a`                   | 3 to 4            | 399          | 0             | 399       | 0          |
| `upc_e`                   | 1.2 to 1.6        | 38           | 0             | 37        | 0          |
| `upc_e`                   | 1.6 to 2          | 313          | 0             | 278       | 0          |
| `upc_e`                   | 2 to 2.5          | 367          | 0             | 347       | 0          |
| `upc_e`                   | 2.5 to 3          | 397          | 0             | 388       | 0          |
| `upc_e`                   | 3 to 4            | 400          | 0             | 400       | 0          |
| 4738624453877             | 1.2 to 1.6        | 38           | 0             | 38        | 0          |
| 4738624453877             | 1.6 to 2          | 285          | 27            | 272       | 0          |
| 4738624453877             | 2 to 2.5          | 300          | 70            | 282       | 0          |
| 4738624453877             | 2.5 to 3          | 352          | 41            | 341       | 0          |
| 4738624453877             | 3 to 4            | 386          | 14            | 378       | 0          |

What it costs is above all symbols in uneven light. In the second generator the drawings with a reflection lose 56% of their reads, those with the edge of a shadow 58% and those in focus at one end only 41%. That was before shadows were taken out, and that generator was not run again since. The other ten conditions together lose 1%. In the first table, where the light is only a little uneven, it is about one in 290 of the first three formats, one in 17 `upc_e` and one in eight of the numbers full of twins. Of photographs it is 2 of ArTe-Lab, both with autofocus, and in ZXing's and zxing-cpp's sets 13 of `ean_13`, 8 of `upc_a` and 2 of `upc_e`. Most are lit unevenly along the symbol, such as the glossy book in ZXing's `ean13-2` and the light on some packets. The curves fitted to the light often cannot follow that, and then the symbol is refused, though not always. The photograph counts are not independent either, because the limits were compared on them. DEAL, which nothing was compared on, was scored once, on the build before how soft an edge is was measured as it is now, and not again after that: it lost 66 of the 1,444 EAN-13 that read and 1 of the 70 EAN-8, about one in 22, with nothing wrong before or after.

Where the limits came from:

- `INK_MISFIT`, 1 module, is halfway between twins. Tried against 0.8, 1.2 and 1.4.
- `PAIR_MISFIT`, 0.6, was chosen from 0.5, 0.6 and 0.7, on 2,423 drawings that had come back wrong and on the photographs of ArTe-Lab, ZXing and zxing-cpp.
- `SHARP`, 0.55, and `NEARLY_SHARP`, 0.66, were chosen together with the fifth power and with `ROUNDED`, half a pixel, on those drawings and photographs and on what the second generator had got wrong before in two of its seven sets of seeds. Powers from the fourth to the sixth, with 0.3 to 0.7 of a pixel and limits to go with them, all left 10 of those wrong and read 651 photographs, and between 598 and 600 with 64 rows. Two of them read 600, and this is the one with the rounder numbers.
- `FAINT`, 0.4, lies between 0.25, which cost one in a hundred more UPC-E, and 1, which let pieces of EAN-13 through. 0.6 did as well.
- `DOUBT`, 2, is one of two that were tried: see above.
- `BLURRED`, 1.5 modules, `HALO`, 2 pixels, the half module that takes its place in a large symbol, the weight of 3 that paper has in the fit and the 0.3 that holds the gain at nothing were set by hand and not tuned. Taking out the paper, the gain, the slope of the ink or the curve of the light was tried for each, in a build that measured how soft an edge is in another way. Without the slope 18 were wrong where 10 are, in a part of the second generator. Without the gain it was 13 and 34 fewer photographs, without the paper 11 and an eighth fewer reads, and with flat light 6, but 6 fewer photographs and half the reads under a shadow.
- `SHADED`, 0.75, was chosen from 0.6, 0.75 and 1 on the four drawings above, and 0.9 would have done for those. At 0.6 for the digits, with every bar weighed by itself as well, four more photographs are lost. `SHADOW`, 0.25, was compared with 0.3, which read fewer under a shadow and nothing better.

The other formats show much less of this. Of 3,600 drawings of each of the eight at 1.2 to 4 pixels, between 2,434 and 2,993 were read and none was wrong. In a larger run of `bench/blurred.mjs` a `code_128` came back with two digits wrong twice in 108,885, which is in the table of the README.

### The other formats

They had the same trouble, for three different reasons, and a size floor turned out to be the answer to none of them.

| format              | wrong before    | where                                   | what went wrong                                                                                                    |
| ------------------- | --------------- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `code_128`          | 1 in 12,000     | 94% under 1.5 pixels per module         | two characters or more, each the next one along; the first that rounded into place was taken                       |
| `code_93`           | 1 in 111,000    | the same, some up to 2                  | the same                                                                                                           |
| `databar`           | 1 in 77,000     | the same, some up to 2.2                | two edges of a character off by a module, and a check that passes one wrong number in 79                           |
| `code_39`           | 1 in 19,000     | all under 1.25 pixels to the narrow bar | `$`, `/`, `+` or `%` for another character: they have no wide bar, so the wider of the narrow ones passed for wide |
| others as `codabar` | 6 in 20 million | 1 to 1.75                               | runs of one to four modules sorted into narrow and wide                                                            |

- **`code_128`, `code_93`: read again as one symbol**, as a product code is, with the spread taken off, and refused when the closest runners-up are less than 10 squared pixels behind. Two of them count for a Code 128. For a Code 93 it is three, because two wrong characters cannot satisfy both its checks, up to fourteen characters; from there on a few pairs can.
- **`databar`: the same measure** against the characters with two edges moved, 12 squared pixels for the two closest.
- **`code_39`, `codabar`, `itf`: the runs have to be two sizes over the whole symbol**, each nearer to its own than to the other, and not scattered by more than a quarter of the difference. They have no check to pass, so there is no next number to be far from. This costs nothing in the bench down to one pixel.

No photograph of the development sets is lost to any of it. Dynamsoft's set loses some, as listed there. In made-up symbols, reading again gains as well as loses: between 1.75 and 2 pixels per module Code 93 went from 91% read to 96%, and Code 128 and DataBar from 96.5% to 95.4% and 72.3% to 71.5%; between 1.5 and 1.75 they went from 54% to 43%, 72% to 47% and 35% to 26%.

In the worst bands nothing was wrong in 6 million DataBars at 1 to 2.2. One Code 128 in 16 million at 1 to 1.8 pixels was 9.3 squared pixels clear, which is why the limit is 10.

## The DataBar family

Written from public descriptions of ISO/IEC 24724, from two encoders (bwip-js and etiket) and with the readers of ZXing and zxing-cpp to compare. **The standard itself was not consulted.** Where this says what it asks for, it is at second hand.

### Expanded

A chain of two to eleven pairs, each a finder between two characters. The first character says how many characters there are and, modulo 211, what the others have to add up to. The number says which finder has to be in which place, out of ten orders. Then the bits have to spell a message: one of the fixed layouts for a GTIN with a weight, a price or a date, or characters packed in three sets, with the filling that an encoder puts at the end. Whatever does not parse to the last bit is refused, because a reader that returns the part that did parse would return half a batch number.

- **What it refuses although an encoder can make it:** a price with letters in it. Test pictures 68 to 70 of `rssexpanded-3` and `databarExp-3`, and 15 to 17 of the stacked sets, have a currency of three digits as they should and then EUR, GBP or USD where the amount goes.
- **What it accepts although no rule asks for it:** a latch to digits after an FNC1, which has done that already. Six test pictures have one.

### Limited

It has no finder. What tells it from other bars is a check character in the middle, whose pattern has to be one of 89 of 441, clear space on the right, and how well the widths fit. Three rules came out of measuring:

- **The widths have to fit.** With five modules of paper on the right, which is all the standard asks for, 2 whole ITFs and 3 whole Code 39s in 2 million of each ended in a valid Limited, read upside down, and one whole DataBar in five million was one from end to end. Their bars are not whole modules of a Limited. The widths chosen for them are out by a tenth of a squared module or more for each run and each pair of edges, at any size, where those of a true one are out by what rounding, ink and blur explain, and rounding explains less the larger the symbol is. So the limit is 0.3 squared pixels and 0.06 squared modules, and never more than 0.09 squared modules. A flat limit loose enough for small symbols let a DataBar through.
- **A little paper on the left.** The standard asks for none. The guard of an EAN-8 and the whole EAN-8 to its right are a Limited to the hundredth of a module, about once in 200,000 to 350,000 pairs, and no limit on the fit can tell. The space inside a guard is one module, so two are asked for from other bars. From the edge of the picture it is three quarters of one. This replaced four and a half on the left, which kept all of that out and turned real labels away.
- **Changes the checksum cannot see.** Its weights are powers of three modulo 89, and there are nineteen ways to move a module or two within one character that leave the sum alone. Three symbols in 3 million read at 1 to 2.2 pixels per module came back wrong that way. Each character now has to fit better than those, by the same 12 squared pixels.

### Stacked

No line crosses all of a stacked symbol, so rows are read one by one and joined. `compose.ts` offers a line to `stack.ts` only when no whole symbol was read in it, so the formats on one row see what they saw before. A row that reads is followed up and down to where it ends, and counts once as many lines agree as a whole symbol needs, four by default. Rows are then joined if they are where one symbol prints them: eight modules apart at most, with more allowed for a tilt; starting at the same place, within a quarter of their width; with modules of one size, within 15%; and with nothing else read in the same place. Last, the symbology has to accept them: right order, right direction, and the checksum over all of it.

They are not formats of their own, and are on wherever `databar` and `databar_expanded` are. They say the same thing in the same way, and a caller who asks for a GTIN on a sticker does not know how it was laid out.

Every character in a row has to be 6 squared pixels clear of its neighbours, where on one row it is 12 for the two closest together: the other one may be in another row. Without it, 64 of 306,816 DataBars read at 1 to 2.2 pixels per module were wrong, and none of 254,911 with it.

### Measured

Wrong text, in made-up symbols given as rows of widths. _Uneven_ has every edge out by a random amount, 0.4 pixels as a standard deviation, which is worse than any camera was seen to do.

| symbols                            | pixels per module | read      | wrong |
| ---------------------------------- | ----------------- | --------- | ----- |
| `databar_expanded`                 | 1 to 2.2          | 2,420,000 | 0     |
| `databar_expanded`                 | 2.2 to 6          | 3,920,000 | 0     |
| `databar_expanded`, uneven         | 1.5 to 4          | 717,000   | 1     |
| `databar_limited`                  | 1 to 2.2          | 2,900,000 | 0     |
| `databar_limited`, uneven          | 1.5 to 4          | 1,215,499 | 4     |
| `databar` stacked                  | 1 to 2.2          | 254,911   | 0     |
| `databar` stacked, uneven          | 1.5 to 4          | 122,152   | 2     |
| `databar_expanded` stacked         | 1 to 2.2          | 169,588   | 0     |
| `databar_expanded` stacked, uneven | 1.5 to 4          | 62,288    | 0     |

Whole symbols of other kinds, given to the Limited reader: none was read as one in 89 million rows of fourteen kinds, alone and side by side, at 1.2 to 8 pixels per module, nor at 3 pixels per module in 26.5 million DataBars, 25.2 million ITFs and 20.5 million pairs of EAN-8.

The one-row `databar` that was there before, uneven, gives 37 wrong in 4 million drawn, to 4 for Limited and 1 for Expanded. Five million rows of random runs and five million of random modules gave no Expanded, and four million no Limited.

And in pictures. `yarn bench:stacked` draws sheets of labels close together, small, blurred by up to 0.8 of a module, leaning by up to ten degrees, cut by the frame and partly covered, and gives them to the whole decoder. What comes back has to be on one of the labels:

| symbols                 | sheets | read   | wrong |
| ----------------------- | ------ | ------ | ----- |
| Stacked                 | 24,000 | 5,007  | 0     |
| Stacked Omnidirectional | 24,000 | 11,547 | 0     |
| Expanded Stacked        | 20,000 | 8,459  | 0     |
| Truncated, on one row   | 24,000 | 8,660  | 0     |
| Expanded, on one row    | 10,000 | 3,345  | 0     |

In `yarn bench:blurred`, 19,144 Expanded and 14,436 Limited were read and none was wrong. In `yarn bench:cropped`, 1 EAN-13 and 2 UPC-As in 600,000 of each with both ends covered came back as a Limited, and nothing of 600,000 of each of the twelve formats cut at one end, at both, or whole.

The test pictures of ZXing and zxing-cpp. Some folders were chosen by name and kept apart, and scored once, after the last change to a reader (`node bench/symbologies.mjs --held-out`):

| format             | worked on | kept apart | misread |
| ------------------ | --------- | ---------- | ------- |
| `databar`          | 16/19     | 15/30      | 0       |
| `databar_expanded` | 271/281   | 151/159    | 0       |
| `databar_limited`  | none      | 2/2        | 0       |

- **They were not kept apart as well as they should have been.** The two projects have pictures in common, and folder names do not show it. Of those kept apart, one `databar` and nine `databar_expanded` are also in the folders worked on, and 61 are there twice. Counting each picture once and only those that are new, it is 14 of 29 and 85 of 89. `rss14-2` had also been scored before, by the reader for one row, at 6 of 23. It is 10 now.
- **Both pictures of a Limited were refused at first, 0 of 2, and by the clear space on the left alone.** One is cropped a module from its first bar. The other is a label with print three modules from it. With the rule as it is now, scored once and not touched since, it is 2 of 2. That is no proof: why they were refused was known when the rule was changed, and both margins are small enough to let them through.
- **The eight misses of Expanded** are three prices with letters in them, each there twice, and two pictures of one pixel per module.
- **The misses of `databar`** in `rss14-2` are 13 of 23 photographs. Nine are symbols on one row, whose reader is as it was, and most of those are out of focus. Of the four on two rows, two are out of focus and two are sharp and lean by about ten and twenty degrees. The two in `databarStk-1` are Stacked, and one leans while the other is small.

## The module structure

- `symbology.ts` is the interface: a row of widths in, a match or nothing out. A match says how many times the usual agreement it needs (`caution`).
- `symbologies/` has one module per family, and `modules.ts` and `narrow-wide.ts` for what two or more share.
- `quiet-zone.ts` is the one rule for clear space.
- `stack.ts` puts the rows of a stacked symbol together. A symbology brings it along, so a reader without DataBar does not carry it.
- `rows.ts` turns pixels into rows of widths, one row at a time.
- `light.ts` holds a symbol that has been read against the pixels of its row, and says whether they agree. Product codes ask it, and so do Code 11, MSI, Telepen and the medicine numbers.
- `compose.ts` is the sweep: which rows, in which order, how much agreement, the budget, the corners. It knows no symbology.
- `decoder.ts` maps format names to symbologies.

What each costs, minified and gzipped with esbuild, on top of the 5,599 bytes (2,615 gzipped) of the sweep:

| symbology | alone, bytes | alone, gzipped | added to the rest, bytes | added to the rest, gzipped |
| --------- | ------------ | -------------- | ------------------------ | -------------------------- |
| `eanUpc`  | 4,958        | 2,204          | 4,784                    | 1,974                      |
| `code128` | 3,887        | 1,879          | 2,285                    | 916                        |
| `itf`     | 2,420        | 1,165          | 1,377                    | 555                        |
| `code39`  | 2,702        | 1,364          | 866                      | 365                        |
| `codabar` | 2,074        | 996            | 521                      | 206                        |
| `code93`  | 3,286        | 1,607          | 1,391                    | 460                        |
| `databar` | 3,158        | 1,528          | 3,073                    | 1,352                      |

`createLinearDecoder` went from 6,692 bytes (2,738 gzipped) to 23,961 (10,613), because names are only known when it runs. A caller of today who wants the old size uses `composeLinearDecoder({ symbologies: [eanUpc()] })`, at 10,557 (4,819).

That was before the rest of the DataBar family, which was measured apart. The sweep is now 5,847 bytes (2,790 gzipped), because it can hand lines on to be joined, `eanUpc` alone with it 10,811 (4,978), and `createLinearDecoder` 35,746 (15,469), from 24,002 (10,624) just before:

| symbology         | with the sweep, bytes | with the sweep, gzipped | added to the rest, bytes | added to the rest, gzipped |
| ----------------- | --------------------- | ----------------------- | ------------------------ | -------------------------- |
| `databar`         | 12,708                | 5,787                   | 2,058                    | 771                        |
| `databarExpanded` | 15,971                | 7,235                   | 5,333                    | 2,165                      |
| `databarLimited`  | 9,734                 | 4,605                   | 2,493                    | 1,040                      |

Weighing the ink of soft symbols came last. `eanUpc` with the sweep is now 14,153 bytes (6,483 gzipped), from 10,987 (5,052) just before, and `createLinearDecoder` 39,093 (16,998), from 35,871 (15,460). It is asked only once a row has been read, so a frame without a barcode takes what it did: medians of 39, 16, 47, 95 and 370 ms for the frames of the table below with three formats, to 38, 14, 49, 96 and 374 just before, and the one that takes longer is of a barcode that is read. Where a barcode fills the frame every row is asked, twice, to find how tall it is. At 3 to 10 pixels to a module that took 8 to 23 ms with edges of 0.4 of a module, to 7 to 25 before, which is a fifth more at the most, and 12 to 33 ms with edges of a whole module, to 5 to 21, which is 1.6 to 2.4 times as long.

Code 11, MSI, Telepen and the medicine numbers came after that. `createLinearDecoder` is now 45,807 bytes (19,481 gzipped), from 39,093 (16,981). `eanUpc` with the sweep stays what it was, at 14,157 (6,479), and `code39` with the sweep is 11,170 (5,312), from 8,963 (4,312), because the medicine numbers ask `light.ts` about their clear space:

| symbology | with the sweep, bytes | with the sweep, gzipped | added to the rest, bytes | added to the rest, gzipped |
| --------- | --------------------- | ----------------------- | ------------------------ | -------------------------- |
| `code11`  | 11,519                | 5,425                   | 2,255                    | 829                        |
| `msi`     | 11,786                | 5,520                   | 2,530                    | 949                        |
| `telepen` | 11,666                | 5,505                   | 2,404                    | 919                        |

The three share most of their code, and together add 5,557 bytes (2,012 gzipped).

## The time budget

`timeBudgetMs` is enforced inside a pass, and what overruns it is one row, or eight rows of pixels while a pass is prepared, because it is checked before each of those. A test holds it on 12 megapixels of noise.

The earlier version of this file said the budget was only checked between passes and that enforcing it cost 6 points. By 0.1 the first half was no longer true: rows were checked. What overran was preparing a pass, which thresholded the whole image first, and at 12 megapixels that alone took 100 ms. Rows are now thresholded as they are visited, so there is much less to overrun, and it costs no recognition: ArTe-Lab reads the same at 120 ms as with no limit.

Milliseconds per frame, median and worst, on one desktop (`yarn bench:linear-cost`). These and the budgets below are from before the rules for cut and for small symbols, and were not measured again. Timed side by side on 1280 by 720 of noise, the rules for small symbols took 453 ms of processor time to 140 with the default formats and 890 to 406 with all of them, because a start with too little space before it is now turned away first:

| frames                 | budget | 0.1             | now, default formats | now, all formats |
| ---------------------- | ------ | --------------- | -------------------- | ---------------- |
| no barcode (QR photos) | none   | 100.0 / 1301.9  | 37.2 / 127.1         | 42.1 / 218.4     |
| barcode                | none   | 14.9 / 585.9    | 9.9 / 77.5           | 12.6 / 153.6     |
| blurred barcode        | none   | 316.3 / 566.6   | 47.3 / 97.0          | 76.6 / 128.0     |
| noise                  | none   | 1426.4 / 1532.7 | 266.3 / 289.4        | 530.3 / 544.8    |
| noise, 12 megapixels   | none   | 3752.0 / 3757.5 | 820.0 / 832.3        | 1529.4 / 1549.3  |
| no barcode (QR photos) | 120    | 97.2 / 149.7    | 36.5 / 116.3         | 42.0 / 120.5     |
| noise, 12 megapixels   | 30     | 99.5 / 102.1    | 30.1 / 30.1          | 30.0 / 30.1      |

Asking for every format costs 13% on an ordinary frame and doubles pure noise, which is still a third of what three formats used to cost.

The rest of the DataBar family came later and is not in that table. Pictures of 12 megapixels made to keep it busy, rows of halves and of parts that never make a symbol among them, ran over by up to 4 ms once the engine had warmed up, and by up to 14 the first time. Lines of 64,000 to 120,000 pixels, 16 high, ran over by up to 16 ms with every format, 14 with `databar` and 8 with `databar_expanded`. One run of the 1,400 was over by 56, with `databar` on such a line, and why was not found. Before Expanded was held to eleven pairs from each start, and looked at the clock between them, such a line took it 5 to 18 seconds with a budget of 120 ms. With no limit the worst of the pictures took 3.4 seconds, and bars from edge to edge 9.5 seconds, both with every format. The build before was not timed on them. At 120 ms no development picture of `databar` or `databar_expanded` is lost.

### Which budget to give a worker

Correct reads by budget, each format alone, on the same desktop:

| budget   | ArTe-Lab, with and without autofocus | `ean_13` | `code_128` | every other format |
| -------- | ------------------------------------ | -------- | ---------- | ------------------ |
| 15 ms    | 77, 42                               |          |            |                    |
| 30 ms    | 152, 57                              | 407      | 67         | no loss            |
| 60 ms    | 191, 60                              | 418      | 68         | no loss            |
| 120 ms   | 198, 60                              | 418      | 68         | no loss            |
| no limit | 198, 60                              | 418      | 68         | no loss            |

With all formats in one decoder, 120 ms loses one `ean_13` of the 651 and nothing else; 30 ms loses 20, with 3 `upc_a`, 5 `code_128` and 4 `codabar`.

**Give a worker 500 ms.** 120 ms is enough here, but a phone is several times slower, and at a quarter of the speed 120 ms there is the 30 ms row. 500 ms keeps the last row at that speed and still ends the worst frame. That factor is an assumption: nothing here has been timed on a phone.

## Tried and rejected

- **Requiring the clear space the specifications ask for**, 7 to 11 modules. Packaging does not leave it. For a full EAN, 2.5 modules rejects everything that 3 does and keeps two more photographs; at 2 the first QR code gets through (4 false positives over the collections).
- **Letting the edge of the frame stand in for clear space**, on one side or on both. See above. On one side only it still misreads, and it keeps 4 of the 10 Code 128s.
- **Holding every digit to the average width** of the symbol. It cost 11 of the 198 focused photographs, because perspective makes one end wider than the other. Holding each to its neighbour costs one.
- **A looser tolerance on its own.** At 0.85 a Code 128 passed for an EAN-8 31 times in a million, against 4 in two million at 0.7. It only became safe, at 1, once the digits had to fit as a whole.
- **One row.** With the default formats it now gives no misread in 2,984 images and 7 more of ArTe-Lab, but `upc_e` misreads four, and one row is one accident.
- **A size floor for the other formats.** 1.5 pixels lost 4 Code 128 photographs of 71, 2 Code 39 of 31, 4 Codabar of 26 and 2 ITF of 48. The rules they have lose none.
- **A lower floor for product codes.** 1.35 pixels keeps 6 more UPC-A photographs, and lets 7 wrong numbers in 16 million through just above it.
- **Fitting the grid to nearby digits instead of to each one.** A wider window misread labels on curved packets.
- **Holding the clear space to the brightness of the paper**, to notice something lying over the end. What covered the one example was darker by 10% of the contrast; a quarter of the real clear spaces in ArTe-Lab are darker by 12% or more.
- **A check on how far each pair of runs is out**, which was in for a while. The rules for small symbols do its work, and nothing changed when it went.
- **Reading UPC-E and discarding it when it was not asked for.** That is what 0.1 did, and a fragment that passed for a UPC-E outvoted the EAN-13 it was part of. It caused the one known misread, `Dataset1/PICT00daw23.JPG`, which now reads correctly.

- **Weighing every symbol, sharp ones too.** It lost focused photographs with a lamp mirrored in the packet, and there is nothing in a sharp symbol for it to find.
- **Refusing a blurred symbol whose lead is small for how little the light swings between bars.** It took the wrong product codes to 4 in 600,000 read, and cost 48 of ArTe-Lab's 270 and a third of DEAL, because a small sharp symbol and a blurred one look alike on that measure.
- **Taking a shadow out of every refused symbol, or only where the edges spread over less than 0.9 of a module.** The first let wrong numbers through in even light. The second did not, and lost 11 of the 16 photographs that taking shadows out had won.
- **Going by the wide spaces alone when a shadow is taken out.** Two more numbers of 4,000 blurred `upc_a` came back wrong.
- **Leaving more room beside a symbol the softer its edges are**, for the paper that is weighed with it. The gap of 2 pixels is too small for a large blurred symbol. It now grows with the module. Grown with half of how soft the edges are it read the same large drawings and the same 653 of 995 photographs, with 38 wrong and 591,709 right in the second generator, to 38 and 591,675 for the module, and the module needs nothing but the widths. Grown with all of it, in an earlier build that had 39 wrong and 589,860 right, it came to 41 and 588,252.

## What to do next

- **Rotation and combined damage**, the weakest groups of Dynamsoft's set when it was first scored, at 41.5% and 49.6%.
- **Photographs of a DataBar Limited.** There are two, and they have been used. Everything else known about that reader comes from made-up symbols.
- **The finders of a one-row `databar`.** Its characters have to be clear of their neighbours and its finders do not, and in 11 of 28 wrong reads with uneven edges a finder was wrong. Counting them among the characters took those from 22.7 to 6.4 in a million read, and lost no photograph, but it lost 64 of 21,234 reads of blurred made-up symbols, none of which was wrong. Weighed a quarter as much, it was 9.6 in a million, for 7 reads. It was left out for that.
- **2D components above a DataBar.** The bars say that there is one, and nothing reads it or reports it.
- **A piece of a `code_39` or a `codabar` that is out of focus.** They come back as a shorter one about once in 1,500 and once in 7,700 in `bench/blurred.mjs`, and a `code_128` came back wrong twice in 108,885. A bar too faint to count, taken for clear space, may be the reason for the first two as it was for UPC-E, and then `isPaper` in `light.ts` would be the answer. It was not looked into, but the same thing in Code 11, MSI, Telepen, Code 32 and PZN went away with it. No photograph shows it. Of soft made-up PZNs and Code 32s, which are Code 39s, 46 of some 75,500 that were read came back as a shorter `code_39` when that was asked for.
- **Gloss over one end of a product code.** See [the part on soft edges](#when-the-edges-are-soft). The light of the symbol is taken for a smooth curve, and what a lamp mirrored in the packet adds is not one. Many such symbols are refused, and nearly all of the wrong numbers that are left are among the others. The edge of a shadow used to do the same and is now taken out, but dividing by the light of the paper does not take out what is added to paper and ink alike.
- **A barcode above or below a refused one.** The sweep keeps where along the line a refused reading was and not its row, so another symbol that overlaps it there is not accepted either. Drawn 300 times, two EAN-13 one above the other and nearly as wide, the upper one twice as tall: with a reflection over it, the upper one came back 169 times and the lower one 131 times before, and now it is 73 and 137 and nothing 90 times. In focus at one end only it was 96 and 204, and is 85 and 211 and nothing 4 times. With an even blur over it none is lost. By itself the lower one is read in all 300. Keeping the row and letting a refused reading count only near it returns the lower one in all of those under a reflection or in focus at one end only, and let two more wrong numbers through under a reflection, in a build with slightly other limits. So it was left out.
- **A barcode beside a refused one.** A row gives one reading of a product code, the one whose widths fit best. If that is refused the row says nothing of another on the same line. Of 150 drawings of two EAN-13 side by side, with a faint reflection over the larger, 3 came back as nothing though the smaller one is read by itself, and before one of the two always came back. With a stronger reflection, in 300 more, that happened in none.
- **Blur.** 143 of the 159 misses on ArTe-Lab are the half without autofocus. Every pass thresholds before it measures, and at this blur a narrow bar never crosses a threshold. Nothing here reads past that.
- **A phone.** Budgets and rates above are one desktop and still images.
- **The EAN supplements**, for magazines.
