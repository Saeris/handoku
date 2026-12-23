/**
 * Scanning across frames rather than within one.
 *
 * The retry ladder is what makes difficult symbols readable, and it costs far
 * more than one frame can afford. Measured on the benchmark corpus, the
 * decoder reads **61.6%** with no time limit and **41.9%** at the 120ms
 * default a viewfinder needs — so a third of its capability is unreachable in
 * the configuration people actually run, and no budget recovers it: a sweep
 * showed recognition still climbing at 700ms.
 *
 * That is a false choice, because a camera is not a still image. It supplies
 * thirty frames a second, each nearly free and each slightly different. Ten
 * frames at 120ms is 1.2 seconds of decoding work at full frame rate, without
 * ever stalling the preview.
 *
 * So this spends a small budget per frame and raises it, frame by frame, while a symbol is in view and will not read. Each frame runs the ladder from the start, so a larger budget reaches further down it. A code held steadily in view gets the whole ladder within a second; a frame with nothing in it costs one cheap pass and earns the next frame nothing extra.
 *
 * The decoder itself stays pure and synchronous — this wraps it rather than changing it, so a still image can still run the whole ladder at once.
 */

import { binarize, downscale, invertMatrix } from "../binarize.js";
import type { DecodedSymbol, GrayImage } from "../types.js";
import { assertGrayImage } from "../guard.js";
import { createQrDecoder } from "../qr-decoder.js";
import type { QrDecoderOptions } from "./decoder.js";
import { findFinderPatterns } from "./locate.js";

/** A scanner that improves its effort as frames arrive. */
export interface ProgressiveScanner {
  /**
   * Offer one frame.
   *
   * Returns a symbol as soon as one is read, and `null` otherwise — including
   * while effort is still ramping up.
   */
  scan(image: GrayImage): DecodedSymbol | null;

  /**
   * Reset the effort ramp.
   *
   * Call when the scene changes — a new code presented, the camera moved
   * somewhere else — so the next frame starts cheap again rather than
   * inheriting effort earned by a symbol that is no longer there.
   */
  reset(): void;

  /** How much effort the next frame will receive, in milliseconds. */
  readonly budgetMs: number;
}

/** Options for {@link createProgressiveScanner}. */
export interface ProgressiveOptions extends Omit<
  QrDecoderOptions,
  `timeBudgetMs`
> {
  /**
   * Budget for the first frame, in milliseconds.
   *
   * Deliberately small. Most frames a camera delivers contain no code at all,
   * and this is what every one of them costs.
   */
  initialBudgetMs?: number;

  /**
   * Ceiling on the per-frame budget.
   *
   * 400ms by default, or `initialBudgetMs` if that is larger: beyond that a single frame stalls the preview noticeably, and at 30fps the ladder has had a dozen frames to work with by the time the ramp reaches it. Like every budget here it bounds the work a frame starts, so a frame can run well past it.
   */
  maxBudgetMs?: number;

  /**
   * How much the budget grows per consecutive frame that shows a symbol and fails to read it. At least 1.
   *
   * Growth is conditional on there being something to find: a frame with no finder candidate at all returns the budget to `initialBudgetMs`, or a camera pointed at a wall would ramp to its ceiling and stay there.
   */
  growth?: number;
}

/**
 * Whether anything in the frame looks like part of a QR symbol: a single finder candidate, in a polarity the decoder will try.
 *
 * Run on a half-size copy of a large frame, which costs about 4ms against 9ms at full size on a 720p frame. Of the corpus images the ramp can rescue (unread at 40ms, read at 400ms), this sees a candidate in 84%; requiring two sees 74%.
 */
const showsSymbol = (
  image: GrayImage,
  polarity: QrDecoderOptions[`polarity`] = `both`
): boolean => {
  const small =
    Math.min(image.width, image.height) >= 600 ? downscale(image, 2) : image;
  const matrix = binarize(small);

  return (
    (polarity !== `light-on-dark` && findFinderPatterns(matrix).length > 0) ||
    (polarity !== `dark-on-light` &&
      findFinderPatterns(invertMatrix(matrix)).length > 0)
  );
};

const assertRamp = (initial: number, max: number, growth: number): void => {
  // Below 1ms the budget rounds to 0, which the decoder reads as no limit at all.
  if (!(initial >= 1)) {
    throw new RangeError(
      `handoku: initialBudgetMs must be at least 1, got ${String(initial)}`
    );
  }
  if (!(max >= initial)) {
    throw new RangeError(
      `handoku: maxBudgetMs must be at least initialBudgetMs, got ${String(max)}`
    );
  }
  if (!(growth >= 1 && Number.isFinite(growth))) {
    throw new RangeError(
      `handoku: growth must be at least 1, got ${String(growth)}`
    );
  }
};

