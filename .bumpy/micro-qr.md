---
"@saeris/handoku": minor
---

Read Micro QR symbols, from the new entry point `@saeris/handoku/microqr`. `createMicroQrDecoder(options)` takes a grey image and returns the text, the four corners and everything else the symbol says, like the other decoders do, and it runs in the worker scanner too. It reads versions M1 to M4 at every level of error correction, turned any way, mirrored, at a slant, dark on light or light on dark. `versions` and `polarity` say what to look for, with M1 off unless asked for because so little in it can be checked, and `timeBudgetMs` is 120 by default. `decodeMicroQr` is exported for modules you have sampled yourself, and wants M1 asked for as well. The decoder returns one symbol per image and depends on the format field, a strip of 15 modules beside the finder: with 7 of those in a row covered by something light about half of all symbols read, and with 10 a fifth. rMQR is not read.

**Breaking changes**

- `BarcodeFormat` gains `micro_qr_code`. This is a change of types only, and shows where any kind of symbol can arrive: `DecodedSymbol` itself, `SymbolDecoder`, the scanner from `createWorkerScanner`, and `DecodeResponse`. Code that reads with `createQrDecoder`, `createProgressiveScanner`, `createDataMatrixDecoder` or `createAztecDecoder` alone compiles as it did. _To migrate:_ add a case for `micro_qr_code` where you list every format, and tell the payloads apart by `format` with a type guard: `const isMicroQr = (symbol: DecodedSymbol): symbol is MicroQrSymbol => symbol.format === "micro_qr_code"`.
