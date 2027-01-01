# DX film edge

`dx_film_edge` in [the linear decoder](linear-coverage.md): the bars below the holes of 35 mm film. They say which film it is and, on most film since about 1990, which picture they are beside. This is what was decided, what it was measured to do, and what is not known.

Written from public descriptions, from the encoders zint and BWIPP, and with zxing-cpp to compare what is reported. The standard was not consulted.

## The symbol

Two tracks that touch, each about three modules high. Nothing but the tracks says anything: there are no characters.

| track | where                   | modules, with a picture number                                                                         | without                                                        |
| ----- | ----------------------- | ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------- |
| clock | towards the holes       | 31: a bar of five, bars of one with spaces of one, a bar of three                                      | 23, the same                                                   |
| data  | towards the film's edge | `101010`, film in 7 bits, `0`, generation in 4, picture in 6, half a picture in 1, `0`, parity, `0101` | `101010`, film in 7 bits, `0`, generation in 4, parity, `0101` |

**The data says very little for itself.** The parity bit is over all of it, so any two wrong bits pass. Read from the other end, 64,262 of the 260,096 symbols with a picture number are right symbols that say something else, and 232 of the 2,032 without.

**The clock settles that**, which is why nothing is read without it. Its two ends are different, so it says which end is the first. It says what colour the bars are, how many modules there are, where each of them lies, and that neither end is missing.

## What is reported

`115-10/11A`: the film, and the picture with an `A` for its second half. That is what zxing-cpp reports and what zint takes. X and 00 are 62 and 63, as both have them, because the printed text differs between films and the number does not. There is no `symbologyIdentifier`, because none could be settled.

## How it is read

The sweep hands each line on to be joined with others, as it does for a stacked DataBar. The reader brings its own way of joining, so nothing in the sweep was changed.

- A clock is looked for first. Every edge has to be within 0.4 of a module of where it should be, on a ruler that may bend evenly along the symbol, because film does.
- From there the lines above and below are followed while they have the same clock, and then the data is looked for where the clock was. Its edges are held to the clock's ruler, not to one of its own.
- Four lines of data have to agree, or as many as a module has pixels if that is more, and two of the clock. A line that says something else stands against two that agree.
- The light is asked at the end, and can only refuse. `isInked` compares the ink in each bar and the space after it with what the widths say. Beside it, each whole module inside a wide bar or space has to be as dark or as light as the others, on average.
- Every line is read once, with the edges the threshold gives it. In a large scan the threshold is in the grain of the film wherever a bar is wide, so such a scan has to be made smaller first.
- A short clock wants two modules of clear film on each side and a long one half of one. A speck that closes one space of a long clock makes a short one of it, and what follows is then one module wide.
- A symbol is kept until another confirms it, and then the first of the two is returned.

## Two symbols, or one alone

The code is printed again beside every half picture. Two symbols confirm each other when they are found in the same pass, lie the same way round in one line, have bars of the same colour and the same length of clock, name the same film, and have the picture numbers that belong at the distance between them. Without picture numbers the same film in the same line is all there is to ask. The number 63A is followed by 0, as it is on a strip that was photographed.

**How far apart they are is not a fixed number of modules.** Half a picture is four holes of 4.75 mm, 19 mm, on every film, and public descriptions say that the code is repeated for each. None was found that says how wide a module is. Measured on photographs, from the start of one clock to the start of the next:

| film  | modules                |
| ----- | ---------------------- |
| 79-2  | 47.9, 46.1, 48.4       |
| 47-1  | 45.0                   |
| 95-11 | 46.2, 47.7, 46.4, 48.6 |
| 109-8 | 47.9, 47.7, 47.4       |
| 79-15 | 47.7, 45.7, 47.4       |
| 36-2  | 40.2                   |

So a range is asked for: 38 to 50 modules for each half picture, up to four of them. Those four ranges lie apart, and a fifth would overlap the fourth. The last film in the table is in a test image that had been kept apart, and the lower end was set after it was measured. Asking only that the numbers go up, which needs no distance, was tried on the same pictures: of 105,600 strips, nearly all with damage, it let 95 wrong answers through, where the range let 11.

`alone: true` returns a symbol that nothing confirms.

It is not on by default. One parity bit is no reason to trust a reading, and nobody looking a product up wants it.

## Measured

`yarn bench:film` draws a strip of film with two or three symbols, its holes, its numbers and the light past its edge, and looks at it through a lens: from either end, either side, as a negative or not, tilted by up to two degrees, blurred and stored as a camera does. Every picture is read both ways. 8,000 of each kind, and 4,000 of the large ones:

| kind                                                              | default: right | wrong | `alone`: right | wrong |
| ----------------------------------------------------------------- | -------------- | ----- | -------------- | ----- |
| 1.5 to 6 pixels to a module, blurred by 0.1 to 0.8 of one         | 2,101          | 0     | 2,533          | 0     |
| the same at 2 to 3 pixels to a module                             | 1,645          | 0     | 2,189          | 0     |
| 12 to 20 pixels to a module, with grain                           | 2,185          | 0     | 2,504          | 0     |
| cut by the edge of the picture                                    | 752            | 0     | 1,866          | 0     |
| a band over the whole height of the data                          | 1,585          | 2     | 3,606          | 461   |
| one speck of one to five modules                                  | 2,170          | 0     | 4,754          | 112   |
| one to four scratches across the data                             | 1,665          | 0     | 3,999          | 45    |
| a line across both tracks                                         | 1,516          | 0     | 3,429          | 11    |
| up to twelve small specks                                         | 2,010          | 0     | 4,560          | 8     |
| see-through tape                                                  | 3,003          | 0     | 5,556          | 4     |
| another strip under it                                            | 670            | 7     | 1,110          | 28    |
| the same band in the same place on every symbol                   | 321            | 282   | 509            | 541   |
| the other linear symbologies                                      | 0              | 0     | 0              | 0     |
| grain, stripes, combs, and a clock over modules that are not data | 0              | 0     | 0              | 0     |

