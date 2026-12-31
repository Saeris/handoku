/**
 * Reading a symbol that is not flat, by guessing what it is wrapped round.
 *
 * A label on a bottle, a page that lies open or a card that is held in the hand curves one way and stays straight the other. Neither which way nor how tightly is measured. There is a fixed list of surfaces, each with its own way to curve, tightness and depth in units of the symbol, and an entry of it is laid over the whole symbol at once. What the image settles is only the camera: where the surface is, how it is turned, how large it looks and from how close by. That follows from the patterns that are printed on every symbol of its size, all of them together, and so does one figure for how well those show through the grid. The best few by that figure are read, and error correction says whether one of them was right.
 *
 * A grid laid that way has nine numbers to find, whatever the size of the symbol, and eight if it is flat, and one more where how high the rows are is up to who prints it, as in PDF417. It cannot follow a crease or a bubble, and what is crumpled stays unread unless error correction makes up for that. In return no part of it can slide off by a module on its own, it never takes data for more than what it is there for, and it costs the same for every guess.
 *
 * All of the shapes are in this file, and {@link SHAPES} turns them off.
 */

import type { GrayImage, Point } from "./types.js";

/** The one switch for symbols that are not flat. With `isOn` set to `false` each is laid flat, in perspective, and nothing else has to change: the tests of what is bent are skipped then. */
export const SHAPES: { readonly isOn: boolean } = { isOn: true };

/** What a repair has to leave over in a symbol that is read through a guessed grid, in bits, beyond what it has to otherwise. Each guess is one more chance for random codewords to add up, and this is for up to 64 of them, so that all together are no likelier to go wrong than one reading is. What is repaired as if something lay over the symbol does not have to leave them as well: all of those repairs in one image share one allowance already, whichever grid they are made through. It only matters where there are few check codewords: no repair of a QR code leaves less than that, whichever grid it is read through. */
export const GUESS_COST = 6;

/** A surface that curves one way, as something wrapped round a cylinder does. */
export interface Shape {
  /** The way it curves, in the symbol, as a vector of length 1. */
  readonly across: number;
  readonly down: number;
  /** How far it turns from the middle of the symbol to a point half its longer side away, in radians. How deep it bends follows from that. Below 0 it is hollow. */
  readonly turn: number;
}

/** Size of an image in pixels. */
type ImageSize = Pick<GrayImage, "width" | "height">;

/** Size of a symbol in modules. */
export interface Extent {
  readonly columns: number;
  readonly rows: number;
  /** The least and the most that a symbol may be larger the way it stays straight than its size says, if that is up to who prints it, as how high the rows of a stacked symbol are is. How much it is follows with the camera. Which way it curves and how tightly does not. */
  readonly stretches?: readonly [least: number, most: number];
}

/** Where something is before a camera that has its lens over the middle of the image. The unit is half the longer side of a symbol. */
interface Pose {
  /** Where the middle of the lens is in the image. That is the middle of a photograph, and may be anywhere once it was cropped. */
  readonly centre: Point;
  /** Half the longer side of the image, in pixels. */
  readonly half: number;
  /** Where the middle of the symbol is in the image, and how many pixels one unit is there. */
  readonly x: number;
  readonly y: number;
  readonly scale: number;
  /** How the symbol is turned, as three rows of three. */
  readonly turned: Float64Array;
  /** How much of a unit of depth one pixel is worth: 1 through the distance from the lens to the image. */
  readonly lens: number;
  /** How much larger the symbol is the way it stays straight than its size says, or `null` if it is as large as that. */
  readonly stretch: number | null;
}

/** A symbol of some size and shape, as a camera sees it. */
export interface Grid extends Extent {
  /** `null` if it is flat. */
  readonly shape: Shape | null;
  /** Three rows of four, which take a point of the surface to one of the image. */
  readonly camera: Float64Array;
  /** What the camera follows from, unless the symbol is flat. */
  readonly pose: Pose | null;
}

/** A point of the symbol, in modules from its top left corner, and where it is in the image. Pixel centres are at whole and a half. */
export interface Landmark extends Point {
  readonly column: number;
  readonly row: number;
}

/** Which numbers of the camera there are to find for a flat symbol. The first of its last row is 1, and there is no depth to look at. */
const UNKNOWNS = [0, 1, 2, 4, 5, 6, 9, 10] as const;
/** What there is to find for one that is not: where its middle is, how large it is, how it is turned, how strong the lens is and where its middle is. Its shape is not among that. */
const MOVES = 9;
/** Where in that comes how much it is stretched, if that is to be found as well. */
const STRETCH = MOVES;

/** Scratch space for {@link surfaceAt}, which is called for every module. */
const POINT = new Float64Array(4);

/** Write where a point of the symbol is on its surface: 1, how far along the curve, how far across it, and how deep. In units of half the longer side, from the middle. A shape has one size and one depth: what a camera may do is to move it, turn it and look at it from closer by. */
const surfaceAt = (
  { columns, rows, shape }: Extent & { readonly shape: Shape | null },
  column: number,
  row: number
): void => {
  const half = Math.max(columns, rows) / 2;
  const u = (column - columns / 2) / half;
  const v = (row - rows / 2) / half;
  POINT[0] = 1;
  if (shape === null) {
    POINT[1] = u;
    POINT[2] = v;
    POINT[3] = 0;
    return;
  }
  const { across, down, turn } = shape;
  const along = across * u + down * v;
  const s = (along * turn) ** 2;
  // The sine of the angle and one less its cosine, by their series, which takes less than working them out.
  POINT[1] = along * (1 - (s / 6) * (1 - (s / 20) * (1 - s / 42)));
  POINT[2] = across * v - down * u;
  POINT[3] = along * along * (turn / 2) * (1 - (s / 12) * (1 - s / 30));
};

/** Where a point of the symbol is in the image. */
export const placeOn = (grid: Grid, column: number, row: number): Point => {
  surfaceAt(grid, column, row);
  const { camera: c } = grid;
  const a = POINT[1];
  const b = POINT[2];
  const z = POINT[3];
  const w = c[8] + c[9] * a + c[10] * b + c[11] * z;
  return {
    x: (c[0] + c[1] * a + c[2] * b + c[3] * z) / w,
    y: (c[4] + c[5] * a + c[6] * b + c[7] * z) / w
  };
};

/** Pixels to a module in the middle of the symbol. */
export const scaleOf = (grid: Grid): number => {
  const column = grid.columns / 2;
  const row = grid.rows / 2;
  const at = placeOn(grid, column, row);
  const right = placeOn(grid, column + 1, row);
  const below = placeOn(grid, column, row + 1);
  const area =
    (right.x - at.x) * (below.y - at.y) - (right.y - at.y) * (below.x - at.x);
  return Math.sqrt(Math.abs(area)) || 1;
};

/** Solve equations given as rows with the right side at the end, in place. `null` if they have no one answer. */
const solve = (m: Float64Array, count: number): Float64Array | null => {
  const width = count + 1;
  for (let i = 0; i < count; i++) {
    let pivot = i;
    for (let r = i + 1; r < count; r++) {
      if (Math.abs(m[r * width + i]) > Math.abs(m[pivot * width + i])) {
        pivot = r;
      }
    }
    if (Math.abs(m[pivot * width + i]) < 1e-12) return null;
    for (let k = i; k < width; k++) {
      const swapped = m[i * width + k];
      m[i * width + k] = m[pivot * width + k];
      m[pivot * width + k] = swapped;
    }
    for (let r = i + 1; r < count; r++) {
      const factor = m[r * width + i] / m[i * width + i];
      for (let k = i; k < width; k++) {
        m[r * width + k] -= factor * m[i * width + k];
      }
    }
  }
  const found = new Float64Array(count);
  for (let i = count - 1; i >= 0; i--) {
    let sum = m[i * width + count];
    for (let k = i + 1; k < count; k++) sum -= m[i * width + k] * found[k];
    found[i] = sum / m[i * width + i];
  }
  return found.every((value) => Number.isFinite(value)) ? found : null;
};

