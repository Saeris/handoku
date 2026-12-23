---
"@saeris/handoku": minor
---

The QR reader has been rewritten. It reads far more photographs, several times faster, and stops when its time is up.

**Breaking changes**

- `cornerPoints` of a QR symbol are its four outer corners, in pixels of the image you passed in, clockwise from the symbol's own top-left. They were the centres of the finder patterns, sometimes in the coordinates of a resized copy. _To migrate:_ remove any padding you add when drawing a box from them.
- `retryBlurred` is removed. Blurred symbols and screens no longer need a separate pass. _To migrate:_ delete it.

**Changed**

- On the 718-image BoofCV benchmark it reads 97% with no time limit, up from 78%, and 75% within the default 120ms, up from 58%. Curved labels, very dense symbols, glare, blur, mirrored symbols and symbols with a hidden corner gain the most.
- `timeBudgetMs` is kept to within a few tens of milliseconds on a desktop, where it used to overrun by seconds. A worker can now have a real limit, and `1000` is a good one.
- The progressive scanner raises its budget when two clear finder patterns are in view, not one candidate of any quality.

**Added**

- `createQrDecoder` results carry `bytes`, `segments`, `textComplete`, `fnc1` and `structuredAppend`, as `decodeMatrix` does.
