/**
 * Taking out what neighbouring modules spill into each other.
 *
 * The same idea as `equalize` in `qr/soft-modules.ts`, for symbols that need not be square and whose fixed modules lie elsewhere. Blur mixes a module with the eight around it in the same proportions all over the symbol. Most modules read correctly even so, which is enough to fit the proportions, subtract the neighbours' share, and decide again.
 */

const NEIGHBOURS = 9;
const CENTER = 4;
/** The neighbours, a constant, and the value they are to explain. */
const COLUMNS = NEIGHBOURS + 2;
const ROUNDS = 4;
/** Least share of a module's brightness that has to be its own for the fit to mean anything. */
const MIN_OWN = 0.15;

/** Solve a symmetric system held as rows with the right-hand side last. Returns `null` when it is singular. */
export const solve = (rows: readonly Float64Array[]): Float64Array | null => {
  const count = rows.length;
  // Damped normal equations are positive definite, so no pivoting is needed.
  for (let i = 0; i < count; i++) {
    if (!(rows[i][i] > 1e-9)) return null;
    for (let below = i + 1; below < count; below++) {
      const factor = rows[below][i] / rows[i][i];
      for (let j = i; j <= count; j++) rows[below][j] -= factor * rows[i][j];
    }
  }
  const answer = new Float64Array(count);
  for (let i = count - 1; i >= 0; i--) {
    let value = rows[i][count];
    for (let j = i + 1; j < count; j++) value -= rows[i][j] * answer[j];
    answer[i] = value / rows[i][i];
  }
  return answer;
};

/**
 * Undo blur, given how dark each module seems and which are known from the size alone (1 dark, 0 light, 2 unknown).
 *
 * Returns what it was given when no blur can be made out.
 */
export const sharpen = (
  soft: Float32Array,
  known: Uint8Array,
  columns: number
): Float32Array => {
  const rows = soft.length / columns;
  const width = columns + 2;
  // What each module is taken to be, with the quiet zone around them.
  const decided = new Float64Array(width * (rows + 2)).fill(-1);
  const offsets = Array.from(
    { length: NEIGHBOURS },
    (_, i) => (Math.trunc(i / 3) - 1) * width + (i % 3) - 1
  );
  let current = soft;

  for (let round = 0; round < ROUNDS; round++) {
    for (let i = 0; i < soft.length; i++) {
      const at = (Math.trunc(i / columns) + 1) * width + (i % columns) + 1;
      decided[at] =
        known[i] === 2 ? Math.tanh(2.2 * current[i]) : known[i] * 2 - 1;
    }

    const system = Array.from(
      { length: COLUMNS - 1 },
      () => new Float64Array(COLUMNS)
    );
    const terms = new Float64Array(COLUMNS);
    terms[NEIGHBOURS] = 1;
    for (let i = 0; i < soft.length; i++) {
      // Glare and shadow are not blur.
      if (Math.abs(soft[i]) > 2.5) continue;
      const at = (Math.trunc(i / columns) + 1) * width + (i % columns) + 1;
      for (let k = 0; k < NEIGHBOURS; k++) terms[k] = decided[at + offsets[k]];
      terms[NEIGHBOURS + 1] = soft[i];
      for (let a = 0; a < COLUMNS - 1; a++) {
        for (let b = 0; b < COLUMNS; b++) system[a][b] += terms[a] * terms[b];
      }
    }
    // A small symbol has few modules to fit on, so the fit is held back a little.
    for (let a = 0; a < COLUMNS - 1; a++) {
      system[a][a] += (a === NEIGHBOURS ? 1e-6 : 0.01) * soft.length;
    }
    const share = solve(system);
    if (share === null || share[CENTER] < MIN_OWN) return current;

    const next = new Float32Array(soft.length);
    for (let i = 0; i < soft.length; i++) {
      const at = (Math.trunc(i / columns) + 1) * width + (i % columns) + 1;
      let value = soft[i] - share[NEIGHBOURS];
      for (let k = 0; k < NEIGHBOURS; k++) {
        if (k !== CENTER) value -= share[k] * decided[at + offsets[k]];
      }
      next[i] = value / share[CENTER];
    }
    current = next;
  }
  return current;
};
