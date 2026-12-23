import { EventEmitter } from "node:events";
import { MessageChannel } from "node:worker_threads";
import { encodeQR } from "etiket/qr";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { createWorkerScanner } from "../qr/progressive.js";
import type { DecodedSymbol, GrayImage } from "../types.js";
import { serveDecoder } from "../worker.js";

const frame = (): GrayImage => ({
  data: new Uint8ClampedArray(100).fill(200),
  width: 10,
  height: 10
});

const symbol: DecodedSymbol = {
  value: `hello`,
  format: `qr_code`,
  cornerPoints: []
};

const render = (text: string, scale = 4): GrayImage => {
  const matrix = encodeQR(text, { ecLevel: `M` });
  const size = matrix.length;
  const width = (size + 8) * scale;
  const data = new Uint8ClampedArray(width * width).fill(255);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (!matrix[y][x]) continue;
      for (let py = 0; py < scale; py++) {
        for (let px = 0; px < scale; px++) {
          data[((y + 4) * scale + py) * width + (x + 4) * scale + px] = 0;
        }
      }
    }
  }
  return { data, width, height: width };
};

/** A worker under the test's control: it records what it is sent and says only what it is told to. */
const fakeWorker = () => {
  const listeners = new Map<string, Set<(event: { data: unknown }) => void>>();
  const sent: { id: number; data: Uint8ClampedArray }[] = [];
  return {
    sent,
    terminate: vi.fn<() => void>(),
    postMessage: vi.fn<(message: unknown, transfer: ArrayBuffer[]) => void>(
      (message) => {
        sent.push(message as { id: number; data: Uint8ClampedArray });
      }
    ),
    addEventListener: (
      type: string,
      listener: (event: { data: unknown }) => void
    ): void => {
      listeners.set(type, (listeners.get(type) ?? new Set()).add(listener));
    },
    removeEventListener: (
      type: string,
      listener: (event: { data: unknown }) => void
    ): void => {
      listeners.get(type)?.delete(listener);
    },
    emit: (type: string, data?: unknown): void => {
      for (const listener of listeners.get(type) ?? []) listener({ data });
    },
    reply: (body: Record<string, unknown>): void => {
      for (const listener of listeners.get(`message`) ?? []) {
        listener({ data: { id: sent.at(-1)?.id, ...body } });
      }
    },
    listening: (): number =>
      [...listeners.values()].reduce((total, set) => total + set.size, 0)
  };
};

const later = async (): Promise<string> =>
  new Promise((resolve) => {
    setTimeout(() => {
      resolve(`pending`);
    }, 0);
  });

const outcome = async (promise: Promise<unknown>): Promise<string> => {
  try {
    return `resolved ${JSON.stringify(await promise)}`;
  } catch (error) {
    return `rejected ${String(error)}`;
  }
};

/** What a promise has done by now, without waiting for it. */
const state = async (promise: Promise<unknown>): Promise<string> =>
  Promise.race([outcome(promise), later()]);

/** A serveDecoder scope that records replies. `receive` plays the part of an incoming message. */
const scope = (kind: `addEventListener` | `on`) => {
  const handlers: ((message: unknown) => void)[] = [];
  const replies: Record<string, unknown>[] = [];
  return {
    replies,
    receive: (message: unknown): void => {
      for (const handler of handlers) {
        handler(kind === `on` ? message : { data: message });
      }
    },
    target: {
      [kind]: (_type: string, listener: (message: unknown) => void) => {
        handlers.push(listener);
      },
      postMessage: (message: unknown): void => {
        replies.push(message as Record<string, unknown>);
      }
    }
  };
};

