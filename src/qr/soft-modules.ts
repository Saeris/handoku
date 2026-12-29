/**
 * From grey levels per module to how sure we are that each is dark.
 *
 * Thresholding happens here, once the grid is known, and not on pixels before it. A window counted in modules always spans the same amount of symbol whatever the photograph's scale, and the result says how clearly each module has its colour, which is what taking out blur and placing the grid again go by.
 */

import { knownModules } from "./known-modules.js";

const RADIUS = 3;
const STEP = 2;

/** One window's split into dark and light. */
interface Split {
  readonly threshold: number;
  readonly contrast: number;
  /** How cleanly the window divides in two. */
  readonly trust: number;
}

const splitWindow = (
  grays: Float32Array,
  size: number,
  cx: number,
  cy: number
): Split => {
  const x0 = Math.max(0, cx - RADIUS);
  const x1 = Math.min(size - 1, cx + RADIUS);
  const y0 = Math.max(0, cy - RADIUS);
  const y1 = Math.min(size - 1, cy + RADIUS);

  let dark = 255;
  let light = 0;
  let sum = 0;
  let squares = 0;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const gray = grays[y * size + x];
      dark = Math.min(dark, gray);
      light = Math.max(light, gray);
      sum += gray;
      squares += gray * gray;
    }
  }

  // Two-means: move the threshold to midway between the averages it separates.
  let threshold = (dark + light) / 2;
  let darkCount = 0;
  let lightCount = 0;
  for (let round = 0; round < 6; round++) {
    let darkSum = 0;
    let lightSum = 0;
    darkCount = 0;
    lightCount = 0;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const gray = grays[y * size + x];
        if (gray < threshold) {
          darkSum += gray;
          darkCount++;
        } else {
          lightSum += gray;
          lightCount++;
        }
      }
    }
    if (darkCount > 0) dark = darkSum / darkCount;
    if (lightCount > 0) light = lightSum / lightCount;
    const next = (dark + light) / 2;
    if (Math.abs(next - threshold) < 0.25) break;
    threshold = next;
  }

  const count = darkCount + lightCount;
  const total = squares - (sum * sum) / count;
  const between = ((darkCount * lightCount) / count) * (light - dark) ** 2;
  // The share of the variance the split explains, discounted where there is hardly any contrast or one side is hardly there. The power makes one clean window outvote several muddled ones.
  const explained = (between / (total + 6 * count)) ** 8;
  const balance = Math.min(1, (Math.min(darkCount, lightCount) / count) * 5);
  return {
    threshold,
    contrast: Math.max(2, (light - dark) / 2),
    trust: explained * balance + 1e-4
  };
};

/**
 * Judge every module against its surroundings: positive is dark, and 1 is as dark as its neighbourhood gets.
 *
 * Each module is judged by all the windows that cover it, in proportion to how cleanly they split. Beside the hard edge of a shadow, the windows that straddle it split into lit and unlit and not into dark and light, so the ones lying to either side decide.
 */
export const softModules = (
  grays: Float32Array,
  size: number
): Float32Array => {
  const last = Math.ceil((size - 1) / STEP);
  const width = last + 1;
  const splits: Split[] = [];
  for (let j = 0; j <= last; j++) {
    for (let i = 0; i <= last; i++) {
      const cx = Math.min(size - 1, i * STEP);
      const cy = Math.min(size - 1, j * STEP);
      splits.push(splitWindow(grays, size, cx, cy));
    }
  }

  const soft = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const j0 = Math.max(0, Math.ceil((y - RADIUS) / STEP));
    const j1 = Math.min(last, Math.floor((y + RADIUS) / STEP));
    for (let x = 0; x < size; x++) {
      const i0 = Math.max(0, Math.ceil((x - RADIUS) / STEP));
      const i1 = Math.min(last, Math.floor((x + RADIUS) / STEP));
      const gray = grays[y * size + x];
      let weights = 0;
      let sum = 0;
      for (let j = j0; j <= j1; j++) {
        const dy = (j * STEP - y) / (RADIUS + 1);
        for (let i = i0; i <= i1; i++) {
          const dx = (i * STEP - x) / (RADIUS + 1);
          const { threshold, contrast, trust } = splits[j * width + i];
          const weight = trust * (1 - dx * dx) * (1 - dy * dy);
          weights += weight;
          sum += (weight * (threshold - gray)) / contrast;
        }
      }
      soft[y * size + x] = sum / weights;
    }
  }
  return soft;
};

