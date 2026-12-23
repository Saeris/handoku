/**
 * Laying a grid over a symbol that may not be flat.
 *
 * A single projective transform assumes the paper is. Labels wrap round bottles and receipts crumple, and half a module of drift is enough to read the neighbour instead. So the grid is a mesh of nodes a few modules apart, each placed by the image: near its true position the modules around a node read as crisp dark and light, and off it they blur into each other.
 */

import type { GrayImage, Point } from "../types.js";
import { knownModules } from "./known-modules.js";
import {
  FINDER_CENTER,
  gather,
  sampleGray,
  type Pose,
  type Trio
} from "./pose.js";
import { fitTransform, type Transform } from "./sample.js";

/** A pattern whose place in the symbol is known, in modules from the symbol's corner. */
export interface Anchor {
  readonly pose: Pose;
  readonly column: number;
  readonly row: number;
}

/** Modules from the symbol's edge to the outermost nodes. */
const INSET = 2.5;
/** Half the side of the square of modules a node is judged by. */
const WINDOW = 4;

/** Node positions in image pixels, row by row. */
export interface Mesh {
  readonly size: number;
  /** Cells along a side. There is one more node than that. */
  readonly cells: number;
  /** Modules between nodes. */
  readonly spacing: number;
  readonly x: Float64Array;
  readonly y: Float64Array;
  /** How well the image pins each node, from 0 to 1. */
  readonly confidence: Float64Array;
}

/** The plane through the finders and any anchors, mapping modules to pixels. */
export interface Plane {
  /** The pose the plane predicts at a module coordinate, or `null` at or past its horizon. */
  at(column: number, row: number): Pose | null;
}

const poseOnPlane = (
  t: Transform,
  origin: Pose,
  size: number,
  column: number,
  row: number
): Pose | null => {
  const u = column / size;
  const v = row / size;
  const depth = t.a13 * u + t.a23 * v + 1;
  if (depth < 0.15) return null;

  const x = (t.a11 * u + t.a21 * v + t.a31) / depth;
  const y = (t.a12 * u + t.a22 * v + t.a32) / depth;
  const scale = depth * size;
  return {
    x: x + origin.x,
    y: y + origin.y,
    ux: (t.a11 - x * t.a13) / scale,
    uy: (t.a12 - y * t.a13) / scale,
    vx: (t.a21 - x * t.a23) / scale,
    vy: (t.a22 - y * t.a23) / scale,
    score: 1
  };
};

export const fitPlane = (
  { topLeft, topRight, bottomLeft }: Trio,
  size: number,
  anchors: readonly Anchor[]
): Plane | null => {
  const far = size - FINDER_CENTER;
  const corners = (
    pose: Pose,
    column: number,
    row: number,
    reach: number
  ): Array<{ source: Point; target: Point }> =>
    [
      [-reach, -reach],
      [reach, -reach],
      [reach, reach],
      [-reach, reach]
    ].map(([dx, dy]) => ({
      source: { x: (column + dx) / size, y: (row + dy) / size },
      // Measured from the first finder, to keep the fit well conditioned.
      target: {
        x: pose.x + dx * pose.ux + dy * pose.vx - topLeft.x,
        y: pose.y + dx * pose.uy + dy * pose.vy - topLeft.y
      }
    }));

  const fitted = fitTransform([
    ...corners(topLeft, FINDER_CENTER, FINDER_CENTER, FINDER_CENTER),
    ...corners(topRight, far, FINDER_CENTER, FINDER_CENTER),
    ...corners(bottomLeft, FINDER_CENTER, far, FINDER_CENTER),
    ...anchors.flatMap(({ pose, column, row }) => corners(pose, column, row, 2))
  ]);
  return fitted === null
    ? null
    : { at: (column, row) => poseOnPlane(fitted, topLeft, size, column, row) };
};

/** Largest array a node's window can fill. */
const WINDOW_SAMPLES = (2 * WINDOW + 1) ** 2;

/** How far a node may move and how hard it is held back, in modules. */
interface Leash {
  readonly step: number;
  readonly limit: number;
  readonly stiffness: number;
}