/** How much nearer than its middle the nearest part of a symbol may be, as what the camera divides by there. */
const LEAST_DEPTH = 0.12;
/** Whether the whole symbol is before the camera. */
const isInSight = (grid: Grid): boolean => {
  const { columns, rows, camera } = grid;
  for (let i = 0; i < 25; i++) {
    surfaceAt(grid, (columns * (i % 5)) / 4, (rows * Math.trunc(i / 5)) / 4);
    const depth =
      1 + camera[9] * POINT[1] + camera[10] * POINT[2] + camera[11] * POINT[3];
    if (!(depth > LEAST_DEPTH)) return false;
  }
  return true;
};

/** The numbers of a camera that say what a step does along which the surface stays straight. */
const ACROSS_CURVE = [2, 6, 10] as const;

/** The camera for a pose. */
const cameraOf = ({
  centre,
  x,
  y,
  scale,
  turned: r,
  lens,
  stretch
}: Pose): Float64Array => {
  const camera = new Float64Array(12);
  camera[0] = x;
  camera[4] = y;
  camera[8] = 1;
  for (let k = 0; k < 3; k++) {
    const depth = scale * lens * r[6 + k];
    camera[1 + k] = scale * r[k] + centre.x * depth;
    camera[5 + k] = scale * r[3 + k] + centre.y * depth;
    camera[9 + k] = depth;
  }
  for (const k of ACROSS_CURVE) camera[k] *= stretch ?? 1;
  return camera;
};

/** How far, in units of depth, a pixel of a camera as in a telephone is worth across an image so many pixels long, and the most that a lens may do. */
const LENS = { usual: 0.5, most: 1.25 } as const;

/** What each of the {@link MOVES}, and the {@link STRETCH} if there is one, does to the twelve numbers of the camera, one row for each. */
const movesOf = (
  { centre, half, scale, turned: r, lens, stretch }: Pose,
  camera: Float64Array
): Float64Array => {
  const moves = new Float64Array((MOVES + 1) * 12);
  moves[0] = 1;
  moves[12 + 4] = 1;
  for (let k = 0; k < 3; k++) {
    for (const row of [1, 5, 9]) moves[2 * 12 + row + k] = camera[row + k];
    const write = (move: number, a: number, b: number, depth: number): void => {
      const at = move * 12 + k;
      moves[at + 1] = scale * a + centre.x * depth;
      moves[at + 5] = scale * b + centre.y * depth;
      moves[at + 9] = depth;
    };
    const strength = scale * lens;
    write(3, 0, -r[6 + k], strength * r[3 + k]);
    write(4, r[6 + k], 0, -strength * r[k]);
    write(5, -r[3 + k], r[k], 0);
    moves[7 * 12 + 1 + k] = half * strength * r[6 + k];
    moves[8 * 12 + 5 + k] = half * strength * r[6 + k];
    write(6, 0, 0, (scale / half) * r[6 + k]);
  }
  if (stretch !== null) {
    for (const k of ACROSS_CURVE) {
      for (let move = 3; move < MOVES; move++) moves[move * 12 + k] *= stretch;
      moves[STRETCH * 12 + k] = camera[k];
    }
  }
  return moves;
};

/** Bring three rows of three back to being a turn, after they were moved a little. */
const straighten = (r: Float64Array): Float64Array => {
  const first = Math.hypot(r[0], r[1], r[2]);
  const x = [r[0] / first, r[1] / first, r[2] / first];
  const share = x[0] * r[3] + x[1] * r[4] + x[2] * r[5];
  const y = [r[3] - share * x[0], r[4] - share * x[1], r[5] - share * x[2]];
  const second = Math.hypot(y[0], y[1], y[2]);
  for (let k = 0; k < 3; k++) y[k] /= second;
  return Float64Array.of(
    ...x,
    ...y,
    x[1] * y[2] - x[2] * y[1],
    x[2] * y[0] - x[0] * y[2],
    x[0] * y[1] - x[1] * y[0]
  );
};

/** What is nearest to a number of those that there may be. */
const within = (
  value: number,
  [least, most]: readonly [number, number] = [value, value]
): number => Math.max(least, Math.min(most, value));

/** The same grid with what there is to find moved by so much. A flat one has the numbers of its camera moved, and one that is not its pose. */
const movedBy = (grid: Grid, by: Float64Array): Grid => {
  const { pose } = grid;
  if (pose === null) {
    const camera = grid.camera.slice();
    for (const [k, unknown] of UNKNOWNS.entries()) camera[unknown] += by[k];
    return { ...grid, camera };
  }
  const { centre, half, turned: r } = pose;
  const [dx, dy, larger, a, b, c, stronger, right, down] = by;
  const next: Pose = {
    centre: { x: centre.x + right * half, y: centre.y + down * half },
    half,
    x: pose.x + dx,
    y: pose.y + dy,
    scale: pose.scale * Math.exp(Math.max(-0.5, Math.min(0.5, larger))),
    turned: straighten(
      r.map((value, i) => {
        const k = i % 3;
        if (i < 3) return value + b * r[6 + k] - c * r[3 + k];
        if (i < 6) return value + c * r[k] - a * r[6 + k];
        return value + a * r[3 + k] - b * r[k];
      })
    ),
    lens: Math.max(0, Math.min(LENS.most / half, pose.lens + stronger / half)),
    stretch:
      pose.stretch &&
      within(
        pose.stretch * Math.exp(Math.max(-0.5, Math.min(0.5, by[STRETCH]))),
        grid.stretches
      )
  };
  return { ...grid, pose: next, camera: cameraOf(next) };
};

/** Turns what a point does to the twelve numbers of a camera into what it does to those that there are to find. */
const createSlopes = ({
  camera,
  pose
}: Grid): ((slopes: Float64Array, slope: Float64Array) => void) => {
  if (pose === null) {
    return (slopes, slope) => {
      for (let k = 0; k < slope.length; k++) slope[k] = slopes[UNKNOWNS[k]];
    };
  }
  const moves = movesOf(pose, camera);
  return (slopes, slope) => {
    for (let k = 0; k < slope.length; k++) {
      let sum = 0;
      for (let i = 0; i < 12; i++) sum += moves[k * 12 + i] * slopes[i];
      slope[k] = sum;
    }
  };
};
const unknownsIn = ({ pose }: Grid): number => {
  if (pose === null) return UNKNOWNS.length;
  return pose.stretch === null ? MOVES : MOVES + 1;
};

/** How strongly a number that the landmarks do not settle is held at 0. */
const HOLD = 1e-6;

/** The flat grid that comes nearest to all of the landmarks together. */
const flatThrough = (
  extent: Extent,
  landmarks: readonly Landmark[]
): Grid | null => {
  const { columns, rows } = extent;
  const count = UNKNOWNS.length;
  const width = count + 1;
  // Measured from their middle and in units of their spread, to keep the equations well conditioned.
  const middle = { x: 0, y: 0 };
  for (const { x, y } of landmarks) {
    middle.x += x / landmarks.length;
    middle.y += y / landmarks.length;
  }
  const spread = Math.max(
    1,
    ...landmarks.map(({ x, y }) => Math.hypot(x - middle.x, y - middle.y))
  );

  const equations = new Float64Array(count * width);
  const terms = new Float64Array(12);
  const add = (at: number, goal: number): void => {
    terms.fill(0);
    for (let k = 0; k < 4; k++) {
      terms[at + k] = POINT[k];
      terms[8 + k] = -goal * POINT[k];
    }
    for (let i = 0; i < count; i++) {
      const term = terms[UNKNOWNS[i]];
      if (term === 0) continue;
      for (let j = 0; j < count; j++) {
        equations[i * width + j] += term * terms[UNKNOWNS[j]];
      }
      equations[i * width + count] += term * goal;
    }
  };
  for (const { column, row, x, y } of landmarks) {
    surfaceAt({ columns, rows, shape: null }, column, row);
    add(0, (x - middle.x) / spread);
    add(4, (y - middle.y) / spread);
  }
  for (let i = 0; i < count; i++) {
    equations[i * width + i] += HOLD * landmarks.length;
  }
  const found = solve(equations, count);
  if (found === null) return null;

  const camera = new Float64Array(12);
  camera[8] = 1;
  for (const [i, unknown] of UNKNOWNS.entries()) camera[unknown] = found[i];
  for (let k = 0; k < 4; k++) {
    camera[k] = camera[k] * spread + middle.x * camera[8 + k];
    camera[4 + k] = camera[4 + k] * spread + middle.y * camera[8 + k];
  }
  return { ...extent, shape: null, camera, pose: null };
};

