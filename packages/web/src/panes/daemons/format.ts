// SPDX-License-Identifier: MPL-2.0

/*
 * How the Daemons tab writes the things of the pairing (P18b of Phase 12). Pure: the caller passes
 * the clock. Nothing here logs or stores a code or a token.
 */

/** `482913` as the mockup writes it: `482 913` (anything but six digits is returned as it came). */
export function formatCode(code: string): string {
  return /^\d{6}$/.test(code) ? `${code.slice(0, 3)} ${code.slice(3)}` : code;
}

/** The SHA-256 of the certificate as the mockup writes it, in pairs of upper-case hex digits (`3F:A9:...`). */
export function colonFingerprint(hex: string): string {
  return (hex.toUpperCase().match(/.{2}/g) ?? []).join(':');
}

/** `04:32`: the time left, rounded up to the second, never below `00:00`. */
export function formatRemaining(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(seconds / 60);
  return `${String(minutes).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

/** How long ago a device was seen: a unit (a catalog key) and a count. */
export type Ago =
  | { readonly unit: 'never' }
  | { readonly unit: 'now' }
  | { readonly unit: 'minutes' | 'hours' | 'days'; readonly n: number };

/** The coarse "last access" of a device (`lastSeenAt` is `null` for a device that made no request yet). */
export function agoOf(lastSeenAt: number | null, now: number): Ago {
  if (lastSeenAt === null) return { unit: 'never' };
  const minutes = Math.floor(Math.max(0, now - lastSeenAt) / 60_000);
  if (minutes < 1) return { unit: 'now' };
  if (minutes < 60) return { unit: 'minutes', n: minutes };
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return { unit: 'hours', n: hours };
  return { unit: 'days', n: Math.floor(hours / 24) };
}
