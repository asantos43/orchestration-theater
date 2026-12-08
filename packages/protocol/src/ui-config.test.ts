// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import {
  UiChatConfigSchema,
  UiClipboardConfigSchema,
  UiInputConfigSchema,
  UiKeyboardConfigSchema,
  UiKeymapConfigSchema,
  UiLoginConfigSchema,
  UiMouseModeSchema,
  UiOverviewConfigSchema,
  UiRenderConfigSchema,
  UiRuntimeConfigSchema,
  UiNewProjectConfigSchema,
  UiAgendaConfigSchema,
  UiQuotaConfigSchema,
  UiAboutConfigSchema,
  UiSecurityConfigSchema,
  UiSettingsTabConfigSchema,
  UiWorkflowsTabConfigSchema,
  WEB_DICTATION_ON_STOP_MODES,
  WEB_DICTATION_PARTIAL_MODES,
  WEB_ROLES_ADD_ACCOUNTS_MODES,
  WEB_ROLES_ADD_AT_MODES,
  WEB_ROLES_NEW_EXECUTOR_MODES,
  WEB_SETUP_FIRST_RUN_MODES,
  WEB_SETUP_GIT_INIT_MODES,
  WEB_SETUP_PROJECT_MODES,
  WEB_SIDE_CHAT_CONTEXT_MODES,
  WEB_SIDE_CHAT_DOCK_MODES,
  WEB_WORKFLOWS_EDITOR_MODES,
  WEB_WORKFLOWS_GRAPH_FIT_MODES,
  WEB_WORKFLOWS_GRAPH_MAX_HEIGHT,
  WebDictationConfigSchema,
  WebRolesConfigSchema,
  WebSetupConfigSchema,
  WebSideChatConfigSchema,
  WebAboutConfigSchema,
  WEB_ABOUT_CURTAIN_MODES,
  WebWorkflowsConfigSchema,
  UiSetupConfigSchema,
  UiThemeModeSchema,
  UiThemePreviewSchema,
  UiFocusBorderSchema,
  UiPaletteLayoutSchema,
  UiTuiLayoutConfigSchema,
  UI_SIDEBAR_EDGE_MODES,
  UI_COLUMNS_MODES,
  UI_CONTEXT_COLUMN_MODES,
  UI_DIFF_VIEWS,
  UI_QUOTA_FORECAST_MODES,
  UI_USAGE_SECTIONS,
  UiUsageConfigSchema,
  UiTuiMouseConfigSchema,
} from './ui-config.js';

