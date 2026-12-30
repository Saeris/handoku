# QR decoder — a companion to etiket

## Why

Every option we can build on is frozen, and BarcodeDetector is not coming
soon enough to matter.

| Library                           | Last **code** commit | Open issues | Weekly downloads |
| --------------------------------- | -------------------- | ----------- | ---------------- |
| `jsQR` (engine inside qr-scanner) | Aug 2021             | 97          | 2.44M            |
| `qr-scanner`                      | Nov 2022             | 119         | 0.27M            |
| `html5-qrcode`                    | Jul 2023             | 444         | 1.49M            |
| `zxing-wasm`                      | active               | 7           | 1.88M            |

Two facts drive the decision:

1. **The frozen path is the only path on iOS.** WebKit's `support` position
   (Apr 2024) was applied by no-objection — "we forgot to close off the
   position" — on a draft. Its implementation landed behind a flag in May 2023
   and is _still_ off by default. The iOS bug (281848) is 21 months old,
   `NEW`, and `webkit-unassigned`. Firefox's bug is **7 years** old and
   assigned to nobody, with Mozilla at `defer` plus an unanswered
   fingerprinting objection (`getSupportedFormats()` leaks a device
   signature). Baseline needs three engines; two are not trying.

2. **This is abandonment under load, not disinterest.** Web QR scanning draws
   ~7.7M downloads/week against ~2.8M for the native options — `jsQR` alone
   outdraws `expo-camera`. The libraries are unmaintained _despite_ heavy use.

`zxing-wasm` is maintained but is 1.04 MiB reader-only and, being WASM,
structurally un-shakeable.

**The risk we inherit:** a QR decoder feels _finished_ once it decodes, which
is precisely why these projects stall. The differentiator cannot be "modern
patterns" — jsQR's 2021 code still decodes fine. It has to be _maintained and
correct on iOS_. That is a commitment, not an architecture.

## Shape

Companion to `etiket`, matching its conventions exactly:

- Zero dependencies, ESM only, `type: module`, `sideEffects: false`
- Per-symbology subpath exports (`/qr`), so QR decoding pulls in nothing else
- Browser baseline **January 2026** — every API below is available except
  `MediaStreamTrackProcessor` (Chromium-only), so the camera path stays
  canvas-based

Lives in this repo under `src/scan/` for now, exported as
`@saeris/hanko/scan`. Split into its own package when a second consumer
exists — not before, or we maintain a release surface for a hypothesis.

### API

Shaped as we want it, NOT contorted to match `BarcodeDetector` — that spec is
5+ years out on the evidence above, and carries an unresolved privacy
objection. But `detect()` stays roughly its shape so a compatibility layer is
a day's work if it ever ships.

The one API flaw that actually bit us gets fixed: **inversion is a
constructor option, not a post-construction method**. qr-scanner buries it in
`setInversionMode`, and its camera path defaults to `dontInvert` while
`scanImage` defaults to `both` — which is why an inverted QR decoded as
nothing for many turns while every diagnostic read healthy.

## Build order

Deliberately inverted from instinct: the _provable_ half first, so the risky
half starts on a known-good foundation.

### Stage 1 — matrix to bytes (pure logic) — **DONE**

Verified by round trip against etiket: 516 payloads across versions 1-33, all
eight masks, all four EC levels, all three supported segment modes, and UTF-8.
Kanji correctly returns `null` rather than guessing.

Modules: `galois.ts`, `polynomial.ts`, `reed-solomon.ts`, `format.ts`,
`mask.ts`, `blocks.ts`, `bitstream.ts`, `decode-matrix.ts`.

Format/version decode, unmasking, de-interleaving, Reed-Solomon over GF(256),
mode parsing.

`etiket` gives us a **round-trip oracle** for free:

```
encodeQR(text, { ecLevel }) -> boolean[][] -> decodeMatrix(matrix) -> text
```

Every version (1-40), every EC level, every mask, arbitrary payloads —
exhaustively verifiable with no image files at all. Confirmed working:
`encodeQR` returns a clean `boolean[][]`.

This stage is fully testable in Vitest, which matters because CLAUDE.md
forbids react-native imports in files Vitest runs.

### Stage 2 — pixels to matrix (the hard part)

Binarize, locate finder patterns, correct perspective, sample the grid.

This is where jsQR's 97 open issues live, and it cannot be proven by
round-trip. It needs a corpus of **real photographs**: angled, blurry, glare,
low light, damaged, and inverted — inverted is not optional, since our own
`/tv` screen renders light-on-dark by design.

