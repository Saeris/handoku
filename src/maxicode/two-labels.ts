/**
 * Whether the primary message of a symbol is from the same label as the rest of it.
 *
 * Nothing in a symbol ties the two together. The primary message is close round the rings and the secondary message is all round that, so the middle of one label on top of another leaves both sound, and there are few places where codewords of the two are side by side for `agreement.ts` to compare.
 *
 * What spoils the modules round about a part of the primary message mostly spoils that part as well, though. Where one label ends and another begins it does not: the primary message has next to nothing wrong, and what sticks out from under it or is covered by it is wrong all along the edge.
 */

import { CODEWORD_BITS, DATA_MODULES, placeOf } from "./layout.js";

/** Codewords of the primary message. */
const PRIMARY = 20;
/** How far round about a module to look, in modules. */
const NEAR = 2.5;
/** How many modules of the secondary message there have to be for them to say anything. */
const FEWEST = 2;
/** The most evidence of two labels, in bits, that a symbol is still believed with. Of symbols with something stuck over a part of them, two in a thousand have more. */
const MOST = 10;

const primary = DATA_MODULES.subarray(0, PRIMARY * CODEWORD_BITS);
const secondary = DATA_MODULES.subarray(PRIMARY * CODEWORD_BITS);

/** The modules of the primary message that are near the secondary message, each with those of that round about it. */
const BORDER = Array.from(primary, (module) => {
  const { x, y } = placeOf(module);
  const beside = secondary.filter((other) => {
    const at = placeOf(other);
    return Math.hypot(at.x - x, at.y - y) <= NEAR;
  });
  return { module, beside };
}).filter(({ beside }) => beside.length >= FEWEST);

/**
 * Whether the primary message has about as much wrong as what is round about it, given which modules were read wrongly.
 *
 * It takes each module to be as likely to be wrong as those of the secondary message round about it are, and says no if far fewer are than that comes to. That there are more says nothing, because then the damage is in the middle.
 */
export const isOfOneLabel = (isWrong: Uint8Array): boolean => {
  let expected = 0;
  let found = 0;
  for (const { module, beside } of BORDER) {
    let wrong = 0;
    for (const other of beside) wrong += isWrong[other];
    expected += wrong / beside.length;
    found += isWrong[module];
  }
  if (found >= expected) return true;
  // How much likelier it is that so few are wrong if that is all there is to expect than if as many are as round about.
  const nats =
    expected - found - (found > 0 ? found * Math.log(expected / found) : 0);
  return nats / Math.LN2 <= MOST;
};