/** The product of two turns, each as three rows of three. */
const times = (a: Float64Array, b: Float64Array): Float64Array =>
  a.map((_, i) => {
    const row = i - (i % 3);
    const k = i % 3;
    return a[row] * b[k] + a[row + 1] * b[3 + k] + a[row + 2] * b[6 + k];
  });

/** Lay a surface so that it touches a flat grid at one point of the symbol, and is as large and turned the same way there. */
const touching = (
  { width, height }: ImageSize,
  flat: Grid,
  shape: Shape,
  column: number,
  row: number,
  usual: number
): Grid | null => {
  const { columns, rows, stretches, camera: c } = flat;
  const { across, down, turn } = shape;
  const centre = { x: width / 2, y: height / 2 };
  const half = Math.max(width, height) / 2;
  const lens = usual / half;
  surfaceAt(flat, column, row);
  const [, u, v] = POINT;
  const depth = c[8] + c[9] * u + c[10] * v;
  const x = (c[0] + c[1] * u + c[2] * v) / depth;
  const y = (c[4] + c[5] * u + c[6] * v) / depth;

  // Turn the camera until it looks straight at the point.
  const dx = (x - centre.x) * lens;
  const dy = (y - centre.y) * lens;
  const far = Math.hypot(dx, dy, 1);
  const [ax, ay, az] = [dx / far, dy / far, 1 / far];
  const less = 1 / (1 + az);
  const aim = Float64Array.of(
    1 - ax * ax * less,
    -ax * ay * less,
    ax,
    -ax * ay * less,
    1 - ay * ay * less,
    ay,
    -ax,
    -ay,
    az
  );
  const m11 = far * (aim[0] - dx * aim[6]);
  const m12 = far * (aim[1] - dx * aim[7]);
  const m21 = far * (aim[3] - dy * aim[6]);
  const m22 = far * (aim[4] - dy * aim[7]);
  const size = m11 * m22 - m12 * m21;
  const straight = (alongX: number, alongY: number): [number, number] => [
    (m22 * alongX - m12 * alongY) / size,
    (m11 * alongY - m21 * alongX) / size
  ];
  // A module to the right and one down as it sees them. What is turned away looks shorter one way and as long the other.
  let [p1, p2] = straight((c[1] - x * c[9]) / depth, (c[5] - y * c[9]) / depth);
  let [q1, q2] = straight(
    (c[2] - x * c[10]) / depth,
    (c[6] - y * c[10]) / depth
  );
  let stretch: number | null = null;
  if (stretches) {
    // It looks longer one way than the other because it is, as far as anyone knows yet, and not because it is turned away.
    const [a1, a2] = [across * p1 + down * q1, across * p2 + down * q2];
    const [b1, b2] = [across * q1 - down * p1, across * q2 - down * p2];
    stretch = within(Math.hypot(b1, b2) / Math.hypot(a1, a2), stretches);
    [p1, p2] = [
      across * a1 - (down * b1) / stretch,
      across * a2 - (down * b2) / stretch
    ];
    [q1, q2] = [
      down * a1 + (across * b1) / stretch,
      down * a2 + (across * b2) / stretch
    ];
  }
  const square = p1 * p1 + p2 * p2 + q1 * q1 + q2 * q2;
  const area = p1 * q2 - p2 * q1;
  const longest = Math.sqrt(
    (square + Math.sqrt(Math.max(0, square * square - 4 * area * area))) / 2
  );
  let p3 = Math.sqrt(Math.max(0, 1 - (p1 * p1 + p2 * p2) / longest ** 2));
  let q3 = Math.sqrt(Math.max(0, 1 - (q1 * q1 + q2 * q2) / longest ** 2));
  if (p1 * q1 + p2 * q2 > 0) q3 = -q3;
  // It may be turned that much either way, and what gets smaller says which.
  if (p3 * c[9] + q3 * c[10] < 0) [p3, q3] = [-p3, -q3];
  const seen = straighten(
    Float64Array.of(p1, p2, p3 * longest, q1, q2, q3 * longest, 0, 0, 0)
  );

  // The same for the surface itself at that point.
  const angle = (across * u + down * v) * turn;
  const [sine, cosine] = [Math.sin(angle), Math.cos(angle)];
  const surface = straighten(
    Float64Array.of(
      across * cosine,
      -down,
      across * sine,
      down * cosine,
      across,
      down * sine,
      0,
      0,
      0
    )
  );
  // Each has a direction to a row, so one of them is turned over by reading it by columns.
  const upright = seen.map((_, i) => seen[(i % 3) * 3 + Math.trunc(i / 3)]);
  const turned = times(aim, times(upright, surface));

  surfaceAt({ columns, rows, shape }, column, row);
  const unit = longest * lens;
  const [mx, my, mz] = [ax, ay, az].map(
    (at, i) =>
      at -
      unit *
        (turned[3 * i] * POINT[1] +
          turned[3 * i + 1] * POINT[2] * (stretch ?? 1) +
          turned[3 * i + 2] * POINT[3])
  );
  if (!(mz > LEAST_DEPTH)) return null;
  const pose: Pose = {
    centre,
    half,
    x: centre.x + mx / mz / lens,
    y: centre.y + my / mz / lens,
    scale: longest / mz,
    turned,
    lens,
    stretch
  };
  return { ...flat, shape, pose, camera: cameraOf(pose) };
};

/** Rounds of moving a surface to its landmarks, and how strongly the lens is held at what is usual meanwhile. */
const LANDMARK_ROUNDS = 8;
const HOLDS = [
  [6, 0.02],
  [7, 0.002],
  [8, 0.002]
] as const;

/** The grid of a symbol of this shape that comes nearest to all of the landmarks together, or `null` if none does that a camera could see. The shape stays as it is, and only the camera is moved. `lens` is how strong a lens to begin with. How near that comes is not handed on, because shapes must not be put in order or chosen by it: a few landmarks are met about as well by many shapes. {@link layShapes} goes by how the patterns show. */
export const gridThrough = (
  image: ImageSize,
  extent: Extent,
  shape: Shape | null,
  landmarks: readonly Landmark[],
  rounds = LANDMARK_ROUNDS,
  lens: number = LENS.usual
): Grid | null => {
  const flat = flatThrough(extent, landmarks);
  if (flat === null) return null;
  if (shape === null) return isInSight(flat) ? flat : null;
  let column = 0;
  let row = 0;
  for (const landmark of landmarks) {
    column += landmark.column / landmarks.length;
    row += landmark.row / landmarks.length;
  }
  let grid = touching(image, flat, shape, column, row, lens);
  if (grid === null) return null;

  const count = unknownsIn(grid);
  const width = count + 1;
  const slopes = new Float64Array(12);
  const slope = new Float64Array(count);
  let least = Infinity;
  let best = grid;
  let pull = new Float64Array(0);
  let caution = 1e-3;
  for (let round = 0; round < rounds; round++) {
    const { camera: c } = grid;
    const slopesFor = createSlopes(grid);
    const equations = new Float64Array(count * width);
    let sum = 0;
    for (const landmark of landmarks) {
      const at = placeOn(grid, landmark.column, landmark.row);
      const depth: number =
        c[8] + c[9] * POINT[1] + c[10] * POINT[2] + c[11] * POINT[3];
      for (const isDown of [false, true]) {
        const off = isDown ? landmark.y - at.y : landmark.x - at.x;
        sum += off * off;
        slopes.fill(0);
        for (let k = 0; k < 4; k++) {
          slopes[(isDown ? 4 : 0) + k] = POINT[k] / depth;
          slopes[8 + k] = (-(isDown ? at.y : at.x) * POINT[k]) / depth;
        }
        slopesFor(slopes, slope);
        for (let k = 0; k < count; k++) {
          for (let l = k; l < count; l++) {
            equations[k * width + l] += slope[k] * slope[l];
          }
          equations[k * width + count] += slope[k] * off;
        }
      }
    }
    if (sum < least) {
      if (sum > 0.999 * least) {
        best = grid;
        break;
      }
      least = sum;
      best = grid;
      pull = equations;
      caution /= 5;
    } else {
      caution *= 10;
      if (caution > 10) break;
    }
    const damped = pull.slice();
    for (let k = 0; k < count; k++) {
      for (let l = 0; l < k; l++) damped[k * width + l] = damped[l * width + k];
      damped[k * width + k] = damped[k * width + k] * (1 + caution) + 1e-9;
    }
    for (const [k, hold] of HOLDS) {
      damped[k * width + k] +=
        hold * landmarks.length * (best.pose?.scale ?? 1) ** 2;
    }
    const by = solve(damped, count);
    if (by === null) break;
    grid = movedBy(best, by);
    if (!isInSight(grid)) break;
  }
  return isInSight(best) ? best : null;
};