/**
 * The same brightness on a scale that a shadow moves evenly.
 *
 * A shadow leaves everything under it so many times darker, paper more than ink. Beside its edge, paper in the shade can be nearer to ink in the light than to paper in the light, and a threshold midway takes it for ink. On this scale the shadow takes the same off both, and what is printed stands out further than what is shaded.
 */
export const evenShade = (grays: Float32Array): Float32Array =>
  grays.map((gray) => (255 * Math.log1p(gray)) / Math.log1p(255));

/** Neighbours that spill into a module, itself included, and a constant. */
const NEIGHBOURS = 9;
const CENTER = 4;
const TERMS = NEIGHBOURS + 1;
const ROUNDS = 4;

/** Solve the normal equations in place. Returns `null` when they have no single answer. */
const solve = (rows: Float64Array[]): number[] | null => {
  for (let column = 0; column < TERMS; column++) {
    let pivot = column;
    for (let row = column + 1; row < TERMS; row++) {
      if (Math.abs(rows[row][column]) > Math.abs(rows[pivot][column])) {
        pivot = row;
      }
    }
    if (Math.abs(rows[pivot][column]) < 1e-9) return null;
    [rows[column], rows[pivot]] = [rows[pivot], rows[column]];

    for (let row = 0; row < TERMS; row++) {
      if (row === column) continue;
      const factor = rows[row][column] / rows[column][column];
      for (let i = column; i <= TERMS; i++) {
        rows[row][i] -= factor * rows[column][i];
      }
    }
  }
  return rows.map((row, i) => row[TERMS] / row[i]);
};

/**
 * Take out what neighbouring modules spill into each other.
 *
 * Blur, motion and a print that gained ink all mix a module with the eight around it, in the same proportions all over the symbol. Most modules read correctly even so, which is enough to fit those proportions, subtract the neighbours' share, and read again with better decisions. Blurred photographs that failed by dozens of codewords come out with none wrong.
 *
 * Each round improves on the last, so if `expired` turns true it returns what it has.
 */
export const equalize = (
  soft: Float32Array,
  size: number,
  expired: () => boolean
): Float32Array => {
  const known = knownModules(size);
  const width = size + 2;
  // Decisions, with the quiet zone around them.
  const decided = new Float32Array(width * width).fill(-1);
  const row = new Float64Array(TERMS + 1);
  let current = soft;

  for (let round = 0; round < ROUNDS; round++) {
    if (expired()) return current;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const i = y * size + x;
        decided[(y + 1) * width + x + 1] =
          known[i] === 0 ? Math.tanh(2.2 * current[i]) : -known[i];
      }
    }

    const rows = Array.from(
      { length: TERMS },
      () => new Float64Array(TERMS + 1)
    );
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const observed = soft[y * size + x];
        if (Math.abs(observed) > 2.5) continue;
        for (let k = 0; k < NEIGHBOURS; k++) {
          row[k] = decided[(y + Math.trunc(k / 3)) * width + x + (k % 3)];
        }
        row[NEIGHBOURS] = 1;
        row[TERMS] = observed;
        for (let a = 0; a < TERMS; a++) {
          for (let b = a; b <= TERMS; b++) rows[a][b] += row[a] * row[b];
        }
      }
    }
    for (let a = 0; a < TERMS; a++) {
      for (let b = 0; b < a; b++) rows[a][b] = rows[b][a];
      // A little damping, since a small symbol has few modules to fit on.
      rows[a][a] += (a === NEIGHBOURS ? 1e-6 : 0.01) * size * size;
    }

    const share = solve(rows);
    // When a module hardly depends on itself the fit has gone astray.
    if (share === null || share[CENTER] < 0.15) return current;

    const next = new Float32Array(size * size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        let value = soft[y * size + x] - share[NEIGHBOURS];
        for (let k = 0; k < NEIGHBOURS; k++) {
          if (k === CENTER) continue;
          value -=
            share[k] * decided[(y + Math.trunc(k / 3)) * width + x + (k % 3)];
        }
        next[y * size + x] = value / share[CENTER];
      }
    }
    current = next;
  }
  return current;
};

/** Swap a symbol's axes. A mirrored symbol reads as its own transpose. */
export const transpose = (soft: Float32Array, size: number): Float32Array => {
  const out = new Float32Array(soft.length);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) out[x * size + y] = soft[y * size + x];
  }
  return out;
};
