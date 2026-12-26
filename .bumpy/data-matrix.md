---
"@saeris/handoku": minor
---

Read Data Matrix symbols, from the new entry point `@saeris/handoku/datamatrix`. `createDataMatrixDecoder(options)` takes a grey image and returns the text, the four corners and everything else the symbol says, like the QR decoder does, and it runs in the worker scanner too. It reads every ECC 200 size and the DMRE rectangles, turned any way, mirrored, at a slant, round a bottle, dark on light or light on dark. `sizes` and `polarity` narrow what it looks for, and `timeBudgetMs` is 120 by default. `decodeDataMatrix` is exported for modules you have sampled yourself. It returns one symbol per image, wants modules of about two pixels or more, and is slow on images without a symbol if you turn the budget off. `BarcodeFormat` gains `data_matrix`, and the `segments` and `structuredAppend` of a `DecodedSymbol` can now be a Data Matrix's.
