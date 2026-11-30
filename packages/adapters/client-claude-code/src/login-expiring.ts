// SPDX-License-Identifier: MPL-2.0

/**
 * Recognizes, on a line of the stderr of Claude Code, the notice that the login of the profile
 * will expire (Phase 10b, P2d). The spike of the Phase 10 saw it on three machines: a line that
 * says the login may expire on a date and that renewing it does not extend the term
 * (`spikes/no-session/README.md`, item 4) [V]. The exact text was not recorded [N], and it may
 * change with each version of the client, so the match is deliberately loose: something about a
 * login (or token, session, credential) that "expires" (not "expired": that is the auth error,
 * which `normalize-error.ts` handles), on a line that is not a failure. A line that does not
 * match is nothing to warn about.
 *
 * What it returns is the date as the client wrote it, when the line has one, and never the line:
 * a stderr line may carry data of the account.
 */

const SUBJECT =
  /\b(?:log-?in|sign-?in|oauth|token|session|credentials?|subscription|auth(?:entication)?)\b/iu;
// "expire", "expires", "expiring", "expiry", "expiration"; never "expired" (past: an auth error).
const EXPIRING = /\bexpir(?:e|es|ing|y|ation)\b/iu;
const FAILURE = /\b(?:failed|failure|error|unauthori[sz]ed|invalid|denied|forbidden|refused)\b/iu;

const MONTHS =
  '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const DATES: readonly RegExp[] = [
  // 2026-12-01, 2026-12-01T10:00:00Z, 2026-12-01 10:00, 2026-12-01T10:00:00.000+00:00
  /\b\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})?)?/iu,
  // Dec 1, 2026 / December 1 2026 / Dec 1st, 2026
  new RegExp(`\\b${MONTHS}\\.? \\d{1,2}(?:st|nd|rd|th)?,? \\d{4}\\b`, 'iu'),
  // 1 Dec 2026 / 1st December 2026
  new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)? ${MONTHS}\\.?,? \\d{4}\\b`, 'iu'),
  // 12/01/2026 and 01.12.2026: the order of day and month is the client's, kept as written
  /\b\d{1,2}[/.]\d{1,2}[/.]\d{4}\b/u,
];

/** The longest date the match keeps: a date is short, and what goes into an event stays short. */
const DATE_MAX = 40;

/** What the line says about the login expiring, or `undefined` when it says nothing about it. */
export function recognizeLoginExpiring(line: string): { readonly expiresAt?: string } | undefined {
  if (!SUBJECT.test(line) || !EXPIRING.test(line) || FAILURE.test(line)) return undefined;
  for (const pattern of DATES) {
    const found = pattern.exec(line)?.[0];
    if (found !== undefined && found.length <= DATE_MAX) return { expiresAt: found };
  }
  return {};
}
