/**
 * Where a symbol's corners are, once it is known what it says.
 *
 * A mesh can be wrong at a corner of a symbol that read correctly. A finder holds no data, so when one of the three was really a piece of data that looks like one, the modules lost around it are few enough to repair and nothing objects. The text is right and the outline is off by as much as a quarter of the symbol.
 *
 * But a symbol that has been read has nothing unknown left in it: every module's colour follows from the payload. So each part of the mesh can be asked whether it reads what is printed there, and a corner that does not is placed again from the parts that do.
 */

import type { GrayImage, Point } from "../types.js";
import { planeThrough, type Mesh } from "./mesh.js";
import { refineModules, type Pose } from "./pose.js";

/** The symbol's four outer corners, from its own top-left clockwise. */
export type Outline = readonly [Point, Point, Point, Point];

/** Side of the square of modules a corner is judged by. It is a finder and its separator. */
const CORNER_REACH = 8;
/** The share of a corner's modules that have to read as printed. A mesh a module off gets about half of a finder's right. */
const MIN_CORNER = 0.85;
/** The same for a node to take part in placing a corner, over the modules within {@link NODE_REACH} of it. */
const MIN_NODE = 0.9;
const NODE_REACH = 2.5;
const TRIMS = 4;
/** Correlation with what is printed on a corner above which that corner is in sight. */
const MIN_MATCH = 0.6;

/** Where the mesh puts a point beyond its outermost node, and the module vectors there. */
const poseBeyond = (
  { cells, spacing, x, y }: Mesh,
  isRight: boolean,
  isLower: boolean,
  /** Modules from the node, along each axis of the symbol. */
  dx: number,
  dy: number
): Pose => {
  const width = cells + 1;
  const node = (isLower ? cells * width : 0) + (isRight ? cells : 0);
  const left = isRight ? node - 1 : node;
  const upper = isLower ? node - width : node;
  const ux = (x[left + 1] - x[left]) / spacing;
  const uy = (y[left + 1] - y[left]) / spacing;
  const vx = (x[upper + width] - x[upper]) / spacing;
  const vy = (y[upper + width] - y[upper]) / spacing;
  return {
    x: x[node] + dx * ux + dy * vx,
    y: y[node] + dx * uy + dy * vy,
    ux,
    uy,
    vx,
    vy,
    score: 0
  };
};

/**
 * The outline of a symbol that has been read.
 *
 * `soft` is the modules as read through `mesh`, and `printed` is what they turned out to be: 1 for dark, -1 for light and 0 where it does not say.
 */
export const outlineOf = (
  image: GrayImage,
  mesh: Mesh,
  soft: Float32Array,
  printed: Float32Array
): Outline => {
  const { size, cells, spacing, inset } = mesh;

  /** The share of the modules in a rectangle that read as printed. */
  const agreement = (
    left: number,
    top: number,
    right: number,
    bottom: number
  ): number => {
    let agreeing = 0;
    let count = 0;
    for (let y = Math.max(0, top); y < Math.min(size, bottom); y++) {
      for (let x = Math.max(0, left); x < Math.min(size, right); x++) {
        const module = printed[y * size + x];
        if (module === 0) continue;
        count++;
        if (soft[y * size + x] > 0 === module > 0) agreeing++;
      }
    }
    return count === 0 ? 0 : agreeing / count;
  };

  let plane: ReturnType<typeof planeThrough> | undefined;
  const planeOfAgreeing = (): ReturnType<typeof planeThrough> => {
    const width = cells + 1;
    const nodes = Array.from({ length: width * width }, (_, node) => ({
      column: inset + (node % width) * spacing,
      row: inset + Math.trunc(node / width) * spacing,
      x: mesh.x[node],
      y: mesh.y[node]
    })).filter(
      ({ column, row }) =>
        agreement(
          Math.round(column - NODE_REACH),
          Math.round(row - NODE_REACH),
          Math.round(column + NODE_REACH),
          Math.round(row + NODE_REACH)
        ) >= MIN_NODE
    );
    // Some of these are most of a module off and agree by luck, all on one side, so the worst fitting are dropped and the plane fitted again.
    let kept = nodes;
    let fitted = planeThrough(kept, size);
    for (let round = 0; round < TRIMS && fitted !== null; round++) {
      const from = fitted;
      const misfit = nodes.map(({ column, row, x, y }) => {
        const at = from.at(column, row);
        return at === null ? Infinity : Math.hypot(at.x - x, at.y - y);
      });
      const typical = misfit.toSorted((a, b) => a - b)[
        Math.trunc(misfit.length / 2)
      ];
      kept = nodes.filter((_, i) => misfit[i] <= 2 * typical);
      fitted = planeThrough(kept, size);
    }
    return fitted;
  };

  const corner = (isRight: boolean, isLower: boolean): Point => {
    const left = isRight ? size - CORNER_REACH : 0;
    const top = isLower ? size - CORNER_REACH : 0;
    // Signs of the directions out of the symbol.
    const across = isRight ? 1 : -1;
    const along = isLower ? 1 : -1;
    const onMesh = poseBeyond(
      mesh,
      isRight,
      isLower,
      across * inset,
      along * inset
    );
    if (
      agreement(left, top, left + CORNER_REACH, top + CORNER_REACH) >=
      MIN_CORNER
    ) {
      return onMesh;
    }

    const half = CORNER_REACH / 2;
    plane ??= planeOfAgreeing();
    const starts = [
      poseBeyond(
        mesh,
        isRight,
        isLower,
        across * (inset - half),
        along * (inset - half)
      ),
      plane?.at(left + half, top + half) ?? null
    ].filter((start) => start !== null);
    const [best] = starts
      .map((start) =>
        refineModules(
          image,
          start,
          CORNER_REACH,
          (column, row) => printed[(top + row) * size + left + column]
        )
      )
      .toSorted((a, b) => b.score - a.score);
    if (best.score >= MIN_MATCH) {
      return {
        x: best.x + half * (across * best.ux + along * best.vx),
        y: best.y + half * (across * best.uy + along * best.vy)
      };
    }
    // The corner is hidden, so all there is to go on is the rest of the symbol.
    return plane?.at(isRight ? size : 0, isLower ? size : 0) ?? onMesh;
  };

  return [
    corner(false, false),
    corner(true, false),
    corner(true, true),
    corner(false, true)
  ];
};
