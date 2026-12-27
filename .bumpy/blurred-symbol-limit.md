---
"@saeris/handoku": patch
---

Documented a limit that the notes for 0.2.0 left out. A small barcode that is also out of focus can still come back wrong: about one blurred product code in 1,200 of those read, in made-up symbols, with a 1 for a 7 or an 8 for a 2, two at a time. A blurred `code_39` or `codabar` can come back as a piece of itself. Symbols in focus are not affected, and no photograph in the test collections shows it. The README has the figures and `yarn bench:blurred` measures them. Nothing in the reader changed.
