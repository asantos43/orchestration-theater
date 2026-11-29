// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import {
  BundleDocsDeniedPayloadSchema,
  BundleDocsLimitReachedPayloadSchema,
  BundleDocsReadPayloadSchema,
} from './bundle-docs-events.js';

describe('bundle.docs.read', () => {
  const ok = {
    bundleId: 'acme',
    path: 'docs/runbook.md',
    role: 'acme/legal',
    chars: 100,
    totalChars: 150,
    truncated: true,
  };

  it('accepts the names and the sizes of a read', () => {
    expect(BundleDocsReadPayloadSchema.parse(ok)).toEqual(ok);
  });

  it('refuses a negative size, a missing field and an extra one (never the text)', () => {
    expect(BundleDocsReadPayloadSchema.safeParse({ ...ok, chars: -1 }).success).toBe(false);
    expect(BundleDocsReadPayloadSchema.safeParse({ ...ok, truncated: undefined }).success).toBe(
      false,
    );
    expect(BundleDocsReadPayloadSchema.safeParse({ ...ok, text: 'the document' }).success).toBe(
      false,
    );
  });
});

describe('bundle.docs.denied', () => {
  const ok = {
    tool: 'bundle_docs_read',
    bundleId: 'acme',
    path: 'docs/runbook.md',
    role: 'actor',
    reason: 'role',
    scenarioKind: 'project',
  };

  it('accepts a denial of a document and one of a whole call', () => {
    expect(BundleDocsDeniedPayloadSchema.parse(ok)).toEqual(ok);
    const whole = {
      ...ok,
      tool: 'bundle_docs_list',
      bundleId: null,
      path: null,
      reason: 'access_off',
      scenarioKind: null,
    };
    expect(BundleDocsDeniedPayloadSchema.parse(whole)).toEqual(whole);
  });

  it('refuses an unknown reason, an unknown tool, an unknown kind and an extra field', () => {
    expect(BundleDocsDeniedPayloadSchema.safeParse({ ...ok, reason: 'other' }).success).toBe(false);
    expect(BundleDocsDeniedPayloadSchema.safeParse({ ...ok, tool: 'read_file' }).success).toBe(
      false,
    );
    expect(
      BundleDocsDeniedPayloadSchema.safeParse({ ...ok, scenarioKind: 'workshop' }).success,
    ).toBe(false);
    expect(BundleDocsDeniedPayloadSchema.safeParse({ ...ok, extra: 1 }).success).toBe(false);
  });
});

describe('bundle.docs.limit_reached', () => {
  const ok = {
    tool: 'bundle_docs_read',
    limit: 'max_read_chars',
    max: 100,
    actual: 150,
    role: 'actor',
    bundleId: 'acme',
    path: 'docs/runbook.md',
  };

  it('accepts the cut of a read and the cut of a list', () => {
    expect(BundleDocsLimitReachedPayloadSchema.parse(ok)).toEqual(ok);
    const list = {
      ...ok,
      tool: 'bundle_docs_list',
      limit: 'max_results',
      bundleId: null,
      path: null,
    };
    expect(BundleDocsLimitReachedPayloadSchema.parse(list)).toEqual(list);
  });

  it('refuses an unknown limit, a max below 1, a missing field and an extra one', () => {
    expect(
      BundleDocsLimitReachedPayloadSchema.safeParse({ ...ok, limit: 'max_docs' }).success,
    ).toBe(false);
    expect(BundleDocsLimitReachedPayloadSchema.safeParse({ ...ok, max: 0 }).success).toBe(false);
    expect(BundleDocsLimitReachedPayloadSchema.safeParse({ ...ok, path: undefined }).success).toBe(
      false,
    );
    expect(BundleDocsLimitReachedPayloadSchema.safeParse({ ...ok, text: 'x' }).success).toBe(false);
  });
});
