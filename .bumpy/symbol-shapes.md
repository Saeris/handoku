---
"@saeris/handoku": patch
---

Read a symbol that is not flat by laying one grid over all of it, in QR, Micro QR, rMQR, Data Matrix and Aztec. The grid used to be placed bit by bit, and could slide off in one part of a symbol. Now it is flat or lies on one of a fixed list of surfaces that curve one way, and is placed by the printed patterns alone. More symbols on round things read, in Micro QR most of all: of 960 drawings round a cylinder 747 read where 660 did. None read as a wrong text.

What is lost is print on crumpled paper: with no limit 682 of 718 photographs of QR codes read where 688 did, and ten of the twelve that no longer do are of crushed receipts and a creased bag. Of the other codes' photographs none was lost, and one more rMQR symbol and one more Data Matrix read.

Within the default 120 ms more QR photographs read than before, 603 for 591, and 36 of 37 rMQR symbols for 28. A Data Matrix may run out of time more often in a process that has only just started, because there is more code to compile, and less often after that.

The corners in `cornerPoints` are mostly closer to the symbol's own, on a label round a bottle most of all. A few are further off: of 344 photographs with corners marked by hand nine by more than 2% of the side, and ten closer by as much. Finding them takes some 5 ms where a symbol does not show clearly: a read of a QR photograph takes 22 ms at the median where it took 21, of a Data Matrix 30 for 22, and of an Aztec code 22 for 28.

Entry points changed in size, minified and gzipped: rMQR is 6 kB larger, Aztec, Data Matrix and Micro QR 5 kB, and QR 2.5 kB, and all of them in one bundle 1 kB. Nothing in the API changed.
