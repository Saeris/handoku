/**
 * Made-up GS1 messages for the benches that draw their own symbols.
 *
 * A DataBar Expanded packs a message in one of a dozen ways, chosen by what is in it, so these are spread over all of them: a GTIN with a weight, with a weight and a date, with a price, with anything else, and no GTIN at all.
 */

const LETTERS = `ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-/`;

/** Elements of a message, as pairs of an application identifier and its value. */
export const elementsFrom = (below, digits, checked) => {
  const number = (count, length) => String(below(count)).padStart(length, `0`);
  const letters = (length) =>
    Array.from({ length }, () => LETTERS[below(LETTERS.length)]).join(``);
  const date = () =>
    digits(2) +
    String(1 + below(12)).padStart(2, `0`) +
    String(1 + below(28)).padStart(2, `0`);
  // A nine in front is a weighed or priced article, which the shorter layouts are for.
  const weighed = [`01`, checked(`9${digits(12)}`)];
  const others = [
    () => [`10`, letters(1 + below(8))],
    () => [`10`, digits(1 + below(10))],
    () => [`17`, date()],
    () => [`21`, letters(1 + below(8)).toLowerCase()]
  ];
  const rest = Array.from({ length: below(3) }, () => others[below(4)]());

  return [
    () => [weighed, [`3103`, number(32_768, 6)]],
    () => [weighed, [`3202`, number(10_000, 6)]],
    () => [weighed, [`310${below(10)}`, `0${digits(5)}`], [`15`, date()]],
    () => [weighed, [`392${below(4)}`, digits(1 + below(6))], ...rest],
    () => [weighed, [`393${below(4)}`, digits(4 + below(6))], ...rest],
    () => [[`01`, checked(digits(13))], ...rest],
    () => [others[below(4)](), ...rest]
  ][below(7)]();
};

/** As an encoder takes them. */
export const written = (elements) =>
  elements.map(([name, value]) => `(${name})${value}`).join(``);

/** As a reader returns them: run together, with a separator after what has no length of its own unless it comes last. */
export const runTogether = (elements) =>
  elements
    .map(
      ([name, value], i) =>
        name +
        value +
        (i < elements.length - 1 && /^(?:10|21|39)/.test(name) ? `\u001D` : ``)
    )
    .join(``);