/** Hill-climb an offset from (0, 0), halving the step whenever no direction helps. */
const climbOffset = (
  score: (dx: number, dy: number) => number,
  { step: first, limit }: Leash
): { dx: number; dy: number; score: number } => {
  let dx = 0;
  let dy = 0;
  let best = score(0, 0);
  for (let step = first; step > 0.03; step *= 0.5) {
    for (let turn = 0; turn < 4; turn++) {
      let nextX = dx;
      let nextY = dy;
      for (let way = 0; way < 4; way++) {
        const x = dx + (way === 0 ? step : way === 1 ? -step : 0);
        const y = dy + (way === 2 ? step : way === 3 ? -step : 0);
        if (Math.abs(x) > limit || Math.abs(y) > limit) continue;
        const value = score(x, y);
        if (value <= best) continue;
        best = value;
        nextX = x;
        nextY = y;
      }
      if (nextX === dx && nextY === dy) break;
      dx = nextX;
      dy = nextY;
    }
  }
  return { dx, dy, score: best };
};

/** Pull a node towards the line through its neighbours, more so the less the image says about it. */
const smoothNode = (
  { x, y, confidence }: Pick<Mesh, "x" | "y" | "confidence">,
  cells: number,
  node: number
): void => {
  const width = cells + 1;
  const i = node % width;
  const j = Math.trunc(node / width);
  let weights = 0;
  let sumX = 0;
  let sumY = 0;
  const add = (weight: number, px: number, py: number): void => {
    weights += weight;
    sumX += weight * px;
    sumY += weight * py;
  };

  for (const [index, stride] of [
    [i, 1],
    [j, width]
  ]) {
    if (index > 0 && index < cells) {
      const before = node - stride;
      const after = node + stride;
      add(
        Math.min(confidence[before], confidence[after]),
        (x[before] + x[after]) / 2,
        (y[before] + y[after]) / 2
      );
      continue;
    }
    // On an edge, extend the line from the inside.
    const inward = index === 0 ? stride : -stride;
    const near = node + inward;
    const next = near + inward;
    add(
      0.3 * Math.min(confidence[near], confidence[next]),
      2 * x[near] - x[next],
      2 * y[near] - y[next]
    );
  }

  if (weights <= 0) return;
  const pull = 0.35 * Math.min(1, weights);
  const own = confidence[node];
  x[node] = (own * x[node] + (pull * sumX) / weights) / (own + pull);
  y[node] = (own * y[node] + (pull * sumY) / weights) / (own + pull);
};

/** Ways to grow a mesh. The default reads most symbols, and the others rescue different ones. */
export interface MeshOptions {
  readonly anchors?: readonly Anchor[];
  /** Hold the module outside the symbol to be light. It pins the outer edges of a symbol that has a quiet zone, and misleads on one that does not. */
  readonly quiet?: boolean;
  /** Modules between nodes. */
  readonly spacing?: number;
  /** Bend the plane towards a guess at the fourth corner, without holding the mesh to it. */
  readonly corner?: Anchor;
}

/**
 * Grow a mesh from the finders outwards.
 *
 * Each step places the node the settled ones say most about, starting from where they predict it and moving to where the image is crispest. Positions are carried as differences from a plane, so perspective is accounted for before the image is asked about the rest.
 *
 * Returns `null` if `expired` says so first.
 */
