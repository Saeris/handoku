/**
 * The vocabulary every symbology decoder shares.
 *
 * Kept separate from any one decoder so that adding DataMatrix or Aztec later
 * means writing a `SymbolDecoder`, not restructuring the session around it.
 */

/**
 * A greyscale image.
 *
 * Greyscale rather than RGBA because every stage after acquisition works on
 * luminance: binarization, finder detection, and sampling all discard colour
 * immediately. Converting once at the boundary means the pipeline never
 * carries three redundant channels through its hot loops.
 *
 * Every entry point that takes one throws if the dimensions are not positive integers or `data` is not exactly `width * height` bytes, because only a bug in the caller produces that.
 */
export interface GrayImage {
  /** One byte per pixel, row-major, `width * height` long. */
  readonly data: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
}

/**
 * A bit matrix — the output of binarization and the input to every decoder.
 *
 * `true` is a *set* module, which by QR convention means DARK. Polarity is
 * resolved during binarization, not here, so a decoder never has to ask which
 * way round its input is. That question is exactly what once broke scanning
 * against an inverted symbol.
 */
export interface BitMatrix {
  /** Row-major bits, `width * height` long. */
  readonly bits: Uint8Array;
  readonly width: number;
  readonly height: number;
}

/** A point in image space. Sub-pixel, because finder centres rarely land on one. */
export interface Point {
  readonly x: number;
  readonly y: number;
}

/**
 * The symbologies this package can produce, spelled as BarcodeDetector does.
 *
 * The first four linear ones are a family rather than independent formats: UPC-A is
 * an EAN-13 whose first digit is zero, UPC-E is a compressed EAN-13, and EAN-8
 * is the same encoding at a shorter length. One decoder reads all four and
 * reports which shape it found, because that is what callers match on — a
 * lookup against a product database wants to know it has a GTIN-12 rather than
 * a GTIN-13.
 *
 * The three `databar` names are this package's own, because the BarcodeDetector specification has none for them. There are no others for the stacked kinds: a symbol printed on several rows has the name of the same symbol on one. `micro_qr_code`, `rm_qr_code` and `maxi_code` are not in the specification either, and are what the ZXing-based polyfills of that API use. `micro_pdf417` and `han_xin` are not in it either, and are spelled like those. Nor are `code_11`, `msi`, `telepen`, `code_32` and `pzn`. The last two are numbers printed as a Code 39, and have names because what comes back is the number and not what the Code 39 says.
 *
 * `dx_film_edge` is not in the specification either. Nor are the postal ones, from `usps_imb` on, which are named after the post office or by the name that they are best known by.
 */
export type BarcodeFormat =
  | `qr_code`
  | `micro_qr_code`
  | `rm_qr_code`
  | `data_matrix`
  | `aztec`
  | `pdf417`
  | `micro_pdf417`
  | `maxi_code`
  | `han_xin`
  | `ean_13`
  | `ean_8`
  | `upc_a`
  | `upc_e`
  | `code_128`
  | `code_39`
  | `code_93`
  | `codabar`
  | `itf`
  | `databar`
  | `databar_expanded`
  | `databar_limited`
  | `dx_film_edge`
  | `code_11`
  | `msi`
  | `telepen`
  | `code_32`
  | `pzn`
  | `usps_imb`
  | `postnet`
  | `planet`
  | `rm4scc`
  | `australia_post`
  | `japan_post`;

/** The data modes a QR symbol's payload is built from: the four of ISO/IEC 18004, and the Chinese mode of GB/T 18284. */
export type QrMode = `numeric` | `alphanumeric` | `byte` | `kanji` | `hanzi`;

/** One run of a QR payload, as the symbol encoded it. */
export interface QrSegment {
  readonly mode: QrMode;
  /** This segment's share of {@link QrPayload.bytes}. */
  readonly bytes: Uint8Array;
  /** The ECI assignment number in force, when the symbol declared one. */
  readonly eci?: number;
  /** The `TextDecoder` label a byte or Kanji segment was read as: declared when `eci` is set or the mode is Kanji or Hanzi, otherwise a guess. Absent when `eci` names no known character set. */
  readonly charset?: string;
}

