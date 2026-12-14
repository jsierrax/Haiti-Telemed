// Writes the production page's HTTP headers to <site>/_headers, in the format Cloudflare Pages
// reads: a content security policy that lets only the page's own scripts run (its inline scripts
// by hash, and WebAssembly), and long caching for the hashed assets. Used by
// scripts/cloudflare-deploy.sh, and by the browser tests with PAGE_CSP=1 (ui/playwright.config.ts),
// which serve the built page under the same policy.
//
//   node scripts/page-headers.mjs <site> [--connect <source>]...
//
// --connect adds a source the page may fetch from or open a WebSocket to, beyond its own origin and
// any HTTPS/WSS address (a wallet's indexer can be anywhere): e.g. a local devnet's HTTP addresses.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { connect: { type: "string", multiple: true, default: [] } },
});
const site = positionals[0];
if (!site) throw new Error("usage: node scripts/page-headers.mjs <site> [--connect <source>]...");

const html = readFileSync(join(site, "index.html"), "utf8");
const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(
  (m) => `'sha256-${createHash("sha256").update(m[1]).digest("base64")}'`,
);

const csp = [
  "default-src 'self'",
  `script-src 'self' 'wasm-unsafe-eval' ${inline.join(" ")}`.trim(),
  "worker-src 'self' blob:",
  ["connect-src 'self' https: wss:", ...values.connect].join(" "),
  "img-src 'self' data: blob:",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
  "media-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

const headers = `/*
  Content-Security-Policy: ${csp}
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  Permissions-Policy: camera=(self), microphone=(), geolocation=(), payment=()
  Strict-Transport-Security: max-age=31536000
  Cross-Origin-Opener-Policy: same-origin
/
  Cache-Control: no-cache
/index.html
  Cache-Control: no-cache
/assets/*
  Cache-Control: public, max-age=31536000, immutable
`;
writeFileSync(join(site, "_headers"), headers);
console.log(`${join(site, "_headers")}: ${inline.length} inline script(s) allowed by hash`);
