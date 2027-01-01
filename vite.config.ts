import { defineConfig } from "vite-plus";
import { lint, fmt } from "@saeris/configs";
import manifest from "./package.json" with { type: "json" };

export default defineConfig({
  lint: {
    ...lint,
    ignorePatterns: [
      ...(lint.ignorePatterns ?? []),
      // Astro regenerates these on every `dev` and `build`, and the Vercel
      // adapter writes `.vercel/output`. Linting generated output reports
      // problems nobody can fix in the source.
      "**/.astro/**",
      "**/.vercel/**",
      "**/dist/**"
    ]
  },
  fmt: {
    ...fmt,
    ignorePatterns: [
      ...(fmt.ignorePatterns ?? []),
      "**/.astro/**",
      "**/.vercel/**",
      "**/dist/**"
    ]
  },
  // ── Builds (tsdown) ─────────────────────────────────────────────────
  pack: {
    deps: {
      // tsdown <0.23 compatibility: resolve external dependency subpaths.
      // Remove to preserve subpath imports as written (the new default).
      // https://tsdown.dev/options/dependencies#deps-resolvedepsubpath
      resolveDepSubpath: true
    },
    // Read from the exports map, so an entry point cannot be exported without
    // being built. The condition is named after this package, not
    // `development`, because `src` is not published: Vite and webpack turn
    // `development` on by themselves, and a consumer's dev server would then
    // resolve to files that are not in the tarball.
    entry: [
      manifest.exports["."].import["@saeris/handoku-source"],
      manifest.exports["./aztec"].import["@saeris/handoku-source"],
      manifest.exports["./datamatrix"].import["@saeris/handoku-source"],
      manifest.exports["./hanxin"].import["@saeris/handoku-source"],
      manifest.exports["./linear"].import["@saeris/handoku-source"],
      manifest.exports["./maxicode"].import["@saeris/handoku-source"],
      manifest.exports["./micropdf417"].import["@saeris/handoku-source"],
      manifest.exports["./microqr"].import["@saeris/handoku-source"],
      manifest.exports["./pdf417"].import["@saeris/handoku-source"],
      manifest.exports["./postal"].import["@saeris/handoku-source"],
      manifest.exports["./rmqr"].import["@saeris/handoku-source"],
      manifest.exports["./worker"].import["@saeris/handoku-source"]
    ],
    clean: true,
    format: [`esm`],
    // No declaration maps: they lead to `src`, which is not published. The JavaScript maps carry their sources with them.
    dts: { sourcemap: false },
    sourcemap: true,
    outDir: `./dist`
  },
  // ── Testing (Vitest) ────────────────────────────────────────────────
  test: {
    // Vitest v4 compatibility: preserve mock call history.
    // Remove after tests no longer rely on calls from setup or earlier tests.
    // https://viteplus.dev/guide/vitest-v5#remove-unneeded-compatibility-settings
    // https://vitest.dev/guide/migration/#clearmocks-is-enabled-by-default
    clearMocks: false,
    name: manifest.name,
    globals: true,
    include: ["src/**/*.{test,spec}.{ts,tsx}"],
    exclude: ["**/node_modules/**", "**/dist/**"],
    environment: "node",
    // Several tests decode thousands of symbols: seconds on an idle desktop, more on a busy or slower machine. The ones about speed assert it themselves.
    testTimeout: 60_000,
    passWithNoTests: true
  }
});
