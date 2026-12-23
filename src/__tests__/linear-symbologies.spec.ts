import { encodeCode128, encodeGS1128 } from "etiket";
import { describe, expect, it } from "vite-plus/test";
import {
  createLinearDecoder,
  type LinearDecoderOptions
} from "../linear/decoder.js";
import type { DecodedSymbol } from "../types.js";
import {
  encodeCode128Raw,
  renderWidths,
  type RenderOptions
} from "./helpers/linear.js";

/** Draw widths and read them back. */
const read = (
  widths: readonly number[],
  options: LinearDecoderOptions,
  render?: RenderOptions
): DecodedSymbol | null =>
  createLinearDecoder({ timeBudgetMs: 0, ...options }).decode(
    renderWidths(widths, render)
  );

describe(`code 128`, () => {
  const formats = [`code_128`] as const;

  it(`reads text in every code set, so that lower case, digits and control characters all survive`, () => {
    for (const text of [
      `Wikipedia`,
      `PJJ123C`,
      `0123456789`,
      `Ab1234567890cd`,
      `\u0001A\u001F\r\n`,
      ` !"#$%&'()*+,-./:;<=>?@[\\]^_\`{|}~`
    ]) {
      const symbol = read(encodeCode128(text), { formats });
      expect(symbol?.value).toBe(text);
      expect(symbol?.format).toBe(`code_128`);
      expect(symbol?.symbologyIdentifier).toBe(`]C0`);
    }
  });

  it(`applies a shift to one character only, or the rest of the text comes back in the wrong set`, () => {
    // Start B, "a", SHIFT, control-A, "b". Then start A, "A", SHIFT, "a", "B".
    expect(
      read(encodeCode128Raw([104, 65, 98, 65, 66]), { formats })?.value
    ).toBe(`a\u0001b`);
    expect(
      read(encodeCode128Raw([103, 33, 98, 65, 34]), { formats })?.value
    ).toBe(`AaB`);
  });

  it(`reads FNC4 as Latin-1, because without it an accented name silently becomes another one`, () => {
    // Start B, FNC4, "i" is é. Two in a row latch, one inside the latch is an exception, and two more end it.
    expect(read(encodeCode128Raw([104, 100, 73, 65]), { formats })?.value).toBe(
      `éa`
    );
    expect(
      read(
        encodeCode128Raw([104, 100, 100, 73, 73, 100, 65, 73, 100, 100, 65]),
        { formats }
      )?.value
    ).toBe(`ééaéa`);
  });

  it(`says when a symbol is GS1-128 and separates its elements, because a batch number has no other end`, () => {
    // WHY: with the separator dropped, batch "AB-1" followed by "17260101" is a batch called AB-117260101.
    const symbol = read(encodeGS1128(`(01)09501101530003(10)AB-1(17)260101`), {
      formats
    });
    expect(symbol?.symbologyIdentifier).toBe(`]C1`);
    expect(symbol?.value).toBe(`010950110153000310AB-1\u001D17260101`);
  });

  it(`separates elements inside code set C too, which a GS1-128 of digits never leaves`, () => {
    // Start C, FNC1, 01 02, FNC1, 03.
    const symbol = read(encodeCode128Raw([105, 102, 1, 2, 102, 3]), {
      formats
    });
    expect(symbol?.symbologyIdentifier).toBe(`]C1`);
    expect(symbol?.value).toBe(`0102\u001D03`);
  });

  it(`tells an AIM application indicator from GS1, because only one of them is application identifiers`, () => {
    // Start B, "a", FNC1, "b".
    const symbol = read(encodeCode128Raw([104, 65, 102, 66]), { formats });
    expect(symbol?.symbologyIdentifier).toBe(`]C2`);
    expect(symbol?.value).toBe(`ab`);
  });

  it(`rejects a symbol with any one character replaced, because the check is all that notices`, () => {
    const good = encodeCode128(`TRACK-0042`, { charset: `B` });
    expect(read(good, { formats })?.value).toBe(`TRACK-0042`);
    for (let at = 6; at + 13 < good.length; at += 6) {
      const swapped = [...good];
      // The character "&", which is not in this text.
      swapped.splice(at, 6, 1, 2, 2, 2, 1, 3);
      expect(read(swapped, { formats })).toBeNull();
    }
  });

  it(`reads print whose bars have spread by half a module, where measuring bar by bar would fail`, () => {
    // WHY: this is what a direct thermal label looks like.
    const widths = encodeCode128(`SPREAD-128`);
    expect(read(widths, { formats }, { scale: 4, spread: 2 })?.value).toBe(
      `SPREAD-128`
    );
    expect(read(widths, { formats }, { scale: 4, spread: -2 })?.value).toBe(
      `SPREAD-128`
    );
  });

  it(`reads one pixel per module, which is a long label across a whole phone frame`, () => {
    expect(
      read(encodeCode128(`SSCC 00340123`), { formats }, { scale: 1 })?.value
    ).toBe(`SSCC 00340123`);
  });
});

describe(`asking for formats`, () => {
  const samples = {
    code_128: encodeCode128(`HELLO-128`)
  } as const;
  const names = Object.keys(samples) as (keyof typeof samples)[];

  it(`reads none of them by default, because a caller looking up products cannot use a shipping label`, () => {
    for (const name of names) expect(read(samples[name], {})).toBeNull();
  });

  it(`never reads one symbology as another, alone or all together`, () => {
    // WHY: a fragment of one matching inside another is where every misread this decoder has had came from.
    for (const present of names) {
      expect(read(samples[present], { formats: names })?.format).toBe(present);
      for (const asked of names) {
        if (asked === present) continue;
        expect(
          read(samples[present], { formats: [asked], agreement: 1 })
        ).toBeNull();
      }
    }
  });

  it(`refuses a format it cannot read, or the caller waits for one that never comes`, () => {
    expect(() => createLinearDecoder({ formats: [`qr_code`] })).toThrow(
      /handoku: .*qr_code/
    );
    expect(() => createLinearDecoder({ formats: [] })).toThrow(/handoku:/);
  });
});
