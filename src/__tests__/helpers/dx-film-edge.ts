/** The two tracks of a symbol, one character to a module and `1` for a bar. */
export interface FilmEdge {
  readonly clock: string;
  readonly data: string;
}

const bitsOf = (value: number, length: number): string =>
  value.toString(2).padStart(length, `0`);

/**
 * Draw a DX film edge code from the text it is read as, `115-10/11A` or `115-10`.
 *
 * Neither bwip-js nor etiket has an encoder for it in a release, so this is one of our own, held against what zint and BWIPP draw in `linear-dx-film-edge.spec.ts`.
 */
export const encodeFilmEdge = (text: string): FilmEdge => {
  const [film, picture] = text.split(`/`);
  const [product, generation] = film.split(`-`).map(Number);
  let said = `${bitsOf(product, 7)}0${bitsOf(generation, 4)}`;
  if (picture !== undefined) {
    const half = picture.endsWith(`A`) ? `1` : `0`;
    said += `${bitsOf(Number.parseInt(picture, 10), 6)}${half}0`;
  }
  const parity = said.replaceAll(`0`, ``).length % 2;
  const data = `101010${said}${parity}0101`;
  return { clock: `11111${`01`.repeat((data.length - 7) / 2)}11`, data };
};
