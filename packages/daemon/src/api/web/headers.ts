// SPDX-License-Identifier: MPL-2.0

/**
 * The headers of everything the daemon serves as a web page (Phase 12, P4, D4/N388). The page and the
 * API are one origin, so the policy is the narrowest that still lets a single-page app run: no
 * script from anywhere but the daemon (and no inline script), no framing, no plugin, no `<base>`, no
 * form to another origin.
 *
 * [proposta] P12c: `img-src` takes `blob:` and `worker-src 'self'` is explicit, for the file viewers (the
 * isolated frame is a `srcdoc` document: it inherits this policy and adds its own, which only narrows).
 *
 * [proposta] `style-src` keeps `'unsafe-inline'` because a component library sets `style=` on
 * elements at run time; it is the only relaxation, and a style cannot run code.
 */
export function contentSecurityPolicy(port: number): string {
  const socket = `ws://127.0.0.1:${String(port)} ws://localhost:${String(port)}`;
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    // `blob:` for the pictures of the Files tab (P12c): the viewer hands the bytes to an `<img>`.
    "img-src 'self' data: blob:",
    // The worker of pdf.js is a file of the bundle, so `'self'`; no `blob:` worker (P12c) [proposta].
    "worker-src 'self'",
    "font-src 'self'",
    // `'self'` covers the sockets of the same origin in current browsers; the explicit ones are for
    // the ones that still read it as HTTP only.
    `connect-src 'self' ${socket}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

/** The headers every served file and page carries. */
export function webSecurityHeaders(port: number): Record<string, string> {
  return {
    'content-security-policy': contentSecurityPolicy(port),
    'x-content-type-options': 'nosniff',
    // The address of the page may carry the one-use code (`/?code=...`): it must not leave in a Referer.
    'referrer-policy': 'no-referrer',
    'cross-origin-opener-policy': 'same-origin',
    'cross-origin-resource-policy': 'same-origin',
    'x-frame-options': 'DENY',
  };
}