export const growMesh = (
  image: GrayImage,
  trio: Trio,
  size: number,
  {
    anchors = [],
    quiet = false,
    spacing: wanted = size <= 57 ? 4 : 5,
    corner
  }: MeshOptions,
  expired: () => boolean
): Mesh | null => {
  const known = knownModules(size);
  const span = size - 2 * INSET;
  const cells = Math.max(4, Math.round(span / wanted));
  const spacing = span / cells;
  const width = cells + 1;
  const total = width * width;

  const x = new Float64Array(total);
  const y = new Float64Array(total);
  const confidence = new Float64Array(total);
  // Module vectors at each node, four numbers apiece.
  const frame = new Float64Array(total * 4);
  const settled = new Uint8Array(total);
  const support = new Float64Array(total);

  const columnOf = (i: number): number => INSET + i * spacing;

  // --- What the plane says, for every node.
  const plane = fitPlane(
    trio,
    size,
    corner === undefined ? anchors : [...anchors, corner]
  );
  const { topLeft } = trio;
  const flatX = new Float64Array(total);
  const flatY = new Float64Array(total);
  const flatFrame = new Float64Array(total * 4);
  for (let j = 0; j < width; j++) {
    for (let i = 0; i < width; i++) {
      const node = j * width + i;
      const dx = columnOf(i) - FINDER_CENTER;
      const dy = columnOf(j) - FINDER_CENTER;
      const pose = plane?.at(columnOf(i), columnOf(j)) ?? {
        ...topLeft,
        x: topLeft.x + dx * topLeft.ux + dy * topLeft.vx,
        y: topLeft.y + dx * topLeft.uy + dy * topLeft.vy
      };
      flatX[node] = pose.x;
      flatY[node] = pose.y;
      flatFrame.set([pose.ux, pose.uy, pose.vx, pose.vy], node * 4);
    }
  }

  // --- How crisp the modules around a node are.
  const offsets = {
    x: new Float64Array(WINDOW_SAMPLES),
    y: new Float64Array(WINDOW_SAMPLES)
  };
  const expected = new Float64Array(WINDOW_SAMPLES);
  const grays = new Float64Array(WINDOW_SAMPLES);
  let samples = 0;
  const loadWindow = (column: number, row: number): void => {
    const margin = quiet ? 1 : 0;
    const from = (center: number): number =>
      Math.max(-margin, Math.ceil(center - WINDOW - 0.5));
    const to = (center: number): number =>
      Math.min(size - 1 + margin, Math.floor(center + WINDOW - 0.5));
    samples = 0;
    for (let my = from(row); my <= to(row); my++) {
      for (let mx = from(column); mx <= to(column); mx++) {
        const outside = mx < 0 || my < 0 || mx >= size || my >= size;
        offsets.x[samples] = mx + 0.5 - column;
        offsets.y[samples] = my + 0.5 - row;
        expected[samples] = outside ? 1 : known[my * size + mx];
        samples++;
      }
    }
  };
  const crispness = (px: number, py: number, k: number): number => {
    const ux = frame[k];
    const uy = frame[k + 1];
    const vx = frame[k + 2];
    const vy = frame[k + 3];
    let sum = 0;
    let squares = 0;
    gather(image, px, py, ux, uy, vx, vy, offsets, samples, grays);
    for (let s = 0; s < samples; s++) {
      const gray = grays[s];
      sum += gray;
      squares += gray * gray;
    }
    const mean = sum / samples;
    // Contrast works anywhere in the data, and agreement with the known patterns, where there are any, tells a true fit from one a whole module off.
    let agreement = 0;
    for (let s = 0; s < samples; s++) {
      agreement += expected[s] * (grays[s] - mean);
    }
    const contrast = Math.sqrt(Math.max(0, squares / samples - mean * mean));
    return contrast + (1.5 * agreement) / samples;
  };

  const place = (node: number, leash: Leash): void => {
    const k = node * 4;
    const ux = frame[k];
    const uy = frame[k + 1];
    const vx = frame[k + 2];
    const vy = frame[k + 3];
    const fromX = x[node];
    const fromY = y[node];
    const at = (dx: number, dy: number): number =>
      crispness(fromX + dx * ux + dy * vx, fromY + dx * uy + dy * vy, k);
    const start = at(0, 0);
    const { dx, dy } = climbOffset(
      (ex, ey) => at(ex, ey) - leash.stiffness * start * (ex * ex + ey * ey),
      leash
    );
    x[node] = fromX + dx * ux + dy * vx;
    y[node] = fromY + dx * uy + dy * vy;

    // A node is pinned when moving it half a module either way makes things worse.
    const peak = at(dx, dy);
    const across = (at(dx + 0.5, dy) + at(dx - 0.5, dy)) / 2;
    const along = (at(dx, dy + 0.5) + at(dx, dy - 0.5)) / 2;
    const drop = 1 - Math.max(across, along) / peak;
    confidence[node] =
      peak < 4 ? 0.01 : Math.max(0.01, Math.min(1, 2.5 * drop));
  };

  // --- Module vectors, measured from settled neighbours.
  const bendFrame = (node: number, gain: number): void => {
    const i = node % width;
    const j = Math.trunc(node / width);
    for (const [di, dj, offset] of [
      [1, 0, 0],
      [0, 1, 2]
    ]) {
      let weights = 0;
      let sumX = 0;
      let sumY = 0;
      for (const sign of [1, -1]) {
        const column = i + di * sign;
        const row = j + dj * sign;
        if (column < 0 || row < 0 || column > cells || row > cells) continue;
        const other = row * width + column;
        if (settled[other] === 0) continue;
        const weight = confidence[other];
        weights += weight;
        sumX += (weight * sign * (x[other] - x[node])) / spacing;
        sumY += (weight * sign * (y[other] - y[node])) / spacing;
      }
      if (weights <= 0) continue;
      const k = node * 4 + offset;
      const pull = gain * Math.min(1, weights) * confidence[node];
      frame[k] += pull * (sumX / weights - frame[k]);
      frame[k + 1] += pull * (sumY / weights - frame[k + 1]);
    }
  };

  const settle = (node: number): void => {
    settled[node] = 1;
    const i = node % width;
    const j = Math.trunc(node / width);
    for (let dj = -1; dj <= 1; dj++) {
      for (let di = -1; di <= 1; di++) {
        const column = i + di;
        const row = j + dj;
        if (column < 0 || row < 0 || column > cells || row > cells) continue;
        const other = row * width + column;
        if (settled[other] === 1) continue;
        support[other] += confidence[node] * (di !== 0 && dj !== 0 ? 0.5 : 1);
      }
    }
  };

  /** Predict a node from the settled ones around it. */
  const predict = (node: number): void => {
    const i = node % width;
    const j = Math.trunc(node / width);
    const k = node * 4;
    const bend = [0, 0, 0, 0];
    let weights = 0;
    let offX = 0;
    let offY = 0;
    for (let dj = -2; dj <= 2; dj++) {
      for (let di = -2; di <= 2; di++) {
        const column = i + di;
        const row = j + dj;
        if (column < 0 || row < 0 || column > cells || row > cells) continue;
        const other = row * width + column;
        if (settled[other] === 0) continue;
        const from = other * 4;
        const weight = confidence[other] / (di * di + dj * dj) ** 1.5;
        const dx = -di * spacing;
        const dy = -dj * spacing;
        const slope = [0, 1, 2, 3].map(
          (n) => frame[from + n] - flatFrame[from + n]
        );
        weights += weight;
        offX +=
          weight * (x[other] - flatX[other] + dx * slope[0] + dy * slope[2]);
        offY +=
          weight * (y[other] - flatY[other] + dx * slope[1] + dy * slope[3]);
        for (let n = 0; n < 4; n++) bend[n] += weight * slope[n];
      }
    }
    x[node] = flatX[node] + offX / weights;
    y[node] = flatY[node] + offY / weights;
    for (let n = 0; n < 4; n++) {
      frame[k + n] = flatFrame[k + n] + bend[n] / weights;
    }
  };

  // --- Seed from the patterns already found.
  const far = size - FINDER_CENTER;
  const seeds = [
    { pose: trio.topLeft, column: FINDER_CENTER, row: FINDER_CENTER },
    { pose: trio.topRight, column: far, row: FINDER_CENTER },
    { pose: trio.bottomLeft, column: FINDER_CENTER, row: far }
  ]
    .map((seed) => ({ ...seed, reach: 3.6 }))
    .concat(anchors.map((anchor) => ({ ...anchor, reach: 2.6 })));
  for (const { pose, column, row, reach } of seeds) {
    for (let node = 0; node < total; node++) {
      const dx = columnOf(node % width) - column;
      const dy = columnOf(Math.trunc(node / width)) - row;
      if (Math.abs(dx) > reach || Math.abs(dy) > reach) continue;
      if (confidence[node] > 0) continue;
      x[node] = pose.x + dx * pose.ux + dy * pose.vx;
      y[node] = pose.y + dx * pose.uy + dy * pose.vy;
      frame.set([pose.ux, pose.uy, pose.vx, pose.vy], node * 4);
      confidence[node] = Math.max(0.2, pose.score);
    }
  }
  for (let node = 0; node < total; node++) {
    if (confidence[node] > 0) settle(node);
  }

  // --- Grow.
  const outward: Leash = { step: 0.24, limit: 0.6, stiffness: 0.15 };
  for (;;) {
    let node = -1;
    let most = 0;
    for (let other = 0; other < total; other++) {
      if (settled[other] === 1 || support[other] <= most) continue;
      most = support[other];
      node = other;
    }
    if (node < 0) break;
    if (expired()) return null;

    predict(node);
    loadWindow(columnOf(node % width), columnOf(Math.trunc(node / width)));
    place(node, outward);
    bendFrame(node, 0.5);
    settle(node);
  }

  // --- Relax: every node now has neighbours on all sides to be consistent with.
  const inPlace: Leash = { step: 0.12, limit: 0.4, stiffness: 0.3 };
  for (let pass = 0; pass < 3; pass++) {
    for (let node = 0; node < total; node++) {
      smoothNode({ x, y, confidence }, cells, node);
      bendFrame(node, 0.7);
      loadWindow(columnOf(node % width), columnOf(Math.trunc(node / width)));
      place(node, inPlace);
    }
    if (expired()) return null;
  }
  return { size, cells, spacing, x, y, confidence };
};

