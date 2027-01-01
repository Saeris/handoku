import ts from "typescript";
import { describe, expect, it } from "vite-plus/test";

/** Never written to disk. Forward slashes, because that is how the compiler asks. */
const ENTRY = `${import.meta.dirname.replaceAll(`\\`, `/`)}/consumer.ts`;

/**
 * Type-check a snippet as a consumer's strict project would, and return what
 * the compiler complained about.
 *
 * Run through the compiler rather than written as ordinary typed code because
 * this package compiles without the DOM lib on purpose. Referencing that lib
 * from a spec would add it to the whole program, and the reader's own source
 * could then reach for a DOM global without anything failing.
 */
const typeErrors = (source: string, options: ts.CompilerOptions): string[] => {
  const compilerOptions: ts.CompilerOptions = {
    target: ts.ScriptTarget.ESNext,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    ...options
  };
  const base = ts.createCompilerHost(compilerOptions);
  const host: ts.CompilerHost = {
    ...base,
    fileExists: (path) => path === ENTRY || base.fileExists(path),
    getSourceFile: (path, ...rest) =>
      path === ENTRY
        ? ts.createSourceFile(path, source, ts.ScriptTarget.ESNext)
        : base.getSourceFile(path, ...rest)
  };

  return ts
    .getPreEmitDiagnostics(ts.createProgram([ENTRY], compilerOptions, host))
    .map(({ messageText }) =>
      ts.flattenDiagnosticMessageText(messageText, `\n`)
    );
};

describe(`createWorkerScanner's worker parameter`, () => {
  it(`accepts a browser Worker, so the documented call compiles in a strict app`, () => {
    // WHY: this shipped broken. A structural type that no real `Worker`
    // satisfies works at runtime and fails in every strict consumer, and
    // nothing in this repo would notice because nothing here has the DOM lib.
    expect(
      typeErrors(
        `import { createWorkerScanner } from "../index.js";
         createWorkerScanner(
           new Worker(new URL("./decoder.worker.ts", import.meta.url), {
             type: "module"
           })
         );`,
        { lib: [`lib.esnext.d.ts`, `lib.dom.d.ts`], types: [] }
      )
    ).toEqual([]);
  }, 30_000);

  it(`accepts a Node worker, so the same scanner can run on a server`, () => {
    // WHY: the scanner listens through `on` when there is no
    // `addEventListener`, which only a Node worker needs. Its `postMessage`
    // is typed differently from the DOM's, so fixing one can break the other.
    expect(
      typeErrors(
        `import { Worker } from "node:worker_threads";
         import { createWorkerScanner } from "../index.js";
         createWorkerScanner(new Worker("./decoder.worker.mjs"));`,
        { lib: [`lib.esnext.d.ts`], types: [`node`] }
      )
    ).toEqual([]);
  }, 30_000);

  it(`still rejects something that cannot post a message`, () => {
    // WHY: guards the two tests above. If the snippet stopped resolving the
    // real signature, everything would be accepted and they would pass anyway.
    expect(
      typeErrors(
        `import { createWorkerScanner } from "../index.js";
         createWorkerScanner({ terminate: () => {} });`,
        { lib: [`lib.esnext.d.ts`, `lib.dom.d.ts`], types: [] }
      )
    ).toHaveLength(1);
  }, 30_000);
});

describe(`serveDecoder's scope parameter`, () => {
  it(`accepts a browser worker's self under the DOM and webworker libs`, () => {
    // WHY: \`serveDecoder(self)\` is the whole of the documented worker, and which of the two libs types \`self\` depends on the application's tsconfig.
    for (const lib of [`lib.dom.d.ts`, `lib.webworker.d.ts`]) {
      expect(
        typeErrors(
          `import { serveDecoder } from "../worker.js";
           serveDecoder(self, { timeBudgetMs: 0 });
           serveDecoder(self, { decode: () => null });`,
          { lib: [`lib.esnext.d.ts`, lib], types: [] }
        )
      ).toEqual([]);
    }
  }, 60_000);

  it(`accepts a Node parentPort`, () => {
    expect(
      typeErrors(
        `import { parentPort } from "node:worker_threads";
         import { serveDecoder } from "../worker.js";
         serveDecoder(parentPort!);`,
        { lib: [`lib.esnext.d.ts`], types: [`node`] }
      )
    ).toEqual([]);
  }, 30_000);
});

