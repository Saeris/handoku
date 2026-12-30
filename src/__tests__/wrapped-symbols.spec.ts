import { encodeQR } from "etiket/qr";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { createAztecDecoder } from "../aztec/index.js";
import { dataModules, shapeOf } from "../aztec/layout.js";
import { decodeModules } from "../datamatrix/decode-matrix.js";
import { createDataMatrixDecoder } from "../datamatrix/index.js";
import { placement } from "../datamatrix/placement.js";
import { SYMBOL_SIZES } from "../datamatrix/sizes.js";
import { decodeData, readFormats, fieldOf } from "../microqr/decode-matrix.js";
import { createMicroQrDecoder } from "../microqr/index.js";
import { GUESSING } from "../patches.js";
import { createQrDecoder } from "../qr/decoder.js";
import { createRmqrDecoder } from "../rmqr/index.js";
import { GUESS_COST, SHAPES } from "../shapes.js";
import type { BitMatrix, SymbolDecoder } from "../types.js";
import { encodeWithBwip as encodeAztec } from "./helpers/aztec.js";
import { encodeWithBwip as encodeDataMatrix } from "./helpers/data-matrix.js";
import {
  codewordModules,
  encodeWithBwip as encodeMicroQr,
  shapeOf as microShapeOf
} from "./helpers/micro-qr.js";
import { encodeWithBwip as encodeRmqr, formatNamed } from "./helpers/rmqr.js";
import { photograph, photographWrapped, wrap } from "./render.js";

const TEXT = `HANDOKU 7`;
const PATIENT = { timeBudgetMs: 0 };

const rowsOf = ({ bits, width, height }: BitMatrix): boolean[][] =>
  Array.from({ length: height }, (_, y) =>
    Array.from({ length: width }, (__, x) => bits[y * width + x] === 1)
  );

/** A symbol for each reader, and how it is wrapped so that no flat grid reads it. */
interface Sample {
  readonly name: string;
  readonly matrix: readonly (readonly boolean[])[];
  readonly decoder: SymbolDecoder;
  readonly turn: number;
  readonly ways: readonly number[];
}
const SAMPLES: readonly Sample[] = [
  {
    name: `QR code`,
    matrix: encodeQR(TEXT, { version: 5 }),
    decoder: createQrDecoder(PATIENT),
    turn: 0.7,
    ways: [0, 0.6, 1.1, 2.2]
  },
  {
    name: `Data Matrix`,
    matrix: rowsOf(encodeDataMatrix(TEXT, { version: `16x48` })),
    decoder: createDataMatrixDecoder(PATIENT),
    turn: 0.6,
    ways: [0, 0.4]
  },
  {
    name: `Aztec symbol`,
    matrix: rowsOf(encodeAztec(TEXT, { format: `full`, layers: 6 })),
    decoder: createAztecDecoder(PATIENT),
    turn: 0.8,
    ways: [0.1, 1.4]
  },
  {
    name: `Micro QR symbol`,
    matrix: rowsOf(encodeMicroQr(TEXT, `M4-L`)),
    decoder: createMicroQrDecoder(PATIENT),
    turn: 0.4,
    ways: [0.4, 2.2]
  },
  {
    name: `rMQR symbol`,
    matrix: rowsOf(encodeRmqr(TEXT, formatNamed(`R11x59`, `M`))),
    decoder: createRmqrDecoder(PATIENT),
    turn: 0.7,
    ways: [0, 0.15]
  }
];

const { isOn } = SHAPES;
const turnOff = (): void => {
  Object.assign(SHAPES, { isOn: false });
};

