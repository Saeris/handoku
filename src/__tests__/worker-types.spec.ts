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
