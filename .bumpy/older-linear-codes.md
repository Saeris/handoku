---
"@saeris/handoku": minor
---

Read Code 11, MSI, Telepen and the medicine numbers of Italy and Germany with `@saeris/handoku/linear`. `createLinearDecoder` takes five more formats, all only when asked for: `code_11`, `msi`, `telepen`, `code_32` and `pzn`. `code11()`, `msi()` and `telepen()` are the same for `composeLinearDecoder`, and `code39({ formats: ["code_32", "pzn"] })` reads the last two, which are printed as a Code 39. What is read without asking is unchanged.

Labels with the first three do not say how they were made, so there are options to say it: `code11: { checkCharacters }` for one check character or two, `msi: { checkDigits, lengths }` for which of six kinds of check digit there is and how long the numbers are, and `telepen: { numeric }` for numbers packed two digits to a character. An MSI without a check digit is not read.

No photographs of these formats were found to try them on, only a few pictures that a program drew or that are off a page. They are known from made-up symbols. `code_11` and `msi` have little to check themselves by, so ask for them only where they are expected, and name the `lengths` of an `msi` if you can.

**Breaking changes**

- `BarcodeFormat` gains `code_11`, `msi`, `telepen`, `code_32` and `pzn`. This is a change of types only. _To migrate:_ add a case for each where you list every format.
