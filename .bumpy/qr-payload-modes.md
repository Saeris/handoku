---
"@saeris/handoku": minor
---

QR symbols in every data mode are now read: Kanji, ECI, FNC1 (GS1 and AIM), Structured Append and Hanzi, where the reader used to return null. ECI matters most in practice, since many generators declare UTF-8 that way and their ordinary URL symbols were not being read. There are no new dependencies and no charset tables; text is decoded by the platform's TextDecoder. decodeMatrix now also returns the payload bytes, the segments with their modes and character sets, the fnc1 and structuredAppend headers, and textComplete, which is false when this runtime cannot decode a declared character set. One change to check: byte data that declares no character set and is not valid UTF-8 is now read as Shift JIS when it is clearly Japanese, and otherwise as true ISO-8859-1, so bytes 0x80-0x9F come out as control characters rather than windows-1252 punctuation.