/** Grey level between pixels, whose centres are at whole and a half. */
export const grayAt = (
  { data, width, height }: GrayImage,
  px: number,
  py: number
): number => {
  let x = px - 0.5;
  let y = py - 0.5;
  // Asked this way round, a place that is not a number is one in the image.
  if (!(x > 0)) x = 0;
  else if (x > width - 1.001) x = width - 1.001;
  if (!(y > 0)) y = 0;
  else if (y > height - 1.001) y = height - 1.001;
  const left = Math.trunc(x);
  const top = Math.trunc(y);
  const fx = x - left;
  const at = top * width + left;
  const below = at + width;
  const upper = data[at] + (data[at + 1] - data[at]) * fx;
  const lower = data[below] + (data[below + 1] - data[below]) * fx;
  return upper + (lower - upper) * (y - top);
};

/** How far from the middle of a module it is looked at. Averaging most of it is what survives specks and worn print, and places near its edges are what notice a grid that is slightly off. */
const SPREAD = 0.28;

/** Average grey level of every module, row by row. */
export const sampleGrid = (image: GrayImage, grid: Grid): Float32Array => {
  const { columns, rows } = grid;
  const grays = new Float32Array(columns * rows);
  for (let row = 0; row < rows; row++) {
    let { x, y } = placeOn(grid, 0.5, row + 0.5);
    for (let column = 0; column < columns; column++) {
      const right = placeOn(grid, column + 1.5, row + 0.5);
      const below = placeOn(grid, column + 0.5, row + 1.5);
      const ux = (right.x - x) * SPREAD;
      const uy = (right.y - y) * SPREAD;
      const vx = (below.x - x) * SPREAD;
      const vy = (below.y - y) * SPREAD;
      let sum = 0;
      for (let b = -1; b <= 1; b++) {
        for (let a = -1; a <= 1; a++) {
          sum += grayAt(image, x + a * ux + b * vx, y + a * uy + b * vy);
        }
      }
      grays[row * columns + column] = sum / 9;
      ({ x, y } = right);
    }
  }
  return grays;
};

/** Places in modules beside each other of which one is dark and the other light on every symbol of a size, as `x, y` in the dark one, `x, y` in the light one, and how much they count. Comparing neighbours makes this indifferent to shadows. */
export type Pairs = Float64Array;
const PAIR = 5;

/**
 * The pairs for a size, taken evenly from all over it: about `most`, but all of them while there are less than twice as many, because the step from one to the next is odd.
 *
 * `colourOf` says what is printed on every symbol of the size, 1 for dark, 0 for light and anything else for what differs from one to the next, and is asked about the modules just outside it as well. `weightOf` says how much a module counts, and where `thinningOf` is 3 one in three pairs is kept and counts for all of them.
 */
export const pairsOf = (
  { columns, rows }: Extent,
  colourOf: (column: number, row: number) => number,
  most: number,
  weightOf: (column: number, row: number) => number = () => 1,
  thinningOf: (column: number, row: number) => number = () => 1
): Pairs => {
  const pairs: number[][] = [];
  let seen = 0;
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < columns; x++) {
      if (colourOf(x, y) !== 1) continue;
      const beside: ReadonlyArray<readonly [number, number]> = [
        [x + 1, y],
        [x - 1, y],
        [x, y + 1],
        [x, y - 1]
      ];
      for (const [lightX, lightY] of beside) {
        if (colourOf(lightX, lightY) !== 0) continue;
        for (const at of [0.5 - SPREAD, 0.5 + SPREAD]) {
          const thinning = thinningOf(x, y);
          if (seen++ % thinning > 0) continue;
          const weight = thinning * weightOf(x, y);
          pairs.push([x + at, y + at, lightX + at, lightY + at, weight]);
        }
      }
    }
  }
  // The step is odd so that it does not keep to one side of the modules.
  const step = 2 * Math.trunc(pairs.length / most / 2) + 1;
  return Float64Array.from(pairs.filter((_, i) => i % step === 0).flat());
};

/** A grid, and how well what is printed on every symbol shows through all of it, from about 0 for no relation to 1. */
export interface Settled {
  readonly grid: Grid;
  readonly score: number;
}

/** What the image is asked at each place of a pair: how light it is there, and to either side of it both ways. */
const LOOKS = {
  x: Float64Array.of(0, 1, -1, 0, 0),
  y: Float64Array.of(0, 0, 0, 1, -1)
} as const;
/** The most rounds, unless fewer are asked for. Most are done after four or five. */
const ROUNDS = 12;
/** How far to either side that is, in modules: far while the grid may be half a module off, and then near. */
const REACH = { first: 0.5, least: 0.2, shrink: 0.8 } as const;
/** An improvement that is too small to go on for. */
const LITTLE = 0.004;
/** How cautiously to move: at first, at the least and at the most. */
const CAUTION = { first: 0.01, least: 0.001, most: 100 } as const;

/**
 * Move the camera to where the patterns show best.
 *
 * All pairs of all patterns pull on the same few numbers, each by how much of its contrast is missing, up to all of it, so that a glint or a scratch on one pattern does not outvote the others.
 */
