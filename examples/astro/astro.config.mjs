// @ts-check
import { defineConfig } from "astro/config";
import { defaultClientConditions, defaultServerConditions } from "vite";

/**
 * Resolve `@saeris/handoku` to its source while the dev server runs, so an edit to the reader shows up without a `vp pack`. `astro build` is left on `dist`, so building the demo exercises what gets published.
 *
 * Per environment rather than a top-level `resolve.conditions`, because setting conditions replaces Vite's defaults and the client's defaults differ from the server's. The browser's worker is bundled by the client environment.
 *
 * @returns {import("vite").Plugin}
 */
const handokuSource = () => ({
  name: "handoku-source",
  apply: "serve",
  configEnvironment(name, environment) {
    const consumer =
      environment.consumer ?? (name === "client" ? "client" : "server");

    return {
      resolve: {
        conditions: [
          "@saeris/handoku-source",
          ...(consumer === "client"
            ? defaultClientConditions
            : defaultServerConditions)
        ]
      }
    };
  }
});

export default defineConfig({
  server: {
    // Bind all interfaces so a phone can reach the dev server. Portless proxies to this and terminates TLS in front of it — a camera needs a secure context, which a bare LAN IP is not.
    host: true,
    port: 4321
  },
  vite: {
    plugins: [handokuSource()],
    server: {
      // Portless serves at https://handoku.local or https://handoku.localhost, and Vite refuses hosts it has not been told about.
      allowedHosts: [".local", ".localhost"]
    }
  }
});
