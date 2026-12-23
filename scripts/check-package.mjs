/**
 * Check what would be published, as a consumer would receive it.
 *
 * Packs the package, unpacks it into a throwaway project, and fails if an export points at a file the tarball lacks, if `src` leaked in, if a source map leads out of it, if the declarations do not type-check under either module resolution, or if importing an entry does anything besides define things.
 *
 * Run after `vp pack`: `node scripts/check-package.mjs`.
 */

import { execFileSync, execSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
/** Resolves to `src`, which is not published. Nothing turns it on unless asked to by name. */
const PRIVATE_CONDITION = "@saeris/handoku-source";

const problems = [];
const work = mkdtempSync(join(tmpdir(), "handoku-package-"));

try {
  const consumer = join(work, "consumer");
  const installed = join(consumer, "node_modules", "@saeris", "handoku");
  mkdirSync(installed, { recursive: true });

  execSync(`yarn pack --out "${join(work, "package.tgz")}"`, {
    cwd: ROOT,
    stdio: "ignore"
  });
  // Relative paths, because GNU tar reads the colon in a Windows drive as a remote host.
  execFileSync(
    "tar",
    [
      "-xzf",
      "package.tgz",
      "-C",
      "consumer/node_modules/@saeris/handoku",
      "--strip-components=1"
    ],
    { cwd: work }
  );

  const manifest = JSON.parse(
    readFileSync(join(installed, "package.json"), "utf8")
  );

  /** Every file a consumer can be sent to without asking for a condition by name. */
  const targets = (value) =>
    typeof value === "string"
      ? [value]
      : Object.entries(value).flatMap(([condition, inner]) =>
          condition === PRIVATE_CONDITION ? [] : targets(inner)
        );

  for (const target of targets(manifest.exports)) {
    if (!existsSync(join(installed, target))) {
      problems.push(`exports points at ${target}, which is not in the package`);
    }
  }

  if (existsSync(join(installed, "src"))) {
    problems.push("src is in the package");
  }

  // An editor follows these when someone asks to see a definition, and lands nowhere if the source is not there.
  const files = readdirSync(installed, { recursive: true, encoding: "utf8" });
  for (const file of files) {
    const path = join(installed, file);
    if (/\.m?[jt]s$/.test(file)) {
      const map = /\/\/# sourceMappingURL=(?<map>\S+)\s*$/.exec(
        readFileSync(path, "utf8")
      )?.groups.map;
      if (map !== undefined && !existsSync(join(dirname(path), map))) {
        problems.push(`${file} names a source map that is not in the package`);
      }
    } else if (file.endsWith(".map")) {
      const { sources, sourcesContent } = JSON.parse(
        readFileSync(path, "utf8")
      );
      const missing = sources.filter(
        (source, i) =>
          typeof sourcesContent?.[i] !== "string" &&
          !existsSync(join(dirname(path), source))
      );
      if (missing.length > 0) {
        problems.push(
          `${file} points at ${missing[0]}, which is not in the package`
        );
      }
    }
  }

  const entries = Object.keys(manifest.exports)
    .filter((key) => key !== "./package.json")
    .map((key) => manifest.name + key.slice(1));

  writeFileSync(join(consumer, "package.json"), `{"type":"module"}`);
  writeFileSync(
    join(consumer, "index.ts"),
    entries
      .map(
        (entry, index) =>
          `import * as entry${index} from "${entry}";\nexport { entry${index} };\n`
      )
      .join("")
  );

  for (const [name, module, moduleResolution] of [
    ["bundler", ts.ModuleKind.ESNext, ts.ModuleResolutionKind.Bundler],
    ["nodenext", ts.ModuleKind.NodeNext, ts.ModuleResolutionKind.NodeNext]
  ]) {
    const program = ts.createProgram([join(consumer, "index.ts")], {
      module,
      moduleResolution,
      target: ts.ScriptTarget.ES2023,
      // No DOM and no Node types: the declarations must not need either.
      lib: ["lib.es2023.d.ts"],
      types: [],
      strict: true,
      skipLibCheck: false,
      noEmit: true
    });
    for (const { messageText } of ts.getPreEmitDiagnostics(program)) {
      problems.push(
        `types under ${name}: ${ts.flattenDiagnosticMessageText(messageText, "\n")}`
      );
    }
  }

  // A worker scope is stood up first, so an entry that wired itself to one on import would be caught doing it.
  writeFileSync(
    join(consumer, "import.mjs"),
    `const touched = [];
globalThis.self = globalThis;
globalThis.addEventListener = (type) => touched.push("addEventListener " + type);
globalThis.postMessage = () => touched.push("postMessage");
for (const entry of ${JSON.stringify(entries)}) await import(entry);
if (touched.length > 0) {
  console.error("importing the package called " + touched.join(", "));
  process.exit(1);
}
`
  );
  try {
    execFileSync(process.execPath, ["import.mjs"], {
      cwd: consumer,
      stdio: "pipe"
    });
  } catch (error) {
    problems.push(`importing the entries failed: ${String(error.stderr)}`);
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}

if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exitCode = 1;
} else {
  console.log("package contents, types and imports are sound");
}