Gate: measure jsQR against the same corpus as the baseline. Shipping
something that decodes _fewer_ real photos than the library it replaces would
be a straight downgrade, however clean the source.

### Stage 3 — camera adapter

Frame acquisition, worker offload, the lifecycle `link.astro` needs. Only
after stages 1 and 2 hold.

## Scope

**In:** QR only. Versions 1-40, every data mode. Both polarities, by default.

**Out:** Model 1. Micro QR, rMQR and linear barcodes have entry points of their own.

## From pixels to modules

The first decoder thresholded the image, looked for a symbol in the black and white result, and retried with other filters when that failed. It reached 77.7% of the corpus. The present one reads 95.0%, in less than a ninth of the time, by not trusting the threshold with anything but a guess at where the finders are. Results by category, what was tried and what is left are in [qr-coverage.md](qr-coverage.md).

1. **Finders** (`finders.ts`). The image is thresholded at half size, full size, a quarter and an eighth. Rows that cross something shaped 1:3:1 are gathered and scored by the rings around them in 16 directions, the places that many rows cross first. The rest, which on a textured background is thousands, wait until those have been tried. The outer ring is not required to be 1 module wide, since without a quiet zone it merges with what is next to it.
2. **Trios** (`trios.ts`). Three finders are ranked by how well they could be one symbol. Distances are counted in modules along the line between two finders, which survives perspective, and the timing pattern between them has the last word. When only two are good, the third is searched for where a symbol would have it.
3. **Pose** (`pose.ts`). Each finder is fitted on the grey image by correlation, for its position and both its axes to a fraction of a pixel. The timing and format patterns are then read from the poses alone. This is the gate: 9 in 10 of the trios in photographs without a symbol fail here, before anything expensive.
4. **Grid** (`grid.ts`, `shapes.ts`). One flat grid in perspective is laid over the whole symbol by the finders, the timing patterns between them and the alignment patterns. If the symbol does not read through that, grids that curve one way are laid by the same patterns, from a fixed list; see [Symbols that are not flat](#symbols-that-are-not-flat).
5. **Modules** (`soft-modules.ts`). Every module is the average of nine samples, compared with a threshold from the modules around it, and keeps how sure it is. Then what neighbouring modules spill into each other is estimated and taken out, which is what reads a blurred symbol.
6. **Blocks** (`soft-decode.ts`, `reed-solomon.ts`). Each block is repaired as it was read. If that fails, the symbol is taken to have something lying over it, and where that is gets guessed; see [below](#what-lies-over-a-symbol). A block that was solved once stays solved, whichever grid is laid next.

Only when that fails for every candidate are the exhaustive steps taken: more of the grids that curve, an enlarged image, and a threshold that ignores how low the contrast is.

### Decisions worth knowing

- **A misread is worse than no read.** Trying many guesses at what lies over a symbol makes chance repairs likely, so each one has to leave enough error correction unspent to vouch for itself, and more of it the more guesses there are. The numbers are in [qr-coverage.md](qr-coverage.md#misreads).
- **Corner points are the corners of the grid** through which the symbol read, scaled back to the image the caller passed, clockwise from the symbol's own top-left. A mirrored symbol keeps the same rule in the image.
- **Nothing outlives a call.** Every derived image is cached for one frame, so a decoder can be kept and a frame buffer reused.
- **The budget is honoured to within one step.** The clock is passed down as `expired` to everything that loops for long.
- **No GPU and no WebAssembly.** An earlier WebGPU scorer for one search was removed as unused.
- **No `using`.** It is syntax that not every target browser parses, with no fallback at run time, and every buffer here is a plain typed array with nothing to dispose of.
- **LiDAR is not available** to a web page: `getUserMedia` gives colour frames only.

### Symbols that are not flat

**What is lost.** Symbols on crumpled paper. Twelve QR photographs that read before no longer do, and ten of them are of receipts that had been crushed or of a creased bag; six others read that did not, so 682 of 718 read with no limit where 688 did. What is drawn round a cylinder reads more often than before. The photographs of the other four codes lost none.

A crease, a bubble or a crumpled page bends a symbol in more than one way, and is read only as far as error correction makes up for the difference. The reader used to place a point every four or five modules, each by itself, and could follow those. It could also slide off by a whole module in one part of a symbol and not know. Now one grid is laid over the whole of a symbol at once.

A symbol is taken to be flat or to curve one way and stay straight the other, as a label on a bottle does, a page that lies open and a card that is held in the hand. `shapes.ts` has what the five matrix readers share, and [PDF417](pdf417.md#one-grid-for-the-whole-symbol) with them:

1. **A list of surfaces.** An entry is a piece of a cylinder with the symbol on it, in units of the symbol: which way it curves, one of sixteen, and how far it turns from the middle to a point half the longer side away, one of 128 even steps up to 1.4 radians, bulging or hollow. How deep it bends follows from that. The list is the same for every image, nothing in an entry is fitted to one, and what lies between two entries is not laid.
2. **A camera.** What the image settles is where the surface is, how it is turned, how large it looks, how strong the perspective is and where the middle of the lens was: nine numbers, eight for a flat symbol, and for PDF417 one more on a curved surface, how high its rows are. They start from the patterns that are printed on every symbol of its size and could be found as such: finders and alignment patterns, the corners and boundaries of a Data Matrix, the bullseye of an Aztec code. How near a surface comes to those is not used to compare one entry with another. A few points are met about as well by many shapes, so it says little, and what is said next says more.
3. **Settling it.** Pairs of neighbours that have to be one dark and one light are compared all over the fixed patterns, and the camera is moved to where they differ most, all pairs pulling on the same few numbers. That takes up to twelve rounds, and mostly four or five. Micro QR, Aztec and rMQR have their finder in one part of the symbol, so there it goes outwards in steps. Each step ends by lining the grid up with the edges between dark and light, and so does laying a curved grid over a Data Matrix. What comes of it is one figure for how well the patterns show through the grid.
4. **A few of the list are laid**, and that figure alone says which come next. First four ways that are well apart, bulging and hollow, a quarter of the way to the tightest and then five eighths of it. Then the ways to either side of the best, and in the end the best way with more and with less of a turn, by steps that are halved until they no longer show. A clear lead ends it early. A small symbol has some 34 laid at the most. In a large Aztec symbol laying them takes longer than decoding, so there the best is decoded after each of the first rounds and before the next is laid. A QR code of over 100 modules has a gentle turn laid first, and the tighter ones only when it is come back to. A strip has the way along it laid first. Where it is open at which of up to three places the fourth corner of a small QR code is, the first of them are laid for each and for none.
5. **The best few are read**, up to four at first in a QR code and sixteen when it is come back to, four in Data Matrix, eight in Aztec and twelve in Micro QR and rMQR, and error correction says whether one was right. Grids that are nowhere more than a quarter of a module apart count as one.

A first version had four degrees of tightness and left it to the camera how deep the surface bent. With the surface fixed the decoder reads 682 of the 718 photographs where that one read 685, and 747 of 960 drawings of symbols on cylinders where it read 736.

**A symbol that curves and was also printed or scaled with modules longer one way than the other** is followed less closely than it was, because the surfaces of the list are for square modules. Flat, any such proportion is still followed.

No module of data has a say in where a grid goes, before or after it is read. That is what makes a wrong grid harmless: it is wrong in the same way all over, and does not bend towards whatever would make it read.

**What the guesses may go wrong.** Each grid is one more chance for random codewords to add up. So in Data Matrix, Aztec, Micro QR and rMQR a repair through a curved grid has to leave 6 bits more than through a flat one, which makes up for up to 64 grids, and an M1, which has no bits to spare, is not read through one at all. That goes for repairs by error correction alone and for those by what the blocks beside one show. [Guesses at what lies over a symbol](#what-lies-over-a-symbol) keep the plain floor, because all of them in one image share one allowance, however many grids they are made through. In a QR code no repair within the limits of the standard leaves less than 30 bits, so there it makes no difference.

Pictures of the smallest sizes, spoilt so that none should read, gave no text in 17,263 of them, and none with the version before. That is too few to tell the two apart, so each block that was put to error correction as it was read was counted, with the chance that random codewords would pass there. That gives how many wrong blocks to expect in a million such pictures, before anything looks at what the block says:

| Size               | Pictures | Before | Now  |
| ------------------ | -------- | ------ | ---- |
| Data Matrix, 10x10 | 4,532    | 3.89   | 2.68 |
| Data Matrix, 12x12 | 3,440    | 2.73   | 0.97 |
| Data Matrix, 8x18  | 2,849    | 1.60   | 0.53 |
| Aztec, compact 1   | 1,587    | 1.29   | 0.63 |
| Micro QR, M1       | 1,606    | 0.01   | 0.01 |
| Micro QR, M2-L     | 1,460    | 0.19   | 0.16 |
| Micro QR, M3-L     | 833      | 0.15   | 0.74 |
| Micro QR, M4-L     | 812      | 0.04   | 0.04 |
| QR, 1-L            | 144      | 0.09   | 0.07 |

It is worse in M3-L, where more than ten times as many different blocks are read from one picture as before, and still under one in a million. rMQR was not counted like this. It read nothing in 12,000 pictures of its own symbols with random modules for data, and none before.

**Curved grids come last.** Most of what will not read is no symbol, and laying dozens of grids takes longer than reading it flat. So Data Matrix, Aztec, Micro QR and rMQR go through everything that was found in one view of the image flat, and only then come back to it. In an earlier version, which did not wait, 182 of 214 photographs of a Data Matrix read within 120 ms, and flat grids alone read 196 of them in the same run.

**Looking for the corners is what takes longer now.** If the patterns do not show clearly through the grid that a symbol read through, shapes are laid as well, to see whether [its corners](qr-coverage.md#corner-points) are better taken from one of those. The text is known by then, and is handed back with the corners. Going through the list for that as for reading made a read of a QR photograph take 38 ms at the median. Now 24 shapes are laid quickly, by a dozen of the places where the patterns do show through the grid that read, and settled for two rounds on 60 pairs. Six more are laid for a strip, and eight with a gentle turn for a symbol of over 100 modules. Only if one of them shows more is the best of them laid with care, and up to 16 beside it. That is all there is to it, whatever is in the image and with no time limit. An Aztec symbol with a reference grid cannot be laid like that, because its far parts do not show until the grid has been let out to them. There each shape is let out from the ring as for reading, 8 to 24 at first.

What it costs is some 5 ms in the read that takes the median time, of a photograph of either QR, Data Matrix or Aztec. One read in ten takes 13 to 15 ms longer for it, and in Aztec 49, nearly all of that for symbols with a reference grid. Whole reads take 22 ms at the median for QR, where they took 21 with the version before and 16 do without this. For Data Matrix it is 30, 22 and 23, and for Aztec 22, 28 and 12. Photographs show little of what it is for, since most are of flat symbols: of the 217 that it was done for the corners moved in three.

**It can be turned off.** `SHAPES` in `shapes.ts` is the one switch. With it off every reader lays flat grids alone, and everything compiles, lints and passes as it is. The tests of what is curved are then skipped: those of guessing in `shapes.spec.ts`, six in `rmqr-decoder.spec.ts`, five in `pdf417-decoder.spec.ts`, three in `data-matrix-decoder.spec.ts`, two each in `aztec-decoder.spec.ts` and `micro-qr-decoder.spec.ts`, one each in `corner-points.spec.ts`, `hard-symbols.spec.ts`, `pdf417-parts.spec.ts`, `time-budget.spec.ts` and `rmqr-time-steps.spec.ts`, and those of what is read through a curved grid in `wrapped-symbols.spec.ts`. The rest of that file runs all five readers without it whether it is on or off.

What it reads, with no limit and with 120 ms, against the version before it and against flat grids alone. None read as a wrong text. rMQR is [apart](rmqr.md#symbols-of-our-own-drawing):

| What                                | Of    | Before, no limit | Flat only | Now   | Before, 120 ms | Flat only | Now   |
| ----------------------------------- | ----- | ---------------- | --------- | ----- | -------------- | --------- | ----- |
| QR photographs                      | 718   | 688              | 646       | 682   | 591            | 579       | 603   |
| Data Matrix, photographs and prints | 214   | 205              | 202       | 206   | 188            | 196       | 194   |
| Aztec                               | 88    | 84               | 84        | 84    | 84             | 84        | 84    |
| Micro QR                            | 17    | 17               | 17        | 17    | 17             | 17        | 17    |
| QR drawings                         | 2,100 | 1,646            | 1,599     | 1,687 | 1,559          | 1,559     | 1,633 |
| Data Matrix drawings                | 2,100 | 1,349            | 1,326     | 1,364 | 1,241          | 1,244     | 1,256 |
| Aztec drawings                      | 2,100 | 1,838            | 1,791     | 1,927 | 1,795          | 1,781     | 1,844 |
| Micro QR drawings                   | 1,700 | 1,559            | 1,551     | 1,562 | 1,553          | 1,551     | 1,557 |

**Do not compare the drawings of the three larger codes with figures from before this.** 200 of the 2,100 are round a cylinder, and the code that drew those made them 1.12 to 1.32 times too long round the curve, which no camera sees of a symbol with square modules. They are drawn again, as long round the cylinder as they are printed flat, and seen by a pinhole camera from two to three and a half times their size away. The old ones favoured what follows a stretched symbol: of the 200 of a Data Matrix like that 109 read where 172 did before, and of the new ones 58 where 45 did. The others are the same pictures as before. Of 100 that curve by 0.3 to 1 radians from the middle to the edge, and 100 by 0.8 to 1.25:

| Read of 100         | Before, no limit | Flat only | Now | Before, 120 ms | Flat only | Now |
| ------------------- | ---------------- | --------- | --- | -------------- | --------- | --- |
| QR, curved          | 84               | 63        | 94  | 73             | 62        | 87  |
| QR, more            | 27               | 4         | 52  | 15             | 4         | 46  |
| Data Matrix, curved | 38               | 27        | 46  | 35             | 27        | 37  |
| Data Matrix, more   | 7                | 0         | 12  | 5              | 0         | 5   |
| Aztec, curved       | 68               | 25        | 93  | 54             | 25        | 68  |
| Aztec, more         | 12               | 0         | 67  | 6              | 0         | 20  |

The drawings had three seconds where it says no limit. The three were run in turn on the same threads, the photographs with a limit on four and the rest on eight or sixteen, and flat grids alone were run apart where there was no limit. The photographs are the ones that all of this was worked out on, so take them for an upper bound. Of the sets that were held out only that of rMQR has been scored since.

Drawn round a cylinder in their right proportions, seen from close by, with the bend at any angle to the symbol, 40 of each and with no limit. The turn is from the middle of the symbol to its edge, in radians:

| Read of 40 at a turn of | 0.3 | 0.5 | 0.65 | 0.8 | 0.95 | 1.1 |
| ----------------------- | --- | --- | ---- | --- | ---- | --- |
| QR, before              | 40  | 40  | 35   | 33  | 23   | 11  |
| QR, now                 | 40  | 40  | 39   | 36  | 30   | 17  |
| Micro QR, before        | 40  | 38  | 33   | 20  | 5    | 0   |
| Micro QR, now           | 39  | 40  | 40   | 36  | 26   | 12  |
| Data Matrix, before     | 38  | 27  | 21   | 8   | 4    | 6   |
| Data Matrix, now        | 39  | 28  | 21   | 12  | 6    | 6   |
| Aztec, before           | 40  | 40  | 40   | 40  | 40   | 38  |
| Aztec, now              | 40  | 40  | 40   | 40  | 40   | 40  |

### What lies over a symbol

A label, a fingertip or a glint takes out one compact part of a symbol. Error correction repairs twice as much of it when told which codewords to do without, so it pays to know where that part is. `patches.ts` does not look for it in the image.

Larger symbols are dealt out to several blocks, with the codewords of one lying between those of the others. When some of them can be repaired and others not, the ones that can show which of their codewords were wrong. Whatever touches those in print is likely to be under the same thing, so it is done without first, and what that repairs shows more. This follows damage of any shape. When it was added, with a scratch across them it repaired 88% of 5-Q grids where guesses alone repaired 83%, and 62% of 7-M for 56%. Then comes guessing:

1. **Lay a square over the symbol**, at one place after another, about a third of its side apart. Strips along each side and along two opposite ones are laid as well, because that is what a curved label turns out of sight.
2. **Let each out** until it has as many codewords under it as a block can spare, then three quarters as many and half as many, for a symbol that is also damaged elsewhere.
3. **Do without the codewords under it, and repair every block that is left.** A guess that misses leaves more damage than can be repaired and comes to nothing. What lies over a symbol lies in one place, so a guess that repairs one block and not the next does not count.
4. **Only guesses that account for the other blocks.** A block that was repaired without a guess shows which of its codewords were wrong. The guess has to have those under it, all but as many as it could have repaired in that block. If it has not, something else is the matter with the symbol, and that it repairs another block says nothing. Such a guess is passed over.

There are at most 64 guesses in symbols with fewer than 16 check codewords to a block, and 256 in others. A repair by a guess has to leave 18 bits, as any other, and 6 or 8 more.

**What all guesses may go wrong is added up.** How likely a guess is to make random codewords add up follows from how many it leaves out and how many errors it may still repair. That is summed over every guess at every block of every reading of an image: grids laid differently, with blur taken out and without, under both of the likeliest formats, mirrored or not. It stays below 2 to the power of -18, which is what a single repair is allowed: half of that is for guesses that leave as little as they may, then each has to leave one codeword more, half of what remains is for those, and so on. Before, there were no more guesses once the sum was used up, and four ruined version 1 symbols beside a damaged version 2 were enough for that. A dozen still are. So all guesses in one image together are no likelier to go wrong than one repair is allowed to be. That is said of the guesses only. The repairs that need none, and those that go by a repaired block, are made on every grid that is laid as well. There can be dozens of those in an image, and each has its own chance on top.

**Guessing comes last.** It takes longer than anything else that is done with a grid, so what did not read is kept, and gone back to when cheaper things have been tried: one reading after the first grid of a symbol, two after the symbol has been given up, and what is left at the end, starting with those whose known modules look best. The same codewords are not guessed at twice in one image, and there are no more guesses after 13,000 codewords, which is eight goes at the largest Aztec code and hundreds at a small QR code.

Micro QR, Data Matrix and Aztec do the same with the same code. PDF417 does not. What lies over one of its codewords mostly keeps it from being read as a codeword at all, so which ones to do without is known, and guesses read 4 more of 576 drawings.

**It can be turned off.** `GUESSING` in `patches.ts` is the one switch. With it off the readers go by error correction alone, and everything compiles, lints and passes as it is. The tests of what is guessed are then skipped: those of guesses and of codewords that nothing was read of in `patches.spec.ts`, the first group of `covered-symbols.spec.ts`, what stops guessing there and which symbol it starts with, and one each in `aztec.spec.ts`, `aztec-decoder.spec.ts`, `misreads.spec.ts`, `pdf417.spec.ts` and `wrapped-symbols.spec.ts`, and two in `data-matrix-decoder.spec.ts`. The one in `data-matrix.spec.ts` of the largest size leaves out its half about guesses. The rest of `covered-symbols.spec.ts` runs all readers without it whether it is on or off.

### Two labels in one grid

Where one label is stuck over part of another of the same size, and lines up with it, a grid has some of its codewords from the one and some from the other. A picture of a screen that is taken while it changes its code has both in strips. Nothing in a QR code or a Data Matrix says that its blocks belong together. So one block can be repaired to what the first label says and the next to what the second does, every block is sound, and the text is on neither. This happened before there were guesses, to labels that differ in a few characters, and guesses had made it more likely.

What was repaired shows it, because damage knows nothing of codewords. Whatever spoils a module is as likely to spoil the one beside it if that belongs to the same codeword as if it belongs to another block. With two labels it is not. A block that went to the one label has wrong what shows of the other, and right beside that the blocks that went to the other have nothing wrong, and neither do those that say the same on both. `agreement.ts` looks at that whenever a symbol of several blocks has been repaired, whichever way it was, and refuses it if the blocks do not agree:

1. **Which modules were wrong** comes from the codewords as they were read and as they were repaired, bit by bit. If all are in one block, there is nothing to compare.
2. **The modules beside each of those are counted**, those of the same codeword apart from those of other blocks, and how many of either were wrong as well. That is done for each direction by itself, because a scratch may run along one of them, and put together as in the test of Mantel and Haenszel.
3. **It has to show twice**: with over 10 bits among the modules round about, and with over 5 bits among those up to three rows above and below. The codewords of a QR code stand in columns two modules wide, and a strip down the symbol can happen to fit some of those. Up and down it makes no difference then. Bands across the symbol can do the same with where codewords start, and those make none round about. After a guess, over 6 bits round about are enough by themselves. The guess has been chosen out of hundreds for making the blocks sound, so that they are sound says less, and what this costs is reads that needed a guess.

Blocks stay repaired from one grid to the next, so a symbol is judged by the reading that had the fewest mistakes in all of its blocks. Under a grid that is laid badly everything is wrong everywhere, and judged by that a symbol that was refused comes to be believed.

This replaces a first check that compared codewords and not modules, and only of pairs of blocks with many mistakes between them. In larger versions many blocks have no mistakes at all in a mixture, and it did not look at those.

**A mixture can still read as a text that is on neither label.** It is rare, and nowhere here more often than before there were guesses. Wrong texts per million mixtures, before and now, for labels that differ in 1 to 3 characters, made up as grids of modules. Strips and tiles are eight modules wide, and "codewords at random" takes each codeword from either label:

| Two labels | A straight cut | A square    | Two squares | A cut with noise over it | Strips down | Strips across  | Tiles          | Codewords at random |
| ---------- | -------------- | ----------- | ----------- | ------------------------ | ----------- | -------------- | -------------- | ------------------- |
| 5-Q        | 1,743 → 0      | 419 → 0     | 686 → 0     | 643 → 8                  | 8,635 → 0   | 4,415 → 155    | 13,601 → 276   | 229,535 → 390       |
| 6-M        | 2,058 → 0      | 632 → 0     | 814 → 0     | 65 → 0                   | 5,080 → 0   | 15,187 → 333   | 21,876 → 6,993 | 221,072 → 788       |
| 7-Q        | 5,029 → 0      | 1,484 → 0   | 1,937 → 0   | 1,231 → 10               | 34,414 → 0  | 191 → 0        | 450 → 0        | 288,442 → 191       |
| 8-M        | 4,315 → 0      | 1,652 → 0   | 2,558 → 0   | 222 → 0                  | 11,117 → 0  | 49,621 → 1,250 |                |                     |
| 8-H        | 12,125 → 0     | 2,770 → 0   | 3,394 → 0   | 3,917 → 0                | 14,646 → 0  | 1,904 → 0      | 31 → 0         | 299,301 → 0         |
| 10-M       | 2,591 → 0      | 608 → 0     | 713 → 0     | 104 → 0                  | 453 → 0     | 0 → 0          |                | 242,332 → 0         |
| 15-H       | 17,010 → 0     | 14,344 → 54 | 22,183 → 0  | 7,696 → 0                | 79,170 → 0  | 11,644 → 0     | 1,428 → 0      | 389,938 → 0         |
| 20-Q       | 9,219 → 0      | 3,791 → 0   | 5,107 → 0   | 2,215 → 0                | 50,301 → 0  | 57,956 → 464   |                | 322,404 → 0         |
| 40-L       | 13,081 → 0     | 5,952 → 0   | 12,551 → 0  | 749 → 0                  | 3,418 → 0   | 0 → 0          | 0 → 0          | 316,867 → 0         |
| 52x52      | 0 → 0          | 0 → 0       |             |                          | 0 → 0       | 0 → 0          |                | 305,680 → 337       |
| 72x72      | 251 → 0        | 45 → 0      |             | 0 → 0                    | 0 → 0       | 0 → 0          | 0 → 0          | 453,317 → 0         |
| 104x104    | 353 → 0        | 0 → 0       |             | 0 → 0                    | 0 → 0       | 0 → 0          | 0 → 0          | 498,997 → 0         |
| 144x144    | 1,291 → 0      | 204 → 0     |             |                          | 0 → 0       | 0 → 0          |                | 560,142 → 0         |

The limits were set on 6-M, 7-Q and 72x72, with a cut, a square, a cut with noise over it, strips of eight and of two modules and codewords at random, and the one after a guess on tiles in 5-Q, 6-M and 7-Q as well. Two squares, three labels, the other strips and the other versions were only measured. The worst that was found is tiles of eight modules in 6-M, 1 in 143 where it was 1 in 46, and with guesses off that is hardly less. Drawn anew, 1.1 million mixtures of six kinds, 271 read wrongly, 258 with guesses off, and 3,574 before. Labels that have nothing in common never read wrongly, before or now, in 725,936 cuts, squares and strips of 3-H to 10-H, 5-Q, 6-M and 88x88.

The same in pictures, four pixels to a module with a little grain, through `createQrDecoder` with 120ms. A picture is a harder test than a grid, since many grids are laid on it and each is another chance. Texts on neither label, before and now:

| Mixture                | Versions                 | Pictures | Before | Now |
| ---------------------- | ------------------------ | -------- | ------ | --- |
| A straight cut         | 15-H, 5-Q, 6-M, 7-Q, 8-H | 10,509   | 130    | 0   |
| Three labels, two cuts | 5-Q, 7-Q                 | 2,217    | 23     | 0   |
| A square               | 15-H, 6-M, 8-H           | 7,819    | 64     | 0   |
| Strips across          | 15-H, 5-Q, 6-M, 7-Q, 8-H | 3,628    | 42     | 0   |
| Strips down            | 5-Q, 7-Q                 | 1,472    | 59     | 0   |
| Strips of 4 modules    | 5-Q, 7-Q                 | 1,248    | 22     | 0   |
| Strips of 32 pixels    | 5-Q, 7-Q                 | 1,085    | 47     | 0   |
| Every other two lines  | 5-Q, 7-Q                 | 4,019    | 180    | 0   |

With [one grid laid over the whole of a symbol](#symbols-that-are-not-flat) none of 40,544 pictures of labels with nothing in common read as a text on neither within 120 ms, at 5-Q, 6-M, 7-Q and 8-H, and none of 827 of labels that differ in 1 to 5 characters with no limit of time, at 5-H, 7-H and 10-Q. The version before it read none wrongly there either. An earlier build was run on more of the second kind, 31,558, and read none wrongly. How modules are turned into text did not change, so grids of modules read as they did.

**What it costs.** Grids of one label, with random modules or a flat patch over a corner, a side, a band or two places, scratches, blobs, a shadow or single errors: of 899,568 that are repaired rightly without this it refuses 3,486, or 0.39 in 100, and none of the grids read wrongly. Even so more read than before there were guesses, of nearly every kind and version, and where fewer do it is by 1 in 90 at the most. The worst is random modules all down one side, 1.3 in 100 at 5-Q, 1.99 at 6-M and 18 of 240 at 40-L. Of what error correction repairs by itself, it refuses 1 in 500 with a line of one module down the symbol, and 1 in 90 at 15-H with one across. Of mixtures it also refuses many that would have read as the one label or the other: of the grids with a straight cut, 89 in 100 read before there were guesses and 68 do now, and of those with a strip of four modules of another label over a 7-Q, which all read before, 83 do.

`decodeMatrix` and the Data Matrix reader do this as well. Micro QR, Aztec and PDF417 have one block, so there is nothing to compare: the whole text is of one label or it does not add up. Aztec has a mixture of its own, in which the ring that says how long the text is comes from the one label and the text from the other; see [its notes](aztec.md#what-a-reading-has-to-show).

### What went before

What this replaced was to do without the codewords whose modules were nearest to the threshold between dark and light, a few more at a time. Which reads more depends on the damage. Going by looks reads more when the damage is of modules that look unsure, however they are spread, and guessing reads more when it is one compact patch that looks as sure as the rest. On grids with a square of random modules, each made to look anything from sure to unsure, and single errors besides, going by looks repaired half as many again: 40,871 of 90,016 at 5-H, where guessing as it is now repairs 25,268 and error correction alone 20,469, and 29,730 of 97,360 at 5-Q for 18,958 and 15,740. The photographs that were lost with it are of that kind, damage that is scattered and of low contrast: `damaged` 028, 040, 041 and 042 and `glare` 023.

Drawings of whole symbols, damaged in twenty-one ways for QR, Data Matrix and Aztec and seventeen for Micro QR, with three seconds each. None read as a wrong text:

| Drawings    | Of    | Error correction alone | Going by looks | Guessing |
| ----------- | ----- | ---------------------- | -------------- | -------- |
| QR          | 2,100 | 1,575                  | 1,718          | 1,699    |
| Data Matrix | 2,100 | 1,343                  | 1,405          | 1,476    |
| Aztec       | 2,100 | 1,854                  | 1,895          | 1,914    |
| Micro QR    | 1,700 | 1,534                  | 1,552          | 1,559    |

The column for error correction alone is from an earlier run on the same drawings, and all of them are from before [one grid was laid over a whole symbol](#symbols-that-are-not-flat). In QR the losses are under shadows, fingertips and cuts, and the gains are under patches that cover much. In Data Matrix the gains are under patches, 49 read for 31 where they cover most, and a shadow or a blur makes no difference. When each block of a QR code could have a guess of its own, 1,719 read: the 16 are what it costs that one place has to explain the whole symbol, and that every guess made in a picture counts against the next.

**Tests that expect something else since.** Tests of what was removed went with it: six of how much a repair could overturn of what the image showed, and three of how sure a PDF417 codeword was. In the rest the behaviour moved:

- **Up to 9 more looks at the clock in the QR decoder once time is up, for 6, and 8 in Micro QR.** Two or three callers more have to notice, since readings that failed are gone back to in the end. Each look is a comparison and returns at once.
- **PDF417 codewords are repaired once and not up to five times.** The test of how long that goes on between two looks at the clock allowed a tenth of the whole for it, and now a quarter, as for a single repair in the test above it. The longest step is the one it was, and the whole has become shorter.
- **A 1-L with three wrong codewords can read**, if a guess lies over them, since leaving out up to four is within what the standard allows. Repairing three on errors alone is still refused. The test has the three far apart now.
- **When an Aztec symbol stops** is tested at each of the many repairs it can come to, where there used to be two.

## Open questions

1. ~~Where does the photo corpus come from?~~ **Resolved.** The BoofCV QR
   benchmark (`qrcodes_v4.zip`, assembled by Peter Abeles) — 718 photographs
   across the same 16 categories the published comparisons use, with
   hand-selected corner coordinates as ground truth, plus 54 decoding cases.

   Fetched on demand by `yarn corpus` into a gitignored `.corpus/`, never
   vendored. The archive is published as "freely available" with no stated
   licence: `BoofCV-Data` is CC BY 4.0, but that is a different repository
   covering 2011-2015 material, and this archive's own readme points at a
   third-party site for some images. Fetching redistributes nothing and keeps
   the published package free of third-party images — and 251 MB has no place
   in a package arguing for a small footprint. Tests skip when it is absent.

2. ~~Worker or no worker?~~ **Resolved.** Both: the decoder is synchronous and pure, and `serveDecoder` puts it in a worker.
