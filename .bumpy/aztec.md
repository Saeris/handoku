---
"@saeris/handoku": minor
---

Read Aztec symbols, from the new entry point `@saeris/handoku/aztec`. `createAztecDecoder(options)` takes a grey image and returns the text, the four corners and everything else the symbol says, like the other decoders do, and it runs in the worker scanner too. It reads compact and full-range symbols of every size, turned any way, mirrored, at a slant, dark on light or light on dark. `kinds` and `polarity` say what to look for, with runes off unless asked for, and `timeBudgetMs` is 120 by default. `decodeAztec` is exported for modules you have sampled yourself, and wants runes asked for as well. The decoder returns one symbol per image, misses more than half of the symbols on creased paper or tight curves, and can take hours on hostile images if you turn the budget off.

**Breaking changes**

- `BarcodeFormat` gains `aztec`, and the `segments` and `structuredAppend` of a `DecodedSymbol` can now be an Aztec symbol's, whose modes are not QR's or Data Matrix's and whose `id` is text. This is a change of types only, and shows where any kind of symbol can arrive: `DecodedSymbol` itself, `SymbolDecoder`, the scanner from `createWorkerScanner`, and `DecodeResponse`. Code that reads with `createQrDecoder`, `createProgressiveScanner` or `createDataMatrixDecoder` alone compiles as it did. _To migrate:_ add a case for `aztec` where you list every format, and tell the payloads apart by `format` with a type guard: `const isAztec = (symbol: DecodedSymbol): symbol is AztecSymbol => symbol.format === "aztec"`.
