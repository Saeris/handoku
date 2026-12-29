---
"@saeris/handoku": minor
---

Read rMQR symbols, the long narrow relatives of Micro QR, from the new entry point `@saeris/handoku/rmqr`. `createRmqrDecoder(options)` takes a grey image and returns the text, the four corners and everything else the symbol says, like the other decoders do, and it runs in the worker scanner too. It reads all 32 sizes at both levels of error correction, in every mode and with ECI and FNC1 (GS1), turned any way, mirrored, at a slant, wrapped along or around a cable, dark on light or light on dark. `polarity` says what to look for, and `timeBudgetMs` is 120 by default. `decodeRmqr` is exported for modules you have sampled yourself. The decoder returns one symbol per image, needs the larger finder to be whole, can take parts of two overlapping labels of the same size for one text, misses about a quarter of symbols on tight curves and most that are heavily blurred, and has been measured on few photographs, because few are published.

**Breaking changes**

- `BarcodeFormat` gains `rm_qr_code`. This is a change of types only, and shows where any kind of symbol can arrive: `DecodedSymbol` itself, `SymbolDecoder`, the scanner from `createWorkerScanner`, and `DecodeResponse`. Code that reads with the decoder of one other kind compiles as it did. _To migrate:_ add a case for `rm_qr_code` where you list every format, and tell the payloads apart by `format` with a type guard: `const isRmqr = (symbol: DecodedSymbol): symbol is RmqrSymbol => symbol.format === "rm_qr_code"`.