describe(`symbols wrapped round something`, () => {
  afterEach(() => {
    Object.assign(SHAPES, { isOn });
  });

  describe.runIf(isOn).each(SAMPLES)(
    `a $name`,
    ({ matrix, decoder, turn, ways }) => {
      it.each(ways)(
        `reads at an angle of %f, because nobody holds a bottle so that its label is straight`,
        (way) => {
          const image = photographWrapped(matrix, { module: 5, way, turn });
          expect(decoder.decode(image)?.value).toBe(TEXT);
          // So that it is known to be the shapes that read it.
          turnOff();
          expect(decoder.decode(image)).toBeNull();
        }
      );
    }
  );

  it.runIf(isOn).each([0, 0.4])(
    `has its corners where a Data Matrix ends at an angle of %f, though it read lying flat, because whoever crops to them would cut into it`,
    (way) => {
      const matrix = rowsOf(encodeDataMatrix(TEXT, { version: `24x24` }));
      const wrapping = { module: 5, way, turn: 0.4 };
      const image = photographWrapped(matrix, wrapping);
      const symbol = createDataMatrixDecoder(PATIENT).decode(image);
      expect(symbol?.value).toBe(TEXT);
      const off = [
        [-12, -12],
        [12, -12],
        [12, 12],
        [-12, 12]
      ].map(([x, y]) => {
        const at = wrap(x, y, 12, wrapping);
        const gaps = symbol!.cornerPoints.map((corner) =>
          Math.hypot(
            corner.x - at.x - image.width / 2,
            corner.y - at.y - image.height / 2
          )
        );
        return Math.min(...gaps) / wrapping.module;
      });
      expect(Math.max(...off)).toBeLessThan(0.3);
    }
  );

  describe.each(SAMPLES)(`a $name, with shapes turned off`, (sample) => {
    const { matrix, decoder, turn, ways } = sample;
    const width = matrix[0].length * 5;
    const height = matrix.length * 5;
    const draw = (lean: number) =>
      photograph(matrix, {
        width: width + 80,
        height: height + 80,
        corners: [
          { x: 40, y: 40 },
          { x: 40 + width, y: 40 + lean * height },
          { x: 40 + width, y: 40 + (1 - lean) * height },
          { x: 40, y: 40 + height }
        ]
      });

    it.each([0, 0.08])(
      `still reads where it is flat, seen at a slant of %f, because one grid in perspective is all that takes`,
      (lean) => {
        turnOff();
        expect(decoder.decode(draw(lean))?.value).toBe(TEXT);
      }
    );

    it(`comes to an end without a text where it is not`, () => {
      turnOff();
      const [way] = ways;
      const image = photographWrapped(matrix, { module: 5, way, turn });
      expect(decoder.decode(image)).toBeNull();
    });
  });
});

