#!/usr/bin/env node
// Writes the page Cloudflare Pages shows while the app is offline (npm run preprod:cloudflare --
// --offline), in English and French, into an empty folder:
//
//   node scripts/offline-page.mjs <dir> [--message TEXT] [--back TEXT]
//
//   --message   a line of your own under the notice, e.g. "Upgrading to the new contract."
//   --back      when it should be back, as you want it shown, e.g. "27 November, 18:00 UTC"
//
// Every address answers with the notice and HTTP 503 (Service Unavailable, with Retry-After), so
// browsers, crawlers and monitors all see the app as down, not as a page that moved: _worker.js
// answers every request. index.html, _redirects and _headers serve the same notice if the worker
// ever can't run (Pages then serves static files). No script and nothing from another origin: the
// page's content security policy allows only its own inline styles.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
const dir = args[0];
if (!dir || dir.startsWith("--")) {
  console.error("usage: node scripts/offline-page.mjs <dir> [--message TEXT] [--back TEXT]");
  process.exit(64);
}
const opts = { message: "", back: "" };
for (let i = 1; i < args.length; i += 2) {
  const name = args[i]?.replace(/^--/, "");
  if (!(name in opts) || args[i + 1] === undefined) {
    console.error(`unknown or incomplete option: ${args[i]}`);
    process.exit(64);
  }
  opts[name] = args[i + 1].trim();
}
for (const [name, value] of Object.entries(opts)) {
  if (value.length > 300) {
    console.error(`--${name}: 300 characters at most`);
    process.exit(64);
  }
}

const escapeHtml = (s) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
const message = escapeHtml(opts.message);
const back = escapeHtml(opts.back);

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="robots" content="noindex">
<title>Telesphoros is offline · Telesphoros est hors ligne</title>
<style>
  :root { --bg: #ffffff; --panel: #f4f4f4; --border: #dcdcdc; --text: #0a0a0a; --muted: #5e5e5e; }
  @media (prefers-color-scheme: dark) {
    :root { --bg: #0a0a0a; --panel: #161616; --border: #2e2e2e; --text: #f4f4f4; --muted: #a8a8a8; }
  }
  * { box-sizing: border-box; }
  body {
    margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 1.5rem;
    background: var(--bg); color: var(--text);
    font: 1rem/1.5 "IBM Plex Sans", ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  }
  main {
    width: 100%; max-width: 34rem; padding: 2rem; border: 1px solid var(--border);
    border-radius: 0.875rem; background: var(--panel);
  }
  .ring {
    width: 2.5rem; height: 2.5rem; border: 2px solid var(--text); border-radius: 50%;
    display: grid; place-items: center; margin-bottom: 1.25rem;
  }
  .ring::after { content: ""; width: 0.875rem; height: 2px; background: var(--text); }
  section + section { margin-top: 1.5rem; padding-top: 1.5rem; border-top: 1px solid var(--border); }
  h1 { font-size: 1.5rem; font-weight: 600; margin: 0 0 0.5rem; }
  p { margin: 0.5rem 0 0; color: var(--muted); }
  .note { color: var(--text); }
  .brand { margin-top: 2rem; font-size: 0.75rem; color: var(--muted);
    font-family: "IBM Plex Mono", ui-monospace, Menlo, Consolas, monospace; }
</style>
</head>
<body>
<main>
  <div class="ring" aria-hidden="true"></div>
  <section lang="en">
    <h1>Telesphoros is offline</h1>
    <p>The service is paused for now. Nothing you saved is lost.</p>
    ${back ? `<p>Expected back: <strong>${back}</strong>.</p>` : "<p>Please come back later.</p>"}
  </section>
  <section lang="fr">
    <h1>Telesphoros est hors ligne</h1>
    <p>Le service est suspendu pour le moment. Rien de ce que vous avez enregistré n'est perdu.</p>
    ${back ? `<p>Retour prévu : <strong>${back}</strong>.</p>` : "<p>Merci de revenir plus tard.</p>"}
  </section>
  ${message ? `<section><p class="note">${message}</p></section>` : ""}
  <p class="brand">Telesphoros · Midnight Preprod</p>
</main>
</body>
</html>
`;

const csp =
  "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const headers = {
  "Content-Type": "text/html; charset=utf-8",
  "Content-Security-Policy": csp,
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Cache-Control": "no-store",
  "X-Robots-Tag": "noindex",
};

const worker = `// The offline notice (scripts/offline-page.mjs): every request gets it, with 503.
const HTML = ${JSON.stringify(html)};
const HEADERS = ${JSON.stringify({ ...headers, "Retry-After": "3600" })};
export default {
  async fetch(request) {
    return new Response(request.method === "HEAD" ? null : HTML, { status: 503, headers: HEADERS });
  },
};
`;

mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, "index.html"), html);
writeFileSync(join(dir, "_worker.js"), worker);
writeFileSync(join(dir, "_redirects"), "/* /index.html 200\n");
writeFileSync(
  join(dir, "_headers"),
  `/*\n${Object.entries(headers)
    .filter(([k]) => k !== "Content-Type")
    .map(([k, v]) => `  ${k}: ${v}`)
    .join("\n")}\n`,
);
