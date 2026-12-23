---
"@saeris/handoku": minor
---

`@saeris/handoku/linear` reads parcels, cartons and asset tags as well as products, and gives fewer wrong answers.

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