/** How far from a module's centre its other samples are taken. Averaging most of the module is what survives specks and worn print. */
const SAMPLE_SPREAD = 0.28;

/** Average grey level of every module, read through the mesh. */
export const sampleMesh = (image: GrayImage, mesh: Mesh): Float32Array => {
  const { size, cells, spacing, x, y } = mesh;
  const width = cells + 1;
  const reach = SAMPLE_SPREAD / spacing;
  const grays = new Float32Array(size * size);

  for (let row = 0; row < size; row++) {
    const v = (row + 0.5 - INSET) / spacing;
    const j = Math.max(0, Math.min(cells - 1, Math.floor(v)));
    const fv = v - j;
    for (let column = 0; column < size; column++) {
      const u = (column + 0.5 - INSET) / spacing;
      const i = Math.max(0, Math.min(cells - 1, Math.floor(u)));
      const fu = u - i;
      const node = j * width + i;

      const w0 = (1 - fu) * (1 - fv);
      const w1 = fu * (1 - fv);
      const w2 = (1 - fu) * fv;
      const w3 = fu * fv;
      const cx =
        w0 * x[node] +
        w1 * x[node + 1] +
        w2 * x[node + width] +
        w3 * x[node + width + 1];
      const cy =
        w0 * y[node] +
        w1 * y[node + 1] +
        w2 * y[node + width] +
        w3 * y[node + width + 1];
      const ux = (x[node + 1] - x[node]) * reach;
      const uy = (y[node + 1] - y[node]) * reach;
      const vx = (x[node + width] - x[node]) * reach;
      const vy = (y[node + width] - y[node]) * reach;

      let sum = 0;
      for (let b = -1; b <= 1; b++) {
        for (let a = -1; a <= 1; a++) {
          sum += sampleGray(image, cx + a * ux + b * vx, cy + a * uy + b * vy);
        }
      }
      grays[row * size + column] = sum / 9;
    }
  }
  return grays;
};