/**
 * Create a scanner that spreads decoding effort across frames.
 *
 * The ramp is driven by evidence rather than by a timer. A frame with no sign of a symbol resets it, because there is nothing to spend effort on; a frame that shows one and cannot read it raises the budget, because that is exactly the case where more effort pays.
 */
export const createProgressiveScanner = ({
  initialBudgetMs = 40,
  maxBudgetMs = Math.max(400, initialBudgetMs),
  growth = 1.6,
  ...decoderOptions
}: ProgressiveOptions = {}): ProgressiveScanner => {
  assertRamp(initialBudgetMs, maxBudgetMs, growth);
  let budget = initialBudgetMs;

  return {
    get budgetMs(): number {
      return budget;
    },

    scan: (image: GrayImage): DecodedSymbol | null => {
      const result = createQrDecoder({
        ...decoderOptions,
        timeBudgetMs: Math.round(budget)
      }).decode(image);

      // After a read, whatever comes next is a different scan, and starting expensive would waste effort on the frames after it.
      budget =
        result === null && showsSymbol(image, decoderOptions.polarity)
          ? Math.min(maxBudgetMs, budget * growth)
          : initialBudgetMs;

      return result;
    },

    reset: (): void => {
      budget = initialBudgetMs;
    }
  };
};

/**
 * Drive a decoder running in a worker.
 *
 * The main thread stays free: measured on a hard frame, an in-thread decode blocks 208ms at a 40ms budget and 481ms at 400ms, which at 60fps is 12 and 28 dropped frames respectively — a visible freeze on exactly the frames where someone is lining up a shot.
 *
 * Frames offered while a decode is in flight are DROPPED rather than queued. A camera produces frames faster than they can be decoded, and a queue would grow without bound while returning increasingly stale results; the next frame is always a better input than a backlogged one.
 *
 * There is no effort ramp here: how long the worker spends on a frame is set where its decoder is built, by `serveDecoder`, since nothing it does can stall the preview.
 */
export interface WorkerScanner {
  /**
   * Offer a frame.
   *
   * Resolves `null` if the frame held nothing readable, was dropped because one was already in flight, was overtaken by `reset()`, or if the scanner is closed.
   *
   * Rejects if the frame is malformed or the worker failed. A decode that threw, or a reply that made no sense, costs that frame only. A worker that emits `error` or `exit`, or does not answer within `timeoutMs`, is terminated and every later call rejects: make a new worker and scanner to carry on.
   */
  scan(image: GrayImage): Promise<DecodedSymbol | null>;
  /** Discard the result of the frame in flight. Call when the scene changes, so a symbol from the old one is not reported for the new. */
  reset(): void;
  /** Stop the worker and release it. A scan in flight resolves `null`. */
  close(): void;
  /** Whether a decode is currently in flight. */
  readonly busy: boolean;
}

/** Options for {@link createWorkerScanner}. */
export interface WorkerScannerOptions {
  /**
   * How long to wait for the worker to answer a frame before giving up on it, in milliseconds, or `0` to wait for ever.
   *
   * A minute by default, because it exists for a worker that will never answer, such as one terminated by other code, which raises no event, and not to hurry a slow frame: with no time budget a noisy 12 megapixel frame takes over 20 seconds on a desktop. The first frame also waits for the worker's script to load.
   */
  timeoutMs?: number;
}

/**
 * The parts of a DOM or Node worker the scanner uses.
 *
 * This package compiles without the DOM lib on purpose, so the type is written out rather than referencing `Worker`, and it asks no more than is called. Anything wider is a claim about the worker that a real one may not meet: parameters are contravariant, so asking for an optional or `unknown` second argument rejects both the DOM's `Worker` and Node's under `strict`, while working perfectly at runtime.
 */
interface WorkerLike {
  postMessage: (message: unknown, transfer: ArrayBuffer[]) => void;
  addEventListener?: (
    type: string,
    listener: (event: { data: unknown }) => void
  ) => void;
  removeEventListener?: (
    type: string,
    listener: (event: { data: unknown }) => void
  ) => void;
  on?: (type: string, listener: (message: unknown) => void) => void;
  off?: (type: string, listener: (message: unknown) => void) => void;
  terminate?: () => void;
}

