// SPDX-License-Identifier: MPL-2.0
import { createHash, randomBytes } from 'node:crypto';
import type { WebSessionEndReason } from '@otheater/protocol';

/**
 * The one-use codes and the sessions of the web interface (Phase 12, P4, D4/N388). Everything lives in
 * memory: a restart of the daemon ends every session, and the web asks for a new code (`ot web`).
 * What is stored is the sha256 of the code and of the cookie, never the value, so a dump of the memory
 * of the daemon does not hand out a way in. Nothing here runs a timer: an expired code or session is
 * found and dropped when someone looks (a lazy sweep), and `onEnded` says it.
 */

/** Why a code was not taken: it lived past `web.session.code_ttl`, was already used, or never existed. */
export type CodeRefusal = 'code_expired' | 'code_reused' | 'code_unknown';

export type Redeem =
  | { readonly ok: true; readonly cookie: string; readonly ttlMs: number; readonly active: number }
  | { readonly ok: false; readonly reason: CodeRefusal };

export interface WebSessionsOptions {
  /** `web.session.ttl`, in ms. */
  readonly ttlMs: number;
  /** `web.session.code_ttl`, in ms. */
  readonly codeTtlMs: number;
  /** `web.session.max`: the oldest session ends when a new one would pass it. */
  readonly max: number;
  readonly now: () => number;
  /** What tells the world that sessions ended (the event `web.session.ended`). */
  readonly onEnded?: (reason: WebSessionEndReason, count: number) => void;
  /** The random source (32 bytes). Default: the one of the system; a test passes a counter. */
  readonly random?: (size: number) => Buffer;
}

/** [proposta] How many codes wait to be used at once; the oldest goes when a new one would pass it. */
const MAX_PENDING_CODES = 64;
/** [proposta] How long the daemon remembers a used or expired code to tell "reused" from "unknown". */
const CODE_MEMORY_MS = 10 * 60_000;

interface CodeEntry {
  readonly expiresAt: number;
  used: boolean;
}

interface SessionEntry {
  readonly expiresAt: number;
}

const digest = (value: string): string => createHash('sha256').update(value).digest('hex');

export class WebSessions {
  readonly #options: WebSessionsOptions;
  readonly #codes = new Map<string, CodeEntry>();
  /** Insertion order is the age order: the first key is the oldest session. */
  readonly #sessions = new Map<string, SessionEntry>();

  constructor(options: WebSessionsOptions) {
    this.#options = options;
  }

  get ttlMs(): number {
    return this.#options.ttlMs;
  }

  get codeTtlMs(): number {
    return this.#options.codeTtlMs;
  }

  /** How many sessions are open (after dropping the ones that expired). */
  get active(): number {
    this.#sweep();
    return this.#sessions.size;
  }

  /** A new one-use code. It is shown once, to the one who asked. */
  issueCode(): string {
    const now = this.#options.now();
    this.#sweepCodes(now);
    const pending = [...this.#codes.entries()].filter(([, entry]) => !entry.used);
    // The map is in insertion order: the first pending code is the oldest one.
    for (const [hash] of pending.slice(0, Math.max(0, pending.length - MAX_PENDING_CODES + 1))) {
      this.#codes.delete(hash);
    }
    const code = this.#secret();
    this.#codes.set(digest(code), { expiresAt: now + this.#options.codeTtlMs, used: false });
    return code;
  }

  /**
   * Trades the code for a session. The code is spent at once, whatever the outcome: a second try with
   * it is `code_reused`; one that lived too long is `code_expired`; one the daemon never issued (or
   * no longer remembers) is `code_unknown`.
   */
  redeem(code: string): Redeem {
    const now = this.#options.now();
    this.#sweepCodes(now);
    const hash = digest(code);
    const entry = this.#codes.get(hash);
    if (entry === undefined) return { ok: false, reason: 'code_unknown' };
    if (entry.used) return { ok: false, reason: 'code_reused' };
    entry.used = true;
    if (now >= entry.expiresAt) return { ok: false, reason: 'code_expired' };
    this.#sweep();
    const cookie = this.#secret();
    this.#sessions.set(digest(cookie), { expiresAt: now + this.#options.ttlMs });
    const overflow = this.#sessions.size - this.#options.max;
    if (overflow > 0) {
      for (const hashed of [...this.#sessions.keys()].slice(0, overflow)) {
        this.#sessions.delete(hashed);
      }
      this.#options.onEnded?.('replaced', overflow);
    }
    return { ok: true, cookie, ttlMs: this.#options.ttlMs, active: this.#sessions.size };
  }

  /** Whether the cookie holds an open session. An expired one is dropped here and `onEnded` hears it. */
  valid(cookie: string): boolean {
    this.#sweep();
    return this.#sessions.has(digest(cookie));
  }

  /** Ends the session of the cookie (`logout`). `false` when there was none. */
  end(cookie: string): boolean {
    this.#sweep();
    const hash = digest(cookie);
    if (!this.#sessions.delete(hash)) return false;
    this.#options.onEnded?.('logout', 1);
    return true;
  }

  /** Ends every session, for `reason` (`logout` by the token, `rotated` when the token changed). */
  endAll(reason: WebSessionEndReason): number {
    this.#sweep();
    const count = this.#sessions.size;
    this.#sessions.clear();
    if (count > 0) this.#options.onEnded?.(reason, count);
    return count;
  }

  #secret(): string {
    return (this.#options.random ?? randomBytes)(32).toString('base64url');
  }

  #sweep(): void {
    const now = this.#options.now();
    let expired = 0;
    for (const [hash, entry] of this.#sessions) {
      if (now >= entry.expiresAt) {
        this.#sessions.delete(hash);
        expired += 1;
      }
    }
    if (expired > 0) this.#options.onEnded?.('expired', expired);
  }

  /** Forgets the codes that are no use any more and have been for a while. */
  #sweepCodes(now: number): void {
    for (const [hash, entry] of this.#codes) {
      if (now >= entry.expiresAt + CODE_MEMORY_MS) this.#codes.delete(hash);
    }
  }
}
