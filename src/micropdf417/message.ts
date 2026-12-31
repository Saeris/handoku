/**
 * What the data codewords of a MicroPDF417 symbol say.
 *
 * They are packed as in PDF417, and `pdf417/message.ts` reads them. What differs is how a message begins. There is no length in front of it, and what fills the symbol up are codewords that go to text and stay there. And the first codeword can say something of the whole message: that it stands in for a GS1-128 or a Code 128 barcode, that the rest of it is in a linear barcode next to it, or that it has the header and the end of a message in the format of ISO/IEC 15434, which are left out.
 *
 * What those first codewords mean is from the notes in zxing-cpp's source and from the manuals of scanners, which agree. The ones whose data is packed in a way that neither spells out are refused, see `REFUSED` below.
 */

import { type Opening, readMessage } from "../pdf417/message.js";
import type { MicroPdf417Payload, QrFnc1 } from "../types.js";

/** What a message starts with if no encoder is to say otherwise. Public descriptions have it start as bytes and one encoder starts it as text, and every encoder that was looked at writes which it is, unless there is no room left. So one that does not say is refused. */
const UNSAID: Opening = { mode: null };
const AS_TEXT: Opening = { mode: `text` };
const AS_NUMBERS: Opening = { mode: `numeric` };

/** Codewords for a group separator in the text of format 06, up to the first codeword that says how what follows is packed. zxing-cpp's reader takes them so and refuses them after that. None of the encoders write them. */
const SEPARATORS = [903, 904, 905];

const enveloped = (format: string): Opening["around"] => [
  `[)>\u001E${format}\u001D`,
  `\u001E\u0004`
];

/** What a first codeword says of the message. */
interface Kind {
  readonly opening: Opening;
  /** The number of the symbology identifier, by which a scanner tells its host the same. */
  readonly variant: 2 | 3 | 4 | 5;
  readonly position?: 1 | 2;
  readonly isLinked?: boolean;
}

/**
 * Those that are known.
 *
 * `REFUSED` are 905, 912, 914 and 915, which imply an application identifier and leave out digits that can be worked out, 918 and 920, which put another kind of packing next to a linear barcode, and 921, which holds settings for a scanner. None of these is here, and so they are no message.
 */
const KINDS: ReadonlyMap<number, Kind> = new Map<number, Kind>([
  [903, { opening: AS_TEXT, variant: 3, position: 1 }],
  [904, { opening: AS_NUMBERS, variant: 3, position: 1 }],
  [906, { opening: AS_TEXT, variant: 3, position: 1, isLinked: true }],
  [907, { opening: AS_NUMBERS, variant: 3, position: 1, isLinked: true }],
  [908, { opening: AS_TEXT, variant: 4, position: 2 }],
  [909, { opening: AS_NUMBERS, variant: 4, position: 2 }],
  [910, { opening: AS_TEXT, variant: 5 }],
  [911, { opening: AS_NUMBERS, variant: 5 }],
  [916, { opening: { mode: `numeric`, around: enveloped(`05`) }, variant: 2 }],
  [
    917,
    {
      opening: {
        mode: `text`,
        set: `mixed`,
        around: enveloped(`06`),
        separators: SEPARATORS
      },
      variant: 2
    }
  ]
]);

/** A letter or two digits, which is all that can come before FNC1 in the second position. */
const APPLICATION_INDICATOR = /^(?:[A-Za-z]|\d\d)/;

/** What a message is, and how a scanner would announce it. */
export interface Message {
  readonly payload: MicroPdf417Payload;
  readonly variant: Kind["variant"];
}

/** Read the first `count` codewords. Returns `null` for anything that is not a message. */
export const readMicroMessage = (
  codewords: ArrayLike<number>,
  count: number
): Message | null => {
  const kind = KINDS.get(codewords[0]);
  const {
    opening,
    variant,
    position,
    isLinked = false
  }: Kind = kind ?? { opening: UNSAID, variant: 2 };
  const payload = readMessage(codewords, kind ? 1 : 0, count, opening);
  if (payload === null) return null;
  // Nobody says whether each part of a message in several symbols has a header and an end of its own, or the first and the last share one.
  if (opening.around && payload.structuredAppend) return null;
  let fnc1: QrFnc1 | undefined;
  if (position === 1) fnc1 = { position };
  if (position === 2) {
    const found = APPLICATION_INDICATOR.exec(payload.value);
    if (found === null) return null;
    fnc1 = { position, applicationIndicator: found[0] };
  }
  return {
    payload: { ...payload, ...(fnc1 === undefined ? {} : { fnc1 }), isLinked },
    variant
  };
};