**With `alone`, what hides a part of the data for its whole height comes back wrong nearly every time it comes back.** On pictures of one symbol with something over it, and by where that was: nothing wrong in 3,002 where it began on the clock. Where it was over the data and not over the clock, one answer in 7.4 was wrong, 260 of 1,915. Of those that covered only a part of the height it was 39 of 1,471, and of those that covered all of it and changed what the modules are, 221 of 235. This was counted before the last changes to the reader. On 88,200 other pictures with one symbol it gave 1,433 wrong answers before them and 1,434 after. There is little to be done about that: the picture is one of another symbol, and the parity passes half the time. The light refuses many that are of some other grey than the film or the bars, and not all.

**By default it takes the same accident twice.** A second renderer drew 22 kinds of damage on 70,400 strips. With the damage on one symbol, none of 16,156 answers was wrong, and 240 of 28,246 were with `alone`. With damage on every symbol 8 of 3,537 were, and 1,254 of 11,159. All eight are of a band over the whole height of the data. In four of them, film without picture numbers, two of three symbols had turned into the same other film. In the rest two symbols named the same film and had numbers that still fitted, though one or both were wrong. An earlier run of 35,200 had 3 more of the same kinds. Where the bands are exactly as light as the film and on every symbol, 5 of 35 answers were wrong.

**What is hidden alike is not noticed.** The last kind of damage in the table is there to show it. Another strip underneath does the same, because its symbols are as far apart, and all seven of its wrong answers are of film without picture numbers, where the film is all that has to agree.

**It costs answers.** Of pictures with nothing over the film it returns about a sixth less than `alone` when they are soft, a quarter less when they are small, and nothing at all where the picture has one symbol.

**Large scans.** 2,000 pictures of one symbol with grain for each row, with `alone`:

| pixels to a module | read  |
| ------------------ | ----- |
| 4 to 6             | 1,573 |
| 6 to 8             | 1,565 |
| 8 to 10            | 1,415 |
| 10 to 12           | 1,401 |
| 12 to 16           | 1,228 |
| 16 to 20           | 1,004 |

Real grain is coarser than what is drawn. Two photographs at 15 pixels to a module were not read, nor at just under 10, and both were at just under 8. At 6 one of them was lost again.

**No other picture gave one.** Asked of the 2,986 pictures in the collections, either way, it reported nothing.

**Photographs.** Ten by other people were used to work on it, two from an article about the code and eight from Wikimedia Commons. Made to fit 1,600 pixels, five of them are read by default and eight with `alone`. The other two are large and grainy, and read with `alone` when they are made to fit 800. Everything that was read is what is printed on the film. Of the five that the default leaves out, one has two symbols that are never seen in the same pass, and the others have one that can be read. Three more with a symbol that can be made out are not read: one is small and blurred, one is of film bent between fingers, and one is a drawing that touches the edge of its picture. A fourth was found when the reader was finished: film held in front of a lamp, with a sharp symbol of about six pixels to a module, and it is not read either. Why was not looked into. None of them is in the repository.

The three test images of zxing-cpp were kept apart and have been scored twice. The first time, when a symbol that stands alone was always returned and large scans were treated differently, it was 3 of 3. After those two changes it is 1 of 3 by default and 2 with `alone`. None was wrong either time. One is a photograph on a light table with several symbols in it, one is a line drawing of a single one, and one, which is no longer read, is part of a scan, enlarged. They are not unseen any more.

**Time.** Alone, it takes a median of 34 ms for a photograph without a barcode and 53 for noise, with no budget. Beside the three default formats it adds about 3 ms to the 37 of a photograph and 46 to the 93 of noise. The budget is asked for each line that is read and each clock that is measured. With 120 ms it ran over by 1.2 ms at the most on pictures of twelve megapixels made of nothing but clocks, combs or grain, and by 8 on lines of 120,000 pixels. Without `dx_film_edge` nothing takes longer, because nothing of it is run.

**Size.** `dxFilmEdge` with the sweep is 13,594 bytes minified and 6,378 gzipped. `createLinearDecoder`, which has every format, is 51,321 (21,930), from 45,807 (19,481). The sweep and `eanUpc` alone are what they were.

## Not known

- How often it reads film in a hand, on a light table, or under a phone. The ten photographs were picked because a symbol could be seen in them.
- How wide a module is on other films, and so whether the symbols of every film are 38 to 50 modules apart.
- Whether the limits are the best ones. That a limit is needed was tried for each of them, and there is a test for it. How far a clock may be above or below the next, how many half pictures apart two may be, how many clocks are followed, and how far from a clock the data is looked for were chosen and not measured.
- Whether any film has other bars there. Cine film and APS have codes of their own, and are not read.
- Anything from the standard.