export const settle = (
  image: GrayImage,
  start: Grid,
  pairs: Pairs,
  /** Difference in brightness between dark and light. */
  contrast: number,
  /** The most rounds of moving it, the first of which only looks at where it is. */
  rounds = ROUNDS
): Settled => {
  const count = unknownsIn(start);
  const width = count + 1;
  const scale = scaleOf(start);
  // Where on the surface each place is, which moving the camera does not change.
  const places = new Float64Array((pairs.length / PAIR) * 8);
  let weights = 0;
  for (let i = 0, to = 0; i < pairs.length; i += PAIR, to += 8) {
    surfaceAt(start, pairs[i], pairs[i + 1]);
    places.set(POINT, to);
    surfaceAt(start, pairs[i + 2], pairs[i + 3]);
    places.set(POINT, to + 4);
    weights += pairs[i + 4];
  }

  const { data } = image;
  const right = image.width - 1.001;
  const bottom = image.height - 1.001;
  const slopes = new Float64Array(12);
  const slope = new Float64Array(count);
  const { x: lookX, y: lookY } = LOOKS;
  const looks = new Float64Array(lookX.length);
  let best: Settled = { grid: start, score: -Infinity };
  let pull = new Float64Array(0);
  let { grid } = best;
  let caution: number = CAUTION.first;
  let reach: number = REACH.first;

  for (let round = 0; round < rounds; round++) {
    const { camera: c } = grid;
    const slopesFor = createSlopes(grid);
    const equations = new Float64Array(count * width);
    const h = Math.max(0.5, reach * scale);
    let sum = 0;
    for (let i = 0, from = 0; i < pairs.length; i += PAIR, from += 8) {
      slopes.fill(0);
      let difference = 0;
      for (let end = 0; end < 2; end++) {
        const at = from + 4 * end;
        const a = places[at + 1];
        const b = places[at + 2];
        const z = places[at + 3];
        const w = c[8] + c[9] * a + c[10] * b + c[11] * z;
        const x = (c[0] + c[1] * a + c[2] * b + c[3] * z) / w;
        const y = (c[4] + c[5] * a + c[6] * b + c[7] * z) / w;
        // This is where the time goes, so it does what `grayAt` does without a call for each.
        for (let look = 0; look < looks.length; look++) {
          let px = x - 0.5 + h * lookX[look];
          let py = y - 0.5 + h * lookY[look];
          if (!(px > 0)) px = 0;
          else if (px > right) px = right;
          if (!(py > 0)) py = 0;
          else if (py > bottom) py = bottom;
          const left = Math.trunc(px);
          const top = Math.trunc(py);
          const fx = px - left;
          const above = top * image.width + left;
          const below = above + image.width;
          const upper = data[above] + (data[above + 1] - data[above]) * fx;
          const lower = data[below] + (data[below + 1] - data[below]) * fx;
          looks[look] = upper + (lower - upper) * (py - top);
        }
        const sign = (end === 0 ? -1 : 1) / contrast;
        difference += sign * looks[0];
        const part = sign / (2 * h * w);
        const alongX = part * (looks[1] - looks[2]);
        const alongY = part * (looks[3] - looks[4]);
        const back = -(alongX * x + alongY * y);
        for (let k = 0; k < 4; k++) {
          const place = places[at + k];
          slopes[k] += alongX * place;
          slopes[4 + k] += alongY * place;
          slopes[8 + k] += back * place;
        }
      }
      const weight = pairs[i + 4];
      sum += weight * Math.max(-1, Math.min(1, difference));
      if (difference >= 1) continue;
      const missing = weight * Math.min(1, 1 - difference);
      slopesFor(slopes, slope);
      for (let k = 0; k < count; k++) {
        const weighted = weight * slope[k];
        for (let l = k; l < count; l++) {
          equations[k * width + l] += weighted * slope[l];
        }
        equations[k * width + count] += slope[k] * missing;
      }
    }

    const score = sum / weights;
    const gain = score - best.score;
    if (gain > 0) {
      best = { grid, score };
      if (gain < LITTLE && round > 1) break;
      pull = equations;
      caution = Math.max(CAUTION.least, caution / 5);
      reach = Math.max(REACH.least, reach * REACH.shrink);
    } else {
      caution *= 10;
      if (caution > CAUTION.most) break;
    }

    const damped = pull.slice();
    for (let k = 0; k < count; k++) {
      for (let l = 0; l < k; l++) damped[k * width + l] = damped[l * width + k];
      damped[k * width + k] = damped[k * width + k] * (1 + caution) + 1e-9;
    }
    const by = solve(damped, count);
    if (by === null) break;
    grid = movedBy(best.grid, by);
    if (!isInSight(grid)) break;
  }
  return best;
};

/** How far to either side of an edge it is looked for, in modules, and at how many places. */
const BESIDE_EDGE = 0.45;
const ALONG_EDGE = 10;
/** The least of the contrast that has to be there for an edge to count, and how far off one may be, in modules, before it counts for less. */
const CLEAR_EDGE = 0.25;
const FAR_OFF = 0.15;
const EDGE_PASSES = 3;

/** Places on edges that are printed on every symbol of a size, as `x, y`, how far it is from there into the light, `x, y` again and square to the edge, and how much they count. It is as far into the dark the other way. */
export type Edges = Float64Array;

/** The edges between the modules of some pairs. */
const edgesOf = (pairs: Pairs): Edges => {
  const edges = new Float64Array(pairs.length);
  for (let i = 0; i < pairs.length; i += PAIR) {
    const isAcross = pairs[i + 1] === pairs[i + 3];
    const from = pairs[i + (isAcross ? 0 : 1)];
    const to = pairs[i + (isAcross ? 2 : 3)];
    const along = pairs[i + (isAcross ? 1 : 0)];
    const edge = Math.max(Math.floor(from), Math.floor(to));
    const side = from < to ? BESIDE_EDGE : -BESIDE_EDGE;
    edges.set(isAcross ? [edge, along, side, 0] : [along, edge, 0, side], i);
    edges[i + 4] = pairs[i + 4];
  }
  return edges;
};

/** What else to allow for when a grid is moved to edges. */
interface EdgeOptions {
  /** That all that is dark is wider or narrower than it should be, by as much everywhere, because ink has spread or has not taken. */
  readonly mayBleed?: boolean;
  /** That there is too little to tell how strong the lens is, so that it stays as it is. */
  readonly isLensHeld?: boolean;
  /** A pattern that may be printed wider or higher than it should be for the size of the modules. It counts for where the symbol is and how it leans, and next to nothing for how large it is. */
  readonly loose?: Loose;
}

/** So many of the edges, from the first on, that are of one pattern, and the middle of it. */
interface Loose {
  readonly count: number;
  readonly column: number;
  readonly row: number;
}
const NOTHING_LOOSE: Loose = { count: 0, column: 0, row: 0 };
/** How hard a loose pattern is pulled to the size it should be, as a share of how hard its edges pull. Most are printed at about that size, and where little else shows, as in blur, nothing would keep it from any other. */
const TO_SIZE = 0.03;

/** How much wider and higher than they should be the loose edges are. */
type Excess = readonly [wider: number, higher: number];

/** A grid that was moved to some edges, and how much more there is of that than before. */
interface Moved {
  readonly grid: Grid;
  readonly more: Excess;
}

/** What to add to the equation of an unknown so that it stays where it is, next to which all that the edges pull with is nothing. */
const HELD = 1e12;

/** Move a grid once towards where some edges are, or return `null` if that leads nowhere. */
const moveToEdges = (
  image: GrayImage,
  grid: Grid,
  edges: Edges,
  contrast: number,
  excess: Excess,
  { mayBleed = false, isLensHeld = false, loose }: EdgeOptions
): Moved | null => {
  const moves = unknownsIn(grid);
  const sized = moves + (mayBleed ? 1 : 0);
  const count = sized + (loose === undefined ? 0 : 2);
  const width = count + 1;
  const slopesFor = createSlopes(grid);
  const slope = new Float64Array(moves);
  const terms = new Float64Array(count);
  const slopes = new Float64Array(12);
  const equations = new Float64Array(count * width);
  const most = FAR_OFF * scaleOf(grid);
  for (let i = 0; i < edges.length; i += PAIR) {
    const [column, row, across, down, counts] = edges.subarray(i, i + PAIR);
    const inDark = placeOn(grid, column - across, row - down);
    const inLight = placeOn(grid, column + across, row + down);
    const dx = inLight.x - inDark.x;
    const dy = inLight.y - inDark.y;
    const step = 1 / (ALONG_EDGE - 1);
    const dark = grayAt(image, inDark.x, inDark.y);
    const light = grayAt(image, inLight.x, inLight.y);
    if (!(light - dark > CLEAR_EDGE * contrast)) continue;
    let sum = (dark + light) / 2;
    for (let k = 1; k < ALONG_EDGE - 1; k++) {
      const share = k * step;
      sum += grayAt(image, inDark.x + share * dx, inDark.y + share * dy);
    }
    const share = (dark + light - 2 * sum * step) / (2 * (light - dark));
    const off = Math.max(-0.5, Math.min(0.5, share));

    // Along the edge it shows nothing, so only what is square to it counts.
    const aside = 0.2 / Math.hypot(across, down);
    const before = placeOn(grid, column + aside * down, row - aside * across);
    const after = placeOn(grid, column - aside * down, row + aside * across);
    const length = Math.hypot(after.x - before.x, after.y - before.y);
    const nx = (after.y - before.y) / length;
    const ny = (before.x - after.x) / length;
    const span = dx * nx + dy * ny;
    const goal = off * span;
    const { x, y } = placeOn(grid, column, row);
    const { camera: c } = grid;
    const depth = c[8] + c[9] * POINT[1] + c[10] * POINT[2] + c[11] * POINT[3];
    for (let k = 0; k < 4; k++) {
      slopes[k] = (nx * POINT[k]) / depth;
      slopes[4 + k] = (ny * POINT[k]) / depth;
      slopes[8 + k] = -((nx * x + ny * y) * POINT[k]) / depth;
    }
    const weight = counts * Math.min(1, most / Math.abs(goal));
    slopesFor(slopes, slope);
    terms.set(slope);
    if (mayBleed) terms[moves] = span / (2 * Math.hypot(across, down));
    if (loose !== undefined) {
      const isLoose = i < loose.count * PAIR;
      const wider = isLoose ? (column - loose.column) / BESIDE_EDGE : 0;
      const higher = isLoose ? (row - loose.row) / BESIDE_EDGE : 0;
      const right = placeOn(grid, column + BESIDE_EDGE, row);
      const below = placeOn(grid, column, row + BESIDE_EDGE);
      terms[sized] = wider * (nx * (right.x - x) + ny * (right.y - y));
      terms[sized + 1] = higher * (nx * (below.x - x) + ny * (below.y - y));
    }
    for (let k = 0; k < count; k++) {
      const weighted = weight * terms[k];
      for (let l = 0; l < count; l++) {
        equations[k * width + l] += weighted * terms[l];
      }
      equations[k * width + count] += weighted * goal;
    }
  }
  for (let k = 0; k < count; k++) {
    equations[k * width + k] = equations[k * width + k] * 1.001 + 1e-9;
  }
  if (loose !== undefined) {
    for (const [i, before] of excess.entries()) {
      const k = sized + i;
      const pull = TO_SIZE * equations[k * width + k];
      equations[k * width + k] += pull;
      equations[k * width + count] -= pull * before;
    }
  }
  if (isLensHeld && grid.pose !== null) {
    for (const [k] of HOLDS) equations[k * width + k] += HELD;
  }
  const by = solve(equations, count);
  if (by === null) return null;
  const moved = movedBy(grid, by.subarray(0, moves));
  if (!isInSight(moved)) return null;
  const [wider, higher] = loose === undefined ? [0, 0] : by.subarray(sized);
  return { grid: moved, more: [wider, higher] };
};

