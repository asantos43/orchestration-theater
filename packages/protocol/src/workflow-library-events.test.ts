// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { DAEMON_EVENT_TYPES, validateEventPayload } from './events.js';
import {
  WORKFLOW_LIBRARY_CHANGES,
  WorkflowLibraryChangedPayloadSchema,
} from './workflow-library-events.js';

describe('workflow.library.changed payload', () => {
  const valid = {
    workflowId: 'github-issues',
    version: '1.0.1',
    change: 'activated',
    source: 'builtin',
    packageId: null,
  };
  const parse = (value: unknown) => WorkflowLibraryChangedPayloadSchema.safeParse(value);

  it('is registered at schema version 1', () => {
    expect(DAEMON_EVENT_TYPES['workflow.library.changed'].schemaVersion).toBe(1);
    expect(validateEventPayload('workflow.library.changed', 1, valid)).toEqual(valid);
  });

  it('takes every change and every source, with or without a package', () => {
    for (const change of WORKFLOW_LIBRARY_CHANGES) {
      expect(parse({ ...valid, change }).success).toBe(true);
    }
    // `replaced` is the content of a builtin that the daemon swapped at start-up (P10e).
    expect(WORKFLOW_LIBRARY_CHANGES).toContain('replaced');
    for (const source of ['builtin', 'user'] as const) {
      expect(parse({ ...valid, source }).success).toBe(true);
    }
    expect(parse({ ...valid, source: 'package', packageId: 'acme-flows' }).success).toBe(true);
  });

  it('refuses a missing field, another change, another source and an extra field', () => {
    expect(parse({ ...valid, version: undefined }).success).toBe(false);
    expect(parse({ ...valid, workflowId: '' }).success).toBe(false);
    expect(parse({ ...valid, change: 'saved' }).success).toBe(false);
    expect(parse({ ...valid, source: 'web' }).success).toBe(false);
    expect(parse({ ...valid, packageId: '' }).success).toBe(false);
    expect(parse({ ...valid, extra: 1 }).success).toBe(false);
  });
});
