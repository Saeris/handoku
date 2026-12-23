import { encodeQR } from "etiket/qr";
import { describe, expect, it } from "vite-plus/test";
import { createQrDecoder } from "../qr/decoder.js";
import { render } from "./render.js";

describe(`decoding a symbol from an image`, () => {
  it(`carries the payload bytes through, since text alone loses binary data and character sets the runtime cannot decode`, () => {
    // WHY: the payload crosses two layers to get here, and one that copied only `value` would still pass every text assertion.
    const text = `héllo wörld`;
    const result = createQrDecoder({ timeBudgetMs: 0 }).decode(
      render(encodeQR(text, { eci: 26 }), 4)
    );

    expect(result?.value).toBe(text);
    expect(result?.bytes).toEqual(new TextEncoder().encode(text));
    expect(result?.segments?.[0].eci).toBe(26);
    expect(result?.textComplete).toBe(true);
  });
});
