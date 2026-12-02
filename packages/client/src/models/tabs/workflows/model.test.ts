// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_WORKFLOWS_EDITOR_MODE,
  runningOnChangeOf,
  workflowsEditorModeOf,
} from './model.js';

describe('web.workflows.editor', () => {
  it('is sync when the configuration does not say', () => {
    expect(DEFAULT_WORKFLOWS_EDITOR_MODE).toBe('sync');
    expect(workflowsEditorModeOf(undefined)).toBe('sync');
    expect(workflowsEditorModeOf({})).toBe('sync');
    expect(workflowsEditorModeOf({ web: null })).toBe('sync');
    expect(workflowsEditorModeOf({ web: { workflows: 3 } })).toBe('sync');
    expect(workflowsEditorModeOf({ web: { workflows: { editor: 'nope' } } })).toBe('sync');
  });

  it('reads each of the three modes', () => {
    for (const editor of ['sync', 'graph', 'yaml'] as const) {
      expect(workflowsEditorModeOf({ web: { workflows: { editor } } })).toBe(editor);
    }
  });
});

describe('workflows.running_on_change', () => {
  it('is pin unless the configuration says migrate_at_safe_point', () => {
    expect(runningOnChangeOf(undefined)).toBe('pin');
    expect(runningOnChangeOf({ workflows: {} })).toBe('pin');
    expect(runningOnChangeOf({ workflows: { running_on_change: 'x' } })).toBe('pin');
    expect(runningOnChangeOf({ workflows: { running_on_change: 'migrate_at_safe_point' } })).toBe(
      'migrate_at_safe_point',
    );
  });
});
