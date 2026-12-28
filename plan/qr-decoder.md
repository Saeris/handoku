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

The first decoder thresholded the image, looked for a symbol in the black and white result, and retried with other filters when that failed. It reached 77.7% of the corpus. The present one reads 96.8%, in about a ninth of the time, by not trusting the threshold with anything but a guess at where the finders are. Results by category, what was tried and what is left are in [qr-coverage.md](qr-coverage.md).

1. **Finders** (`finders.ts`). The image is thresholded at half size, full size, a quarter and an eighth. Rows that cross something shaped 1:3:1 are gathered and scored by the rings around them in 16 directions, the places that many rows cross first. The rest, which on a textured background is thousands, wait until those have been tried. The outer ring is not required to be 1 module wide, since without a quiet zone it merges with what is next to it.
2. **Trios** (`trios.ts`). Three finders are ranked by how well they could be one symbol. Distances are counted in modules along the line between two finders, which survives perspective, and the timing pattern between them has the last word. When only two are good, the third is searched for where a symbol would have it.
3. **Pose** (`pose.ts`). Each finder is fitted on the grey image by correlation, for its position and both its axes to a fraction of a pixel. The timing and format patterns are then read from the poses alone. This is the gate: 9 in 10 of the trios in photographs without a symbol fail here, before anything expensive.
4. **Mesh** (`mesh.ts`). A node every 4 or 5 modules is placed from the finders outwards, each starting from where its neighbours predict and moving to where the modules around it are crispest. A flat plane from the finders and the alignment pattern is the starting point, so perspective costs nothing and a bend is a small correction to it.
5. **Modules** (`soft-modules.ts`). Every module is the average of nine samples, compared with a threshold from the modules around it, and keeps how sure it is. Then what neighbouring modules spill into each other is estimated and taken out, which is what reads a blurred symbol.
6. **Blocks** (`soft-decode.ts`, `reed-solomon.ts`). The least certain codewords are given up as erasures, a few more at a time, until a repair is credible. The modules read so far are used to realign the mesh, and the block solved once stays solved.

Only when that fails for every candidate are the exhaustive steps taken: a denser mesh, a fourth corner somewhere else, an enlarged image, and a threshold that ignores how low the contrast is.

### Decisions worth knowing

- **A misread is worse than no read.** Trying many erasure patterns makes chance repairs likely, so each one has to leave enough error correction unspent to vouch for itself. The numbers are in [qr-coverage.md](qr-coverage.md#misreads).
- **Corner points are the symbol's outline**, extended from the mesh, checked against what the payload says is printed there (`outline.ts`), and scaled back to the image the caller passed, clockwise from the symbol's own top-left. A mirrored symbol keeps the same rule in the image.
- **Nothing outlives a call.** Every derived image is cached for one frame, so a decoder can be kept and a frame buffer reused.
- **The budget is honoured to within one step.** The clock is passed down as `expired` to everything that loops for long.
- **No GPU and no WebAssembly.** An earlier WebGPU scorer for one search was removed as unused.
- **No `using`.** It is syntax that not every target browser parses, with no fallback at run time, and every buffer here is a plain typed array with nothing to dispose of.
- **LiDAR is not available** to a web page: `getUserMedia` gives colour frames only.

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
