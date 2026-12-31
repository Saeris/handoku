---
"@saeris/handoku": patch
---

Documented a limit that the notes for 0.2.0 left out. A small `code_39` or `codabar` that is also out of focus can come back as a piece of itself: about one in 1,500 and one in 7,700 of those read, in made-up symbols. Product codes can still come back wrong as well, far less often since the fix to them in this release. Symbols in focus are not affected, and no photograph in the test collections shows it. The README has the figures and `yarn bench:blurred` measures them.