/** FNC1 marks a payload as following an industry format: GS1 in the first position, or one named by an AIM application indicator in the second. */
export type QrFnc1 =
  | { readonly position: 1 }
  | { readonly position: 2; readonly applicationIndicator: string };

/** A symbol's place in a message split across up to 16 symbols. */
export interface QrStructuredAppend {
  /** Zero-based position of this symbol. */
  readonly index: number;
  /** Number of symbols in the message. */
  readonly total: number;
  /** XOR of every byte of the whole message, shared by its symbols. */
  readonly parity: number;
}

/** What a QR symbol carries besides its text. */
export interface QrPayload {
  /** The payload bytes. Numeric and alphanumeric data appear as ASCII, Kanji as Shift JIS, Hanzi as GB 2312, and byte data exactly as stored. */
  readonly bytes: Uint8Array;
  readonly segments: readonly QrSegment[];
  /** `false` when this runtime could not decode part of the payload in its character set. The text then holds U+FFFD there, and `bytes` still holds everything. */
  readonly textComplete: boolean;
  readonly fnc1?: QrFnc1;
  readonly structuredAppend?: QrStructuredAppend;
}

/** The four sizes of Micro QR, from 11 modules along a side to 17. */
export type MicroQrVersion = `M1` | `M2` | `M3` | `M4`;

/** What a Micro QR symbol says. The counterpart of {@link QrPayload}, whose modes it shares, and without the headers it has no room for. */
export interface MicroQrPayload extends Pick<
  QrPayload,
  "bytes" | "segments" | "textComplete"
> {
  readonly value: string;
}

/** The 32 sizes of rMQR, in modules: rows by columns. */
export type RmqrVersion =
  | `R${7 | 9}x${43 | 59 | 77 | 99 | 139}`
  | `R${11 | 13}x${27 | 43 | 59 | 77 | 99 | 139}`
  | `R${15 | 17}x${43 | 59 | 77 | 99 | 139}`;

/** What an rMQR symbol says. The counterpart of {@link QrPayload}, whose modes it shares. A message cannot be split across several symbols as it can in QR. */
export interface RmqrPayload extends Pick<
  QrPayload,
  "bytes" | "segments" | "textComplete" | "fnc1"
> {
  readonly value: string;
}

/** How a run of a Data Matrix payload was packed. */
export type DataMatrixMode =
  | `ascii`
  | `c40`
  | `text`
  | `x12`
  | `edifact`
  | `base256`;

/** One run of a Data Matrix payload, as the symbol encoded it. */
export interface DataMatrixSegment {
  readonly mode: DataMatrixMode;
  /** This segment's share of {@link DataMatrixPayload.bytes}. */
  readonly bytes: Uint8Array;
  /** The ECI assignment number in force, when the symbol declared one. */
  readonly eci?: number;
  /** The `TextDecoder` label the segment was read as: declared when `eci` is set, otherwise a guess. Absent when `eci` names no known character set. */
  readonly charset?: string;
}

/** A symbol's place in a message split across up to 16 symbols. */
export interface DataMatrixStructuredAppend {
  /** Zero-based position of this symbol. */
  readonly index: number;
  /** Number of symbols in the message. */
  readonly total: number;
  /** A number shared by the symbols of one message, and with luck by no others. Unlike QR's parity it cannot be checked against the message. */
  readonly fileId: number;
  /** QR's, which a Data Matrix has none of. */
  readonly parity?: undefined;
}

/** What a Data Matrix symbol says. The counterpart of `QrPayload`. */
export interface DataMatrixPayload {
  readonly value: string;
  /** The payload bytes, one for each character except where the character set needs more. */
  readonly bytes: Uint8Array;
  readonly segments: readonly DataMatrixSegment[];
  /** `false` when this runtime could not decode part of the payload in its character set. The text then holds U+FFFD there, and `bytes` still holds everything. */
  readonly textComplete: boolean;
  readonly fnc1?: QrFnc1;
  readonly structuredAppend?: DataMatrixStructuredAppend;
}

