/**
 * Where the circuits' files are served (scripts/zk-assets.mjs): /zk/ beside the page by default, or
 * the address in VITE_ZK_URL when they are hosted elsewhere (for example a Cloudflare R2 bucket,
 * whose host must allow this page's origin by CORS). Every file is checked against the compiler's
 * manifest and the deployed verifier keys wherever it comes from. On its own, with no imports, so
 * the proving worker can use it without loading the SDK.
 */
export const ZK_BASE: string = (import.meta.env.VITE_ZK_URL?.trim() || "/zk").replace(/\/+$/, "");

/** ZK_BASE as an absolute address, resolved against this page's origin when it is a path. */
export const zkBaseUrl = (): string =>
  new URL(ZK_BASE, globalThis.location.origin).href.replace(/\/+$/, "");
