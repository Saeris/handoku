---
"@saeris/handoku": patch
---

Read a symbol that is not flat by laying one grid over all of it, in QR, Micro QR, Data Matrix and Aztec. What is lost is print on crumpled paper: ten photographs of QR codes on crushed receipts and a creased bag no longer read, and seven others do that did not, so with no limit it is 685 of 718 where it was 688. Of 2,100 damaged drawings of a Data Matrix 1,462 read where 1,476 did. The other three codes read more of theirs: QR 1,716 for 1,703, Aztec 1,948 for 1,914, Micro QR 1,563 of 1,700 for 1,559. None read as a wrong text.

The grid used to be placed bit by bit, and could slide off in one part of a symbol. Now it is flat or curves one way, whichever way that is, and is placed by the printed patterns alone. That is quicker, so within the default 120 ms more reads than before: 608 of the QR photographs for 594, and 198 of 214 Data Matrix images for 186. The corners in `cornerPoints` are closer to the symbol's own as well, on a label round a bottle most of all. Entry points changed in size, minified and gzipped: Aztec, Data Matrix and Micro QR are 2 kB larger and QR 0.8 kB smaller, and all of them in one bundle are 2 kB smaller. Nothing in the API changed.
