/**
 * What is printed on every MaxiCode symbol, for a grid to be laid by: the rings, and the groups of modules round them that say which way up it is.
 *
 * All of it is within seven modules of the middle, and the symbol reaches fifteen to every side and twenty into its corners. The two dark modules in one of the corners are the same on every symbol too, but so far from the rest that a grid has to be right already to come near them, and they are not used.
 */

import type { Edges, Extent, Pairs } from "../shapes.js";
import type { Point } from "../types.js";
import {
  DATA_MODULES,
  MARKS,
  OUTER_RADIUS,
  OUTLINE,
  RINGS,
  placeOf
} from "./layout.js";

const [TOP_LEFT, , BOTTOM_RIGHT] = OUTLINE;
/** The size of a symbol in modules across, both ways: its rows are closer together than its columns. */
export const EXTENT: Extent = {
  columns: BOTTOM_RIGHT.x - TOP_LEFT.x,
  rows: BOTTOM_RIGHT.y - TOP_LEFT.y
};
/** A point that is given from the middle of the rings, as one from the top left corner. */
export const fromCorner = ({ x, y }: Point): Point => ({
  x: x - TOP_LEFT.x,
  y: y - TOP_LEFT.y
});

/** Places round each edge of the rings. */
const AROUND = 48;
/** Along the side that two modules share, in modules to either side of its middle. */
const ALONG_SIDE = [-0.18, 0, 0.18] as const;
/** How far outside the rings has to be light for their outer edge to be looked at, in modules. */
const OUTSIDE = 0.35;

/** The directions from the middle at each edge, every other one half a step on. */
const DIRECTIONS = Array.from({ length: RINGS + 1 }, (_, edge) =>
  Array.from({ length: AROUND }, (_unused, i) => {
    const angle = (2 * Math.PI * (i + (edge % 2) / 2)) / AROUND;
    return { x: Math.cos(angle), y: Math.sin(angle) };
  })
);
const DATA = Array.from(DATA_MODULES, placeOf);
const PLACES = [...DATA, ...MARKS.map(([module]) => placeOf(module))];
/** Whether none of some modules is near enough to a place to show there. */
const isClearOf = (modules: readonly Point[], { x, y }: Point): boolean =>
  modules.every((module) => Math.hypot(module.x - x, module.y - y) > 0.75);
/** The directions in which there is no module right outside the rings, which could be of either colour. */
const OPEN = DIRECTIONS[RINGS].filter(({ x, y }) => {
  const radius = OUTER_RADIUS + OUTSIDE;
  return isClearOf(PLACES, { x: radius * x, y: radius * y });
});

/** An edge halfway from a dark point to a light one. */
const between = (dark: Point, light: Point): number[] => {
  const d = fromCorner(dark);
  const l = fromCorner(light);
  return [
    (d.x + l.x) / 2,
    (d.y + l.y) / 2,
    (l.x - d.x) / 2,
    (l.y - d.y) / 2,
    1
  ];
};

/** The sides that a dark module and a light one of the groups share, but for the end of one where it meets a module of data. */
const SIDES = MARKS.flatMap(([dark, colour]) => {
  if (colour === 0) return [];
  const from = placeOf(dark);
  return MARKS.flatMap(([light, other]) => {
    const to = placeOf(light);
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    if (other === 1 || Math.hypot(dx, dy) > 1.1) return [];
    return ALONG_SIDE.flatMap((along) => {
      const x = from.x - along * dy;
      const y = from.y + along * dx;
      return isClearOf(DATA, { x: x + dx / 2, y: y + dy / 2 })
        ? between({ x, y }, { x: x + dx, y: y + dy })
        : [];
    });
  });
});

/** The edges of the rings, which come first. Printers do not agree on how large they are next to the modules: on some parcels they are a twentieth too wide. */
export const LOOSE = {
  count: RINGS * AROUND + OPEN.length,
  column: fromCorner({ x: 0, y: 0 }).x,
  row: fromCorner({ x: 0, y: 0 }).y
} as const;

/** The edges that are printed on a symbol whose rings are so far from their middle, from the inside. The first is dark, and every other one. */
export const edgesOf = (radii: readonly number[]): Edges => {
  const width = radii[1] - radii[0];
  // From the light middle to what is left empty round the outermost ring.
  const middles = [radii[0] - width, ...radii, OUTER_RADIUS + width / 2];
  const rings = DIRECTIONS.flatMap((directions, edge) => {
    const [inner, outer] = [middles[edge], middles[edge + 1]];
    const [dark, light] = edge % 2 === 0 ? [outer, inner] : [inner, outer];
    return (edge === RINGS ? OPEN : directions).flatMap(({ x, y }) =>
      between({ x: dark * x, y: dark * y }, { x: light * x, y: light * y })
    );
  });
  return Float64Array.from([...rings, ...SIDES]);
};

/** Points to either side of each edge, as pairs of a dark one and a light one, that are nearer to it by some share than the middles of the rings are. */
export const pairsBeside = (edges: Edges, share: number): Pairs => {
  const pairs = new Float64Array(edges.length);
  for (let i = 0; i < edges.length; i += 5) {
    const [x, y, dx, dy, weight] = edges.subarray(i, i + 5);
    pairs.set(
      [x - share * dx, y - share * dy, x + share * dx, y + share * dy, weight],
      i
    );
  }
  return pairs;
};