/** The same grid, moved to where some edges are, and the edges as they are printed: with the loose ones among them as wide and as high as they turn out to be. */
export const settleOnLines = (
  image: GrayImage,
  start: Grid,
  edges: Edges,
  contrast: number,
  passes = EDGE_PASSES,
  options: EdgeOptions = {}
): { readonly grid: Grid; readonly edges: Edges } => {
  const { count, column, row } = options.loose ?? NOTHING_LOOSE;
  const printed = edges.slice();
  let grid = start;
  let excess: Excess = [0, 0];
  for (let pass = 0; pass < passes; pass++) {
    const moved = moveToEdges(image, grid, printed, contrast, excess, options);
    if (moved === null) break;
    grid = moved.grid;
    const [wider, higher] = moved.more;
    excess = [excess[0] + wider, excess[1] + higher];
    for (let i = 0; i < count * PAIR; i += PAIR) {
      printed[i] += wider * (printed[i] - column);
      printed[i + 1] += higher * (printed[i + 1] - row);
      printed[i + 2] *= 1 + wider;
      printed[i + 3] *= 1 + higher;
    }
  }
  return { grid, edges: printed };
};

/**
 * The same grid, moved to where the edges of the patterns are.
 *
 * In a clear image a grid can be off by a fifth of a module and every module of the patterns still shows in full, so {@link settle} leaves it there. Where nothing is printed at the far corner of a symbol, that puts the corner most of a module off. An edge between a dark and a light module says to a tenth of a pixel where it is: the darker it is between the two on the whole, the farther it lies towards the light one. Again all of them pull on the camera together.
 */
export const settleOnEdges = (
  image: GrayImage,
  start: Grid,
  pairs: Pairs,
  contrast: number,
  passes = EDGE_PASSES
): Grid => settleOnLines(image, start, edgesOf(pairs), contrast, passes).grid;

/** Settle a grid that is only sure in one part of the symbol, on that and then on more and more round it. Each of `steps` holds the pairs of the last and those further out. Each step ends on the edges, because what is a little off in one part is far off in the next. `passes` says how often the grid is moved to them. If `expired` turns true, it stops with the step that it is at. */
export const settleOutwards = (
  image: GrayImage,
  start: Grid,
  steps: readonly Pairs[],
  contrast: number,
  expired: () => boolean,
  passes = EDGE_PASSES
): Settled => {
  let settled: Settled = { grid: start, score: 0 };
  for (const pairs of steps) {
    if (expired()) break;
    settled = settle(image, settled.grid, pairs, contrast);
    if (expired()) break;
    const grid = settleOnEdges(image, settled.grid, pairs, contrast, passes);
    settled = { ...settled, grid };
  }
  return settled;
};

/** The farthest that two grids of one size are apart anywhere, in modules. */
export const apart = (one: Grid, other: Grid): number => {
  const { columns, rows } = one;
  let most = 0;
  for (let i = 0; i < 49; i++) {
    const column = (columns * (i % 7)) / 6;
    const row = (rows * Math.trunc(i / 7)) / 6;
    const a = placeOn(one, column, row);
    const b = placeOn(other, column, row);
    most = Math.max(most, Math.hypot(a.x - b.x, a.y - b.y));
  }
  return most / scaleOf(one);
};

/** The patterns show this well through a grid that is right in an image with nothing wrong with it. */
const CLEARLY = 0.9;
/** How much better they have to show through one shape than through another for it to be the likelier. */
const BETTER = 0.03;

/** The list. There are so many ways for a symbol to curve, over half a turn, as the other half is the same again. For each there are so many turns up to the tightest, bulging and hollow. The ends of a symbol that curves more tightly are out of sight. It is the same list for every image, and what is on it is laid as it is: between two entries there is nothing. */
const WAYS = 16;
const TURNS = 128;
const TIGHTEST = 1.4;
const shapeAt = (way: number, turn: number): Shape => {
  const angle = (way * Math.PI) / WAYS;
  return {
    across: Math.cos(angle),
    down: Math.sin(angle),
    turn: (turn * TIGHTEST) / TURNS
  };
};

/** Entries of the list by their way to curve and their turn, or none if there are to be no shapes. For a symbol with too little printed on it to say which entry is the likelier, which goes through the same ones in the same order every time. */
export const shapesOf = (
  entries: ReadonlyArray<readonly [way: number, turn: number]>
): Shape[] =>
  SHAPES.isOn ? entries.map(([way, turn]) => shapeAt(way, turn)) : [];

/** What of it is laid first: so many of the ways, as far apart as they go, with one turn each and the same hollow. */
interface Round {
  readonly ways: number;
  readonly turn: number;
}
const FIRST: readonly Round[] = [
  { ways: 4, turn: 32 },
  { ways: 4, turn: 80 }
];
/** The same for a search that is to be thorough. The tighter it curves, the closer together the ways have to be for one to be near enough. */
const THOROUGH: readonly Round[] = [
  { ways: 4, turn: 32 },
  { ways: 8, turn: 80 }
];
/** The same for a symbol that is more than twice as long as it is wide. If it curves the other way, or aslant, that bends it by little. */
const FIRST_NARROW: readonly Round[] = [
  { ways: 1, turn: 32 },
  { ways: 1, turn: 56 },
  { ways: 1, turn: 80 }
];
const NARROW = 2;
const isNarrow = ({ columns, rows }: Extent): boolean =>
  Math.max(columns, rows) > NARROW * Math.min(columns, rows);
/** What has more modules than this both ways is laid with a gentler turn first, and with the others only if the search is to be thorough. It is seldom wrapped tightly, and shows a little of it as well as what is small shows more. */
const LARGE = 100;
const GENTLE: Round = { ways: 4, turn: 6 };
/** How far to either side of the best way so far to look, one after the other. */
const BESIDE = [2, 1] as const;
/** The turns to either side of the best are looked at by steps that are halved, for as long as one of them, in radians times modules, is more than this. At four to a module of depth, less does not show. */
const FINEST = 2;
/** Grids that are nowhere farther apart than this, in modules, read the same. */
const SAME = 0.25;

