/**
 * Running the decoder off the main thread.
 *
 * Decoding is synchronous and cannot be made otherwise without rewriting
 * every stage as a coroutine, so a budget bounds how much work is STARTED,
 * not how long the thread is held. Measured on a hard frame, a 40ms budget
 * produced a 208ms block and a 400ms budget a 481ms one — because the first
 * attempt runs before any deadline check, and one expensive stage overruns
 * freely once entered.
 *
 * At 60fps a frame is 16.7ms, so those are 12 and 28 dropped frames: a
 * visible freeze of the preview, on the very frames where the user is trying
 * to line up a shot. No budget setting fixes that, because the problem is
 * occupancy rather than duration.
 *
 * A worker fixes it completely. The decoder is pure — pixels in, string out, no shared state — which is exactly what transfers cleanly across a thread boundary. The frame's buffer is transferred rather than cloned, so crossing the boundary is a pointer hand-off.
 *
 * This module is the worker side. It is deliberately tiny and has no imports beyond the decoder, so it can be bundled as a worker entry by any tool.
 *
 * The protocol: each request is a {@link DecodeRequest}, and every request with a numeric `id` gets exactly one {@link DecodeResponse} with the same `id`, whether or not decoding succeeded. Anything else is ignored, so an application may send its own messages to the same worker.
 */

import { createQrDecoder } from "./qr-decoder.js";
import type { QrDecoderOptions } from "./qr/decoder.js";
import type { DecodedSymbol, SymbolDecoder } from "./types.js";

/** A frame handed to the worker. */
export interface DecodeRequest {
  /** Correlates the reply. */
  readonly id: number;
  readonly data: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
}

/** The worker's reply. */
export interface DecodeResponse {
  readonly id: number;
  /** The symbol, or `null` if there was none or decoding failed. */
  readonly result: DecodedSymbol | null;
  /** Wall-clock time the decode took, for callers pacing their own requests. */
  readonly elapsedMs: number;
  /** Set when decoding threw, so that a fault is not mistaken for an empty frame. */
  readonly error?: string;
}

const isRequest = (value: unknown): value is DecodeRequest =>
  typeof value === `object` &&
  value !== null &&
  `id` in value &&
  typeof value.id === `number`;

/**
 * Wire a worker scope to a decoder.
 *
 * Call from a worker entry module:
 *
 * ```ts
 * import { serveDecoder } from "@saeris/handoku/worker";
 * serveDecoder(self, { timeBudgetMs: 1000 });
 * ```
 *
 * The second argument is either options for the QR decoder or any {@link SymbolDecoder}, which is how to read more than QR in one worker:
 *
 * ```ts
 * const qr = createQrDecoder({ timeBudgetMs: 1000 });
 * const linear = createLinearDecoder({ timeBudgetMs: 500 });
 * serveDecoder(self, { decode: (image) => qr.decode(image) ?? linear.decode(image) });
 * ```
 *
 * The scope is passed in rather than reached for, so this stays testable without a worker and works under any host that provides the same methods — a DOM worker's `self`, a Node `parentPort`, or a stub.
 */
export const serveDecoder = (
  scope: {
    addEventListener?: (
      type: string,
      listener: (event: unknown) => void
    ) => void;
    on?: (type: string, listener: (message: unknown) => void) => void;
    postMessage: (message: unknown) => void;
  },
  decoderOrOptions: SymbolDecoder | QrDecoderOptions = {}
): void => {
  const decoder =
    `decode` in decoderOrOptions
      ? decoderOrOptions
      : createQrDecoder(decoderOrOptions);

  const handle = (payload: unknown): void => {
    // A Node message is the request itself; a DOM MessageEvent carries it on `.data`. The request is tried first because it has a `data` property of its own.
    const frame = isRequest(payload)
      ? payload
      : typeof payload === `object` &&
          payload !== null &&
          `data` in payload &&
          isRequest(payload.data)
        ? payload.data
        : null;
    if (frame === null) return;

    const { id, data, width, height } = frame;
    const started = Date.now();
    const reply = (result: DecodedSymbol | null, error?: string): void => {
      scope.postMessage({
        id,
        result,
        elapsedMs: Date.now() - started,
        ...(error === undefined ? {} : { error })
      } satisfies DecodeResponse);
    };

    // Every request is answered: an exception that escaped here would leave the caller's scan waiting for a reply that never comes.
    try {
      reply(decoder.decode({ data, width, height }));
    } catch (error) {
      reply(null, error instanceof Error ? error.message : String(error));
    }
  };

  if (typeof scope.addEventListener === `function`) {
    scope.addEventListener(`message`, handle);
  } else if (typeof scope.on === `function`) {
    scope.on(`message`, handle);
  } else {
    throw new TypeError(
      `handoku: serveDecoder needs a scope with addEventListener or on`
    );
  }
};