/** The kinds of Aztec symbol: compact ones, full-range ones, and runes, which are the middle of a compact one and hold a number up to 255. */
export type AztecKind = `compact` | `full` | `rune`;

/** How a run of an Aztec payload was packed: from one of five sets of characters, or as bytes. */
export type AztecMode =
  | `upper`
  | `lower`
  | `mixed`
  | `punct`
  | `digit`
  | `binary`;

/** One run of an Aztec payload, as the symbol encoded it. */
export interface AztecSegment {
  readonly mode: AztecMode;
  /** This segment's share of {@link AztecPayload.bytes}. */
  readonly bytes: Uint8Array;
  /** The ECI assignment number in force, when the symbol declared one. */
  readonly eci?: number;
  /** The `TextDecoder` label the segment was read as: declared when `eci` is set, otherwise a guess. Absent when `eci` names no known character set. */
  readonly charset?: string;
}

/** A symbol's place in a message split across up to 26 symbols. */
export interface AztecStructuredAppend {
  /** Zero-based position of this symbol. */
  readonly index: number;
  /** Number of symbols in the message. */
  readonly total: number;
  /** A name shared by the symbols of one message, if they were given one. */
  readonly id?: string;
  /** QR's, which an Aztec symbol has none of. */
  readonly parity?: undefined;
  /** Data Matrix's, likewise. */
  readonly fileId?: undefined;
}

/** What an Aztec symbol says. The counterpart of `QrPayload`. */
export interface AztecPayload {
  readonly value: string;
  /** The payload bytes, one for each character except where the character set needs more. */
  readonly bytes: Uint8Array;
  readonly segments: readonly AztecSegment[];
  /** `false` when this runtime could not decode part of the payload in its character set. The text then holds U+FFFD there, and `bytes` still holds everything. */
  readonly textComplete: boolean;
  readonly fnc1?: QrFnc1;
  readonly structuredAppend?: AztecStructuredAppend;
}

/** How a run of a PDF417 payload was packed. */
export type Pdf417Mode = `text` | `byte` | `numeric`;

/** One run of a PDF417 payload, as the symbol encoded it. */
export interface Pdf417Segment {
  readonly mode: Pdf417Mode;
  /** This segment's share of {@link Pdf417Payload.bytes}. */
  readonly bytes: Uint8Array;
  /** The ECI assignment number in force, when the symbol declared one. */
  readonly eci?: number;
  /** The `TextDecoder` label the segment was read as: declared when `eci` is set, otherwise a guess. Absent when `eci` names no known character set. */
  readonly charset?: string;
}

/** What a carrier needs to know of a parcel, from a MaxiCode symbol of mode 2 or 3. */
export interface MaxiCodeCarrier {
  /** Up to nine digits in mode 2, and up to six characters in mode 3, without the spaces that fill it up. */
  readonly postcode: string;
  /** The ISO 3166 number of the country, as three digits. */
  readonly country: string;
  /** What service was paid for, as three digits whose meaning is the carrier's. */
  readonly serviceClass: string;
}

/** How a run of a MaxiCode payload was packed: from one of five sets of characters, as a number of nine digits, or in the fields of a {@link MaxiCodeCarrier}. */
export type MaxiCodeSegmentMode =
  | `a`
  | `b`
  | `c`
  | `d`
  | `e`
  | `numeric`
  | `carrier`;

/** One run of a MaxiCode payload, as the symbol encoded it. */
export interface MaxiCodeSegment {
  readonly mode: MaxiCodeSegmentMode;
  /** This segment's share of {@link MaxiCodePayload.bytes}. */
  readonly bytes: Uint8Array;
  /** The ECI assignment number in force, when the symbol declared one. */
  readonly eci?: number;
  /** The `TextDecoder` label the segment was read as: declared when `eci` is set, otherwise a guess. Absent when `eci` names no known character set. */
  readonly charset?: string;
}

