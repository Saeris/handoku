# Changelog

The reader's earlier history was released as part of `@saeris/hanko`, from 0.2.0 to 0.3.1; see [hanko's changelog](https://github.com/Saeris/hanko/blob/main/CHANGELOG.md).


## 0.2.0
<sub>2026-12-24</sub>

- [#3](https://github.com/Saeris/handoku/pull/3) Thanks [@Saeris](https://github.com/Saeris)! - QR symbols in every data mode are now read: Kanji, ECI, FNC1 (GS1 and AIM), Structured Append and Hanzi, where the reader used to return null. ECI matters most in practice, since many generators declare UTF-8 that way and their ordinary URL symbols were not being read. There are no new dependencies and no charset tables; text is decoded by the platform's TextDecoder. decodeMatrix now also returns the payload bytes, the segments with their modes and character sets, the fnc1 and structuredAppend headers, and textComplete, which is false when this runtime cannot decode a declared character set. One change to check: byte data that declares no character set and is not valid UTF-8 is now read as Shift JIS when it is clearly Japanese, and otherwise as true ISO-8859-1, so bytes 0x80-0x9F come out as control characters rather than windows-1252 punctuation.
- [#4](https://github.com/Saeris/handoku/pull/4) Thanks [@Saeris](https://github.com/Saeris)! - Hardened for production use: bad input fails at once, every worker scan settles, and an empty viewfinder stays cheap.
  **Breaking changes**
  - `createQrDecoder().decode`, `createLinearDecoder().decode`, both scanners and `toGray` now throw when the dimensions are not positive integers or the data is not exactly one byte per pixel (four for `toGray`), where they used to return `null`, throw from deep inside, or run for minutes. An invalid `timeBudgetMs` throws too. _To migrate:_ fix the caller; if you pass a larger pooled buffer, pass `buffer.subarray(0, width * height)`.
  - `createWorkerScanner(worker, options)` no longer takes `initialBudgetMs`, `maxBudgetMs`, `growth` or decoder options: they were never sent to the worker. _To migrate:_ delete them, and set `timeBudgetMs` in `serveDecoder`. The only option is now `timeoutMs`, and the old ones throw. `0` and `Infinity` both mean no limit.
  - A worker scan now rejects when the worker fails or does not answer within a minute, where it used to stay pending for ever. _To migrate:_ catch it, and create a new worker and scanner if later calls reject too.
  - `createGpuScorer`, `hasWebGpu`, `GpuScorer` and `withClearance` are removed. Nothing in the decoder used them and no public function produced their inputs, so there is nothing to replace.
  **Fixed**
  - A long-lived decoder kept every frame it had located a symbol in, and could answer a reused frame object from the previous frame's position.
  - The progressive scanner raised its budget after any failed frame, so a camera pointed at a wall ran at the 400ms ceiling.
  - `serveDecoder` ignored frames on a scope that only has `on`, and never replied if decoding threw.
  - The published declarations no longer point at source files that are not in the package.
  - Closing a worker scanner, or its worker failing, could crash a Node process with an uncaught `error` event.
  - `timeoutMs: Infinity`, or anything over 24 days, stopped the worker after 1ms.
  - `close()` left the scan in flight pending, and `reset()` on the worker scanner now discards that scan's result.
  **Added**
  - `serveDecoder` accepts any `SymbolDecoder`, so one worker can read QR and barcodes.
  - The `BarcodeFormat` and `WorkerScannerOptions` types are exported.
- [#5](https://github.com/Saeris/handoku/pull/5) Thanks [@Saeris](https://github.com/Saeris)! - `@saeris/handoku/linear` reads parcels, cartons and asset tags as well as products, and gives fewer wrong answers.
  **Added**
  - `formats` accepts `code_128` (GS1-128 included), `itf`, `code_39`, `codabar`, `code_93` and `databar`. All are opt-in; the default is still `ean_13`, `upc_a` and `ean_8`. Options for `itf`, `code39` and `codabar` choose lengths, check characters, full ASCII and start and stop letters.
  - `symbologyIdentifier` on a decoded symbol. `]C1` means the Code 128 is a GS1-128, whose elements are separated by `\u001d`.
  - `composeLinearDecoder({ symbologies: [eanUpc(), code128()] })` builds a decoder from only the symbologies you import. Use it if bundle size matters: `createLinearDecoder` now brings all of them and went from 2.7 kB to 10.6 kB gzipped.
  **Changed**
  - `createLinearDecoder` throws a `RangeError` for an empty `formats` or a format it does not read, such as `qr_code`, where it used to return a decoder that never found anything. _To migrate:_ remove the name.
  - A barcode needs a little clear space at both ends, inside the picture. One that touches artwork or the edge of the frame is no longer read, because it may be a piece of a longer one: the middle of a UPC-A held too close came back as an EAN-8, once in about 900 such frames. _To migrate:_ if you crop frames before decoding, leave a margin beside the bars.
  - A product code drawn at less than one and a half pixels per module is no longer read, because a 1 cannot be told from a 7 there. _To migrate:_ if you scale frames down before decoding, scale them less.
  - `agreement` is 2 by default instead of 4, because each row now has to be sure of its digits. The new formats multiply it by two or four. Rows that share pixels no longer count as two.
  **Fixed**
  - `cornerPoints` outline the bars in the image you passed in, clockwise from its top left. They used to span the whole height of the image, and were wrong for a barcode lying on its side or upside down.
  - `timeBudgetMs` is kept to within 10 ms on a desktop. On a 12 megapixel frame it used to overrun by 70 ms or more.
  - A shipping label or a carton code is no longer read as a product code, which happened about once in 7,000.
  - Small product codes no longer come back with the wrong digits. A 1 passed for a 7 and an 8 for a 2, two at a time, with the check digit right.
  - `describeGtin` reads the prefix of a fourteen-digit GTIN after its packaging digit, and says nothing about a number of any other length than a GTIN's.
  - The one known misread is gone, and frames are read about three times faster when they hold no barcode.
- [#6](https://github.com/Saeris/handoku/pull/6) Thanks [@Saeris](https://github.com/Saeris)! - The QR reader has been rewritten. It reads far more photographs, several times faster, and stops when its time is up.
  **Breaking changes**
  - `cornerPoints` of a QR symbol are its four outer corners, in pixels of the image you passed in, clockwise from the symbol's own top-left. They were the centres of the finder patterns, sometimes in the coordinates of a resized copy. _To migrate:_ remove any padding you add when drawing a box from them.
  - `retryBlurred` is removed, and passing it throws. Blurred symbols and screens no longer need a separate pass. _To migrate:_ delete it.
  - Damage to version 1 to 3 symbols is repaired only as far as ISO/IEC 18004 allows, by `decodeMatrix` too. Repairs past that could give the wrong text.
  **Changed**
  - On the 718-image BoofCV benchmark it reads 97% with no time limit, up from 78%, and 75% within the default 120ms, up from 58%. Curved labels, very dense symbols, glare, blur, mirrored symbols and symbols with a hidden corner gain the most.
  - A textured background, such as cloth, no longer slows a sharp symbol down. The time goes to the symbol and not to everything around it that resembles a finder pattern.
  - `timeBudgetMs` is kept to within a few tens of milliseconds on a desktop, where it used to overrun by seconds. A worker can now have a real limit, and `1000` is a good one.
  - The progressive scanner raises its budget when two clear finder patterns are in view, not one candidate of any quality, and spends at most half its budget again to find out.
  - An unknown `polarity` throws when the decoder is made.
  **Fixed**
  - Accented text in UTF-8 was garbled on runtimes whose `TextDecoder` cannot be strict, and `ÄÖÜ` or `°±²` in Latin-1 was read as katakana.
  **Added**
  - `createQrDecoder` results carry `bytes`, `segments`, `textComplete`, `fnc1` and `structuredAppend`, as `decodeMatrix` does.

## 0.1.0
<sub>2026-12-23</sub>

- Initial release: a zero-dependency reader for QR codes and UPC/EAN barcodes, extracted from `@saeris/hanko/scan`. `@saeris/handoku` reads QR, `@saeris/handoku/linear` reads UPC and EAN, and `@saeris/handoku/worker` runs a decode off the main thread.
