// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_WORKFLOWS_EDITOR_MODE,
  runningOnChangeOf,
  workflowsEditorModeOf,
  workflowsGraphFitOf,
  workflowsGraphMaxHeightOf,
} from './model.js';

describe('web.workflows.graph_fit and graph_max_height (P21e, N441)', () => {
  it('are mockup and 430 when the configuration does not say or says something else', () => {
    for (const config of [undefined, {}, { web: null }, { web: { workflows: 3 } }]) {
      expect(workflowsGraphFitOf(config)).toBe('mockup');
      expect(workflowsGraphMaxHeightOf(config)).toBe(430);
    }
    expect(workflowsGraphFitOf({ web: { workflows: { graph_fit: 'nope' } } })).toBe('mockup');
    for (const graph_max_height of [119, 2001, 430.5, '300', null]) {
      expect(workflowsGraphMaxHeightOf({ web: { workflows: { graph_max_height } } })).toBe(430);
    }
  });

  it('reads the modes and the heights', () => {
    for (const graph_fit of ['mockup', 'fit'] as const) {
      expect(workflowsGraphFitOf({ web: { workflows: { graph_fit } } })).toBe(graph_fit);
    }
    for (const graph_max_height of [120, 300, 2000]) {
      expect(workflowsGraphMaxHeightOf({ web: { workflows: { graph_max_height } } })).toBe(
        graph_max_height,
      );
    }
  });
});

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
