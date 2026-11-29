// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import {
  EditionInvalidPayloadSchema,
  EditionLoadedPayloadSchema,
  EditionPreinstallFailedPayloadSchema,
  EditionPreinstalledPayloadSchema,
} from './edition-events.js';

describe('edition.loaded', () => {
  const ok = {
    id: 'acme',
    name: 'Acme Orchestrator',
    shortName: 'acme',
    source: 'data',
    bundles: 2,
    config: 'applied',
  };

  it('accepts the edition read, where it was found and what became of its configuration', () => {
    expect(EditionLoadedPayloadSchema.parse(ok)).toEqual(ok);
    for (const config of ['applied', 'empty', 'rejected', 'skipped']) {
      expect(EditionLoadedPayloadSchema.safeParse({ ...ok, config }).success).toBe(true);
    }
  });

  it('refuses an unknown source or state, a negative count, a missing field and an extra one', () => {
    expect(EditionLoadedPayloadSchema.safeParse({ ...ok, source: 'web' }).success).toBe(false);
    expect(EditionLoadedPayloadSchema.safeParse({ ...ok, config: 'maybe' }).success).toBe(false);
    expect(EditionLoadedPayloadSchema.safeParse({ ...ok, bundles: -1 }).success).toBe(false);
    expect(EditionLoadedPayloadSchema.safeParse({ ...ok, shortName: undefined }).success).toBe(
      false,
    );
    expect(
      EditionLoadedPayloadSchema.safeParse({ ...ok, file: '/opt/acme/edition.yaml' }).success,
    ).toBe(false);
  });
});

describe('edition.invalid', () => {
  const ok = { source: 'data', reason: 'schema', detail: 'short_name: Required' };

  it('accepts each reason', () => {
    for (const reason of ['unreadable', 'not_yaml', 'schema', 'bundle', 'fragment']) {
      expect(EditionInvalidPayloadSchema.safeParse({ ...ok, reason }).success).toBe(true);
    }
  });

  it('refuses an unknown reason, an empty detail and an extra field', () => {
    expect(EditionInvalidPayloadSchema.safeParse({ ...ok, reason: 'boom' }).success).toBe(false);
    expect(EditionInvalidPayloadSchema.safeParse({ ...ok, detail: '' }).success).toBe(false);
    expect(EditionInvalidPayloadSchema.safeParse({ ...ok, file: '/x' }).success).toBe(false);
  });
});

describe('edition.preinstalled', () => {
  const ok = {
    editionId: 'acme',
    bundleId: 'review-kit',
    version: '1.0.0',
    origin: '/opt/acme/bundles/review',
    hash: `sha256:${'a'.repeat(64)}`,
    enabled: false,
  };

  it('says the bundle was installed disabled', () => {
    expect(EditionPreinstalledPayloadSchema.parse(ok)).toEqual(ok);
  });

  it('never says enabled, and refuses an extra field', () => {
    expect(EditionPreinstalledPayloadSchema.safeParse({ ...ok, enabled: true }).success).toBe(
      false,
    );
    expect(EditionPreinstalledPayloadSchema.safeParse({ ...ok, extra: 1 }).success).toBe(false);
  });
});

describe('edition.preinstall_failed', () => {
  const ok = {
    editionId: 'acme',
    origin: '/opt/acme/bundles/review',
    reason: 'hash_mismatch',
    detail: 'the bundle has another hash',
  };

  it('accepts each reason', () => {
    for (const reason of ['hash_mismatch', 'install_failed', 'no_installer']) {
      expect(EditionPreinstallFailedPayloadSchema.safeParse({ ...ok, reason }).success).toBe(true);
    }
  });

  it('refuses an unknown reason and a missing detail', () => {
    expect(EditionPreinstallFailedPayloadSchema.safeParse({ ...ok, reason: 'boom' }).success).toBe(
      false,
    );
    expect(
      EditionPreinstallFailedPayloadSchema.safeParse({ ...ok, detail: undefined }).success,
    ).toBe(false);
  });
});