/** What a symbol of some size is laid over first, up to where one of them fits. */
const firstRounds = (extent: Extent, isThorough: boolean): readonly Round[] => {
  if (isNarrow(extent)) return FIRST_NARROW;
  if (Math.min(extent.columns, extent.rows) <= LARGE) {
    return isThorough ? THOROUGH : FIRST;
  }
  return isThorough ? [GENTLE, ...THOROUGH] : [GENTLE];
};

/** Lays one symbol, flat or over a shape, by the same landmarks every time. Returns `null` if it cannot be seen like that. */
export type Layer = (shape: Shape | null) => Settled | null;

/** An entry of the list as it was laid. */
interface Laid extends Settled {
  readonly way: number;
  readonly turn: number;
  readonly lay: Layer;
}

/** A way through the list for one symbol. */
interface Search {
  /** Lay these for as long as none shows clearly better than the rest. After each round there is the best so far. */
  readonly layFirst: (rounds: readonly Round[]) => Generator<Laid>;
  /** Everything that was laid so far, the best first. */
  readonly laid: readonly Laid[];
  /** Lay one that another search came to. */
  readonly layFrom: (other: Laid) => void;
  /** Lay what is beside the best, by way and then by turn. */
  readonly closeIn: () => void;
}

/** Goes through the list for one symbol. Nothing is laid twice, and nothing any more once `expired` turns true. */
const createSearch = (
  { columns, rows }: Extent,
  layers: readonly Layer[],
  expired: () => boolean
): Search => {
  // The way along the longer side.
  const lengthwise = columns < rows ? WAYS / 2 : 0;
  const laid: Laid[] = [];
  let isLate = false;
  const tryOut = (lay: Layer, along: number, turned: number): void => {
    isLate ||= expired();
    // Half a turn on, the same surface curves the same way.
    const way = (along + WAYS) % WAYS;
    if (isLate || Math.abs(turned) > TURNS) return;
    const isLaid = laid.some(
      (one) => one.lay === lay && one.way === way && one.turn === turned
    );
    const settled = isLaid ? null : lay(shapeAt(way, turned));
    if (settled !== null) laid.push({ ...settled, way, turn: turned, lay });
  };
  const sort = (): void => {
    laid.sort((a, b) => b.score - a.score);
  };
  return {
    laid,
    *layFirst(rounds) {
      for (const { ways, turn } of rounds) {
        for (let way = 0; way < WAYS; way += WAYS / ways) {
          for (const either of [turn, -turn]) {
            for (const lay of layers) tryOut(lay, lengthwise + way, either);
          }
        }
        sort();
        if (laid.length === 0) continue;
        yield laid[0];
        // Where little is printed on every symbol of a size, it shows clearly through any of them.
        const [first, second] = laid.map(({ score }) => score);
        if (first > CLEARLY && first > second + BETTER) return;
      }
    },
    layFrom: ({ way, turn }) => {
      for (const lay of layers) tryOut(lay, way, turn);
    },
    closeIn: () => {
      if (laid.length === 0) return;
      for (const beside of BESIDE) {
        const [{ lay, way, turn }] = laid;
        for (const by of [-beside, beside]) tryOut(lay, way + by, turn);
        sort();
      }
      const finest = Math.max(
        1,
        (FINEST * TURNS) / (TIGHTEST * Math.max(columns, rows))
      );
      let step = 2 ** Math.round(Math.log2(Math.abs(laid[0].turn) / 2));
      for (; step >= finest; step /= 2) {
        const [{ lay, way, turn }] = laid;
        for (const by of [step, -step]) {
          tryOut(lay, way, turn + by);
          sort();
          if (laid[0].turn !== turn) break;
        }
      }
    }
  };
};

/** Tells of one grid after another whether it is the same as one of `known` or one that was asked about before. */
const createSieve = (known: readonly Grid[]): ((one: Settled) => boolean) => {
  const seen = [...known];
  return ({ grid }) => {
    if (seen.some((other) => apart(other, grid) < SAME)) return false;
    seen.push(grid);
    return true;
  };
};

/**
 * Lay a symbol over the shapes on the list, and return the grids by how well the patterns show through them, the best first.
 *
 * That order must come from the figure for the patterns and nothing else, and never from how near a grid comes to its landmarks.
 *
 * There can be several layers, when it is open what the landmarks are. All of them are asked for a few entries that are well apart, then the one that laid the best of those for the ways to either side of it, and in the end for the best way with more and less of a turn. Grids that are the same as another that is better, or as one of `known`, are left out. If `expired` turns true, what there is by then has to do. A search that is not `isThorough` is for when there is more to look at in the image, and is done again with the rest if nothing comes of that.
 */
export const layShapes = (
  extent: Extent,
  layers: readonly Layer[],
  known: readonly Grid[],
  expired: () => boolean,
  isThorough = true
): Settled[] => {
  if (!SHAPES.isOn) return [];
  const search = createSearch(extent, layers, expired);
  // Each round is laid as the best of it is asked for.
  Array.from(search.layFirst(firstRounds(extent, isThorough)));
  search.closeIn();
  const isNew = createSieve(known);
  return search.laid.filter(isNew).map(({ grid, score }) => ({ grid, score }));
};

/**
 * The same shapes for a symbol so large that laying them takes longer than reading it does. The best is handed out after each of the first rounds, before the next is laid, and then the others by how well the patterns show.
 *
 * What is read is as sure either way, because error correction decides. Only the time that it takes differs.
 */
export function* layInTurn(
  extent: Extent,
  layer: Layer,
  known: readonly Grid[],
  expired: () => boolean
): Generator<Settled> {
  if (!SHAPES.isOn) return;
  const search = createSearch(extent, [layer], expired);
  const isNew = createSieve(known);
  for (const best of search.layFirst(firstRounds(extent, true))) {
    if (isNew(best)) yield best;
  }
  search.closeIn();
  for (const laid of search.laid) {
    if (isNew(laid)) yield laid;
  }
}

/** What is printed on every symbol of a size, and the image to look for it in. */
export interface Print {
  readonly image: GrayImage;
  readonly pairs: Pairs;
  /** Difference in brightness between dark and light. */
  readonly contrast: number;
}

/** So many of the pairs, taken evenly, or all if there are fewer. They come in twos, one for either side of a module, and it takes turns between those. */
const thinned = (pairs: Pairs, most: number): Pairs => {
  const count = pairs.length / PAIR;
  if (count <= most) return pairs;
  const some = new Float64Array(most * PAIR);
  for (let i = 0; i < most; i++) {
    const at = 2 * Math.trunc((i * count) / most / 2) + (i % 2);
    some.set(pairs.subarray(at * PAIR, (at + 1) * PAIR), i * PAIR);
  }
  return some;
};

/** Where the middle one of three parts of a symbol begins and ends, along either side, as a share of it. An alignment pattern is in one of the nine parts and seldom in two. */
const PART = { from: 0.4, to: 0.6 } as const;
const partOf = (share: number): number =>
  share < PART.from ? 0 : share < PART.to ? 1 : 2;

/** How well the patterns in each of the nine parts of a symbol show through a grid, and how much they count. */
const showByPart = (
  { image, pairs, contrast }: Print,
  grid: Grid
): { readonly shown: Float64Array; readonly weights: Float64Array } => {
  const shown = new Float64Array(9);
  const weights = new Float64Array(9);
  const at = (i: number): number => {
    const { x, y } = placeOn(grid, pairs[i], pairs[i + 1]);
    return grayAt(image, x, y);
  };
  for (let i = 0; i < pairs.length; i += PAIR) {
    const difference = (at(i + 2) - at(i)) / contrast;
    const part =
      3 * partOf(pairs[i + 1] / grid.rows) + partOf(pairs[i] / grid.columns);
    shown[part] += pairs[i + 4] * Math.max(-1, Math.min(1, difference));
    weights[part] += pairs[i + 4];
  }
  return { shown, weights };
};

/** How much better the rest still has to show with a part left out. */
const PART_BETTER = 0.02;
/** What shows no better than this through the grid that read is covered, or that grid is far off there. */
const HIDDEN = 0.3;
/** If more than this share of what is printed along a strip does not show, it is because the strip bends away from the grid that read, and not because something covers it. */
const MOST_COVERED = 1 / 3;

