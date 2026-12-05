// SPDX-License-Identifier: MPL-2.0

/**
 * The proof that the daemon is the daemon (Phase 12, P21b; N396, N439). [proposta] The extension
 * keeps the key the daemon made at the pairing (64 hex characters) and the daemon's id. Before it
 * sends its token to whatever listens on the port it remembers, it sends a nonce, and the daemon
 * must answer its id and `HMAC-SHA256(key, nonce || daemonId)`. A process that took the port does
 * not know the key. The comparison is the browser's own `crypto.subtle.verify`, which does not stop
 * at the first byte that differs.
 */

const NONCE_BYTES = 32;

function base64url(bytes: Uint8Array): string {
  let text = '';
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** 32 random bytes in 43 characters of base64url: the fixed size makes `nonce || daemonId` unambiguous. */
export function makeNonce(): string {
  const bytes = new Uint8Array(new ArrayBuffer(NONCE_BYTES));
  crypto.getRandomValues(bytes);
  return base64url(bytes);
}

function fromHex(hex: string): Uint8Array<ArrayBuffer> | undefined {
  if (!/^(?:[0-9a-f]{2})+$/.test(hex)) return undefined;
  const bytes = new Uint8Array(new ArrayBuffer(hex.length / 2));
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

/**
 * Whether `answer` (the body the daemon sent to the challenge) is the proof of the daemon that
 * paired this extension: its id is the one kept, and its HMAC is the one the key makes for the
 * nonce just sent. Anything else (a wrong id, a wrong or malformed HMAC, a key that is not hex) is
 * `false`, and the token stays where it is.
 */
export async function checkProof(
  keyHex: string,
  daemonId: string,
  nonce: string,
  answer: unknown,
): Promise<boolean> {
  if (typeof answer !== 'object' || answer === null) return false;
  const { daemonId: answeredId, hmac } = answer as Record<string, unknown>;
  if (answeredId !== daemonId || typeof hmac !== 'string') return false;
  const key = fromHex(keyHex);
  const signature = fromHex(hmac);
  if (key?.length !== 32 || signature?.length !== 32) return false;
  const imported = await crypto.subtle.importKey(
    'raw',
    key,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify'],
  );
  const data = new TextEncoder().encode(`${nonce}${daemonId}`);
  return crypto.subtle.verify('HMAC', imported, signature, data);
}
