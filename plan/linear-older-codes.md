# Code 11, MSI, Telepen and the medicine numbers

Five formats of [the linear decoder](linear-coverage.md) that came last: `code_11`, `msi`, `telepen`, `code_32` and `pzn`. They are old, little is published about them, and some have next to no check. What follows is what was decided for each, what it was measured to do, and what is not known.

**There is no photograph behind any of this.** No picture of a Code 11 was found. Of MSI there are only Dynamsoft's, which a program drew and then spoilt. The test images of zxing-cpp have four pictures of a Telepen, one of a Code 32 and one of a PZN. The last two were drawn by a program, and three of the Telepens are strips and a figure off a page; the fourth is the one that is not read, and was not looked at. Every other figure here is from symbols of our own making, so it says how the reader behaves and not how often it will read a label in a hand.

Written from public descriptions, from the encoders bwip-js, etiket and zint, and with zxing-cpp to compare. No ISO or AIM standard was consulted.

## What is read

| format    | what is reported                                | check                                                       | rows | symbology identifier                |
| --------- | ----------------------------------------------- | ----------------------------------------------------------- | ---- | ----------------------------------- |
| `code_11` | digits and dashes, without the check characters | one or two modulo 11                                        | 8    | none, because none could be settled |
| `msi`     | digits, without the check digits                | modulo 10, or one of five other schemes when it is named    | 8    | `]M1`                               |
| `telepen` | ASCII text, or digits when asked for            | modulo 127, and a parity bit in every character             | 4    | `]B0`, `]B1`, `]B2` or `]B4`        |
| `code_32` | `A` and nine digits, the last of them a check   | modulo 10, over six characters of a Code 39                 | 8    | `]A0`                               |
| `pzn`     | seven or eight digits, the last of them a check | modulo 11, over the seven or eight digits of a Code 39 `-…` | 8    | `]A0`                               |

Rows are how many have to agree, with `agreement` at its default of two. None of the five is on by default. `createLinearDecoder()` is the same as before, in what it reads and in how long it takes.

**Pharmacode is not read.** It has no start, no stop and no check, so any few bars are one. Read from the other end it is a different valid number, and a camera does not know which end is which.

DX film edge, the code beside the pictures on 35 mm film, is not read either.

## How they are read

Code 11, MSI and Telepen share `framed.ts`. A character of theirs says too little to be sorted into narrow and wide by itself: two digits of an MSI can differ in where one edge lies, and a character of a Telepen can be narrow all through. A whole symbol always has both sizes in both colours. So the clear space is looked for first, and everything between is sorted at once, by the rule that `code_39` and `codabar` have already: two sizes over the whole symbol, each run nearer to its own than to the other.

- **Six narrow elements of clear space at both ends**, where the descriptions ask for ten or twelve. The edge of the picture does not count, as everywhere in this decoder.
- **The clear space has to be as light as the paper.** A last bar too faint to cross the threshold is taken for clear space, and a blurred `2924580` came back as `29245`. `isPaper` in `light.ts` settles it: it keeps the reading or drops it.
- **In a Code 11 and an MSI every bar has to hold the ink it should, with the space beside it.** A soft picture can turn two runs around, and one digit into another with the check digit still right: `4279055` as `427905-`, `11204879` as `9120-879`. `isInked` adds up how dark a bar and the space after it are and compares that with what their widths say, and more than 0.3 of a narrow element apart drops the reading. Every wrong reading looked at was that far out, and so is one right one in fifteen of a very soft symbol. It costs 2.8% and 3.2% of what was read. A Telepen does not need it, and is not asked.

Code 32 and PZN are read by `code39`, which was there. They are formats of their own, and not an option that changes what `code_39` says, because a caller has to know which it was: `12345678` off a medicine is looked up in another place than `12345678` off a shelf. `code39({ formats: ["code_39", "pzn"] })` is the shape `eanUpc` has.

## What was chosen

