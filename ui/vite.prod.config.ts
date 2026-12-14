import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import wasm from "vite-plugin-wasm";

/*
  The production page (doc/PREPROD_UI.md): built from prod/index.html into dist-prod/, without the
  demo's pages or its backend. Its settings come from VITE_* variables, read from the environment
  or from a .env file in ui/ (see .env.example).
*/
const ui = fileURLToPath(new URL(".", import.meta.url));

/**
 * The headers `vite preview` sends with every file when PAGE_HEADERS names a _headers file
 * (scripts/page-headers.mjs): its "/*" block, so the browser tests run the built page under the
 * same content security policy as on Cloudflare Pages.
 */
function previewHeaders(): Record<string, string> {
  const file = process.env.PAGE_HEADERS;
  if (!file) return {};
  const headers: Record<string, string> = {};
  let inBlock = false;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.startsWith(" ")) inBlock = line.trim() === "/*";
    else if (inBlock) {
      const at = line.indexOf(":");
      headers[line.slice(0, at).trim()] = line.slice(at + 1).trim();
    }
  }
  return headers;
}

export default defineConfig({
  root: `${ui}prod`,
  // prod/public/zk holds the circuits' files and public parameters (scripts/zk-assets.mjs).
  publicDir: `${ui}prod/public`,
  envDir: ui,
  // prod/index.html loads /src/prod/main.tsx: the page's sources stay in ui/src, outside the root.
  resolve: {
    alias: [
      { find: /^\/src\//, replacement: `${ui}src/` },
      // The SDK's address codec imports Node's assert (src/prod/shims/assert.ts).
      { find: /^assert$/, replacement: `${ui}src/prod/shims/assert.ts` },
    ],
  },
  plugins: [react(), wasm()],
  build: { outDir: `${ui}dist-prod`, emptyOutDir: true, target: "es2022", assetsInlineLimit: 0 },
  // The device prover runs in a worker and loads the zkir WASM module there.
  worker: { format: "es", plugins: () => [wasm()] },
  // Pre-bundling would separate each runtime from its WASM module.
  optimizeDeps: {
    // Scan every module of the page up front: a dependency found later makes the dev server
    // re-optimize and reload the page.
    entries: [`${ui}prod/index.html`, `${ui}src/prod/**/*.{ts,tsx}`],
    exclude: [
      "@midnight-ntwrk/compact-runtime",
      "@midnightntwrk/onchain-runtime-v4",
      "@midnightntwrk/ledger-v9",
      "@midnight-ntwrk/zkir-v3",
    ],
    include: ["@midnight-ntwrk/compact-runtime > object-inspect"],
  },
  server: { port: 5174 },
  preview: { port: 4174, headers: previewHeaders() },
});
