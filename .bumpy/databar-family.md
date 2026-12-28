---
"@saeris/handoku": minor
---

Read the rest of the GS1 DataBar family with `@saeris/handoku/linear`. `createLinearDecoder` takes two more formats, both only when asked for: `databar_expanded`, whose value is the application identifiers run together as a GS1-128 has them, with a weight, a price, a date or a batch beside the GTIN, and `databar_limited`, a fourteen-digit GTIN. `databarExpanded()` and `databarLimited()` are the same for `composeLinearDecoder`. A DataBar stacked on several rows is read as well, without being asked for: Stacked and Stacked Omnidirectional as `databar`, and Expanded Stacked as `databar_expanded`. So a decoder that already asks for `databar` now finds more symbols than it did.

`databar_limited` needs clear space on both sides, though its specification asks for it on the right alone. That refuses both of the test pictures there are of it, so it has been shown to work on made-up symbols only. A price with letters in it is not read, a stacked symbol that leans is lost sooner than one on a single row, and a 2D component above a DataBar is neither read nor reported.

**Breaking changes**

- `BarcodeFormat` gains `databar_expanded` and `databar_limited`. This is a change of types only. _To migrate:_ add a case for each where you list every format.