describe(`the payload of a decoded symbol`, () => {
  it(`is known to be QR's when only QR was read, so an app that reads nothing else compiles as it did before there was anything else`, () => {
    expect(
      typeErrors(
        `import { createProgressiveScanner, createQrDecoder } from "../index.js";
         import type { GrayImage, QrPayload, QrSegment, QrStructuredAppend, SymbolDecoder } from "../index.js";
         declare const image: GrayImage;
         export const decoder: SymbolDecoder = createQrDecoder();
         for (const symbol of [
           createQrDecoder().decode(image),
           createProgressiveScanner().scan(image)
         ]) {
           const segments: readonly QrSegment[] | undefined = symbol?.segments;
           const place: QrStructuredAppend | undefined = symbol?.structuredAppend;
           const payload: Partial<QrPayload> | null = symbol;
           console.log(segments, place, payload);
         }`,
        { lib: [`lib.esnext.d.ts`], types: [`node`] }
      )
    ).toEqual([]);
  }, 30_000);

  it(`is known to be that of the one kind that was read, so an app that reads Data Matrix or Aztec compiles as it did before there was Micro QR`, () => {
    expect(
      typeErrors(
        `import type { GrayImage, QrSegment } from "../index.js";
         import { createAztecDecoder, type AztecSegment } from "../aztec/index.js";
         import { createDataMatrixDecoder, type DataMatrixSegment } from "../datamatrix/index.js";
         import { createHanXinDecoder, type HanXinSegment } from "../hanxin/index.js";
         import { createMicroQrDecoder, type MicroQrVersion } from "../microqr/index.js";
         import { createRmqrDecoder, type RmqrVersion } from "../rmqr/index.js";
         declare const image: GrayImage;
         export const aztec: readonly AztecSegment[] | undefined = createAztecDecoder().decode(image)?.segments;
         export const dm: readonly DataMatrixSegment[] | undefined = createDataMatrixDecoder().decode(image)?.segments;
         export const hanXin: readonly HanXinSegment[] | undefined = createHanXinDecoder().decode(image)?.segments;
         export const microQr: readonly QrSegment[] | undefined = createMicroQrDecoder().decode(image)?.segments;
         export const version: MicroQrVersion | undefined = createMicroQrDecoder().decode(image)?.version;
         export const rmqr: readonly QrSegment[] | undefined = createRmqrDecoder().decode(image)?.segments;
         export const strip: RmqrVersion | undefined = createRmqrDecoder().decode(image)?.version;`,
        { lib: [`lib.esnext.d.ts`], types: [`node`] }
      )
    ).toEqual([]);
  }, 30_000);

  it(`can be told by its format where either could have been read, as the changelog says`, () => {
    expect(
      typeErrors(
        `import type { DecodedSymbol, QrSegment, QrSymbol } from "../index.js";
         import type { AztecSegment, AztecSymbol } from "../aztec/index.js";
         import type { DataMatrixSegment, DataMatrixSymbol } from "../datamatrix/index.js";
         import type { HanXinSegment, HanXinSymbol } from "../hanxin/index.js";
         import type { MaxiCodeSegment, MaxiCodeSymbol } from "../maxicode/index.js";
         import type { MicroPdf417Symbol } from "../micropdf417/index.js";
         import type { MicroQrSymbol } from "../microqr/index.js";
         import type { Pdf417Segment, Pdf417Symbol } from "../pdf417/index.js";
         import type { AustraliaPostCustomerInformation, PostalSymbol } from "../postal/index.js";
         import type { RmqrSymbol } from "../rmqr/index.js";
         declare const symbol: DecodedSymbol;
         const isQr = (s: DecodedSymbol): s is QrSymbol => s.format === "qr_code";
         const isDataMatrix = (s: DecodedSymbol): s is DataMatrixSymbol => s.format === "data_matrix";
         const isAztec = (s: DecodedSymbol): s is AztecSymbol => s.format === "aztec";
         const isHanXin = (s: DecodedSymbol): s is HanXinSymbol => s.format === "han_xin";
         const isMaxiCode = (s: DecodedSymbol): s is MaxiCodeSymbol => s.format === "maxi_code";
         const isMicroQr = (s: DecodedSymbol): s is MicroQrSymbol => s.format === "micro_qr_code";
         const isRmqr = (s: DecodedSymbol): s is RmqrSymbol => s.format === "rm_qr_code";
         const isPdf417 = (s: DecodedSymbol): s is Pdf417Symbol => s.format === "pdf417";
         const isMicroPdf417 = (s: DecodedSymbol): s is MicroPdf417Symbol => s.format === "micro_pdf417";
         const isAustraliaPost = (s: DecodedSymbol): s is PostalSymbol => s.format === "australia_post";
         export const customer: AustraliaPostCustomerInformation | undefined = isAustraliaPost(symbol) ? symbol.customerInformation : undefined;
         export const qr: readonly QrSegment[] | undefined = isQr(symbol) ? symbol.segments : undefined;
         export const dm: readonly DataMatrixSegment[] | undefined = isDataMatrix(symbol) ? symbol.segments : undefined;
         export const aztec: readonly AztecSegment[] | undefined = isAztec(symbol) ? symbol.segments : undefined;
         export const hanXin: readonly HanXinSegment[] | undefined = isHanXin(symbol) ? symbol.segments : undefined;
         export const microQr: readonly QrSegment[] | undefined = isMicroQr(symbol) ? symbol.segments : undefined;
         export const rmqr: readonly QrSegment[] | undefined = isRmqr(symbol) ? symbol.segments : undefined;
         export const pdf417: readonly Pdf417Segment[] | undefined = isPdf417(symbol) ? symbol.segments : undefined;
         export const maxicode: readonly MaxiCodeSegment[] | undefined = isMaxiCode(symbol) ? symbol.segments : undefined;
         export const small: readonly Pdf417Segment[] | undefined = isMicroPdf417(symbol) ? symbol.segments : undefined;`,
        { lib: [`lib.esnext.d.ts`], types: [`node`] }
      )
    ).toEqual([]);
  }, 30_000);
});
