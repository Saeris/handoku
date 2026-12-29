---
"@saeris/handoku": patch
---

Change how damaged symbols are repaired, and never join two labels into one text. A few damaged QR codes no longer read: 688 of 718 photographs where it was 695, and 1,703 of 2,100 drawings where it was 1,718. What is lost is damage that is scattered and of low contrast, such as the edge of a shadow or a worn print, because parts of a symbol are no longer left out for looking unsure. Instead, a block that error correction cannot repair is tried again as if a square or a strip of the symbol were missing, at one place after another. That reads symbols with one compact patch over them better, by a label, a sticker or a glint, and most of all in Data Matrix: 1,476 of 2,100 drawings where it was 1,405. Aztec and Micro QR gain a little. PDF417 leaves out only the codewords it could not read at all, and reads a bent symbol a second time by where its codewords turned out to be.

Fixes a fault that was there before this change: one label stuck over part of another of the same size, with nearly the same text, could read as a text that is on neither. The blocks of a QR code or Data Matrix now have to agree on where the damage is, however they were repaired. In made-up mixtures of two such QR codes that took wrong texts from 5,300 in a million to 60. Nothing in the API changed.