- **Code 11: how many check characters.** The symbol does not say. bwip-js adds the second from ten characters of data on, other descriptions say from eleven, and zint prints two unless it is told otherwise. So up to eleven characters in all are taken to have one and more than that two, and a short symbol that is also right with two is refused. By chance that is one in eleven of the short ones with one. `checkCharacters` says which it is and turns the guess off. Four characters at least, checks included.
- **MSI: a check digit is required, and there is no option to go without.** The default is one, modulo 10. A label made with two modulo 10 reads as one whose last digit is the first check digit, always, because that is what it is. In the modulo 11 schemes a check of ten is printed as two digits; where a symbol is right both with one and with two it is refused.
- **MSI: `lengths`, and four digits at least without it.** Nearly half of the wrong numbers from a piece of a longer one have three.
- **Telepen: text by default, and `numeric` for numbers**, like `fullAscii` of `code39`. Two digits to a character look just like text. The two newer start characters say what they hold and are read as they say.
- **Code 32 with the `A`.** It is printed below the bars and is not in them. zxing-cpp, zint and bwip-js all show it. The PZN comes without its dash, as it is printed after `PZN`.
- **Medicine numbers before plain Code 39** when both are asked for. Of six-digit Code 39s, about one in ten is a right Code 32 as well. Nothing in the bars tells.

## Measured

### Wrong text

Pictures of made-up symbols through the whole decoder (`yarn bench:blurred`), with wide elements of two to three narrow ones and one picture in four cut by the frame. "Soft" is one and a half to five pixels to the narrow element and blurred by a tenth of one to a whole one, "small" the same at two to three pixels. "Kept apart" adds what was not looked at while the readers were written: turned away from the camera, moving, more spread of the ink, and a lamp mirrored in it. It was settled before the limits were, and scored once.

| format    | soft, read of 48,000 | small, read of 24,000 | kept apart, read of 52,800 | wrong |
| --------- | -------------------- | --------------------- | -------------------------- | ----- |
| `code_11` | 14,867               | 7,762                 | 4,195                      | 0     |
| `msi`     | 15,647               | 8,266                 | 3,974                      | 0     |
| `telepen` | 16,423               | 8,354                 | 13,336                     | 0     |
| `code_32` | 16,149               | 8,203                 | 13,485                     | 0     |
| `pzn`     | 15,875               | 8,269                 | 13,513                     | 0     |

