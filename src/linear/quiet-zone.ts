import type { ScanRow } from "./symbology.js";

/**
 * Whether there is clear space on both sides of the runs from `at` up to `end`, at least `needed` pixels of it.
 *
 * Clear space is what tells a symbol from a piece of a longer one, so every symbology that asks for it asks for it here, and one rule holds for all of them: **the edge of the frame is not clear space.** What is in the picture beside the bars has to be wide enough by itself.
 *
 * It is tempting to let the edge stand in, because a symbol cropped close would read. But a crop is what turns a long symbol into a short one, and it does it to every row alike, so asking more rows to agree is no defence. No symbology turned out to be exempt. The middle of a UPC-A is an EAN-8 as often as the check digit allows. Even where the start and stop are characters no data can spell, a frame cuts between characters as well, and bars taken from two neighbours do spell them: Code 39, Codabar, Code 93 and Code 128 were each caught reading part of themselves.
 *
 * The DataBars are the ones that do not call this. DataBar and DataBar Expanded have no clear space by design, and a piece of one is not another, because one always has the same number of runs and the other says how many it has. DataBar Limited has it on the right alone, where this rule holds for it as well. On the left it does with less, and with less still at the edge of the frame, because it also asks how well its bars fit.
 */
export const isApart = (
  { widths }: ScanRow,
  at: number,
  end: number,
  needed: number
): boolean => widths[at - 1] >= needed && widths[end] >= needed;