/** A symbol's place in a message split across up to 99,999 symbols, which is called Macro PDF417, and what it says about that message. */
export interface Pdf417StructuredAppend {
  /** Zero-based position of this symbol. */
  readonly index: number;
  /** Number of symbols in the message. Symbols do not have to say, and then only the last one shows it. */
  readonly total?: number;
  /** A name shared by the symbols of one message: digits, three to a codeword. */
  readonly id: string;
  /** Whether this symbol is marked as the last. */
  readonly isLast: boolean;
  readonly fileName?: string;
  readonly sender?: string;
  readonly addressee?: string;
  /** When the message was made, in seconds since the start of 1970. */
  readonly timestamp?: number;
  /** The length of the whole message in bytes. */
  readonly fileSize?: number;
  /** A 16-bit CRC of the whole message. It is passed on and not checked, because one symbol does not have the whole message. */
  readonly checksum?: number;
  /** QR's, which a PDF417 symbol has none of. */
  readonly parity?: undefined;
  /** Data Matrix's, likewise. */
  readonly fileId?: undefined;
}

/** What a PDF417 symbol says. The counterpart of `QrPayload`. */
export interface Pdf417Payload {
  readonly value: string;
  /** The payload bytes, one for each character except where the character set needs more. */
  readonly bytes: Uint8Array;
  readonly segments: readonly Pdf417Segment[];
  /** `false` when this runtime could not decode part of the payload in its character set. The text then holds U+FFFD there, and `bytes` still holds everything. */
  readonly textComplete: boolean;
  readonly structuredAppend?: Pdf417StructuredAppend;
}

/** What a MicroPDF417 symbol says. The counterpart of {@link Pdf417Payload}, whose ways of packing and of splitting a message it shares. */
export interface MicroPdf417Payload extends Pdf417Payload {
  /** Set if the symbol says that it stands in for a GS1-128 barcode, or for a Code 128 with FNC1 in the second position. */
  readonly fnc1?: QrFnc1;
  /** Whether the symbol says that it goes with a linear barcode next to it, which holds the rest of the message. */
  readonly isLinked: boolean;
}

/** A symbol's place in a message split across up to 8 symbols. */
export interface MaxiCodeStructuredAppend {
  /** Zero-based position of this symbol. */
  readonly index: number;
  /** Number of symbols in the message. */
  readonly total: number;
  /** QR's, which a MaxiCode symbol has none of. */
  readonly parity?: undefined;
  /** Data Matrix's, likewise. */
  readonly fileId?: undefined;
  /** And Aztec's. Nothing says which message a symbol belongs to. */
  readonly id?: undefined;
}

/** What a MaxiCode symbol says. The counterpart of `QrPayload`. */
export interface MaxiCodePayload {
  /**
   * The text. In a symbol with a {@link carrier}, its three fields come first with a group separator after each, or if the message starts as a transport label's does, `[)>` and so on to the year, straight after that.
   *
   * That is where they would be if the label were written out, and where ZXing puts them, so what parses its text parses this. The postcode of mode 3 is filled up to six characters with spaces there.
   */
  readonly value: string;
  /** The payload bytes, one for each character except where the character set needs more. */
  readonly bytes: Uint8Array;
  readonly segments: readonly MaxiCodeSegment[];
  /** `false` when this runtime could not decode part of the payload in its character set. The text then holds U+FFFD there, and `bytes` still holds everything. */
  readonly textComplete: boolean;
  /** The fields a carrier sorts by, in modes 2 and 3. */
  readonly carrier?: MaxiCodeCarrier;
  readonly structuredAppend?: MaxiCodeStructuredAppend;
}

/** How a run of a Han Xin payload was packed. The last four are for the characters of GB 18030: common ones in one of two regions, others of two bytes, and those of four. */
export type HanXinMode =
  | `numeric`
  | `text`
  | `binary`
  | `region1`
  | `region2`
  | `double_byte`
  | `four_byte`;

/** One run of a Han Xin payload, as the symbol encoded it. */
export interface HanXinSegment {
  readonly mode: HanXinMode;
  /** This segment's share of {@link HanXinPayload.bytes}. */
  readonly bytes: Uint8Array;
  /** The ECI assignment number in force, when the symbol declared one. */
  readonly eci?: number;
  /** The `TextDecoder` label the segment was read as: declared when `eci` is set, otherwise a guess. Absent when `eci` names no known character set. */
  readonly charset?: string;
}

