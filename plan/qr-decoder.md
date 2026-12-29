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

**Out:** rMQR and Model 1. Micro QR and linear barcodes have entry points of their own.

## From pixels to modules

The first decoder thresholded the image, looked for a symbol in the black and white result, and retried with other filters when that failed. It reached 77.7% of the corpus. The present one reads 95.8%, in about a ninth of the time, by not trusting the threshold with anything but a guess at where the finders are. Results by category, what was tried and what is left are in [qr-coverage.md](qr-coverage.md).

1. **Finders** (`finders.ts`). The image is thresholded at half size, full size, a quarter and an eighth. Rows that cross something shaped 1:3:1 are gathered and scored by the rings around them in 16 directions, the places that many rows cross first. The rest, which on a textured background is thousands, wait until those have been tried. The outer ring is not required to be 1 module wide, since without a quiet zone it merges with what is next to it.
2. **Trios** (`trios.ts`). Three finders are ranked by how well they could be one symbol. Distances are counted in modules along the line between two finders, which survives perspective, and the timing pattern between them has the last word. When only two are good, the third is searched for where a symbol would have it.
3. **Pose** (`pose.ts`). Each finder is fitted on the grey image by correlation, for its position and both its axes to a fraction of a pixel. The timing and format patterns are then read from the poses alone. This is the gate: 9 in 10 of the trios in photographs without a symbol fail here, before anything expensive.
4. **Mesh** (`mesh.ts`). A node every 4 or 5 modules is placed from the finders outwards, each starting from where its neighbours predict and moving to where the modules around it are crispest. A flat plane from the finders and the alignment pattern is the starting point, so perspective costs nothing and a bend is a small correction to it.
5. **Modules** (`soft-modules.ts`). Every module is the average of nine samples, compared with a threshold from the modules around it, and keeps how sure it is. Then what neighbouring modules spill into each other is estimated and taken out, which is what reads a blurred symbol.
6. **Blocks** (`soft-decode.ts`, `reed-solomon.ts`). Each block is repaired as it was read. If that fails, the symbol is taken to have something lying over it, and where that is gets guessed; see [below](#what-lies-over-a-symbol). The modules read so far are used to realign the mesh, and the block solved once stays solved.

Only when that fails for every candidate are the exhaustive steps taken: a denser mesh, a fourth corner somewhere else, an enlarged image, and a threshold that ignores how low the contrast is.

### Decisions worth knowing

- **A misread is worse than no read.** Trying many guesses at what lies over a symbol makes chance repairs likely, so each one has to leave enough error correction unspent to vouch for itself, and more of it the more guesses there are. The numbers are in [qr-coverage.md](qr-coverage.md#misreads).
- **Corner points are the symbol's outline**, extended from the mesh, checked against what the payload says is printed there (`outline.ts`), and scaled back to the image the caller passed, clockwise from the symbol's own top-left. A mirrored symbol keeps the same rule in the image.
- **Nothing outlives a call.** Every derived image is cached for one frame, so a decoder can be kept and a frame buffer reused.
- **The budget is honoured to within one step.** The clock is passed down as `expired` to everything that loops for long.
- **No GPU and no WebAssembly.** An earlier WebGPU scorer for one search was removed as unused.
- **No `using`.** It is syntax that not every target browser parses, with no fallback at run time, and every buffer here is a plain typed array with nothing to dispose of.
- **LiDAR is not available** to a web page: `getUserMedia` gives colour frames only.

### What lies over a symbol

A label, a fingertip or a glint takes out one compact part of a symbol. Error correction repairs twice as much of it when told which codewords to do without, so it pays to know where that part is. `patches.ts` does not look for it in the image.

Larger symbols are dealt out to several blocks, with the codewords of one lying between those of the others. When some of them can be repaired and others not, the ones that can show which of their codewords were wrong. Whatever touches those in print is likely to be under the same thing, so it is done without first, and what that repairs shows more. This follows damage of any shape. When it was added, with a scratch across them it repaired 88% of 5-Q grids where guesses alone repaired 83%, and 62% of 7-M for 56%. Then comes guessing:

1. **Lay a square over the symbol**, at one place after another, about a third of its side apart. Strips along each side and along two opposite ones are laid as well, because that is what a curved label turns out of sight.
2. **Let each out** until it has as many codewords under it as a block can spare, then three quarters as many and half as many, for a symbol that is also damaged elsewhere.
3. **Do without the codewords under it, and repair every block that is left.** A guess that misses leaves more damage than can be repaired and comes to nothing. What lies over a symbol lies in one place, so a guess that repairs one block and not the next does not count.

There are at most 64 guesses in symbols with fewer than 16 check codewords to a block, and 256 in others. A repair by a guess has to leave 18 bits, as any other, and 6 or 8 more.

**What all guesses may go wrong is added up.** How likely a guess is to make random codewords add up follows from how many it leaves out and how many errors it may still repair. That is summed over every guess at every block of every reading of an image: grids laid differently, with blur taken out and without, under both of the likeliest formats, mirrored or not. Once the sum would pass 2 to the power of -18, which is what a single repair is allowed, there are no more guesses in that image. So all guesses in one image together are no likelier to go wrong than one repair is allowed to be. That is said of the guesses only. The repairs that need none, and those that go by a repaired block, are made on every grid that is laid as well. There can be dozens of those in an image, and each has its own chance on top.

**Guessing comes last.** It takes longer than anything else that is done with a grid, so what did not read is kept, and gone back to when cheaper things have been tried: one reading after the first grid of a symbol, two after the symbol has been given up, and what is left at the end, starting with those whose known modules look best. The same codewords are not guessed at twice in one image, and there are no more guesses after 13,000 codewords, which is eight goes at the largest Aztec code and hundreds at a small QR code.

Micro QR, Data Matrix and Aztec do the same with the same code. PDF417 does not. What lies over one of its codewords mostly keeps it from being read as a codeword at all, so which ones to do without is known, and guesses read 4 more of 576 drawings.

**It can be turned off.** `GUESSING` in `patches.ts` is the one switch. With it off the readers go by error correction alone, and everything compiles, lints and passes as it is. The tests of what is guessed are then skipped: those of guesses and of codewords that nothing was read of in `patches.spec.ts`, the first group of `covered-symbols.spec.ts` and what stops guessing there, and one each in `aztec.spec.ts`, `aztec-decoder.spec.ts`, `misreads.spec.ts` and `pdf417.spec.ts`, and two in `data-matrix-decoder.spec.ts`. The one in `data-matrix.spec.ts` of the largest size leaves out its half about guesses. The rest of `covered-symbols.spec.ts` runs all readers without it whether it is on or off.

### Two labels in one grid

Where one label is stuck over part of another of the same size, and lines up with it, a grid has some of its codewords from the one and some from the other. Nothing in a QR code or a Data Matrix says that its blocks belong together. So one block can be repaired to what the first label says and the next to what the second does, every block is sound, and the text is on neither. This happened before there were guesses, to labels that differ in a few characters, and guesses had made it more likely.

What was repaired shows it. The blocks lie between each other in print, so whatever damages a symbol makes mistakes in the same places in all of them. With two labels, the blocks that went to the first have their mistakes where the second one shows, and the others have theirs where the first one does. `agreement.ts` looks at that whenever a symbol of several blocks has been repaired, whichever way it was, and refuses it if they do not agree:

1. **Two blocks are looked at if they had many mistakes between them**: at least 0.85 times one more than the number of check codewords. Two versions of a block differ in more codewords than it has check codewords, and what the one block has wrong and what the other has wrong make up about that much. A symbol with fewer mistakes is never refused, wherever they are.
2. **For each mistake, how much is wrong round about**: the four nearest codewords of the same block, and one more that counts as wrong as often as the whole block is.
3. **And the two nearest codewords of the other block.** If the same thing damaged both, they are wrong as often as that. If the other went to a different label they are sound, but for one in five. The bits of evidence for the second over the first are added up over the mistakes of both blocks.
4. **A symbol is refused at over 6 bits**, which is 64 to one, and one more for every doubling of the number of pairs that are looked at.

Blocks stay repaired from one grid to the next, so each is judged by the grid under which it had the fewest mistakes. Judged by the last one, a symbol that was refused came to be believed as soon as a grid was laid so badly that everything was wrong everywhere, and that happened to 1 in 260 pictures of two labels that differ in a few characters.

Wrong texts per million mixtures, made up as grids of modules and cut straight, at a slant or as a square. "First version" is with guesses that were made for each block by itself and nothing compared:

| Mixture of two labels                                 | Mixtures | Before guesses | First version | Now | Now, with guesses off |
| ----------------------------------------------------- | -------- | -------------- | ------------- | --- | --------------------- |
| QR, 1 to 3 characters differ, 5-H                     | 260,240  | 5,287          | 4,623         | 0   | 0                     |
| 7-H                                                   | 201,024  | 8,969          | 4,860         | 0   | 0                     |
| 10-H                                                  | 125,392  | 9,251          | 10,104        | 0   | 0                     |
| 5-Q                                                   | 311,040  | 3,215          | 11,111        | 23  | 0                     |
| 7-Q                                                   | 209,232  | 7,671          | 17,521        | 382 | 143                   |
| 6-M                                                   | 238,144  | 2,196          | 20,248        | 25  | 0                     |
| 8-M                                                   | 168,512  | 5,287          | 15,572        | 24  | 24                    |
| 10-M                                                  | 121,008  | 2,388          | 4,603         | 0   | 0                     |
| QR, nothing in common, 3-H                            | 144,448  | 0              | 7,532         | 0   | 0                     |
| 5-H                                                   | 106,048  | 0              | 18,454        | 0   | 0                     |
| 7-H                                                   | 69,424   | 0              | 18,207        | 0   | 0                     |
| 10-H                                                  | 38,128   | 0              | 17,205        | 0   | 0                     |
| 5-Q                                                   | 112,416  | 0              | 0             | 0   | 0                     |
| the same, a square of it, 5-H to 10-H                 | 371,296  | 0              | 2,085         | 0   | 0                     |
| Data Matrix, 1 to 3 characters differ, 52x52 to 88x88 | 190,288  | 152            | 615           | 0   | 0                     |

Most of what is left is in 7-Q, which has six blocks.

The same in pictures, four pixels to a module with a little grain, through `createQrDecoder` with 120ms. A picture is a harder test than a grid, since many grids are laid on it and each is another chance. Texts on neither label:

| Two labels                                         | Pictures | Before guesses | First version | Now |
| -------------------------------------------------- | -------- | -------------- | ------------- | --- |
| Nothing in common, 5-H, 7-H and 10-H, same mask    | 11,784   | 0              | 188           | 0   |
| Nothing in common, 5-H and 7-H, the encoder's mask | 10,349   | 0              | 19            | 0   |
| 1 to 5 characters differ, 5-H, same mask           | 8,566    | 86             | 119           | 0   |
| 5-Q                                                | 10,122   | 47             | 259           | 2   |
| 6-M                                                | 7,850    | 27             | 237           | 2   |
| 1 to 5 characters differ, 5-H, the encoder's mask  | 4,545    | 15             | 23            | 0   |
| 5-Q                                                | 3,830    | 7              | 40            | 1   |
| 6-M                                                | 3,165    | 2              | 34            | 0   |

**What it costs.** Grids with a square of random modules over them and single errors elsewhere, as many as can just be repaired or not: of those that are repaired rightly it refuses 0.35 in 100 at 3-H, 0.56 at 5-H, 0.17 at 5-Q, 0.28 at 7-Q, 0.76 at 10-H, 0.06 at 6-M, and none of 1,453 Data Matrix. All have nearly as many mistakes as can be repaired, and in different places by chance. With guesses off it refuses 0.02 to 0.44 in 100 of QR.

`decodeMatrix` and the Data Matrix reader do this as well. Micro QR, Aztec and PDF417 have one block, so there is nothing to compare: the whole text is of one label or it does not add up. Aztec has a mixture of its own, in which the ring that says how long the text is comes from the one label and the text from the other; see [its notes](aztec.md#what-a-reading-has-to-show).

### What went before

What this replaced was to do without the codewords whose modules were nearest to the threshold between dark and light, a few more at a time. Which reads more depends on the damage. Going by looks reads more when the damage is of modules that look unsure, however they are spread, and guessing reads more when it is one compact patch that looks as sure as the rest. On grids with a square of random modules, each made to look anything from sure to unsure, and single errors besides, going by looks repaired half as many again: 40,871 of 90,016 at 5-H, where guessing as it is now repairs 25,268 and error correction alone 20,469, and 29,730 of 97,360 at 5-Q for 18,958 and 15,740. The photographs that were lost with it are of that kind, damage that is scattered and of low contrast: `damaged` 028, 040, 041 and 042 and `glare` 023.

Drawings of whole symbols, damaged in twenty-one ways for QR, Data Matrix and Aztec and seventeen for Micro QR, with three seconds each. None read as a wrong text:

| Drawings    | Of    | Error correction alone | Going by looks | Guessing |
| ----------- | ----- | ---------------------- | -------------- | -------- |
| QR          | 2,100 | 1,575                  | 1,718          | 1,703    |
| Data Matrix | 2,100 | 1,343                  | 1,405          | 1,476    |
| Aztec       | 2,100 | 1,854                  | 1,895          | 1,914    |
| Micro QR    | 1,700 | 1,534                  | 1,552          | 1,559    |

The column for error correction alone is from an earlier run on the same drawings. In QR the losses are under shadows, fingertips and cuts, and the gains are under patches that cover much. In Data Matrix the gains are under patches, 49 read for 31 where they cover most, and a shadow or a blur makes no difference. When each block of a QR code could have a guess of its own, 1,719 read: the 16 are what it costs that one place has to explain the whole symbol, and that every guess made in a picture counts against the next.

**Tests that expect something else since.** Tests of what was removed went with it: six of how much a repair could overturn of what the image showed, and three of how sure a PDF417 codeword was. In the rest the behaviour moved:

- **Up to 9 more looks at the clock in the QR decoder once time is up, for 6, and 8 in Micro QR.** Two or three callers more have to notice, since readings that failed are gone back to in the end. Each look is a comparison and returns at once, so no time goes by in them that could be measured.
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
