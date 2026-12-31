/** Content-Security-Policy, built per request in src/proxy.ts. Scripts run only from this app's files or with the request's nonce. */
export function pageCsp(nonce: string, dev = false): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    // the pages set inline style attributes, so styles stay open; the font sheet comes from Google Fonts
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    "img-src 'self' data: blob:",
    `connect-src 'self'${dev ? " ws:" : ""}`,
    "worker-src 'self' blob:", "frame-src 'self' blob:", "manifest-src 'self'",
    "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'",
  ].join("; ");
}
/** API answers are data, never a page: nothing may load or run from one opened directly. */
export const API_CSP = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

/** Largest request body accepted, by path: the sign-in needs a few bytes, the bank statement import a few megabytes. */
export const bodyLimit = (path: string) => path.startsWith("/api/auth/") || path === "/api/account/password" ? 16 * 1024 : 10 * 1024 * 1024;
