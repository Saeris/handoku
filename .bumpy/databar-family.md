---
"@saeris/handoku": minor
---

Read the rest of the GS1 DataBar family with `@saeris/handoku/linear`. `createLinearDecoder` takes two more formats, both only when asked for: `databar_expanded`, whose value is the application identifiers run together as a GS1-128 has them, with a weight, a price, a date or a batch beside the GTIN, and `databar_limited`, a fourteen-digit GTIN. `databarExpanded()` and `databarLimited()` are the same for `composeLinearDecoder`. A DataBar stacked on several rows is read as well, without being asked for: Stacked and Stacked Omnidirectional as `databar`, and Expanded Stacked as `databar_expanded`.

**A decoder that already asks for `databar` now finds stacked symbols as well, and takes longer over a picture that has none:** between 1.2 and 1.6 times as long with no time budget, depending on the pictures. The budget holds as it did.

`databar_limited` has no pattern of its own to be known by, so its bars have to fit closely, with paper on the right and a little on the left. It has been tried on made-up symbols and two pictures only. A price with letters in it, such as `(3932)040EUR`, is not read, a stacked symbol that leans is lost sooner than one on a single row, and a 2D component above a DataBar is neither read nor reported.

**Breaking changes**

- `BarcodeFormat` gains `databar_expanded` and `databar_limited`. This is a change of types only. _To migrate:_ add a case for each where you list every format.