Each of these symbols went to the readers that were there as well. None returned anything wrong but `code_39`, which took 46 of the 75,494 medicine numbers that were read for a shorter Code 39, as `-4628` for `-46287768`. That is [a known fault](linear-coverage.md#what-to-do-next) of it and not one of the new readers'. It was asked for apart from them here, and a caller who asks for `pzn` alone is not given it.

The five were also given 8,000 soft symbols of each of the formats that were there, and 4,800 as in the last column. They took none of them for theirs, except that 42 and 11 six-digit Code 39s are right Code 32s, sharp or not.

**Very soft symbols, from a single row.** Blurred by 0.6 to 2 narrow elements, with no second row to agree, 400,000 of each: `code_11` read 290,660 right and 4 wrong, which is 14 in a million, `msi` 311,212 and none, `telepen` 319,265 and none.

**Cut and covered, and no symbol at all** (`yarn bench:cropped`), 200,000 of every kind of symbol and every way, as rows of widths:

| what was seen                                        | wrong                                                                                                                                    |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| one end or both out of the frame                     | none                                                                                                                                     |
| the whole symbol                                     | none                                                                                                                                     |
| both ends covered by something light                 | `msi` as a shorter `msi` 161 times, 1 in 1,242; `telepen` as `code_11` once; `code_32` and `pzn` as a shorter `code_39` 4 times and once |
| runs of any width, runs of two widths, grain         | none as any of the five                                                                                                                  |
| combs: one narrow and one wide, now and then swapped | `msi` 259 times, 1 in 772                                                                                                                |

Both of the large figures are of an MSI. A covered MSI is a shorter MSI to the last bar, and a comb with some teeth the other way round is one from end to end, so one in ten of them passes the check digit and nothing in the bars tells. Naming `lengths` is what helps.

### Time

Milliseconds a frame without a limit, median and worst, on one desktop (`yarn bench:linear-cost`). "All before" is the twelve formats there were:

| frames                 | default formats | the five alone | all before    | all now       |
| ---------------------- | --------------- | -------------- | ------------- | ------------- |
| no barcode (QR photos) | 37 / 68         | 37 / 75        | 56 / 162      | 60 / 181      |
| barcode                | 16 / 124        | 44 / 55        | 20 / 267      | 20 / 273      |
| blurred barcode        | 45 / 60         | 34 / 40        | 107 / 155     | 117 / 170     |
| noise                  | 93 / 105        | 140 / 146      | 478 / 493     | 580 / 613     |
| noise, 12 megapixels   | 357 / 365       | 498 / 504      | 1,365 / 1,370 | 1,626 / 1,656 |

With the default formats the build before took 37 / 68, 16 / 116, 47 / 60, 94 / 98 and 360 / 366 on the same day.

With a budget of 120 ms, pictures made to keep the five busy, among them 12 megapixels and lines of 120,000 pixels, ran over by 4.7 ms at the most. With every format asked for it was 25.5 ms, and with the three default ones, whose code is as it was, 25.1.

### Pictures of other people

`node bench/symbologies.mjs --formats telepen,telepen:numeric,msi,code_32,pzn`, and the same with `--held-out` for those kept apart. They were kept apart while the readers were written and scored once:

| format    | pictures                                             | worked on | kept apart | misread |
| --------- | ---------------------------------------------------- | --------- | ---------- | ------- |
| `msi`     | Dynamsoft's, drawn and then spoilt                   | 80/155    | 63/113     | 0       |
| `telepen` | zxing-cpp `telepen-1`: three of text, one of numbers | none      | 3/4        | 0       |
| `code_32` | zxing-cpp `code39-1/code32-1.png`                    | none      | 1/1        | 0       |
| `pzn`     | zxing-cpp `code39-1/pzn-1.png`                       | none      | 1/1        | 0       |
| `code_11` | none found                                           |           |            |         |

The Telepens count as read when they are asked for as what they hold: two of the three texts, and the numbers with `numeric`. Asked for the other way they come back as the other reading of the same bars, `57424942534251` for `TELEPEN`, which is why the option is there. Dynamsoft records the check digit of an MSI as part of it, and the bench takes it off.

The other way around, each of the five was asked of every picture of the other collections, 17,894 readings of 2,986 pictures with `telepen` both ways, and reported nothing that was not there. Nor did it in 7,656 of Dynamsoft's drawings of other symbologies.

## Which encoder each was checked against

| format    | bwip-js                     | etiket         | zint's test vectors         | not checked                                                                                     |
| --------- | --------------------------- | -------------- | --------------------------- | ----------------------------------------------------------------------------------------------- |
| `code_11` | yes, one and two checks     | yes            | yes, one and two checks     |                                                                                                 |
| `msi`     | yes, all six schemes        | yes, modulo 10 | yes, four of the six        |                                                                                                 |
| `telepen` | yes, text and numbers       | no             | yes, and the start of `]B4` | the start of `]B2`, which none of them has a symbol of. It was put together from its characters |
| `code_32` | yes                         | no             | yes                         |                                                                                                 |
| `pzn`     | yes, seven and eight digits | no             | yes                         |                                                                                                 |

The identifiers of a Telepen are from a public table, not from a document of AIM.

## Tried and rejected

- **A limit on how soft the edges may be**, for Code 11 and MSI. It cost between 14% and 60% of what was read, and the right readings were as soft as the wrong ones.
- **A gap between the widest narrow run and the narrowest wide one.** It had to be so wide that half of the readings went before the wrong ones did.
- **Three digits for an MSI.** See above.

## What to do next

- **Photographs**, of any of them. A shelf label with an MSI and a library book with a Telepen are the two that would tell most.
- **A piece of a soft `code_39`.** The only wrong text in pictures of the new symbols, and it is from the reader that was there. See [what to do next](linear-coverage.md#what-to-do-next) for the other formats.
