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
 * Same shape as {@link createProgressiveScanner} but asynchronous, because
 * the work happens elsewhere. The main thread stays free: measured on a hard
 * frame, an in-thread decode blocks 208ms at a 40ms budget and 481ms at
 * 400ms, which at 60fps is 12 and 28 dropped frames respectively — a visible
 * freeze on exactly the frames where someone is lining up a shot.
 *
 * Frames offered while a decode is in flight are DROPPED rather than queued.
 * A camera produces frames faster than they can be decoded, and a queue would
 * grow without bound while returning increasingly stale results; the next
 * frame is always a better input than a backlogged one.
 */
export interface WorkerScanner {
  /** Offer a frame. Resolves `null` if dropped, still ramping, or unreadable. */
  scan(image: GrayImage): Promise<DecodedSymbol | null>;
  /** Reset the effort ramp — call when the scene changes. */
  reset(): void;
  /** Stop the worker and release it. */
  close(): void;
  /** Whether a decode is currently in flight. */
  readonly busy: boolean;
}

/**
 * Wrap a worker in the progressive interface.
 *
 * The worker is supplied rather than constructed here, because how a worker
 * is created is a bundler question — `new Worker(new URL(...), { type:
 * "module" })` in Vite, a blob URL elsewhere — and a library that guessed
 * would be wrong for most consumers.
 */
export const createWorkerScanner = (
  worker: {
    // This package compiles without the DOM lib on purpose, so the type is
    // written out rather than referencing `Worker`, and it describes only the
    // one call made below. Anything wider is a claim about the worker that a
    // real one may not meet: parameters are contravariant, so asking for an
    // optional or `unknown` second argument rejects both the DOM's `Worker`
    // and Node's under `strict`, while working perfectly at runtime.
    postMessage: (message: unknown, transfer: ArrayBuffer[]) => void;
    addEventListener?: (
      type: string,
      listener: (event: { data: unknown }) => void
    ) => void;
    on?: (type: string, listener: (message: unknown) => void) => void;
    terminate?: () => void;
  },
  {
    initialBudgetMs = 40,
    maxBudgetMs = 400,
    growth = 1.6
  }: ProgressiveOptions = {}
): WorkerScanner => {
  let budget = initialBudgetMs;
  let nextId = 0;
  let inFlight = false;
  const pending = new Map<
    number,
    (response: { result: DecodedSymbol | null }) => void
  >();

  const receive = (payload: unknown): void => {
    // Narrowed by runtime checks rather than a cast: a DOM MessageEvent
    // carries the payload on `.data` while a Node message IS the payload, and
    // asserting one shape would silently misread the other.
    if (payload === null || typeof payload !== `object`) return;

    const envelope = payload as { data?: unknown };
    const body: unknown =
      typeof envelope.data === `object` && envelope.data !== null
        ? envelope.data
        : payload;

    if (body === null || typeof body !== `object`) return;
    if (!(`id` in body) || typeof body.id !== `number`) return;

    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- `id` is checked above; `result` is the worker's own reply and is passed through unchecked, as before
    const response = body as { id: number; result: DecodedSymbol | null };
    const resolve = pending.get(response.id);
    if (resolve === undefined) return;

    pending.delete(response.id);
    inFlight = false;
    resolve(response);
  };

  if (typeof worker.addEventListener === `function`) {
    worker.addEventListener(`message`, receive);
  } else if (typeof worker.on === `function`) {
    worker.on(`message`, receive);
  }

  return {
    get busy(): boolean {
      return inFlight;
    },

    scan: async (image: GrayImage): Promise<DecodedSymbol | null> => {
      // Dropped rather than queued: a camera outruns the decoder, and a queue
      // would grow unbounded while returning ever staler results.
      if (inFlight) return null;

      inFlight = true;
      const id = nextId++;

      const settled = new Promise<{ result: DecodedSymbol | null }>(
        (resolve) => {
          pending.set(id, resolve);
        }
      );

      // Copied before transfer: transferring detaches the caller's buffer,
      // and a caller reusing one frame buffer across frames — which is the
      // normal pattern — would find it empty on the next read.
      const copy = new Uint8ClampedArray(image.data);
      worker.postMessage(
        { id, data: copy, width: image.width, height: image.height },
        [copy.buffer]
      );

      const { result } = await settled;

      budget =
        result === null
          ? Math.min(maxBudgetMs, budget * growth)
          : initialBudgetMs;

      return result;
    },

    reset: (): void => {
      budget = initialBudgetMs;
    },

    close: (): void => {
      pending.clear();
      inFlight = false;
      worker.terminate?.();
    }
  };
};
