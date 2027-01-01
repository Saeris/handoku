---
"@saeris/handoku": patch
---

Fix `ean_13`, `ean_8` and `upc_a` symbols that came back with the wrong digits. A small barcode with soft edges, at two or three pixels to the narrowest bar, could read as another valid number, with 7 for 1 or 8 for 2 and back in two places at once, so that the check digit still passed. Some numbers were much worse off than others: `4738624453877` came back as `4738624453211` in more than half of one set of drawings at that size. With `upc_e` asked for, a blurred EAN-13 could also come back as a `upc_e` made of its left half.

The reader now checks such a symbol against the grey pixels it was read from, and does not believe a row whose digits do not hold the ink they should. That makes a wrong number much rarer and does not rule it out. Among 739,200 blurred symbols made up to test it 1,539 used to come back wrong, and now 2 do. In a second set of drawings, made to be harder, it was 5,670 of 727,786 returned, and is 42 of 596,793. Most of what is left is under a reflection or the edge of a shadow over a part of the symbol, and some in pictures with few shades of grey, or enlarged.

Symbols that read before no longer do, some because they are blurred and many because they are lit unevenly along the barcode. In ArTe-Lab that is 2 of the 270 photographs that read, and in the test images of ZXing and zxing-cpp about one in eighteen of the product codes that did. In the DEAL photographs, which nothing was tuned on and which were scored on an earlier build of this fix, it is 67 of the 1,514 that read, and no number came back wrong there before or after. Among made-up blurred symbols in nearly even light it is one in 290, one in 17 `upc_e`, and one in eight of the numbers made only of 1, 2, 7 and 8. In the drawings with a reflection or the edge of a shadow over the symbol more than half of the reads are lost, and in those with one end out of focus two in five.

A frame without a barcode takes as long as it did. One filled by a sharp product code takes up to a fifth longer, and by one whose edges are as soft as its narrowest bar is wide about twice as long, which at 3 to 10 pixels to that bar was 12 to 33 ms on a desktop. The reader for product codes grew by 3.2 kB, 1.4 kB gzipped.

When a product code is not believed, another barcode right above, below or beside it in the picture can be missed as well, where it was returned before.

For symbologies of your own, `ScanRow` has a new optional `line`, the pixels its widths were counted in, and `SymbologyMatch` an optional `refused`, for a reading its symbology does not believe. `PixelLine`, the type of the first, is exported with them. Nothing else in the API changed.
