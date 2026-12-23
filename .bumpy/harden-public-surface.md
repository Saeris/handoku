---
"@saeris/handoku": minor
---

Hardened for production use: bad input fails at once, every worker scan settles, and an empty viewfinder stays cheap.

**Breaking changes**

- `createQrDecoder().decode`, `createLinearDecoder().decode`, both scanners and `toGray` now throw when the dimensions are not positive integers or the data is not exactly one byte per pixel (four for `toGray`), where they used to return `null`, throw from deep inside, or run for minutes. An invalid `timeBudgetMs` throws too. _To migrate:_ fix the caller; if you pass a larger pooled buffer, pass `buffer.subarray(0, width * height)`.
- `createWorkerScanner(worker, options)` no longer takes `initialBudgetMs`, `maxBudgetMs`, `growth` or decoder options: they were never sent to the worker. _To migrate:_ delete them, and set `timeBudgetMs` in `serveDecoder`. The only option is now `timeoutMs`, and the old ones throw. `0` and `Infinity` both mean no limit.
- A worker scan now rejects when the worker fails or does not answer within a minute, where it used to stay pending for ever. _To migrate:_ catch it, and create a new worker and scanner if later calls reject too.
- `createGpuScorer`, `hasWebGpu`, `GpuScorer` and `withClearance` are removed. Nothing in the decoder used them and no public function produced their inputs, so there is nothing to replace.

**Fixed**

- A long-lived decoder kept every frame it had located a symbol in, and could answer a reused frame object from the previous frame's position.
- The progressive scanner raised its budget after any failed frame, so a camera pointed at a wall ran at the 400ms ceiling.
- `serveDecoder` ignored frames on a scope that only has `on`, and never replied if decoding threw.
- The published declarations no longer point at source files that are not in the package.
- Closing a worker scanner, or its worker failing, could crash a Node process with an uncaught `error` event.
- `timeoutMs: Infinity`, or anything over 24 days, stopped the worker after 1ms.
- `close()` left the scan in flight pending, and `reset()` on the worker scanner now discards that scan's result.

**Added**

- `serveDecoder` accepts any `SymbolDecoder`, so one worker can read QR and barcodes.
- The `BarcodeFormat` and `WorkerScannerOptions` types are exported.
