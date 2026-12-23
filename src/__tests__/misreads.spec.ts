import { encodeQR } from "etiket/qr";
import { describe, expect, it } from "vite-plus/test";
import { createQrDecoder } from "../qr/decoder.js";
import { certainty, encode, repairBlock } from "../qr/reed-solomon.js";
import { decodeSoft } from "../qr/soft-decode.js";
import { noise, render, scramble } from "./render.js";

/** A symbol as soft modules: 1 for dark, -1 for light. */
const softOf = (matrix: readonly (readonly boolean[])[]): Float32Array =>
  Float32Array.from(matrix.flat(), (isDark) => (isDark ? 1 : -1));

/**
 * A symbol either reads or it does not. It must never read as something else.
 *
 * Reed-Solomon on its own does not promise that. Damage a block past its limit and there is a fair chance that it lands within reach of another valid block, which is then "repaired" without complaint. The decoder makes many attempts at every block, so without a guard it would find those.
 */
describe(`never returning the wrong text`, () => {
  it(`rejects noise laid out as a symbol`, () => {
    // WHY: with real function patterns and a perfect format, the codewords are the only thing left to object. Version 1-L is the weakest symbol there is: it repairs 3 of 26 codewords, which by itself passes about 1 random grid in 1,500 per attempt, and there are several attempts to a grid.
    const matrix = encodeQR(`HANDOKU`, { ecLevel: `L`, version: 1 });
    const random = noise(11);
    let accepted = 0;
    for (let trial = 0; trial < 20_000; trial++) {
      const soft = softOf(scramble(matrix, random));
      for (let i = 0; i < soft.length; i++) soft[i] *= Math.abs(random());
      if (decodeSoft(soft, matrix.length) !== null) accepted++;
    }
    expect(accepted).toBe(0);
  });

  it(`returns the right text or nothing as damage grows past what can be repaired`, () => {
    const text = `HANDOKU`;
    const matrix = encodeQR(text, { ecLevel: `L`, version: 1 });
    const clean = softOf(matrix);
    const random = noise(5);
    const outcomes = { right: 0, nothing: 0, wrong: 0 };
    for (let trial = 0; trial < 6000; trial++) {
      const soft = clean.slice();
      const flips = trial % 30;
      for (let i = 0; i < flips; i++) {
        const at = Math.floor(((random() + 1) / 2) * soft.length) % soft.length;
        soft[at] = random();
      }
      const value = decodeSoft(soft, matrix.length)?.value;
      if (value === undefined) outcomes.nothing++;
      else if (value === text) outcomes.right++;
      else outcomes.wrong++;
    }
    expect(outcomes.wrong).toBe(0);
    // The guard must not get there by refusing everything.
    expect(outcomes.right).toBeGreaterThan(1500);
    expect(outcomes.nothing).toBeGreaterThan(500);
  });

  it(`refuses a repair that spent every check codeword, since any block at all can be repaired that way`, () => {
    // WHY: this is the trap in decoding with erasures. Give up as many codewords as there are checks and the equations always have a solution.
    const block = Uint8Array.from(
      encode(
        Array.from({ length: 16 }, () => 7),
        10
      )
    );
    const random = noise(2);
    for (let i = 0; i < block.length; i++) {
      block[i] = Math.floor(((random() + 1) / 2) * 256);
    }
    const erased = Array.from({ length: 10 }, (_, i) => i);
    expect(repairBlock(block, 10, erased)).toBeGreaterThanOrEqual(0);
    expect(certainty(block.length, 10, 10, 0)).toBeLessThanOrEqual(0);
  });

  it(
    `finds nothing in grain, or in a symbol whose data is noise, however long it looks`,
    { timeout: 60_000 },
    () => {
      const decoder = createQrDecoder({ timeBudgetMs: 0 });
      const random = noise(9);
      const width = 240;
      const data = Uint8ClampedArray.from(
        { length: width * width },
        () => 128 + 127 * random()
      );
      expect(decoder.decode({ data, width, height: width })).toBeNull();

      const matrix = encodeQR(`HANDOKU`, { ecLevel: `L`, version: 1 });
      for (let trial = 0; trial < 3; trial++) {
        const image = render(scramble(matrix, random), 5);
        expect(decoder.decode(image)).toBeNull();
      }
    }
  );
});
