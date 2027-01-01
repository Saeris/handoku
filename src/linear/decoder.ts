/**
 * The linear decoder that takes format names.
 *
 * What most callers want, and what `createLinearDecoder` has always been. It imports every symbology, because a list of names is only known when it runs. A caller that knows its formats when it is built can use `composeLinearDecoder` instead and ship only those.
 */

import type { BarcodeFormat, DecodedSymbol, GrayImage } from "../types.js";
import { composeLinearDecoder, type SweepOptions } from "./compose.js";
import { codabar, type CodabarOptions } from "./symbologies/codabar.js";
import { code11, type Code11Options } from "./symbologies/code-11.js";
import { code128 } from "./symbologies/code-128.js";
import {
  code39,
  type Code39Format,
  type Code39Options
} from "./symbologies/code-39.js";
import { code93 } from "./symbologies/code-93.js";
import { databar } from "./symbologies/databar.js";
import { databarExpanded } from "./symbologies/databar-expanded.js";
import { databarLimited } from "./symbologies/databar-limited.js";
import {
  dxFilmEdge,
  type DxFilmEdgeOptions
} from "./symbologies/dx-film-edge.js";
import { eanUpc, type EanUpcFormat } from "./symbologies/ean-upc.js";
import { itf, type ItfOptions } from "./symbologies/itf.js";
import { msi, type MsiOptions } from "./symbologies/msi.js";
import { telepen, type TelepenOptions } from "./symbologies/telepen.js";
import type { Symbology } from "./symbology.js";

/** Options for {@link createLinearDecoder}. */
export interface LinearDecoderOptions extends SweepOptions {
  /**
   * Which symbologies to accept.
   *
   * Defaults to the three printed on nearly everything sold — `ean_13`, `upc_a` and `ean_8`. The rest are asked for by name, because each one added is another way for a picture of something else to be read as a number, and because a caller that looks products up has no use for the text on a shipping label.
   *
   * `plan/linear-coverage.md` has what each one was measured to cost. In short: `code_128`, `code_93`, `databar` and `databar_expanded` carry checks of their own and are safe to add. The two DataBars are also read where they are stacked, that is, printed on several rows. `databar_limited` has less: one check character in 89, paper on its right, and bars that have to fit, because it has no finder to tell it from other barcodes. That has been proven mostly on made-up symbols, so ask for it where it is expected. `code_39` and `codabar` carry none, so ask for them where those codes are expected. `itf` reads only fourteen-digit shipping codes until told otherwise. `telepen` carries a check over everything in it. `code_11` has one or two check characters in 11 and `msi` one check digit in ten, which is not much, and neither has a fixed length, so ask for them where they are expected, say how they are checked and name their lengths, without which `msi` is not read at all. `code_32` and `pzn` are the medicine numbers of Italy and Germany, printed as a Code 39 with a check digit in it. None of those five has been tried on photographs to speak of. `upc_e` is six digits and a parity pattern, thin enough evidence to be worth asking for only where the packaging warrants it: a bottle neck, a small carton, anywhere a full UPC-A does not fit.
   *
   * `dx_film_edge` is the code along the edge of 35 mm film. It has one parity bit, so a symbol is returned only when another one on the same strip confirms it, unless `dxFilmEdge` says otherwise.
   */
  formats?: readonly BarcodeFormat[];
  /** How to read `itf`: which lengths, and whether the check digit is required. */
  itf?: ItfOptions;
  /** How to read `code_39`: whether there is a check character, and whether it spells full ASCII. `code_32` and `pzn` are named in `formats`. */
  code39?: Omit<Code39Options, "formats">;
  /** How to read `codabar`: whether to keep the start and stop letters. */
  codabar?: CodabarOptions;
  /** How to read `code_11`: how many check characters there are. */
  code11?: Code11Options;
  /** How to read `msi`: which lengths, and which check digits there are. Asking for `msi` without `lengths` throws, because a part of a longer one reads as a shorter one. */
  msi?: MsiOptions;
  /** How to read `telepen`: whether it holds text or numbers. */
  telepen?: TelepenOptions;
  /** How to read `dx_film_edge`: whether to return a symbol that stands alone. */
  dxFilmEdge?: DxFilmEdgeOptions;
}

const EAN_UPC: ReadonlySet<BarcodeFormat> = /* @__PURE__ */ new Set([
  `ean_13`,
  `ean_8`,
  `upc_a`,
  `upc_e`
]);

const CODE_39: ReadonlySet<BarcodeFormat> = /* @__PURE__ */ new Set([
  `code_39`,
  `code_32`,
  `pzn`
]);

/**
 * Create a decoder for linear barcodes, by default the ones on retail packaging.
 *
 * Stateless and reusable: one instance can decode any number of frames, and holding onto it lets V8 keep the hot paths optimised across them.
 */
export const createLinearDecoder = ({
  formats = [`ean_13`, `ean_8`, `upc_a`],
  itf: itfOptions,
  code39: code39Options,
  codabar: codabarOptions,
  code11: code11Options,
  msi: msiOptions,
  telepen: telepenOptions,
  dxFilmEdge: dxFilmEdgeOptions,
  ...sweep
}: LinearDecoderOptions = {}): {
  decode(image: GrayImage): DecodedSymbol | null;
} => {
  const products = formats.filter((format): format is EanUpcFormat =>
    EAN_UPC.has(format)
  );
  const labels = formats.filter((format): format is Code39Format =>
    CODE_39.has(format)
  );

  const others = new Map<BarcodeFormat, () => Symbology>([
    [`code_128`, code128],
    [`databar`, databar],
    [`databar_expanded`, databarExpanded],
    [`databar_limited`, databarLimited],
    [`dx_film_edge`, () => dxFilmEdge(dxFilmEdgeOptions)],
    [`code_93`, code93],
    [`itf`, () => itf(itfOptions)],
    // One reader under three names, so it goes by whichever of them was given.
    [
      labels[0] ?? `code_39`,
      () => code39({ ...code39Options, formats: labels })
    ],
    [`codabar`, () => codabar(codabarOptions)],
    [`code_11`, () => code11(code11Options)],
    [`msi`, () => msi(msiOptions ?? { lengths: [] })],
    [`telepen`, () => telepen(telepenOptions)]
  ]);

  // A name nothing here reads would otherwise be a decoder that never finds anything, with no sign of why.
  for (const format of formats) {
    if (!EAN_UPC.has(format) && !CODE_39.has(format) && !others.has(format)) {
      throw new RangeError(
        `handoku: the linear decoder does not read ${format}`
      );
    }
  }

  return composeLinearDecoder({
    ...sweep,
    symbologies: [
      ...(products.length > 0 ? [eanUpc({ formats: products })] : []),
      ...[...others]
        .filter(([format]) => formats.includes(format))
        .map(([, make]) => make())
    ]
  });
};
