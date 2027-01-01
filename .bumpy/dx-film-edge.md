---
"@saeris/handoku": minor
---

Read the DX film edge code, the bars along the edge of 35 mm film, with `@saeris/handoku/linear`. `createLinearDecoder` takes one more format, only when asked for: `dx_film_edge`, whose value is the film and, where it is printed, the picture beside the code: `115-10/11A`. `dxFilmEdge()` is the same for `composeLinearDecoder`. It is read from either end, from either side of the film, and as a negative or a positive. What is read without asking is unchanged.

The code is two tracks, and both have to be in the picture, in focus and at about four pixels to a module or more. Make a scan with more than about eight smaller first. The data has one parity bit and no other check, so **a symbol is returned only when another one on the same strip confirms it**, by naming the same film and the picture that belongs at that distance. On made-up strips with one damaged symbol, no answer of 16,156 was wrong. With damage on every symbol 8 of 3,537 were, and two strips seen through each other can read wrong as well.

`dxFilmEdge: { alone: true }` returns a symbol that nothing confirms, for pictures that show one. Where something hides a part of its data for the whole height, nearly every answer is then wrong.

**Breaking changes**

- `BarcodeFormat` gains `dx_film_edge`. This is a change of types only. _To migrate:_ add a case for it where you list every format.
