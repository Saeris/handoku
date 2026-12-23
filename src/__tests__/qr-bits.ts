/**
 * Build QR data bitstreams by hand, from the layout in ISO/IEC 18004 §7.4.
 *
 * For what etiket cannot emit: byte data in character sets other than UTF-8, segment sequences its optimiser would never choose, and streams that are malformed on purpose. Character-count widths are written as literals by the callers, so that this shares no arithmetic with the decoder it checks.
 */

/** A field: a value and how many bits it occupies. */
export type Field = readonly [value: number, width: number];

/** Concatenate fields, most significant bit first. */
export const bits = (...fields: readonly Field[]): Uint8Array => {
  const out: number[] = [];
  for (const [value, width] of fields) {
    for (let bit = width - 1; bit >= 0; bit--) {
      out.push(Math.floor(value / 2 ** bit) % 2);
    }
  }
  return Uint8Array.from(out);
};

/** A byte segment at versions 1-9. */
export const byteSegment = (...bytes: readonly number[]): Field[] => [
  [0b0100, 4],
  [bytes.length, 8],
  ...bytes.map((byte): Field => [byte, 8])
];

/** A numeric segment at versions 1-9. */
export const numericSegment = (digits: string): Field[] => [
  [0b0001, 4],
  [digits.length, 10],
  ...(digits.match(/.{1,3}/g) ?? []).map((group): Field => [
    Number(group),
    group.length * 3 + 1
  ])
];

/** A Kanji segment at versions 1-9, from its 13-bit values. */
export const kanjiSegment = (...values: readonly number[]): Field[] => [
  [0b1000, 4],
  [values.length, 8],
  ...values.map((value): Field => [value, 13])
];

/** A Hanzi segment at versions 1-9, from its 13-bit values: subset 1 is GB 2312. */
export const hanziSegment = (...values: readonly number[]): Field[] => [
  [0b1101, 4],
  [1, 4],
  [values.length, 8],
  ...values.map((value): Field => [value, 13])
];

/** An ECI header. Assignments from 128 up need the two-byte designator, marked by leading bits `10`. */
export const eciHeader = (assignment: number): Field[] =>
  assignment < 128
    ? [
        [0b0111, 4],
        [assignment, 8]
      ]
    : [
        [0b0111, 4],
        [0b10, 2],
        [assignment, 14]
      ];
