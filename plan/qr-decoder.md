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

The first decoder thresholded the image, looked for a symbol in the black and white result, and retried with other filters when that failed. It reached 77.7% of the corpus. The present one reads 96.1%, in about a ninth of the time, by not trusting the threshold with anything but a guess at where the finders are. Results by category, what was tried and what is left are in [qr-coverage.md](qr-coverage.md).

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

Larger symbols are dealt out to several blocks, with the codewords of one lying between those of the others. When some of them can be repaired and others not, the ones that can show which of their codewords were wrong. Whatever touches those in print is likely to be under the same thing, so it is done without first, and what that repairs shows more. This follows damage of any shape. With a scratch across them it repairs 88% of 5-Q grids where guesses alone repair 83%, and 62% of 7-M for 56%. Under a square patch it adds less than one in a hundred, and among the photographs one. Then comes guessing:

1. **Lay a square over the symbol**, at one place after another, about a third of its side apart. Strips along each side and along two opposite ones are laid as well, because that is what a curved label turns out of sight.
2. **Let each out** until it has as many codewords under it as a block can spare, then three quarters as many and half as many, for a symbol that is also damaged elsewhere.
3. **Do without the codewords under it, and repair.** A guess that misses leaves more damage than can be repaired and comes to nothing. One that has nearly all of the damage under it gives a block that adds up.
4. **Try on the other blocks what helped with one**, since the same thing lies over all of them.

A repair by a guess has to leave 18 bits, as any other, and one more for every doubling of the number of guesses, which is 64 at most in symbols with fewer than 16 check codewords to a block and 256 in others. One that goes by a repaired block has to leave as much as the most guesses would. All of them together are then as unlikely to go wrong as one repair is.

Micro QR, Data Matrix and Aztec do the same with the same code. PDF417 does not. What lies over one of its codewords mostly keeps it from being read as a codeword at all, so which ones to do without is known, and guesses read 4 more of 576 drawings.

**It can be taken out.** The readers know two functions of that file. With `repairCovered` returning `false` and `unreadOf` returning nothing they go by error correction alone, and `covered-symbols.spec.ts` runs all of them that way as well.

**What went before** was to do without the codewords whose modules were nearest to the threshold between dark and light, a few more at a time. On drawings of symbols, plain and damaged in the ways that a label, a finger, a fold, a glint, a shadow, blur and grain damage them, and with no wrong text from any of the three:

| Symbols                             | Drawings | Error correction alone | Before | Now   |
| ----------------------------------- | -------- | ---------------------- | ------ | ----- |
| QR                                  | 2,100    | 1,575                  | 1,720  | 1,720 |
| Data Matrix                         | 2,100    | 1,343                  | 1,409  | 1,482 |
| Aztec                               | 2,100    | 1,854                  | 1,895  | 1,914 |
| Micro QR                            | 1,700    | 1,534                  | 1,552  | 1,559 |
| PDF417                              | 1,100    | 979                    | 997    | 991   |
| PDF417, with a large part of it hit | 300      | 114                    | 175    | 168   |

Those are without a limit on time, but for the seven kinds of QR drawing that are damaged the most, which had three seconds. In QR it is even: more under a patch or a glint, and fewer with a logo in the middle, 90 of 100 for 93, an edge cut off, 84 for 88, or a shadow, 97 for 99. Of the photographs it reads five fewer, four of them damaged and one with a glint. The sets that are held out have not been read with it.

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
