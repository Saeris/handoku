/**
 * Bars to text, for postal barcodes.
 *
 * The counterpart of `qr/decode-matrix.ts`, and pure in the same way: given the bars of a symbol it produces what was encoded, with no pixels involved, which is what lets it be tested against encoders.
 *
 * None of these symbols says what it is, so each format that was asked for is tried, and each both ways up. No bars can be two of them: where two formats have as many bars, one has other ends than the other or tall bars where that has short ones, and upside down the ends are wrong. Only the Intelligent Mail barcode has no ends to go by. Its checks let bars that are none through once in some 270 million times, and so a symbol that is the wrong way up.
 */

import { assertPostalOptions } from "../guard.js";
import {
  readAustraliaPost,
  type AustraliaPostCustomerInformation
} from "./australia-post.js";
import { turnOver } from "./bars.js";
import { readIntelligentMail } from "./intelligent-mail.js";
import { readJapanPost } from "./japan-post.js";
import {
  PLANET_LENGTHS,
  POSTNET_LENGTHS,
  readPlanet,
  readPostnet
} from "./postnet.js";
import { readRoyalMail } from "./royal-mail.js";

export type PostalFormat =
  | `usps_imb`
  | `postnet`
  | `planet`
  | `rm4scc`
  | `australia_post`
  | `japan_post`;

/** What the bars of a symbol say. */
export interface PostalDecodeResult {
  readonly format: PostalFormat;
  /** The text, without what checks it. In a barcode of Australia Post these are the format control code and the sorting code, ten digits, and not what the customer put in. */
  readonly value: string;
  /** What the customer put into a longer barcode of Australia Post. */
  readonly customerInformation?: AustraliaPostCustomerInformation;
  /** Whether the bars were handed over upside down. */
  readonly isTurned: boolean;
}

type Reading = Pick<PostalDecodeResult, "value" | "customerInformation">;

const asReading =
  (read: (bars: string) => string | null) =>
  (bars: string): Reading | null => {
    const value = read(bars);
    return value === null ? null : { value };
  };

/** Options for {@link decodePostalBars}. */
export interface PostalReadingOptions {
  /**
   * Which kinds of symbol to accept.
   *
   * Defaults to `usps_imb`, `rm4scc` and `australia_post`. The others are read only when they are asked for by name, because one digit or character is all that checks them. A `japan_post` with spots on it can read as another address. A `postnet` or `planet` that is seen in a mirror reads as another number about one time in ten, and one with whole digits covered at an end can read as a sound shorter one.
   */
  formats?: readonly PostalFormat[];
  /** How to read `rm4scc`. */
  rm4scc?: {
    /**
     * Whether to accept any letters and digits. Otherwise a symbol has to hold what Royal Mail puts there, a postcode of the United Kingdom and two characters for the door, and others who use the same bars for something else get `null`.
     *
     * With this, a symbol that has lost one of its ends reads as a shorter text about once in 700 times.
     */
    anyText?: boolean;
  };
  /** How to read `postnet`: how many digits a symbol may have, without the one that checks them. 5, 9 and 11 unless told otherwise. Name only those in use, and a longer one that has lost an end is not taken for one of the others. */
  postnet?: { lengths?: readonly number[] };
  /** How to read `planet`, likewise. 11 and 13 unless told otherwise. */
  planet?: { lengths?: readonly number[] };
}

const DEFAULT_FORMATS: readonly PostalFormat[] = [
  `usps_imb`,
  `rm4scc`,
  `australia_post`
];

const readersFor = ({
  rm4scc: { anyText = false } = {},
  postnet: { lengths: postnetLengths = POSTNET_LENGTHS } = {},
  planet: { lengths: planetLengths = PLANET_LENGTHS } = {}
}: PostalReadingOptions): Readonly<
  Record<PostalFormat, (bars: string) => Reading | null>
> => ({
  usps_imb: asReading(readIntelligentMail),
  postnet: asReading((bars) => readPostnet(bars, postnetLengths)),
  planet: asReading((bars) => readPlanet(bars, planetLengths)),
  rm4scc: asReading((bars) => readRoyalMail(bars, anyText)),
  australia_post: readAustraliaPost,
  japan_post: asReading(readJapanPost)
});

/** Decode bars that may have been read in another way for one format than for the next. */
export const decodeBarsFor = (
  barsFor: (format: PostalFormat) => string,
  options: PostalReadingOptions
): PostalDecodeResult | null => {
  const { formats = DEFAULT_FORMATS } = options;
  const readers = readersFor(options);
  for (const isTurned of [false, true]) {
    for (const format of formats) {
      const bars = barsFor(format);
      const reading = readers[format](isTurned ? turnOver(bars) : bars);
      if (reading !== null) return { format, ...reading, isTurned };
    }
  }
  return null;
};

/**
 * Decode the bars of a symbol into what it says.
 *
 * `bars` has one letter for each bar from left to right: `F` for a full one, `A` for one that goes up from the middle, `D` for one that goes down and `T` for one that does neither. A symbol may be upside down. Put any other character for a bar that could not be read, which a barcode of Australia Post can do without up to three of, if they are in one group.
 *
 * Returns `null` for anything that is not a symbol of one of the formats asked for. A POSTNET or PLANET symbol seen in a mirror is the exception: one in ten of those is a sound symbol that says something else.
 */
export const decodePostalBars = (
  bars: string,
  options: PostalReadingOptions = {}
): PostalDecodeResult | null => {
  assertPostalOptions(options, {
    postnet: POSTNET_LENGTHS,
    planet: PLANET_LENGTHS
  });
  return decodeBarsFor(() => bars, options);
};
