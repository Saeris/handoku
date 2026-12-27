---
"@saeris/handoku": minor
---

Read Data Matrix symbols, from the new entry point `@saeris/handoku/datamatrix`. `createDataMatrixDecoder(options)` takes a grey image and returns the text, the four corners and everything else the symbol says, like the QR decoder does, and it runs in the worker scanner too. It reads every ECC 200 size and the DMRE rectangles, turned any way, mirrored, at a slant, round a bottle, dark on light or light on dark. `sizes` and `polarity` narrow what it looks for, and `timeBudgetMs` is 120 by default. `decodeDataMatrix` is exported for modules you have sampled yourself. It returns one symbol per image, wants modules of about two pixels or more, and is slow on images without a symbol if you turn the budget off.

**Breaking changes**

- `BarcodeFormat` gains `data_matrix`, and the `segments` and `structuredAppend` of a `DecodedSymbol` can now be a Data Matrix's, whose modes and `fileId` are not QR's. This is a change of types only, and shows where any kind of symbol can arrive: `DecodedSymbol` itself, `SymbolDecoder`, the scanner from `createWorkerScanner`, and `DecodeResponse`. `createQrDecoder` and `createProgressiveScanner` return the new `QrSymbol`, whose payload is QR's as before, so code that reads only QR with those compiles as it did. _To migrate:_ add a case for `data_matrix` where you list every format, and tell the payloads apart by `format` with a type guard: `const isQr = (symbol: DecodedSymbol): symbol is QrSymbol => symbol.format === "qr_code"`, or the same with `DataMatrixSymbol` and `"data_matrix"`. If your worker reads only QR, that guard is all you need.