/**
 * Move every node to where the modules around it best match what they were last read as.
 *
 * Growing can only ask whether a place is crisp, which repeats at every module. Once most modules are read, each of them is a landmark: a region that slid by a module disagrees with its own edges and is pulled back.
 */
export const realignMesh = (
  image: GrayImage,
  mesh: Mesh,
  soft: Float32Array,
  window = WINDOW
): Mesh => {
  const { size, cells, spacing } = mesh;
  const width = cells + 1;
  const known = knownModules(size);
  const read = soft.map((value, i) =>
    known[i] === 0 ? -Math.tanh(2 * value) : known[i]
  );

  const capacity = 4 * (2 * window + 2) ** 2;
  const offsets = {
    x: new Float64Array(capacity),
    y: new Float64Array(capacity)
  };
  const grays = new Float64Array(capacity);
  const expected = new Float64Array(capacity);
  const movedX = mesh.x.slice();
  const movedY = mesh.y.slice();
  const confidence = mesh.confidence.slice();
  const leash: Leash = { step: 0.2, limit: 0.5, stiffness: 0.125 };

  for (let j = 0; j < width; j++) {
    for (let i = 0; i < width; i++) {
      const node = j * width + i;
      const column = INSET + i * spacing;
      const row = INSET + j * spacing;

      // The quiet zone counts here, where being wrong about it in places cannot pull the whole mesh off.
      let count = 0;
      let sum = 0;
      const last = size;
      const from = (center: number): number =>
        Math.max(-1, Math.ceil(center - window - 0.5));
      const to = (center: number): number =>
        Math.min(last, Math.floor(center + window - 0.5));
      for (let my = from(row); my <= to(row); my++) {
        for (let mx = from(column); mx <= to(column); mx++) {
          const outside = mx < 0 || my < 0 || mx >= size || my >= size;
          const value = outside ? 1 : read[my * size + mx];
          for (let quarter = 0; quarter < 4; quarter++) {
            const right = quarter % 2 === 1;
            const lower = quarter > 1;
            offsets.x[count] =
              mx + 0.5 - column + (right ? SAMPLE_SPREAD : -SAMPLE_SPREAD);
            offsets.y[count] =
              my + 0.5 - row + (lower ? SAMPLE_SPREAD : -SAMPLE_SPREAD);
            expected[count] = value;
            sum += value;
            count++;
          }
        }
      }
      const mean = sum / count;

      const east = i < cells ? node + 1 : node;
      const west = i > 0 ? node - 1 : node;
      const south = j < cells ? node + width : node;
      const north = j > 0 ? node - width : node;
      const across = (east - west) * spacing;
      const along = ((south - north) / width) * spacing;
      const ux = (mesh.x[east] - mesh.x[west]) / across;
      const uy = (mesh.y[east] - mesh.y[west]) / across;
      const vx = (mesh.x[south] - mesh.x[north]) / along;
      const vy = (mesh.y[south] - mesh.y[north]) / along;

      const match = (dx: number, dy: number): number => {
        const px = mesh.x[node] + dx * ux + dy * vx;
        const py = mesh.y[node] + dx * uy + dy * vy;
        let total = 0;
        let squares = 0;
        let cross = 0;
        gather(image, px, py, ux, uy, vx, vy, offsets, count, grays);
        for (let s = 0; s < count; s++) {
          const gray = grays[s];
          total += gray;
          squares += gray * gray;
          cross += gray * (expected[s] - mean);
        }
        const spread = squares - (total * total) / count;
        return spread < count ? 0 : cross / Math.sqrt(spread * count);
      };
      const { dx, dy, score } = climbOffset(
        (ex, ey) => match(ex, ey) - leash.stiffness * (ex * ex + ey * ey),
        leash
      );
      movedX[node] = mesh.x[node] + dx * ux + dy * vx;
      movedY[node] = mesh.y[node] + dx * uy + dy * vy;
      confidence[node] = Math.max(0.02, score);
    }
  }

  const x = movedX.slice();
  const y = movedY.slice();
  for (let j = 0; j < width; j++) {
    for (let i = 0; i < width; i++) {
      const node = j * width + i;
      let weights = 0;
      let sumX = 0;
      let sumY = 0;
      for (const [index, stride] of [
        [i, 1],
        [j, width]
      ]) {
        if (index === 0 || index === cells) continue;
        const before = node - stride;
        const after = node + stride;
        const weight = Math.min(confidence[before], confidence[after]);
        weights += weight;
        sumX += (weight * (movedX[before] + movedX[after])) / 2;
        sumY += (weight * (movedY[before] + movedY[after])) / 2;
      }
      if (weights === 0) continue;
      const pull = weights / 8;
      const blend = pull / (confidence[node] + pull);
      x[node] += blend * (sumX / weights - movedX[node]);
      y[node] += blend * (sumY / weights - movedY[node]);
    }
  }
  return { ...mesh, x, y, confidence };
};

