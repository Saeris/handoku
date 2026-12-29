---
"@saeris/handoku": patch
---

Read a symbol that is not flat by laying one grid over all of it, in QR, Micro QR, rMQR, Data Matrix and Aztec. The grid used to be placed bit by bit, and could slide off in one part of a symbol. Now it is flat or lies on one of a fixed list of surfaces that curve one way, and is placed by the printed patterns alone. More symbols on round things read, in Micro QR most of all: of 960 drawings round a cylinder 747 read where 660 did. None read as a wrong text.

What is lost is print on crumpled paper: with no limit 682 of 718 photographs of QR codes read where 688 did, and ten of the twelve that no longer do are of crushed receipts and a creased bag. A Data Matrix that curves and was also stretched one way is read less often, 109 of 200 drawings for 172. Of the other codes' photographs none was lost, and one more rMQR symbol and one more Data Matrix read.

Within the default 120 ms more QR photographs read than before, 603 for 591, and 36 of 37 rMQR symbols for 28. The corners in `cornerPoints` are mostly closer to the symbol's own, on a label round a bottle most of all, but a few are further off. Finding them takes time on symbols that do not show clearly: a read of a QR photograph takes 38 ms at the median where it took 21, and of a Data Matrix 39 for 23. On a slow or busy device a Data Matrix may therefore run out of time more often. Entry points changed in size, minified and gzipped: rMQR is 5 kB larger, Aztec, Data Matrix and Micro QR 4 kB, and QR 1.4 kB, and all of them in one bundle are as large as they were. Nothing in the API changed.
