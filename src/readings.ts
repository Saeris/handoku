/**
 * The ways to read the modules under a grid.
 *
 * Which of them reads a symbol depends on what is wrong with it, and nothing tells beforehand. Each decides anew what is dark and what is light, and error correction says whether it did well.
 */

/** What is done with grey levels, in the order it is done. */
export interface Steps<T> {
  /** Judge how dark each module is against its surroundings. */
  readonly judge: (grays: Float32Array) => Float32Array;
  /** Take blur out of that. */
  readonly sharpen: (soft: Float32Array) => Float32Array;
  /** Decode the result, as it is or as if something lay over the symbol. */
  readonly decode: (soft: Float32Array, isCovered: boolean) => T | null;
}

/**
 * Read modules as they look and with blur taken out, for each version of their grey levels.
 *
 * Only when none of that will do is something taken to lie over the symbol, because that takes the longest and leaves the least to vouch for the result.
 */
export const readEachWay = <T>(
  versions: readonly Float32Array[],
  { judge, sharpen, decode }: Steps<T>,
  expired: () => boolean
): T | null => {
  const readings: Float32Array[] = [];
  for (const grays of versions) {
    if (readings.length > 0 && expired()) return null;
    const plain = judge(grays);
    for (const isSharpened of [false, true]) {
      if (isSharpened && expired()) return null;
      const soft = isSharpened ? sharpen(plain) : plain;
      const result = decode(soft, false);
      if (result !== null) return result;
      readings.push(soft);
    }
  }
  for (const soft of readings) {
    if (expired()) return null;
    const result = decode(soft, true);
    if (result !== null) return result;
  }
  return null;
};