/** The same mesh with twice as many nodes each way, for paper that creases within a cell. */
export const subdivideMesh = (mesh: Mesh): Mesh => {
  const cells = mesh.cells * 2;
  const width = cells + 1;
  const coarse = mesh.cells + 1;
  const halve = (values: Float64Array): Float64Array =>
    Float64Array.from({ length: width * width }, (_, node) => {
      const i = node % width;
      const j = Math.trunc(node / width);
      const from = Math.trunc(j / 2) * coarse + Math.trunc(i / 2);
      const right = i % 2;
      const down = (j % 2) * coarse;
      return (
        (values[from] +
          values[from + right] +
          values[from + down] +
          values[from + down + right]) /
        4
      );
    });
  return {
    ...mesh,
    cells,
    spacing: mesh.spacing / 2,
    x: halve(mesh.x),
    y: halve(mesh.y),
    confidence: halve(mesh.confidence)
  };
};

/** The symbol's four outer corners in image pixels, from its own top-left clockwise. */
export const meshCorners = ({
  cells,
  spacing,
  x,
  y
}: Mesh): readonly [Point, Point, Point, Point] => {
  const width = cells + 1;
  // Continue the outermost cells over the half-finder between the last node and the edge.
  const reach = INSET / spacing;
  const corner = (i: number, j: number): Point => {
    const node = j * width + i;
    const across = node + (i === 0 ? 1 : -1);
    const along = node + (j === 0 ? width : -width);
    const extend = (at: Float64Array): number =>
      at[node] +
      reach * (at[node] - at[across]) +
      reach * (at[node] - at[along]);
    // A pixel's centre is half a pixel from its corner, which is where image coordinates are counted from.
    return { x: extend(x) + 0.5, y: extend(y) + 0.5 };
  };
  return [
    corner(0, 0),
    corner(cells, 0),
    corner(cells, cells),
    corner(0, cells)
  ];
};