describe('ui.* schemas of the terminal', () => {
  it('has the defaults of architecture 5.13', () => {
    expect(UiKeymapConfigSchema.parse({})).toEqual({
      preset: 'classic',
      environment: 'auto',
      labels: 'caret',
      overrides: {},
    });
    expect(UiClipboardConfigSchema.parse({})).toEqual({ copy: 'osc52' });
    expect(UiRenderConfigSchema.parse({})).toEqual({
      keyRender: 'flush',
      maxFps: 30,
      coalesceMs: 16,
      memo: true,
      inkPatches: ['cache', 'grid'],
      historyWindow: 0,
    });
    expect(UiRuntimeConfigSchema.parse({})).toEqual({ maxSemiSpaceMB: 2, exitGraceMs: 2000 });
    expect(UiTuiLayoutConfigSchema.parse({})).toEqual({
      sidebarWidth: 30,
      railWidth: 5,
      contextWidth: 40,
      minChatWidth: 30,
      minPanelWidth: 30,
      chatStep: 2,
      scrollStep: 'half',
      density: 'comfortable',
      sidebarEdge: 'tab',
      columns: 'three',
      contextColumn: 'auto',
      diffView: 'unified',
      quotaForecast: 'linear',
    });
  });

  it('refuses a measure of the layout out of its range and an unknown key', () => {
    expect(UiTuiLayoutConfigSchema.safeParse({ sidebarWidth: 4 }).success).toBe(false);
    expect(UiTuiLayoutConfigSchema.safeParse({ scrollStep: 'all' }).success).toBe(false);
    expect(UiTuiLayoutConfigSchema.safeParse({ chatStep: 0 }).success).toBe(false);
    expect(UiTuiLayoutConfigSchema.safeParse({ density: 'tight' }).success).toBe(false);
    expect(UiTuiLayoutConfigSchema.parse({ density: 'compact' }).density).toBe('compact');
    expect(UiTuiLayoutConfigSchema.safeParse({ sidebarEdge: 'drag' }).success).toBe(false);
    for (const mode of UI_SIDEBAR_EDGE_MODES) {
      expect(UiTuiLayoutConfigSchema.parse({ sidebarEdge: mode }).sidebarEdge).toBe(mode);
    }
    expect(UiTuiLayoutConfigSchema.safeParse({ columns: 'four' }).success).toBe(false);
    expect(UiTuiLayoutConfigSchema.safeParse({ contextColumn: 'files' }).success).toBe(false);
    expect(UiTuiLayoutConfigSchema.safeParse({ diffView: 'split' }).success).toBe(false);
    for (const mode of UI_COLUMNS_MODES) {
      expect(UiTuiLayoutConfigSchema.parse({ columns: mode }).columns).toBe(mode);
    }
    for (const mode of UI_CONTEXT_COLUMN_MODES) {
      expect(UiTuiLayoutConfigSchema.parse({ contextColumn: mode }).contextColumn).toBe(mode);
    }
    for (const mode of UI_DIFF_VIEWS) {
      expect(UiTuiLayoutConfigSchema.parse({ diffView: mode }).diffView).toBe(mode);
    }
    expect(UiTuiLayoutConfigSchema.safeParse({ quotaForecast: 'cubic' }).success).toBe(false);
    for (const mode of UI_QUOTA_FORECAST_MODES) {
      expect(UiTuiLayoutConfigSchema.parse({ quotaForecast: mode }).quotaForecast).toBe(mode);
    }
    expect(UiTuiLayoutConfigSchema.safeParse({ contextWidth: 23 }).success).toBe(false);
    expect(UiTuiLayoutConfigSchema.safeParse({ contextWidth: 81 }).success).toBe(false);
    expect(UiTuiLayoutConfigSchema.safeParse({ contextWidth: 40.5 }).success).toBe(false);
    expect(UiTuiLayoutConfigSchema.parse({ contextWidth: 24 }).contextWidth).toBe(24);
    expect(UiTuiLayoutConfigSchema.parse({ contextWidth: 80 }).contextWidth).toBe(80);
    expect(UiTuiLayoutConfigSchema.safeParse({ color: 'red' }).success).toBe(false);
    expect(UiTuiLayoutConfigSchema.parse({ scrollStep: 'line' }).scrollStep).toBe('line');
  });

  it('takes every mode of the mouse and refuses the rest', () => {
    for (const mode of ['full', 'wheel', 'off']) expect(UiMouseModeSchema.parse(mode)).toBe(mode);
    expect(UiMouseModeSchema.safeParse('some').success).toBe(false);
  });

  it('has the defaults of the mouse block, takes the auto copy mode and refuses what is out of range', () => {
    expect(UiTuiMouseConfigSchema.parse({})).toEqual({ wheelLines: 3, copyMaxBytes: 100_000 });
    expect(UiTuiMouseConfigSchema.safeParse({ wheelLines: 0 }).success).toBe(false);
    expect(UiTuiMouseConfigSchema.safeParse({ copyMaxBytes: 0 }).success).toBe(false);
    expect(UiTuiMouseConfigSchema.safeParse({ speed: 2 }).success).toBe(false);
    expect(UiTuiMouseConfigSchema.parse({ wheelLines: 5 }).wheelLines).toBe(5);
    for (const mode of ['osc52', 'system', 'auto', 'off'])
      expect(UiClipboardConfigSchema.parse({ copy: mode }).copy).toBe(mode);
    expect(UiClipboardConfigSchema.parse({}).copy).toBe('osc52');
    expect(UiClipboardConfigSchema.safeParse({ copy: 'paste' }).success).toBe(false);
  });

  it('refuses a shortcut that is not a key combination, and unknown keys', () => {
    expect(UiKeymapConfigSchema.safeParse({ overrides: { 'tabs.add': 'Alt+Foo' } }).success).toBe(
      false,
    );
    expect(
      UiKeymapConfigSchema.safeParse({ overrides: { 'tabs.add': ['Alt+T', 'F2'] } }).success,
    ).toBe(true);
    expect(UiKeymapConfigSchema.safeParse({ overrides: { 'tabs.add': [] } }).success).toBe(true);
    expect(UiKeymapConfigSchema.safeParse({ preset: 'vim' }).success).toBe(false);
    expect(UiRenderConfigSchema.safeParse({ speed: 1 }).success).toBe(false);
    expect(UiRenderConfigSchema.safeParse({ maxFps: 0 }).success).toBe(false);
    expect(UiRenderConfigSchema.safeParse({ inkPatches: ['grid', 'grid'] }).success).toBe(false);
    expect(UiRenderConfigSchema.safeParse({ inkPatches: [] }).success).toBe(true);
    expect(UiRuntimeConfigSchema.safeParse({ maxOldSpaceMB: 0 }).success).toBe(false);
    expect(UiRuntimeConfigSchema.parse({ maxOldSpaceMB: 512 }).maxOldSpaceMB).toBe(512);
  });

  it('has the defaults of the text box and refuses what is out of range', () => {
    expect(UiInputConfigSchema.parse({})).toEqual({
      paste: { mode: 'marker', lines: 10, chars: 2000 },
      dropPaths: 'attach',
      history: { store: 'file', size: 500 },
      editor: 'auto',
      maxVisibleLines: 8,
      image: { tool: 'auto', timeoutMs: 3000, maxBytes: 20 * 1024 * 1024 },
    });
    expect(UiInputConfigSchema.parse({ image: { tool: 'wl-paste' } }).image.timeoutMs).toBe(3000);
    expect(UiInputConfigSchema.safeParse({ paste: { mode: 'always' } }).success).toBe(false);
    expect(UiInputConfigSchema.safeParse({ image: { tool: 'gimp' } }).success).toBe(false);
    expect(UiInputConfigSchema.safeParse({ maxVisibleLines: 0 }).success).toBe(false);
    expect(UiInputConfigSchema.safeParse({ speed: 1 }).success).toBe(false);
  });

  it('has the defaults of the Overview and Usage tabs and refuses what is out of range', () => {
    expect(UiOverviewConfigSchema.parse({})).toEqual({
      confirm: 'always',
      recentEvents: 8,
      hiddenEvents: ['session.update'],
    });
    expect(UiOverviewConfigSchema.parse({ confirm: 'off' }).recentEvents).toBe(8);
    expect(UiOverviewConfigSchema.safeParse({ confirm: 'never' }).success).toBe(false);
    expect(UiOverviewConfigSchema.safeParse({ recentEvents: 0 }).success).toBe(false);
    expect(UiOverviewConfigSchema.safeParse({ speed: 1 }).success).toBe(false);
    expect(UiUsageConfigSchema.parse({})).toEqual({
      groupBy: 'profile',
      refreshSeconds: 30,
      sections: [
        'totals',
        'groups',
        'budget',
        'quotas',
        'trend',
        'bottlenecks',
        'play',
        'telemetry',
      ],
      trendDays: 14,
      spanRows: 40,
    });
    expect(UiUsageConfigSchema.parse({ groupBy: 'none' }).groupBy).toBe('none');
    expect(UiUsageConfigSchema.safeParse({ groupBy: 'day' }).success).toBe(false);
    expect(UiUsageConfigSchema.parse({ refreshSeconds: 0 }).refreshSeconds).toBe(0);
    expect(UiUsageConfigSchema.safeParse({ refreshSeconds: 4000 }).success).toBe(false);
  });

  it('takes the sections, the trend window and the span rows of the Usage tab (P10)', () => {
    expect(UI_USAGE_SECTIONS).toEqual([
      'totals',
      'groups',
      'budget',
      'quotas',
      'trend',
      'bottlenecks',
      'play',
      'telemetry',
    ]);
    expect(UiUsageConfigSchema.parse({ sections: ['telemetry', 'totals'] }).sections).toEqual([
      'telemetry',
      'totals',
    ]);
    expect(UiUsageConfigSchema.parse({ sections: [] }).sections).toEqual([]);
    expect(UiUsageConfigSchema.safeParse({ sections: ['totals', 'totals'] }).success).toBe(false);
    expect(UiUsageConfigSchema.safeParse({ sections: ['costs'] }).success).toBe(false);
    expect(UiUsageConfigSchema.parse({ trendDays: 90 }).trendDays).toBe(90);
    expect(UiUsageConfigSchema.safeParse({ trendDays: 0 }).success).toBe(false);
    expect(UiUsageConfigSchema.safeParse({ trendDays: 91 }).success).toBe(false);
    expect(UiUsageConfigSchema.parse({ spanRows: 5 }).spanRows).toBe(5);
    expect(UiUsageConfigSchema.safeParse({ spanRows: 4 }).success).toBe(false);
    expect(UiUsageConfigSchema.safeParse({ spanRows: 501 }).success).toBe(false);
  });

  it('has the default of the newProject block (P22), takes its other modes and refuses the rest', () => {
    expect(UiNewProjectConfigSchema.parse({})).toEqual({
      repo: 'cwd',
      type: 'chat',
      picker: 'browser',
      hidden: 'hide',
      favorites: [],
    });
    // N329: the prompt Novo cenário opens on the chat, or on the project.
    expect(UiNewProjectConfigSchema.parse({ type: 'project' }).type).toBe('project');
    expect(UiNewProjectConfigSchema.safeParse({ type: 'task' }).success).toBe(false);
    expect(UiNewProjectConfigSchema.parse({ repo: 'git_root' }).repo).toBe('git_root');
    expect(UiNewProjectConfigSchema.parse({ repo: 'empty' }).repo).toBe('empty');
    expect(UiNewProjectConfigSchema.safeParse({ repo: 'home' }).success).toBe(false);
    expect(UiNewProjectConfigSchema.safeParse({ path: '.' }).success).toBe(false);
    // N332: the folder browser.
    expect(UiNewProjectConfigSchema.parse({ picker: 'path' }).picker).toBe('path');
    expect(UiNewProjectConfigSchema.safeParse({ picker: 'tree' }).success).toBe(false);
    expect(UiNewProjectConfigSchema.parse({ hidden: 'show' }).hidden).toBe('show');
    expect(UiNewProjectConfigSchema.safeParse({ hidden: 'all' }).success).toBe(false);
    expect(UiNewProjectConfigSchema.parse({ favorites: ['/a', '/b'] }).favorites).toEqual([
      '/a',
      '/b',
    ]);
    expect(UiNewProjectConfigSchema.safeParse({ favorites: [''] }).success).toBe(false);
    expect(UiNewProjectConfigSchema.safeParse({ favorites: '/a' }).success).toBe(false);
  });

  it('has the mode of the chat with no scenario (N329), takes the other and refuses the rest', () => {
    expect(UiChatConfigSchema.parse({}).noScenario).toBe('open');
    expect(UiChatConfigSchema.parse({ noScenario: 'notice' }).noScenario).toBe('notice');
    expect(UiChatConfigSchema.safeParse({ noScenario: 'off' }).success).toBe(false);
  });

  it('has the defaults of the setup block (P17), takes its other mode and refuses the rest', () => {
    expect(UiSetupConfigSchema.parse({})).toEqual({
      open: 'auto',
      readTimeoutMs: 5000,
      reviewNotes: 'grouped',
      modelPick: 'preset',
      effortStart: 'preset',
      executorsInput: 'list',
      executorsLayout: 'table',
    });
    expect(UiSetupConfigSchema.parse({ reviewNotes: 'all' }).reviewNotes).toBe('all');
    expect(UiSetupConfigSchema.parse({ executorsInput: 'prompt' }).executorsInput).toBe('prompt');
    expect(UiSetupConfigSchema.safeParse({ executorsInput: 'some' }).success).toBe(false);
    expect(UiSetupConfigSchema.parse({ executorsLayout: 'list' }).executorsLayout).toBe('list');
    expect(UiSetupConfigSchema.safeParse({ executorsLayout: 'grid' }).success).toBe(false);
    expect(UiSetupConfigSchema.parse({ modelPick: 'all' }).modelPick).toBe('all');
    expect(UiSetupConfigSchema.parse({ modelPick: 'none' }).modelPick).toBe('none');
    expect(UiSetupConfigSchema.safeParse({ modelPick: 'some' }).success).toBe(false);
    expect(UiSetupConfigSchema.parse({ effortStart: 'medium' }).effortStart).toBe('medium');
    expect(UiSetupConfigSchema.parse({ effortStart: 'high' }).effortStart).toBe('high');
    expect(UiSetupConfigSchema.safeParse({ effortStart: 'low' }).success).toBe(false);
    expect(UiSetupConfigSchema.safeParse({ reviewNotes: 'some' }).success).toBe(false);
    expect(UiSetupConfigSchema.parse({ open: 'never' }).open).toBe('never');
    expect(UiSetupConfigSchema.safeParse({ open: 'always' }).success).toBe(false);
    expect(UiSetupConfigSchema.safeParse({ readTimeoutMs: 99 }).success).toBe(false);
    expect(UiSetupConfigSchema.safeParse({ readTimeoutMs: 60_001 }).success).toBe(false);
    expect(UiSetupConfigSchema.safeParse({ wait: 1 }).success).toBe(false);
  });

  it('has the default of the keyboard block, takes its other modes and refuses the rest', () => {
    expect(UiKeyboardConfigSchema.parse({})).toEqual({ protocol: 'auto' });
    expect(UiKeyboardConfigSchema.parse({ protocol: 'kitty' }).protocol).toBe('kitty');
    expect(UiKeyboardConfigSchema.parse({ protocol: 'off' }).protocol).toBe('off');
    expect(UiKeyboardConfigSchema.safeParse({ protocol: 'legacy' }).success).toBe(false);
    expect(UiKeyboardConfigSchema.safeParse({ flags: 1 }).success).toBe(false);
  });

  it('has the default of ui.login and refuses an unknown mode', () => {
    expect(UiLoginConfigSchema.parse({})).toEqual({ browser: 'auto' });
    expect(UiLoginConfigSchema.parse({ browser: 'key' }).browser).toBe('key');
    expect(UiLoginConfigSchema.parse({ browser: 'off' }).browser).toBe('off');
    expect(UiLoginConfigSchema.safeParse({ browser: 'always' }).success).toBe(false);
    expect(UiLoginConfigSchema.safeParse({ open: true }).success).toBe(false);
  });

  it('has the default of ui.settingsTab and refuses an unknown mode', () => {
    expect(UiSettingsTabConfigSchema.parse({})).toEqual({
      limits: 'folded',
      roles: 'line',
      modelsAfterLogin: 'empty',
    });
    expect(
      UiSettingsTabConfigSchema.parse({ limits: 'open', roles: 'list', modelsAfterLogin: 'added' }),
    ).toEqual({ limits: 'open', roles: 'list', modelsAfterLogin: 'added' });
    expect(UiSettingsTabConfigSchema.safeParse({ modelsAfterLogin: 'never' }).success).toBe(false);
    expect(UiSettingsTabConfigSchema.safeParse({ limits: 'shut' }).success).toBe(false);
    expect(UiSettingsTabConfigSchema.safeParse({ table: true }).success).toBe(false);
  });

  it('has the modes of web.workflows.graph_fit and the range of graph_max_height (P21e of Phase 12, N441)', () => {
    expect([...WEB_WORKFLOWS_GRAPH_FIT_MODES]).toEqual(['mockup', 'fit']);
    expect(WEB_WORKFLOWS_GRAPH_MAX_HEIGHT).toEqual({ min: 120, max: 2000, default: 430 });
    for (const mode of WEB_WORKFLOWS_GRAPH_FIT_MODES) {
      expect(WebWorkflowsConfigSchema.parse({ graph_fit: mode }).graph_fit).toBe(mode);
    }
    expect(WebWorkflowsConfigSchema.safeParse({ graph_fit: 'shrink' }).success).toBe(false);
    for (const height of [120, 430, 2000]) {
      expect(WebWorkflowsConfigSchema.parse({ graph_max_height: height }).graph_max_height).toBe(
        height,
      );
    }
    for (const bad of [119, 2001, 0, -1, 430.5, Number.NaN, '430', null]) {
      expect(WebWorkflowsConfigSchema.safeParse({ graph_max_height: bad }).success).toBe(false);
    }
  });

  it('has the three modes of web.workflows.editor, sync first (P15b of Phase 12, N393)', () => {
    expect([...WEB_WORKFLOWS_EDITOR_MODES]).toEqual(['sync', 'graph', 'yaml']);
    expect(WebWorkflowsConfigSchema.parse({})).toEqual({
      editor: 'sync',
      graph_fit: 'mockup',
      graph_max_height: 430,
    });
    for (const mode of WEB_WORKFLOWS_EDITOR_MODES) {
      expect(WebWorkflowsConfigSchema.parse({ editor: mode }).editor).toBe(mode);
    }
    expect(WebWorkflowsConfigSchema.safeParse({ editor: 'both' }).success).toBe(false);
    expect(WebWorkflowsConfigSchema.safeParse({ wrap: true }).success).toBe(false);
  });

  it('has the modes of web.dictation (P14 of Phase 12, [proposta])', () => {
    expect([...WEB_DICTATION_PARTIAL_MODES]).toEqual(['show', 'hide']);
    expect([...WEB_DICTATION_ON_STOP_MODES]).toEqual(['insert', 'send', 'discard']);
    expect(WebDictationConfigSchema.parse({})).toEqual({ partial: 'show', on_stop: 'insert' });
    for (const mode of WEB_DICTATION_ON_STOP_MODES) {
      expect(WebDictationConfigSchema.parse({ on_stop: mode }).on_stop).toBe(mode);
    }
    expect(WebDictationConfigSchema.safeParse({ on_stop: 'later' }).success).toBe(false);
    expect(WebDictationConfigSchema.safeParse({ partial: 'maybe' }).success).toBe(false);
    expect(WebDictationConfigSchema.safeParse({ other: 1 }).success).toBe(false);
  });

  it('has the keys of web.roles (N448 of Phase 12, [proposta])', () => {
    expect([...WEB_ROLES_ADD_AT_MODES]).toEqual(['end', 'start']);
    expect([...WEB_ROLES_ADD_ACCOUNTS_MODES]).toEqual(['signed_in', 'all']);
    expect([...WEB_ROLES_NEW_EXECUTOR_MODES]).toEqual(['only_here', 'presets']);
    expect(WebRolesConfigSchema.parse({})).toEqual({
      add_at: 'end',
      add_accounts: 'signed_in',
      new_executor: 'only_here',
    });
    expect(WebRolesConfigSchema.parse({ add_at: 'start' }).add_at).toBe('start');
    expect(WebRolesConfigSchema.safeParse({ add_at: 'middle' }).success).toBe(false);
    expect(WebRolesConfigSchema.safeParse({ add_accounts: 'none' }).success).toBe(false);
    expect(WebRolesConfigSchema.safeParse({ other: 1 }).success).toBe(false);
  });

  it('has the modes of web.setup.git_init and of web.side_chat (P9b of Phase 12, [proposta])', () => {
    expect([...WEB_SETUP_GIT_INIT_MODES]).toEqual(['ask', 'always', 'never']);
    expect(WebSetupConfigSchema.parse({})).toEqual({
      git_init: 'ask',
      first_run: 'auto',
      project: 'optional',
    });
    expect([...WEB_SETUP_PROJECT_MODES]).toEqual(['optional', 'required']);
    expect(WebSetupConfigSchema.parse({ project: 'required' }).project).toBe('required');
    expect(WebSetupConfigSchema.safeParse({ project: 'never' }).success).toBe(false);
    expect([...WEB_SETUP_FIRST_RUN_MODES]).toEqual(['auto', 'manual']);
    expect(WebSetupConfigSchema.safeParse({ first_run: 'later' }).success).toBe(false);
    for (const mode of WEB_SETUP_GIT_INIT_MODES) {
      expect(WebSetupConfigSchema.parse({ git_init: mode }).git_init).toBe(mode);
    }
    expect(WebSetupConfigSchema.safeParse({ git_init: 'sometimes' }).success).toBe(false);
    expect(WebSetupConfigSchema.safeParse({ other: 1 }).success).toBe(false);
    expect([...WEB_SIDE_CHAT_DOCK_MODES]).toEqual(['auto', 'tab', 'off']);
    expect([...WEB_SIDE_CHAT_CONTEXT_MODES]).toEqual(['active_tab', 'none']);
    expect(WebSideChatConfigSchema.parse({})).toEqual({ dock: 'auto', context: 'active_tab' });
    expect(WebSideChatConfigSchema.safeParse({ dock: 'float' }).success).toBe(false);
    expect(WebSideChatConfigSchema.safeParse({ context: 'all' }).success).toBe(false);
  });

  it('has the default of ui.workflowsTab and refuses an unknown mode (P11 of Phase 11b, [proposta])', () => {
    expect(UiWorkflowsTabConfigSchema.parse({})).toEqual({
      validate: 'typing',
      validateDelayMs: 250,
      activate: 'confirm',
      indent: 2,
      onLibraryChange: 'reload',
    });
    for (const mode of ['reload', 'notify', 'off']) {
      expect(UiWorkflowsTabConfigSchema.safeParse({ onLibraryChange: mode }).success).toBe(true);
    }
    expect(UiWorkflowsTabConfigSchema.safeParse({ onLibraryChange: 'poll' }).success).toBe(false);
    expect(UiWorkflowsTabConfigSchema.safeParse({ validate: 'never' }).success).toBe(false);
    expect(UiWorkflowsTabConfigSchema.safeParse({ activate: 'ask' }).success).toBe(false);
    expect(UiWorkflowsTabConfigSchema.safeParse({ validateDelayMs: 9000 }).success).toBe(false);
    expect(UiWorkflowsTabConfigSchema.safeParse({ indent: 0 }).success).toBe(false);
    expect(UiWorkflowsTabConfigSchema.safeParse({ wrap: true }).success).toBe(false);
  });

  it('has the default of ui.agenda, its modes and its limits (P12 of Phase 9b, [proposta])', () => {
    expect(UiAgendaConfigSchema.parse({})).toEqual({ historyRows: 10, confirm: 'ask' });
    expect(UiAgendaConfigSchema.parse({ historyRows: 100, confirm: 'direct' })).toEqual({
      historyRows: 100,
      confirm: 'direct',
    });
    expect(UiAgendaConfigSchema.safeParse({ historyRows: 0 }).success).toBe(false);
    expect(UiAgendaConfigSchema.safeParse({ historyRows: 101 }).success).toBe(false);
    expect(UiAgendaConfigSchema.safeParse({ confirm: 'never' }).success).toBe(false);
    expect(UiAgendaConfigSchema.safeParse({ colour: 'red' }).success).toBe(false);
  });

  it('has the default of ui.quota and refuses an unknown mode (N330, [proposta])', () => {
    expect(UiQuotaConfigSchema.parse({})).toEqual({ show: 'remaining' });
    expect(UiQuotaConfigSchema.parse({ show: 'used' }).show).toBe('used');
    expect(UiQuotaConfigSchema.safeParse({ show: 'left' }).success).toBe(false);
    expect(UiQuotaConfigSchema.safeParse({ bars: true }).success).toBe(false);
  });

  it('has the default of ui.security and refuses an unknown mode (N334, [proposta])', () => {
    expect(UiSecurityConfigSchema.parse({})).toEqual({ banner: 'on' });
    expect(UiSecurityConfigSchema.parse({ banner: 'off' }).banner).toBe('off');
    expect(UiSecurityConfigSchema.safeParse({ banner: 'soft' }).success).toBe(false);
    expect(UiSecurityConfigSchema.safeParse({ colour: 'red' }).success).toBe(false);
  });

  it('has the default of ui.about and refuses an unknown mode (N404, [proposta])', () => {
    expect(UiAboutConfigSchema.parse({})).toEqual({
      splash: 'first_run',
      art: 'auto',
      color: 'auto',
      splashSeconds: 3,
    });
    expect(UiAboutConfigSchema.parse({ splash: 'always' }).splash).toBe('always');
    expect(UiAboutConfigSchema.parse({ art: 'compact' }).art).toBe('compact');
    expect(UiAboutConfigSchema.parse({ color: 'ansi16' }).color).toBe('ansi16');
    expect(UiAboutConfigSchema.safeParse({ splash: 'sometimes' }).success).toBe(false);
    expect(UiAboutConfigSchema.safeParse({ art: 'wide' }).success).toBe(false);
    expect(UiAboutConfigSchema.safeParse({ color: 'rgb' }).success).toBe(false);
    expect(UiAboutConfigSchema.safeParse({ splashSeconds: 0 }).success).toBe(false);
    expect(UiAboutConfigSchema.safeParse({ splashSeconds: 31 }).success).toBe(false);
    expect(UiAboutConfigSchema.safeParse({ shine: true }).success).toBe(false);
  });

  it('has the modes of ui.theme and refuses an unknown one', () => {
    expect(UiThemeModeSchema.parse('otheater')).toBe('otheater');
    expect(UiThemeModeSchema.parse('terminal')).toBe('terminal');
    expect(UiThemeModeSchema.parse('otheater-light')).toBe('otheater-light');
    expect(UiThemeModeSchema.parse('auto')).toBe('auto');
    expect(UiThemeModeSchema.safeParse('dark').success).toBe(false);
  });

  it('has the modes of ui.themePreview, ui.focusBorder, ui.paletteLayout and ui.keymap.labels (N403, N409)', () => {
    expect(UiThemePreviewSchema.options).toEqual(['live', 'off']);
    expect(UiFocusBorderSchema.options).toEqual(['thick', 'round']);
    expect(UiPaletteLayoutSchema.options).toEqual(['sections', 'flat']);
    expect(UiKeymapConfigSchema.parse({ labels: 'plain' }).labels).toBe('plain');
    expect(UiKeymapConfigSchema.safeParse({ labels: 'emacs' }).success).toBe(false);
    expect(UiThemePreviewSchema.safeParse('maybe').success).toBe(false);
    expect(UiFocusBorderSchema.safeParse('double').success).toBe(false);
    expect(UiPaletteLayoutSchema.safeParse('grid').success).toBe(false);
  });

  it('has the modes of web.about.curtain (P12 of Phase 13, [proposta])', () => {
    expect([...WEB_ABOUT_CURTAIN_MODES]).toEqual(['auto', 'once', 'off']);
    expect(WebAboutConfigSchema.parse({})).toEqual({ curtain: 'auto' });
    for (const mode of WEB_ABOUT_CURTAIN_MODES) {
      expect(WebAboutConfigSchema.parse({ curtain: mode }).curtain).toBe(mode);
    }
    expect(WebAboutConfigSchema.safeParse({ curtain: 'always' }).success).toBe(false);
    expect(WebAboutConfigSchema.safeParse({ other: 1 }).success).toBe(false);
  });
});