describe(`worker scanner`, () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it(`resolves with the worker's symbol and keeps the caller's buffer usable`, async () => {
    const worker = fakeWorker();
    const scanner = createWorkerScanner(worker);
    const input = frame();

    const scanned = scanner.scan(input);
    worker.reply({ result: symbol, elapsedMs: 1 });

    await expect(scanned).resolves.toStrictEqual(symbol);
    expect(worker.sent[0]?.data).not.toBe(input.data);
    expect(scanner.busy).toBe(false);
  });

  it(`drops a frame offered while one is in flight rather than queueing it`, async () => {
    const worker = fakeWorker();
    const scanner = createWorkerScanner(worker);
    void scanner.scan(frame());

    await expect(scanner.scan(frame())).resolves.toBeNull();
    expect(worker.sent).toHaveLength(1);
  });

  it(`rejects the scan when the worker reports that decoding threw, and keeps working`, async () => {
    // WHY: resolving null would read as an empty viewfinder, so a broken decoder would be scanned at forever.
    const worker = fakeWorker();
    const scanner = createWorkerScanner(worker);

    const failed = scanner.scan(frame());
    worker.reply({ result: null, error: `boom` });
    await expect(failed).rejects.toThrow(/boom/u);

    const next = scanner.scan(frame());
    worker.reply({ result: null });
    await expect(next).resolves.toBeNull();
  });

  it.each([{}, { result: 5 }, { result: { value: 1 } }])(
    `rejects a reply of the wrong shape, %o, instead of handing it to the application as a symbol`,
    async (body) => {
      const worker = fakeWorker();
      const scanner = createWorkerScanner(worker);
      const scanned = scanner.scan(frame());

      worker.reply(body);

      await expect(scanned).rejects.toThrow(/^handoku:/u);
    }
  );

  it.each([null, `ready`, { id: 99, result: symbol }, { type: `log` }])(
    `ignores %o, which is not the reply it is waiting for`,
    async (message) => {
      const worker = fakeWorker();
      const scanner = createWorkerScanner(worker);
      const scanned = scanner.scan(frame());

      worker.emit(`message`, message);

      await expect(state(scanned)).resolves.toBe(`pending`);
    }
  );

  it.each([`error`, `exit`])(
    `fails every scan once the worker emits %s, since nothing will ever answer`,
    async (event) => {
      // WHY: a worker script that 404s or is blocked by CSP never replies. Without this the first scan never settles and the camera loop stops dead with no error.
      const worker = fakeWorker();
      const scanner = createWorkerScanner(worker);
      const scanned = scanner.scan(frame());

      worker.emit(event);

      await expect(scanned).rejects.toThrow(/^handoku:/u);
      await expect(scanner.scan(frame())).rejects.toThrow(/^handoku:/u);
      expect(worker.terminate).toHaveBeenCalledOnce();
    }
  );

  it(`rejects a reply that could not be deserialised and accepts the next frame`, async () => {
    const worker = fakeWorker();
    const scanner = createWorkerScanner(worker);
    const scanned = scanner.scan(frame());

    worker.emit(`messageerror`);

    await expect(scanned).rejects.toThrow(/^handoku:/u);
    expect(scanner.busy).toBe(false);
  });

  it(`gives up on a worker that never answers, because one terminated elsewhere says nothing`, async () => {
    vi.useFakeTimers();
    const worker = fakeWorker();
    const scanner = createWorkerScanner(worker, { timeoutMs: 500 });
    const scanned = outcome(scanner.scan(frame()));

    await vi.advanceTimersByTimeAsync(500);

    await expect(scanned).resolves.toMatch(/rejected .*500ms/u);
    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it.each([0, Infinity, 2 ** 31, Number.MAX_VALUE])(
    `waits for ever when told to with a timeout of %d, rather than giving up at once`,
    async (timeoutMs) => {
      // WHY: a timer counts in 32 bits and takes anything longer to mean 1ms, so asking for no limit used to kill the worker on its first frame.
      vi.useFakeTimers();
      const overflow = vi.spyOn(process, `emitWarning`).mockReturnValue();
      const worker = fakeWorker();
      const scanner = createWorkerScanner(worker, { timeoutMs });
      const scanned = scanner.scan(frame());

      expect(vi.getTimerCount()).toBe(0);
      worker.reply({ result: null });

      await expect(scanned).resolves.toBeNull();
      expect(overflow).not.toHaveBeenCalled();
      expect(worker.terminate).not.toHaveBeenCalled();
    }
  );

  it(`still sets the longest timer there is`, () => {
    vi.useFakeTimers();
    const scanner = createWorkerScanner(fakeWorker(), {
      timeoutMs: 2 ** 31 - 1
    });
    void scanner.scan(frame());
    expect(vi.getTimerCount()).toBe(1);
    scanner.close();
  });

  it.each([
    [`closed`, 0],
    [`timed out`, 50]
  ])(
    `survives a Node worker that threw just before it was %s, whose error is delivered afterwards`,
    async (_, timeoutMs) => {
      // WHY: an \`error\` event with no listener is an uncaught exception, which takes the whole server down.
      vi.useFakeTimers();
      const worker = Object.assign(new EventEmitter(), {
        postMessage: (): void => {},
        terminate: (): void => {}
      });
      const scanner = createWorkerScanner(worker, { timeoutMs });
      const scanned = outcome(scanner.scan(frame()));

      if (timeoutMs === 0) scanner.close();
      else await vi.advanceTimersByTimeAsync(timeoutMs);

      expect(() => worker.emit(`error`, new Error(`late`))).not.toThrow();
      await expect(scanned).resolves.toMatch(
        timeoutMs === 0 ? /^resolved null/u : /^rejected .*50ms/u
      );
      expect(worker.listenerCount(`message`)).toBe(0);
      expect(worker.listenerCount(`exit`)).toBe(0);
    }
  );

  it(`does not time out an answered frame later`, async () => {
    vi.useFakeTimers();
    const worker = fakeWorker();
    const scanner = createWorkerScanner(worker, { timeoutMs: 500 });
    const scanned = scanner.scan(frame());
    worker.reply({ result: null });
    await scanned;

    await vi.advanceTimersByTimeAsync(1000);

    expect(worker.terminate).not.toHaveBeenCalled();
  });

  it(`settles the scan in flight when closed, so an awaiting loop can exit`, async () => {
    const worker = fakeWorker();
    const scanner = createWorkerScanner(worker);
    const scanned = scanner.scan(frame());

    scanner.close();

    await expect(state(scanned)).resolves.toBe(`resolved null`);
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(worker.listening()).toBe(0);
  });

  it(`resolves null after close instead of posting to a dead worker and hanging`, async () => {
    const worker = fakeWorker();
    const scanner = createWorkerScanner(worker);
    scanner.close();

    await expect(state(scanner.scan(frame()))).resolves.toBe(`resolved null`);
    expect(worker.sent).toHaveLength(0);
  });

  it(`discards the result of a frame taken before reset, which shows the old scene`, async () => {
    const worker = fakeWorker();
    const scanner = createWorkerScanner(worker);
    const stale = scanner.scan(frame());

    scanner.reset();

    // The worker is still busy, so a new frame is dropped rather than queued behind it.
    await expect(scanner.scan(frame())).resolves.toBeNull();
    worker.reply({ result: symbol });
    await expect(stale).resolves.toBeNull();
    expect(worker.sent).toHaveLength(1);
  });

  it(`is not left busy forever when posting a frame fails`, async () => {
    const worker = fakeWorker();
    worker.postMessage.mockImplementationOnce(() => {
      throw new Error(`could not clone`);
    });
    const scanner = createWorkerScanner(worker);

    await expect(scanner.scan(frame())).rejects.toThrow(/could not clone/u);

    expect(scanner.busy).toBe(false);
  });

  it(`is not left busy forever by a malformed frame`, async () => {
    const worker = fakeWorker();
    const scanner = createWorkerScanner(worker);

    await expect(scanner.scan({ ...frame(), width: -1 })).rejects.toThrow(
      /^handoku:/u
    );

    expect(scanner.busy).toBe(false);
  });
});

describe(`serveDecoder`, () => {
  it.each([`addEventListener`, `on`] as const)(
    `answers a frame delivered through %s`,
    (kind) => {
      // WHY: a Node message is the frame itself, and a frame has a `data` property too. Mistaking it for an event envelope drops every frame and the client waits forever.
      const { target, receive, replies } = scope(kind);
      serveDecoder(target, { timeBudgetMs: 0 });

      receive({ id: 7, ...render(`over the wire`) });

      expect(replies).toMatchObject([
        { id: 7, result: { value: `over the wire` } }
      ]);
    }
  );

  it(`runs a decoder of the application's own, so combining symbologies needs no hand-written protocol`, () => {
    const { target, receive, replies } = scope(`addEventListener`);
    serveDecoder(target, { decode: () => symbol });

    receive({ id: 1, ...frame() });

    expect(replies).toMatchObject([{ id: 1, result: symbol }]);
  });

  it(`replies with the error when the decoder throws, so the caller's scan settles`, () => {
    const { target, receive, replies } = scope(`addEventListener`);
    serveDecoder(target, {
      decode: () => {
        throw new Error(`boom`);
      }
    });

    receive({ id: 2, ...frame() });

    expect(replies).toMatchObject([{ id: 2, result: null, error: `boom` }]);
  });

  it(`replies with an error to a malformed frame rather than staying silent`, () => {
    const { target, receive, replies } = scope(`addEventListener`);
    serveDecoder(target);

    receive({ id: 3, width: 10, height: 10 });

    expect(replies).toMatchObject([{ id: 3, result: null }]);
    expect(replies[0]?.error).toMatch(/^handoku:/u);
  });

  it(`replies with an error when the result cannot be posted`, () => {
    const { target, receive, replies } = scope(`addEventListener`);
    const post = target.postMessage;
    target.postMessage = (message: unknown): void => {
      structuredClone(message);
      post(message);
    };
    serveDecoder(target, {
      decode: () => ({ ...symbol, extra: () => {} })
    });

    receive({ id: 4, ...frame() });

    expect(replies).toMatchObject([{ id: 4, result: null }]);
  });

  it.each([null, 5, `ping`, { type: `ping` }, { id: `a` }, { data: null }])(
    `ignores %o, which belongs to someone else sharing the worker`,
    (message) => {
      const { target, receive, replies } = scope(`addEventListener`);
      serveDecoder(target);

      expect(() => {
        receive(message);
      }).not.toThrow();
      expect(replies).toStrictEqual([]);
    }
  );
});

describe(`worker scanner talking to serveDecoder over a real message channel`, () => {
  it(`round-trips frames through structured clone and transfer`, async () => {
    // WHY: fakes cannot show that what one side posts survives cloning and is what the other side expects.
    const { port1, port2 } = new MessageChannel();
    serveDecoder(port2, { timeBudgetMs: 0 });
    const scanner = createWorkerScanner(port1);
    const input = render(`through a channel`);

    await expect(scanner.scan(input)).resolves.toMatchObject({
      value: `through a channel`,
      format: `qr_code`
    });
    expect(input.data.length).toBeGreaterThan(0);

    scanner.close();
    port1.close();
    port2.close();
  });
});