/** A reply's `result`, checked as far as an application will rely on it. */
const isResult = (value: unknown): value is DecodedSymbol | null =>
  value === null ||
  (typeof value === `object` &&
    `value` in value &&
    typeof value.value === `string` &&
    `format` in value &&
    typeof value.format === `string` &&
    `cornerPoints` in value &&
    Array.isArray(value.cornerPoints));

/**
 * Wrap a worker running {@link serveDecoder}.
 *
 * The worker is supplied rather than constructed here, because how a worker is created is a bundler question — `new Worker(new URL(...), { type: "module" })` in Vite, a blob URL elsewhere — and a library that guessed would be wrong for most consumers.
 */
export const createWorkerScanner = (
  worker: WorkerLike,
  { timeoutMs = 60_000 }: WorkerScannerOptions = {}
): WorkerScanner => {
  if (!(timeoutMs >= 0)) {
    throw new RangeError(
      `handoku: timeoutMs must be 0 or more, got ${String(timeoutMs)}`
    );
  }

  let nextId = 0;
  let closed = false;
  let failure: Error | null = null;
  let current: {
    readonly id: number;
    readonly resolve: (result: DecodedSymbol | null) => void;
    readonly reject: (error: Error) => void;
    timer?: ReturnType<typeof setTimeout>;
    stale: boolean;
  } | null = null;

  /** Take the frame in flight, so that it can be settled exactly once. */
  const take = (): typeof current => {
    const taken = current;
    current = null;
    clearTimeout(taken?.timer);
    return taken;
  };

  const receive = (payload: unknown): void => {
    if (current === null) return;
    // A Node message is the reply itself; a DOM MessageEvent carries it on `.data`.
    const body =
      typeof payload === `object` && payload !== null && !(`id` in payload)
        ? (payload as { data?: unknown }).data
        : payload;
    if (typeof body !== `object` || body === null) return;
    if (!(`id` in body) || body.id !== current.id) return;

    const frame = take();
    if (`error` in body && typeof body.error === `string`) {
      frame?.reject(
        new Error(`handoku: decoding failed in the worker: ${body.error}`)
      );
    } else if (`result` in body && isResult(body.result)) {
      frame?.resolve(frame.stale ? null : body.result);
    } else {
      frame?.reject(new Error(`handoku: the worker's reply has no result`));
    }
  };

  const listeners: Array<[string, (event: unknown) => void]> = [];

  const release = (): void => {
    for (const [type, listener] of listeners) {
      if (worker.removeEventListener === undefined) {
        worker.off?.(type, listener);
      } else {
        worker.removeEventListener(type, listener);
      }
    }
    worker.terminate?.();
  };

  const fail = (reason: string): void => {
    failure = new Error(`handoku: ${reason}`);
    const frame = take();
    release();
    frame?.reject(failure);
  };

  listeners.push(
    [`message`, receive],
    [
      `messageerror`,
      (): void => {
        take()?.reject(
          new Error(`handoku: the worker's reply could not be deserialised`)
        );
      }
    ],
    [
      `error`,
      (): void => {
        fail(`the worker failed to load or threw`);
      }
    ],
    [
      `exit`,
      (): void => {
        fail(`the worker exited`);
      }
    ]
  );

  for (const [type, listener] of listeners) {
    if (worker.addEventListener === undefined) {
      worker.on?.(type, listener);
    } else {
      worker.addEventListener(type, listener);
    }
  }

  return {
    get busy(): boolean {
      return current !== null;
    },

    scan: async (image: GrayImage): Promise<DecodedSymbol | null> => {
      if (closed) return null;
      if (failure !== null) throw failure;
      assertGrayImage(image);
      if (current !== null) return null;

      // Copied before transfer: transferring detaches the buffer, and a caller reusing one frame buffer across frames — the normal pattern — would find it empty on the next read.
      const copy = new Uint8ClampedArray(image.data);
      const id = nextId++;

      return new Promise((resolve, reject) => {
        current = { id, resolve, reject, stale: false };
        if (timeoutMs > 0) {
          current.timer = setTimeout(() => {
            fail(`the worker did not answer within ${timeoutMs}ms`);
          }, timeoutMs);
        }

        try {
          worker.postMessage(
            { id, data: copy, width: image.width, height: image.height },
            [copy.buffer]
          );
        } catch (error) {
          take();
          reject(error instanceof Error ? error : new Error(String(error)));
        }
      });
    },

    reset: (): void => {
      if (current !== null) current.stale = true;
    },

    close: (): void => {
      if (closed) return;
      closed = true;
      const frame = take();
      if (failure === null) release();
      frame?.resolve(null);
    }
  };
};