/** What a Han Xin symbol says. The counterpart of `QrPayload`. */
export interface HanXinPayload {
  readonly value: string;
  /** The payload bytes, one for each character except where the character set needs more. */
  readonly bytes: Uint8Array;
  readonly segments: readonly HanXinSegment[];
  /** `false` when this runtime could not decode part of the payload in its character set. The text then holds U+FFFD there, and `bytes` still holds everything. */
  readonly textComplete: boolean;
  /** Set if the symbol says that it follows GS1, which is the only format it can name. */
  readonly fnc1?: QrFnc1;
}

/** What a successful decode yields. */
export interface DecodedSymbol extends Partial<
  Omit<QrPayload, "segments" | "structuredAppend">
> {
  readonly segments?: ReadonlyArray<
    | QrSegment
    | DataMatrixSegment
    | AztecSegment
    | Pdf417Segment
    | MaxiCodeSegment
    | HanXinSegment
  >;
  readonly structuredAppend?:
    | QrStructuredAppend
    | DataMatrixStructuredAppend
    | AztecStructuredAppend
    | Pdf417StructuredAppend
    | MaxiCodeStructuredAppend;
  /** The decoded payload. */
  readonly value: string;
  /**
   * The symbology that produced it, as a BarcodeDetector-compatible name.
   *
   * Shaped to match that API without depending on it: if it ever ships, a
   * compatibility layer is a rename, not a redesign. The names are its
   * spelling, not ours, which is also why `upc_a` and `ean_13` are separate
   * here despite being one symbology underneath.
   */
  readonly format: BarcodeFormat;
  /**
   * The ISO/IEC 15424 symbology identifier, for the formats where it says something the format name does not.
   *
   * `]C1` is the one that matters: a Code 128 that opens with FNC1, which makes it a GS1-128 whose value is application identifiers rather than free text.
   */
  readonly symbologyIdentifier?: string;
  /**
   * Where the symbol is, in pixels of the image passed in.
   *
   * For a QR symbol, the four outer corners of its outline, without the quiet zone. They run clockwise as seen in the image and start at the symbol's own top-left, the corner between its other two finders, so a symbol that is upside down starts at the bottom right of the image. A Data Matrix is the same, with the top-left the end of its solid left edge that is not the corner of the two. So is an Aztec symbol, with the top-left the corner nearest the one of its orientation marks that is dark all through, and a Micro QR or an rMQR, with the top-left the corner that has the finder. And so are a PDF417 and a MicroPDF417 symbol, with the top-left where the first row starts. So is a Han Xin symbol, with the bottom-left the corner whose pattern does not point outward like the other three. A MaxiCode symbol's are the corners of its rows and columns, from the one before its first module. A postal symbol's run round its bars, from the top left of the symbol the right way up.
   *
   * A linear symbol's run clockwise too, but start from the corner nearest the image's top left, whichever way up the symbol is.
   */
  readonly cornerPoints: readonly Point[];
}

/** What a QR decoder yields: a {@link DecodedSymbol} whose payload is known to be QR's. */
export interface QrSymbol
  extends
    Partial<QrPayload>,
    Pick<DecodedSymbol, "value" | "symbologyIdentifier" | "cornerPoints"> {
  readonly format: `qr_code`;
}

/**
 * What the session needs from a decoder.
 *
 * One method, deliberately. A decoder that also owned frame acquisition or
 * camera lifecycle could not be tested without a browser — and the whole point
 * of this seam is that everything below it is pure.
 *
 * Returns `null` rather than throwing when no symbol is present: a camera
 * pointed at a room sees frames without codes constantly, and that is a
 * non-event, not an error. Throwing is reserved for a genuine fault, such as an image whose data does not match its dimensions.
 */
export interface SymbolDecoder {
  decode(image: GrayImage): DecodedSymbol | null;
}

/** A `SymbolDecoder` whose symbols are known to be QR. */
export interface QrDecoder {
  decode(image: GrayImage): QrSymbol | null;
}