const sum = (parts: Float64Array): number =>
  parts.reduce((total, weight) => total + weight, 0);

/** Whether the patterns show better through one grid than through another whichever part of the symbol is left out, and with all left out that do not show through the other, unless that is much of a strip. Something that lies over a pattern can look like it a little way off. */
const isBetterAllOver = (print: Print, one: Grid, than: Grid): boolean => {
  const a = showByPart(print, one);
  const b = showByPart(print, than);
  const { weights } = a;
  const gainOf = (isLeftOut: (part: number) => boolean): number => {
    let gain = 0;
    let weight = 0;
    for (let part = 0; part < weights.length; part++) {
      if (isLeftOut(part)) continue;
      gain += a.shown[part] - b.shown[part];
      weight += weights[part];
    }
    return weight === 0 ? 0 : gain / weight;
  };
  const isHidden = (part: number): boolean =>
    b.shown[part] < HIDDEN * weights[part];
  const hidden = sum(weights.map((weight, i) => (isHidden(i) ? weight : 0)));
  const isBentAway = isNarrow(than) && hidden > MOST_COVERED * sum(weights);
  return (
    (isBentAway || gainOf(isHidden) > PART_BETTER) &&
    weights.every((_, left) => gainOf((part) => part === left) > PART_BETTER)
  );
};

/** What is laid first over a symbol that has been read. */
const SCOUTS: readonly Round[] = [
  { ways: 8, turn: 28 },
  { ways: 4, turn: 72 }
];
/** The same for a symbol that is more than twice as long as it is wide. Along it, a turn moves its ends by most, so that takes more of them to come near. */
const NARROW_SCOUTS: readonly Round[] = [
  ...SCOUTS,
  { ways: 1, turn: 16 },
  { ways: 1, turn: 44 },
  { ways: 1, turn: 56 }
];
const scoutsFor = (extent: Extent): readonly Round[] => {
  if (isNarrow(extent)) return NARROW_SCOUTS;
  const shorter = Math.min(extent.columns, extent.rows);
  return shorter <= LARGE ? SCOUTS : [GENTLE, ...SCOUTS];
};

/** How a shape is laid over a symbol that has been read: the places it is laid by and the rounds that takes, the pairs it is settled on and the rounds of that. Quickly at first, only to find out whether any shape shows more than the grid that read, and then with care. */
interface Pace {
  readonly places: number;
  readonly laying: number;
  readonly pairs: number;
  readonly settling: number;
}
const QUICKLY: Pace = { places: 12, laying: 3, pairs: 60, settling: 2 };
const CAREFULLY: Pace = { places: 40, laying: 8, pairs: 400, settling: 12 };
/** So many of those that were laid quickly are settled for so many rounds more before one is chosen. */
const LIKELY = { kept: 8, settling: 6 } as const;
/** Fewer places than this, where the patterns show through the grid that read, do not hold a shape. */
const LEAST_PLACES = 8;

/** Places all over the patterns where a grid has them, to lay others by. Only those count that show through it: far from where it holds, a grid that is a little off is a module off, and says nothing about where to begin. */
const marksOn = (
  { image, pairs, contrast }: Print,
  grid: Grid
): readonly Landmark[] => {
  const marks: Landmark[] = [];
  for (let i = 0; i < pairs.length; i += PAIR) {
    const dark = placeOn(grid, pairs[i], pairs[i + 1]);
    const light = placeOn(grid, pairs[i + 2], pairs[i + 3]);
    const difference =
      grayAt(image, light.x, light.y) - grayAt(image, dark.x, dark.y);
    if (difference > contrast / 2) {
      marks.push({ column: pairs[i], row: pairs[i + 1], ...dark });
    }
  }
  return marks;
};

/** Lays shapes over a symbol by where its patterns show through a grid that is about right. */
const layerBy = (
  print: Print,
  grid: Grid,
  { places, laying, pairs, settling }: Pace
): Layer => {
  const { image, contrast } = print;
  const marks = marksOn(print, grid);
  const step = Math.max(1, Math.trunc(marks.length / places));
  const landmarks = marks.filter((_, i) => i % step === 0);
  const some = thinned(print.pairs, pairs);
  return (shape) => {
    if (marks.length < LEAST_PLACES) return null;
    const start = gridThrough(image, grid, shape, landmarks, laying);
    return start && settle(image, start, some, contrast, settling);
  };
};

/** A search with care that begins at the likeliest shape of a symbol that was read, or `undefined` if none of the first few shows more than the grid that read. */
const scout = (
  print: Print,
  read: Grid,
  expired: () => boolean
): Search | undefined => {
  const { image, pairs, contrast } = print;
  const few = thinned(pairs, QUICKLY.pairs);
  const furtherFrom = (grid: Grid): Settled =>
    settle(image, grid, few, contrast, LIKELY.settling);
  const scouts = createSearch(read, [layerBy(print, read, QUICKLY)], expired);
  Array.from(scouts.layFirst(scoutsFor(read)));
  const { score } = furtherFrom(read);
  const likeliest = scouts.laid
    .slice(0, LIKELY.kept)
    .map((laid) => ({ ...laid, ...furtherFrom(laid.grid) }))
    .filter((laid) => laid.score > score)
    .toSorted((a, b) => b.score - a.score)
    .at(0);
  if (likeliest === undefined) return undefined;
  // Its grid is nearer to the symbol all over than the one that read.
  const layer = layerBy(print, likeliest.grid, CAREFULLY);
  const search = createSearch(read, [layer], expired);
  search.layFrom(likeliest);
  return search;
};

/** The same for a symbol that is laid outwards from one part of it by `own`, which takes several times as long for each shape. */
const scoutOutwards = (
  read: Settled,
  own: Layer,
  expired: () => boolean
): Search | undefined => {
  const search = createSearch(read.grid, [own], expired);
  for (const best of search.layFirst(firstRounds(read.grid, true))) {
    // The end of a strip is a module off until the turn is just right, so there it takes more to tell.
    if (best.score <= read.score && !isNarrow(read.grid)) return undefined;
  }
  return search;
};

/** With fewer pixels to a module, its neighbours run into it and a pattern shows half as well as it should through any grid. */
const LEAST_SCALE = 2;
/** A grid that read is nowhere farther off than this share of the longer side, or error correction would not have made up for it. */
const MOST_OFF = 1 / 4;

/**
 * The grid to outline a symbol by that was read through `read`.
 *
 * Error correction makes up for a flat grid on what is not quite flat, and its corners are then modules off, so if the patterns show better through one of the shapes, it is that one. The number of shapes that are laid has an end whatever is in the image: a few first, and a few dozen if one of those shows more.
 *
 * `outwards` lays a symbol so large that the patterns in its far parts may show through no grid that is laid all at once. Without it, and for a strip with it too, shapes are laid by where the patterns show through a grid that is about right.
 */
export const outlineGrid = (
  print: Print,
  read: Grid,
  expired: () => boolean,
  outwards?: Layer
): Grid => {
  if (!SHAPES.isOn || scaleOf(read) < LEAST_SCALE) return read;
  const { image, pairs, contrast } = print;
  const before = settle(image, read, pairs, contrast);
  if (before.score > CLEARLY) return read;

  let best: Settled = { ...before, grid: read };
  const searches: Array<Search | undefined> = [];
  if (outwards) searches.push(scoutOutwards(best, outwards, expired));
  // Let out from its finder, a strip is only laid over what curves along it at first.
  if (!outwards || isNarrow(read)) searches.push(scout(print, read, expired));
  for (const search of searches) {
    search?.closeIn();
    const found = search?.laid.at(0);
    if (found === undefined) continue;
    const settled = settle(image, found.grid, pairs, contrast);
    if (settled.score > best.score) best = settled;
  }
  const { grid, score } = best;
  const most = MOST_OFF * Math.max(read.columns, read.rows);
  return score > before.score + BETTER &&
    apart(grid, read) < most &&
    isBetterAllOver(print, grid, read)
    ? settleOnEdges(image, grid, pairs, contrast)
    : read;
};