describe(`a repair in a symbol that is read through one guessed grid after another`, () => {
  it(`has to leave more in a small Data Matrix, or every guess would add to the chance of a text that is not there`, () => {
    const size = SYMBOL_SIZES.find(
      ({ rows, columns }) => rows === 10 && columns === 10
    );
    if (size === undefined) throw new Error(`There is no such size`);
    const { bits } = encodeDataMatrix(`123456`, { version: `10x10` });
    const read = (wrong: number, cost: number): string | undefined => {
      const damaged = bits.slice();
      for (const module of placement(size).filter(
        (_, bit) => bit % 8 === 0 && bit < 8 * wrong
      )) {
        damaged[module] ^= 1;
      }
      return decodeModules(damaged, size, { cost })?.value;
    };
    expect(read(2, 0)).toBe(`123456`);
    expect(read(2, GUESS_COST)).toBeUndefined();
    expect(read(1, GUESS_COST)).toBe(`123456`);
  });

  it.runIf(GUESSING.isOn)(
    `has to leave more in a Data Matrix block that is repaired by what was wrong beside it, because that is a guess on top of a guess`,
    () => {
      const size = SYMBOL_SIZES.find(
        ({ rows, columns }) => rows === 52 && columns === 52
      );
      if (size === undefined) throw new Error(`There is no such size`);
      const { bits, width } = encodeDataMatrix(TEXT, { version: `52x52` });
      const read = (rows: number, cost: number): string | undefined => {
        const damaged = bits.slice();
        for (let y = 9; y < 9 + rows; y++) {
          damaged.fill(0, y * width + 9, y * width + 28);
        }
        for (const x of [3, 11, 19]) damaged[2 * width + x] ^= 1;
        return decodeModules(damaged, size, { cost })?.value;
      };
      expect(read(15, 0)).toBe(TEXT);
      expect(read(15, GUESS_COST)).toBeUndefined();
      expect(read(13, GUESS_COST)).toBe(TEXT);
    }
  );

  it.runIf(isOn)(
    `has to leave more in a small Aztec symbol, where a bent grid may repair three codewords and not the four that a flat one may`,
    () => {
      const matrix = encodeAztec(TEXT, { format: `compact`, layers: 1 });
      const modules = [...dataModules(shapeOf(`compact`, 1)!)];
      const damage = (wrong: number): boolean[][] => {
        const bits = matrix.bits.slice();
        for (let word = 0; word < wrong; word++) {
          // The first two modules are left over from words of six.
          bits[modules[2 + 6 * (3 * word + 1)]] ^= 1;
        }
        return rowsOf({ ...matrix, bits });
      };
      const decoder = createAztecDecoder(PATIENT);
      const read = (wrong: number, turn: number): string | undefined =>
        decoder.decode(
          photographWrapped(damage(wrong), { module: 6, way: 2.2, turn })
        )?.value;
      expect(read(4, 0.01)).toBe(TEXT);
      expect(read(3, 0.7)).toBe(TEXT);
      expect(read(4, 0.7)).toBeUndefined();
    }
  );

  it(`has to leave more in a small Micro QR symbol, where a guessed grid may repair three codewords and not the four that a flat one may`, () => {
    const matrix = encodeMicroQr(`HANDO`, `M3-M`);
    const modules = codewordModules(microShapeOf(`M3-M`));
    const read = (wrong: number, cost: number): string | undefined => {
      const soft = Float32Array.from(matrix.bits, (bit) => bit * 2 - 1);
      for (let word = 0; word < wrong; word++) soft[modules[2 * word][0]] *= -1;
      const [format] = readFormats(fieldOf(soft, matrix.width), [`M3`]);
      return decodeData(soft, format, { cost })?.value;
    };
    expect(read(4, 0)).toBe(`HANDO`);
    expect(read(4, GUESS_COST)).toBeUndefined();
    expect(read(3, GUESS_COST)).toBe(`HANDO`);
  });

  it(`is not to be had in an M1, whose two check codewords can only just vouch for one reading`, () => {
    const matrix = encodeMicroQr(`12345`, `M1`);
    const soft = Float32Array.from(matrix.bits, (bit) => bit * 2 - 1);
    const [format] = readFormats(fieldOf(soft, matrix.width), [`M1`]);
    expect(decodeData(soft, format)?.value).toBe(`12345`);
    expect(decodeData(soft, format, { cost: GUESS_COST })).toBeNull();
  });

  // The two above hold for the function that decides, and these for the readers that have to tell it.
  it.runIf(isOn)(
    `is held to that by the Data Matrix reader, which alone knows how the grid came about`,
    () => {
      const size = SYMBOL_SIZES.find(
        ({ rows, columns }) => rows === 10 && columns === 10
      );
      if (size === undefined) throw new Error(`There is no such size`);
      const matrix = encodeDataMatrix(`123456`, { version: `10x10` });
      const decoder = createDataMatrixDecoder(PATIENT);
      const read = (wrong: number, turn: number): string | undefined => {
        const bits = matrix.bits.slice();
        for (let word = 0; word < wrong; word++) {
          bits[placement(size)[8 * word]] ^= 1;
        }
        const damaged = rowsOf({ ...matrix, bits });
        const wrapping = { module: 6, way: 0, turn };
        return decoder.decode(photographWrapped(damaged, wrapping))?.value;
      };
      expect(read(2, 0.01)).toBe(`123456`);
      expect(read(1, 1)).toBe(`123456`);
      expect(read(2, 1)).toBeUndefined();
    }
  );

  it.runIf(isOn)(
    `is held to that by the Micro QR reader, which alone knows how the grid came about`,
    () => {
      const matrix = encodeMicroQr(`HANDO`, `M3-M`);
      const modules = codewordModules(microShapeOf(`M3-M`));
      const decoder = createMicroQrDecoder(PATIENT);
      const read = (wrong: number, turn: number): string | undefined => {
        const bits = matrix.bits.slice();
        for (let word = 0; word < wrong; word++) {
          bits[modules[2 * word][0]] ^= 1;
        }
        const damaged = rowsOf({ ...matrix, bits });
        const wrapping = { module: 6, way: 1.5, turn };
        return decoder.decode(photographWrapped(damaged, wrapping))?.value;
      };
      expect(read(4, 0.01)).toBe(`HANDO`);
      expect(read(3, 0.8)).toBe(`HANDO`);
      expect(read(4, 0.8)).toBeUndefined();
    }
  );
});

