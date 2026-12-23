---
"@saeris/handoku": minor
---

The QR reader has been rewritten. It reads far more photographs, several times faster, and stops when its time is up.

**Breaking changes**

- `cornerPoints` of a QR symbol are its four outer corners, in pixels of the image you passed in, clockwise from the symbol's own top-left. They were the centres of the finder patterns, sometimes in the coordinates of a resized copy. _To migrate:_ remove any padding you add when drawing a box from them.
- `retryBlurred` is removed, and passing it throws. Blurred symbols and screens no longer need a separate pass. _To migrate:_ delete it.
- Damage to version 1 to 3 symbols is repaired only as far as ISO/IEC 18004 allows, by `decodeMatrix` too. Repairs past that could give the wrong text.

**Changed**

- On the 718-image BoofCV benchmark it reads 97% with no time limit, up from 78%, and 75% within the default 120ms, up from 58%. Curved labels, very dense symbols, glare, blur, mirrored symbols and symbols with a hidden corner gain the most.
- A textured background, such as cloth, no longer slows a sharp symbol down. The time goes to the symbol and not to everything around it that resembles a finder pattern.
- `timeBudgetMs` is kept to within a few tens of milliseconds on a desktop, where it used to overrun by seconds. A worker can now have a real limit, and `1000` is a good one.
- The progressive scanner raises its budget when two clear finder patterns are in view, not one candidate of any quality, and spends at most half its budget again to find out.
- An unknown `polarity` throws when the decoder is made.

**Fixed**

- Accented text in UTF-8 was garbled on runtimes whose `TextDecoder` cannot be strict, and `ÄÖÜ` or `°±²` in Latin-1 was read as katakana.

**Added**

- `createQrDecoder` results carry `bytes`, `segments`, `textComplete`, `fnc1` and `structuredAppend`, as `decodeMatrix` does.