describe.runIf(isOn)(`the corners of a symbol that is wrapped`, () => {
  it.each([
    [
      `Micro QR`,
      encodeMicroQr(`HANDOKU`, `M4-M`),
      createMicroQrDecoder(PATIENT),
      { way: 0.8, turn: 0.4 }
    ],
    [
      `Data Matrix`,
      encodeDataMatrix(`HANDOKU 7`, { version: `24x24` }),
      createDataMatrixDecoder(PATIENT),
      { way: 0.4, turn: 0.4 }
    ]
  ] as const)(
    `are those of the shape that it has and not of the flat grid that a %s one reads through, which is one or two modules off`,
    (_, matrix, decoder, curve) => {
      const wrapping = { module: 5, ...curve };
      const image = photographWrapped(rowsOf(matrix), wrapping);
      const found = decoder.decode(image)?.cornerPoints ?? [];
      const half = matrix.width / 2;
      const off = [
        [-half, -half],
        [half, -half],
        [half, half],
        [-half, half]
      ].map(([x, y], i) => {
        const at = wrap(x, y, half, wrapping);
        return Math.hypot(
          found[i].x - at.x - image.width / 2,
          found[i].y - at.y - image.height / 2
        );
      });
      expect(Math.max(...off) / wrapping.module).toBeLessThan(0.5);
    }
  );
});

/** Symbols of version 8 for texts of 140 characters that differ in two, eight rows of one and then eight of the other. */
const strips = (
  from: number,
  others: readonly (readonly [at: number, to: string])[],
  first: number
) => {
  const letters = Array.from(
    { length: 140 },
    (_, i) =>
      `ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-/`[
        (from + i * 7 + ((i * i) >> 3)) % 38
      ]
  );
  const changed = letters.slice();
  for (const [at, to] of others) changed[at] = to;
  const texts = [letters.join(``), changed.join(``)] as const;
  const [one, other] = texts.map((text) =>
    encodeQR(text, { version: 8, ecLevel: `M`, mask: 2 })
  );
  const matrix = one.map((row, y) =>
    Math.trunc((y + first) / 8) % 2 === 0 ? row : other[y]
  );
  return { matrix, texts };
};

describe.runIf(isOn)(`strips of two labels on a gentle curve`, () => {
  it.each([
    [
      `aslant`,
      { way: 0.9, turn: 0.29 },
      9,
      [
        [9, `W`],
        [113, `K`]
      ],
      2
    ],
    [
      `nearly along the rows`,
      { way: 0.4, turn: 0.32 },
      16,
      [
        [118, `K`],
        [10, `Y`]
      ],
      2
    ]
  ] as const)(
    `are not read as a text that is on neither, which a flat grid hides by making everything look a little wrong: %s`,
    (_, wrapping, from, others, first) => {
      const { matrix, texts } = strips(from, others, first);
      const image = photographWrapped(matrix, { module: 4, ...wrapping });
      const value = createQrDecoder(PATIENT).decode(image)?.value;
      expect([undefined, ...texts]).toContain(value);
    }
  );
});
