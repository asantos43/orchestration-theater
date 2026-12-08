// SPDX-License-Identifier: MPL-2.0
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { InvalidInput, PROMPT_ORDER_MODES } from '@otheater/core';
import { describe, expect, it } from 'vitest';
import {
  CHAT_PRESENCE_MODES,
  NOTIFICATION_OS_MODES,
  TASK_DEFINITION_VERSION_MODES,
  TASK_REHEARSAL_MODES,
  TASK_RUN_OLDER_MODES,
  TASK_STEP_FAILED_MODES,
  RECOVERY_NOTICE_MODES,
  RECOVERY_ORPHAN_MODES,
  SANDBOX_MCP_BRIDGE_MODES,
  resolveMcpBridge,
  SANDBOX_MODES,
  SCHEDULE_MISSED_MODES,
  SCHEDULE_OS_TRIGGER_MODES,
  SCHEDULE_OVERLAP_MODES,
  SCHEDULE_PRESET_NAMES,
  CLIENT_IDS,
  LIMIT_PRESETS,
  loadConfig,
  parseConfig,
  parseDuration,
  parseTimeOfDay,
  sessionMbOf,
  sessionsPerProcessOf,
  SILENT_TURN_MODES,
  CLIENT_COMMAND_MODES,
  SLASH_ACCESS_MODES,
  SLASH_COMMAND_MODES,
  SLASH_CONFIRM_MODES,
  VAULT_BLOB_ACL_MODES,
  VAULT_KEYCHAIN_ACCESS_MODES,
  VAULT_SEAL_KEY_MODES,
  VAULT_UNLOCK_MODES,
  VERIFY_MODES,
  WEB_OPEN_MODES,
  WEB_SERVE_MODES,
} from './config.js';
import { FAULT_INJECT_MODES } from './chaos/faults.js';
import { DISK_NOTIFY_MODES, DISK_ON_FULL_MODES } from './disk/settings.js';
import { TEMPORARY_CLEANUP_MODES } from '@otheater/client/node';
import { KEEP_AWAKE_MODES } from './keep-awake/settings.js';
import { WEB_TERMINAL_INPUT_MODES } from '@otheater/protocol';
import { PLUGIN_INSTALL_SOURCES } from './plugins/install-sources.js';
import {
  PLUGIN_APPROVAL_DETAIL_MODES,
  PLUGIN_EXTERNAL_WRITE_APPROVAL_MODES,
  PLUGIN_EXTERNAL_WRITE_MODES,
  PLUGIN_LOCAL_WRITE_MODES,
  PLUGIN_NETWORK_MODES,
} from './plugins/permissions.js';
import { executionSettingsOf, sessionsPerProcessFor } from './execution/settings.js';
import { makeTempDataDir } from './test-helpers.js';

describe('parseDuration / parseTimeOfDay', () => {
  it('ui.bare_command accepts tui and help, and nothing else', () => {
    expect(parseConfig('ui:\n  bare_command: help\n').ui.bare_command).toBe('help');
    expect(parseConfig('ui:\n  bare_command: tui\n').ui.bare_command).toBe('tui');
    expect(() => parseConfig('ui:\n  bare_command: gui\n')).toThrow(/ui\.bare_command/);
  });

  it('ui.bundle_plugin_hash is short by default, takes a mode or 8 to 64 characters, and nothing else (P16d)', () => {
    expect(parseConfig('').ui.bundle_plugin_hash).toBe('short');
    for (const mode of ['short', 'full', 'off'])
      expect(parseConfig(`ui:\n  bundle_plugin_hash: "${mode}"\n`).ui.bundle_plugin_hash).toBe(
        mode,
      );
    expect(parseConfig('ui:\n  bundle_plugin_hash: 8\n').ui.bundle_plugin_hash).toBe(8);
    expect(parseConfig('ui:\n  bundle_plugin_hash: 64\n').ui.bundle_plugin_hash).toBe(64);
    for (const bad of ['7', '65', 'long', '8.5'])
      expect(() => parseConfig(`ui:\n  bundle_plugin_hash: ${bad}\n`)).toThrow(
        /ui\.bundle_plugin_hash/,
      );
  });

  it('reads units and rejects the rest', () => {
    expect(parseDuration('30m')).toBe(1_800_000);
    expect(parseDuration('2h')).toBe(7_200_000);
    expect(parseDuration('45s')).toBe(45_000);
    expect(parseDuration('1d')).toBe(86_400_000);
    expect(parseDuration('500ms')).toBe(500);
    for (const bad of ['', '30', 'm', '1.5h', '-5m', '5 min', 'abc']) {
      expect(parseDuration(bad)).toBeUndefined();
    }
  });

  it('reads HH:MM in 24 hours', () => {
    expect(parseTimeOfDay('03:00')).toEqual({ hour: 3, minute: 0 });
    expect(parseTimeOfDay('23:59')).toEqual({ hour: 23, minute: 59 });
    for (const bad of ['24:00', '3:00', '03:60', '03', '']) {
      expect(parseTimeOfDay(bad)).toBeUndefined();
    }
  });
});

describe('parseConfig', () => {
  it('gives every default for an empty file or only comments', () => {
    const config = parseConfig('# nothing here\n');
    expect(config).toEqual(parseConfig(''));
    expect(config.adapters).toEqual({
      store: 'sqlite',
      vault: 'keyring',
      clock: 'system',
      prompts: 'files',
      code_host: 'auto', // Phase 11, P13 (N289)
      issue_tracker: 'same_as_code_host', // Phase 11b, P7 (N313)
    });
    expect(config.backup).toEqual({
      when: 'daily_after',
      after: '03:00',
      idle: 1_800_000,
      dir: 'backups',
      retention: 'days',
      keep_days: 2,
      copies: 7,
      content: 'without_runs',
      telemetry: 'exclude',
      method: 'online_api',
      pages_per_step: 'all',
    });
    expect(config.ui.locale).toBe('auto');
    expect(config.ui.bare_command).toBe('tui');
    expect(config.ui.bundle_plugin_hash).toBe('short');
    expect(config.log).toEqual({
      level: 'info',
      destination: 'file',
      rotate: { mode: 'size', max_mb: 20, keep: 5 },
    });
  });

  it('has the defaults of supervision, takes its other modes and refuses bad values (N309, P14 of 11b, [proposta])', () => {
    expect(parseConfig('').supervision).toEqual({
      mode: 'warn',
      delivery: 'tool_reply',
      triggers: {
        outside_demand: 'on',
        contract_changed: 'on',
        test_loop: 3,
        budget_fraction: 0.8,
      },
      max_warnings_per_demand: 3,
      director_budget: 0.1,
      broadcast: 'on',
      status_request: 'on',
    });
    const other = parseConfig(
      [
        'supervision:',
        '  mode: redirect',
        '  delivery: next_turn',
        '  triggers:',
        '    outside_demand: off',
        '    test_loop: off',
        '    budget_fraction: 0.5',
        '  max_warnings_per_demand: 5',
        '  director_budget: 0.25',
        '  broadcast: off',
      ].join('\n'),
    ).supervision;
    expect(other).toMatchObject({
      mode: 'redirect',
      delivery: 'next_turn',
      triggers: {
        outside_demand: 'off',
        contract_changed: 'on',
        test_loop: 'off',
        budget_fraction: 0.5,
      },
      max_warnings_per_demand: 5,
      director_budget: 0.25,
      broadcast: 'off',
      status_request: 'on',
    });
    for (const bad of [
      'mode: loud',
      'delivery: pigeon',
      'triggers:\n    test_loop: 1',
      'triggers:\n    budget_fraction: 0',
      'triggers:\n    nope: on',
      'director_budget: 2',
      'max_warnings_per_demand: -1',
      'nope: 1',
    ]) {
      expect(() => parseConfig(`supervision:\n  ${bad}\n`)).toThrow(InvalidInput);
    }
  });

  it('has the defaults of ui.keymap, ui.clipboard, ui.mouse, ui.render, ui.runtime and ui.keyboard (N34 to N37)', () => {
    const { ui } = parseConfig('');
    expect(ui.keymap).toEqual({
      preset: 'classic',
      environment: 'auto',
      labels: 'caret',
      overrides: {},
    });
    expect(ui.clipboard).toEqual({ copy: 'osc52' });
    expect(ui.mouse).toBe('full');
    expect(ui.theme).toBe('otheater');
    expect(ui.render).toEqual({
      keyRender: 'flush',
      maxFps: 30,
      coalesceMs: 16,
      memo: true,
      inkPatches: ['cache', 'grid'],
      historyWindow: 0,
    });
    expect(ui.runtime).toEqual({ maxSemiSpaceMB: 2, exitGraceMs: 2000 });
    expect(ui.runtime.maxOldSpaceMB).toBeUndefined();
    expect(ui.keyboard).toEqual({ protocol: 'auto' });
    expect(parseConfig('ui:\n  keyboard:\n    protocol: kitty\n').ui.keyboard.protocol).toBe(
      'kitty',
    );
    expect(ui.tuiLayout).toEqual({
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

  it('has the defaults of ui.tuiMouse, takes the auto copy mode and refuses bad values (P11)', () => {
    expect(parseConfig('').ui.tuiMouse).toEqual({ wheelLines: 3, copyMaxBytes: 100_000 });
    const yaml = 'ui:\n  clipboard:\n    copy: auto\n  tuiMouse:\n    wheelLines: 5\n';
    const { ui } = parseConfig(yaml);
    expect(ui.clipboard.copy).toBe('auto');
    expect(ui.tuiMouse).toEqual({ wheelLines: 5, copyMaxBytes: 100_000 });
    expect(() => parseConfig('ui:\n  tuiMouse:\n    wheelLines: 0\n')).toThrow(
      /ui\.tuiMouse\.wheelLines/,
    );
    expect(() => parseConfig('ui:\n  tuiMouse:\n    speed: 1\n')).toThrow(/ui\.tuiMouse/);
  });

  it('has the default of ui.sidebar, takes its modes and refuses bad values (P11)', () => {
    expect(parseConfig('').ui.sidebar).toEqual({ finishedPlays: 'collapsed', finishedLimit: 20 });
    for (const mode of ['collapsed', 'hidden', 'expanded']) {
      expect(
        parseConfig(`ui:\n  sidebar:\n    finishedPlays: ${mode}\n`).ui.sidebar.finishedPlays,
      ).toBe(mode);
    }
    expect(parseConfig('ui:\n  sidebar:\n    finishedLimit: 100\n').ui.sidebar.finishedLimit).toBe(
      100,
    );
    expect(() => parseConfig('ui:\n  sidebar:\n    finishedPlays: always\n')).toThrow(
      /ui\.sidebar\.finishedPlays/,
    );
    expect(() => parseConfig('ui:\n  sidebar:\n    finishedLimit: 0\n')).toThrow(
      /ui\.sidebar\.finishedLimit/,
    );
    expect(() => parseConfig('ui:\n  sidebar:\n    other: 1\n')).toThrow();
  });

  it('has the default of ui.theme, takes its other mode and refuses bad values', () => {
    expect(parseConfig('').ui.theme).toBe('otheater');
    expect(parseConfig('ui:\n  theme: terminal\n').ui.theme).toBe('terminal');
    expect(() => parseConfig('ui:\n  theme: neon\n')).toThrow(/ui\.theme/);
    expect(parseConfig('ui:\n  theme: otheater-light\n').ui.theme).toBe('otheater-light');
    expect(parseConfig('ui:\n  theme: auto\n').ui.theme).toBe('auto');
  });

  it('has the defaults of ui.themePreview, ui.focusBorder, ui.paletteLayout and ui.keymap.labels (N403)', () => {
    const { ui } = parseConfig('');
    expect(ui.themePreview).toBe('live');
    expect(ui.focusBorder).toBe('thick');
    expect(ui.paletteLayout).toBe('sections');
    expect(ui.keymap.labels).toBe('caret');
    const set = parseConfig(
      'ui:\n  themePreview: off\n  focusBorder: round\n  paletteLayout: flat\n  keymap:\n    labels: plain\n',
    ).ui;
    expect(set.themePreview).toBe('off');
    expect(set.focusBorder).toBe('round');
    expect(set.paletteLayout).toBe('flat');
    expect(set.keymap.labels).toBe('plain');
    expect(() => parseConfig('ui:\n  focusBorder: double\n')).toThrow(/ui\.focusBorder/);
  });

  it('has the default of ui.login, takes its modes and refuses bad values', () => {
    expect(parseConfig('').ui.login).toEqual({ browser: 'auto' });
    for (const mode of ['auto', 'key', 'off']) {
      expect(parseConfig(`ui:\n  login:\n    browser: ${mode}\n`).ui.login.browser).toBe(mode);
    }
    expect(() => parseConfig('ui:\n  login:\n    browser: always\n')).toThrow(/ui\.login\.browser/);
    expect(() => parseConfig('ui:\n  login:\n    other: 1\n')).toThrow();
  });

  it('has the default of ui.settingsTab, takes its modes and refuses bad values (2026-11-26)', () => {
    expect(parseConfig('').ui.settingsTab).toEqual({
      limits: 'folded',
      roles: 'line',
      modelsAfterLogin: 'empty',
    });
    const both = parseConfig(
      'ui:\n  settingsTab:\n    limits: open\n    roles: list\n    modelsAfterLogin: always\n',
    );
    expect(both.ui.settingsTab).toEqual({
      limits: 'open',
      roles: 'list',
      modelsAfterLogin: 'always',
    });
    expect(() => parseConfig('ui:\n  settingsTab:\n    limits: hidden\n')).toThrow(
      /ui\.settingsTab\.limits/,
    );
    expect(() => parseConfig('ui:\n  settingsTab:\n    other: 1\n')).toThrow();
  });

  it('has the default of ui.workflowsTab, takes its modes and refuses bad values (P11 of Phase 11b, [proposta])', () => {
    expect(parseConfig('').ui.workflowsTab).toEqual({
      validate: 'typing',
      validateDelayMs: 250,
      activate: 'confirm',
      indent: 2,
      onLibraryChange: 'reload',
    });
    const other = parseConfig(
      'ui:\n  workflowsTab:\n    validate: save\n    validateDelayMs: 0\n    activate: direct\n    indent: 4\n    onLibraryChange: notify\n',
    );
    expect(other.ui.workflowsTab).toEqual({
      validate: 'save',
      validateDelayMs: 0,
      activate: 'direct',
      indent: 4,
      onLibraryChange: 'notify',
    });
    expect(() => parseConfig('ui:\n  workflowsTab:\n    onLibraryChange: poll\n')).toThrow(
      /ui\.workflowsTab\.onLibraryChange/,
    );
    expect(() => parseConfig('ui:\n  workflowsTab:\n    validate: never\n')).toThrow(
      /ui\.workflowsTab\.validate/,
    );
    expect(() => parseConfig('ui:\n  workflowsTab:\n    indent: 0\n')).toThrow();
    expect(() => parseConfig('ui:\n  workflowsTab:\n    other: 1\n')).toThrow();
  });

  it('has the default of ui.agenda, takes its values and refuses bad ones (P12 of Phase 9b, [proposta])', () => {
    expect(parseConfig('').ui.agenda).toEqual({ historyRows: 10, confirm: 'ask' });
    expect(
      parseConfig('ui:\n  agenda:\n    historyRows: 25\n    confirm: direct\n').ui.agenda,
    ).toEqual({ historyRows: 25, confirm: 'direct' });
    expect(() => parseConfig('ui:\n  agenda:\n    historyRows: 0\n')).toThrow(
      /ui\.agenda\.historyRows/,
    );
    expect(() => parseConfig('ui:\n  agenda:\n    confirm: never\n')).toThrow(
      /ui\.agenda\.confirm/,
    );
    expect(() => parseConfig('ui:\n  agenda:\n    other: 1\n')).toThrow();
  });

  it('has the default of ui.quota, takes its other mode and refuses bad values (N330, [proposta])', () => {
    expect(parseConfig('').ui.quota).toEqual({ show: 'remaining' });
    expect(parseConfig('ui:\n  quota:\n    show: used\n').ui.quota.show).toBe('used');
    expect(() => parseConfig('ui:\n  quota:\n    show: left\n')).toThrow(/ui\.quota\.show/);
    expect(() => parseConfig('ui:\n  quota:\n    other: 1\n')).toThrow();
  });

  it('has the default of ui.newProject, takes its other modes and refuses bad values (P22)', () => {
    expect(parseConfig('').ui.newProject).toEqual({
      repo: 'cwd',
      type: 'chat',
      picker: 'browser',
      hidden: 'hide',
      favorites: [],
    });
    expect(parseConfig('ui:\n  newProject:\n    repo: git_root\n').ui.newProject.repo).toBe(
      'git_root',
    );
    expect(parseConfig('ui:\n  newProject:\n    repo: empty\n').ui.newProject.repo).toBe('empty');
    expect(() => parseConfig('ui:\n  newProject:\n    repo: home\n')).toThrow(
      /ui\.newProject\.repo/,
    );
  });

  it('has the defaults of ui.setup, takes its other mode and refuses bad values (P17)', () => {
    expect(parseConfig('').ui.setup).toEqual({
      open: 'auto',
      readTimeoutMs: 5000,
      reviewNotes: 'grouped',
      modelPick: 'preset',
      effortStart: 'preset',
      executorsInput: 'list',
      executorsLayout: 'table',
    });
    const { ui } = parseConfig(
      'ui:\n  setup:\n    open: never\n    readTimeoutMs: 800\n    reviewNotes: all\n    modelPick: none\n    effortStart: high\n    executorsInput: prompt\n    executorsLayout: list\n',
    );
    expect(ui.setup).toEqual({
      open: 'never',
      readTimeoutMs: 800,
      reviewNotes: 'all',
      modelPick: 'none',
      effortStart: 'high',
      executorsInput: 'prompt',
      executorsLayout: 'list',
    });
    expect(() => parseConfig('ui:\n  setup:\n    modelPick: some\n')).toThrow(/ui\.setup/);
    expect(() => parseConfig('ui:\n  setup:\n    effortStart: low\n')).toThrow(/ui\.setup/);
    expect(() => parseConfig('ui:\n  setup:\n    executorsInput: some\n')).toThrow(/ui\.setup/);
    expect(() => parseConfig('ui:\n  setup:\n    executorsLayout: grid\n')).toThrow(/ui\.setup/);
    expect(() => parseConfig('ui:\n  setup:\n    reviewNotes: some\n')).toThrow(/ui\.setup/);
    expect(() => parseConfig('ui:\n  setup:\n    open: always\n')).toThrow(/ui\.setup\.open/);
    expect(() => parseConfig('ui:\n  setup:\n    wait: 1\n')).toThrow(/ui\.setup/);
  });

  it('has the defaults of ui.input and takes its other modes (N35)', () => {
    expect(parseConfig('').ui.input).toEqual({
      paste: { mode: 'marker', lines: 10, chars: 2000 },
      dropPaths: 'attach',
      history: { store: 'file', size: 500 },
      editor: 'auto',
      maxVisibleLines: 8,
      image: { tool: 'auto', timeoutMs: 3000, maxBytes: 20 * 1024 * 1024 },
    });
    const yaml = 'ui:\n  input:\n    history:\n      store: memory\n    image:\n      tool: off\n';
    const { input } = parseConfig(yaml).ui;
    expect(input.history).toEqual({ store: 'memory', size: 500 });
    expect(input.image.tool).toBe('off');
    expect(() => parseConfig('ui:\n  input:\n    editor: vim\n')).toThrow(/ui\.input\.editor/);
  });

  it('has the defaults of ui.chat and takes its other modes (P12)', () => {
    expect(parseConfig('').ui.chat).toEqual({
      queue: 'daemon',
      suggestions: 6,
      decisionFocus: 'auto',
      decisionClick: 'answer',
      esc: 'stop',
      directorFooter: 'on',
      history: 40,
      noScenario: 'open',
      working: 'spinner',
      markdown: 'director',
      tools: 'collapsed',
      turnFooter: 'full',
      options: 'list',
      colors: 'auto',
      links: 'click',
      diff: 'color',
      highlight: 'on',
      bang: 'auto',
      bangSession: 'close',
      bangInput: 'auto',
    });
    const yaml =
      'ui:\n  chat:\n    queue: hold\n    suggestions: 0\n    esc: off\n    decisionClick: select\n';
    expect(parseConfig(yaml).ui.chat).toEqual({
      queue: 'hold',
      suggestions: 0,
      decisionFocus: 'auto',
      decisionClick: 'select',
      esc: 'off',
      directorFooter: 'on',
      history: 40,
      noScenario: 'open',
      working: 'spinner',
      markdown: 'director',
      tools: 'collapsed',
      turnFooter: 'full',
      options: 'list',
      colors: 'auto',
      links: 'click',
      diff: 'color',
      highlight: 'on',
      bang: 'auto',
      bangSession: 'close',
      bangInput: 'auto',
    });
    expect(parseConfig('ui:\n  chat:\n    directorFooter: off\n').ui.chat.directorFooter).toBe(
      'off',
    );
    expect(() => parseConfig('ui:\n  chat:\n    directorFooter: maybe\n')).toThrow(
      /ui\.chat\.directorFooter/,
    );
    expect(() => parseConfig('ui:\n  chat:\n    decisionClick: double\n')).toThrow(
      /ui\.chat\.decisionClick/,
    );
    expect(parseConfig('ui:\n  chat:\n    history: 0\n').ui.chat.history).toBe(0);
    expect(() => parseConfig('ui:\n  chat:\n    history: 201\n')).toThrow(/ui\.chat\.history/);
    expect(() => parseConfig('ui:\n  chat:\n    queue: later\n')).toThrow(/ui\.chat\.queue/);
  });

  it('has the defaults of ui.overview and ui.usage and takes their other modes (P13)', () => {
    const { ui } = parseConfig('');
    expect(ui.overview).toEqual({
      confirm: 'always',
      recentEvents: 8,
      hiddenEvents: ['session.update'],
    });
    expect(ui.usage).toEqual({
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
    const yaml =
      'ui:\n  overview:\n    confirm: off\n  usage:\n    groupBy: executor\n    refreshSeconds: 0\n';
    expect(parseConfig(yaml).ui.overview.confirm).toBe('off');
    expect(parseConfig(yaml).ui.usage.groupBy).toBe('executor');
    expect(parseConfig(yaml).ui.usage.refreshSeconds).toBe(0);
    expect(() => parseConfig('ui:\n  usage:\n    groupBy: day\n')).toThrow(/ui\.usage\.groupBy/);
    // P10: the sections of the tab, the days of the trend and the rows of the tree of spans
    const panels = parseConfig(
      'ui:\n  usage:\n    sections: [telemetry, totals]\n    trendDays: 30\n    spanRows: 100\n',
    ).ui.usage;
    expect(panels.sections).toEqual(['telemetry', 'totals']);
    expect(panels.trendDays).toBe(30);
    expect(panels.spanRows).toBe(100);
    expect(() => parseConfig('ui:\n  usage:\n    sections: [costs]\n')).toThrow(
      /ui\.usage\.sections/,
    );
    expect(() => parseConfig('ui:\n  usage:\n    trendDays: 0\n')).toThrow(/ui\.usage\.trendDays/);
  });

  it('takes the other modes of the ui.* keys of the terminal and refuses bad values', () => {
    const yaml = [
      'ui:',
      '  keymap:',
      '    preset: classic',
      '    overrides:',
      '      layout.toggleSidebar: Alt+Z',
      '      tabs.add: [Alt+T, F10]',
      '      layout.togglePanel: []',
      '  clipboard:',
      '    copy: system',
      '  mouse: wheel',
      '  render:',
      '    keyRender: throttle',
      '    maxFps: 60',
      '    inkPatches: []',
      '  runtime:',
      '    maxOldSpaceMB: 512',
      '',
    ].join('\n');
    const { ui } = parseConfig(yaml);
    expect(ui.keymap.preset).toBe('classic');
    expect(ui.keymap.overrides).toEqual({
      'layout.toggleSidebar': 'Alt+Z',
      'tabs.add': ['Alt+T', 'F10'],
      'layout.togglePanel': [],
    });
    expect(ui.clipboard.copy).toBe('system');
    expect(ui.mouse).toBe('wheel');
    expect(ui.render).toMatchObject({ keyRender: 'throttle', maxFps: 60, inkPatches: [] });
    expect(ui.runtime.maxOldSpaceMB).toBe(512);
    expect(() => parseConfig('ui:\n  clipboard:\n    copy: paste\n')).toThrow(
      /ui\.clipboard\.copy/,
    );
    expect(() => parseConfig('ui:\n  mouse: some\n')).toThrow(/ui\.mouse/);
    expect(() => parseConfig('ui:\n  render:\n    maxFps: 0\n')).toThrow(/ui\.render\.maxFps/);
    expect(() => parseConfig('ui:\n  render:\n    speed: 1\n')).toThrow(/ui\.render/);
    expect(() => parseConfig('ui:\n  runtime:\n    maxSemiSpaceMB: 0\n')).toThrow(
      /ui\.runtime\.maxSemiSpaceMB/,
    );
    expect(() => parseConfig('ui:\n  keymap:\n    preset: vim\n')).toThrow(/ui\.keymap\.preset/);
    expect(() => parseConfig('ui:\n  keyboard:\n    protocol: legacy\n')).toThrow(
      /ui\.keyboard\.protocol/,
    );
  });

  it('refuses at start-up a ui.keymap with a repeated shortcut, an unknown action or a key a terminal cannot send', () => {
    // the shortcuts of these lines are the ones of the `agents` preset (the default is `classic`, N409)
    const overrides = (lines: string) =>
      `ui:\n  keymap:\n    preset: agents\n    overrides:\n${lines}`;
    // the same shortcut as another action (Alt+S is the side bar)
    expect(() => parseConfig(overrides('      tabs.add: Alt+S\n'))).toThrow(
      /ui\.keymap\.overrides\.tabs\.add.*Alt\+S/s,
    );
    // twice in one action
    expect(() => parseConfig(overrides('      tabs.add: [Alt+Q, alt+q]\n'))).toThrow(/Alt\+Q/);
    expect(() => parseConfig(overrides('      nope.nothing: Alt+Q\n'))).toThrow(/nope\.nothing/);
    expect(() => parseConfig(overrides('      tabs.add: Cmd+T\n'))).toThrow(/Cmd/);
    expect(() => parseConfig(overrides('      tabs.add: Alt+Foo\n'))).toThrow(/key combination/);
    // a shortcut on the list of collisions only warns: the config loads
    expect(parseConfig(overrides('      tabs.add: Ctrl+T\n')).ui.keymap.overrides['tabs.add']).toBe(
      'Ctrl+T',
    );
    // moving two shortcuts around is fine
    expect(() =>
      parseConfig(
        overrides('      layout.toggleSidebar: Alt+J\n      layout.togglePanel: Alt+S\n'),
      ),
    ).not.toThrow();
  });

  it('takes ui.layout.store as daemon or local, ui.layout.write_delay as a duration (P12) and ui.layout.sync as live or on_open (N174)', () => {
    expect(parseConfig('').ui.layout).toEqual({ store: 'daemon', write_delay: 300, sync: 'live' });
    expect(parseConfig('ui:\n  layout:\n    sync: on_open\n').ui.layout.sync).toBe('on_open');
    expect(() => parseConfig('ui:\n  layout:\n    sync: sometimes\n')).toThrow(/ui\.layout\.sync/);
    expect(
      parseConfig('ui:\n  layout:\n    store: local\n    write_delay: 1s\n').ui.layout,
    ).toEqual({
      store: 'local',
      write_delay: 1000,
      sync: 'live',
    });
    expect(() => parseConfig('ui:\n  layout:\n    store: cloud\n')).toThrow(/ui\.layout\.store/);
    expect(() => parseConfig('ui:\n  layout:\n    write_delay: soon\n')).toThrow(
      /ui\.layout\.write_delay/,
    );
  });

  it('takes backup.pages_per_step as "all" or an integer >= 1', () => {
    expect(parseConfig('backup:\n  pages_per_step: all\n').backup.pages_per_step).toBe('all');
    expect(parseConfig('backup:\n  pages_per_step: 500\n').backup.pages_per_step).toBe(500);
    expect(parseConfig('backup:\n  pages_per_step: 1\n').backup.pages_per_step).toBe(1);
    for (const bad of ['0', '-5', '1.5', 'few', '"500"', 'null']) {
      expect(() => parseConfig(`backup:\n  pages_per_step: ${bad}\n`), bad).toThrow(
        /backup\.pages_per_step/,
      );
    }
  });

  it('keeps "03:00" a string (YAML 1.2) and converts durations to milliseconds', () => {
    const config = parseConfig(
      'backup:\n  after: "03:00"\n  idle: 2h\n  retention: copies\n  copies: 3\n',
    );
    expect(config.backup.after).toBe('03:00');
    expect(config.backup.idle).toBe(7_200_000);
    expect(config.backup.copies).toBe(3);
    // Unquoted too: this must not turn into the sexagesimal number 180.
    expect(parseConfig('backup:\n  after: 03:00\n').backup.after).toBe('03:00');
  });

  it('names the key path of a bad value', () => {
    expect(() => parseConfig('backup:\n  keep_days: 0\n')).toThrow(/backup\.keep_days/);
    expect(() => parseConfig('backup:\n  idle: soon\n')).toThrow(/backup\.idle/);
    expect(() => parseConfig('backup:\n  after: "25:00"\n')).toThrow(/backup\.after/);
    expect(() => parseConfig('ui:\n  locale: fr\n')).toThrow(/ui\.locale/);
  });

  it('rejects an unknown key at every level, naming it', () => {
    expect(() => parseConfig('backups: {}\n')).toThrow(/backups/);
    expect(() => parseConfig('backup:\n  retenton: days\n')).toThrow(/retenton/);
    expect(() => parseConfig('log:\n  lvl: info\n')).toThrow(/lvl/);
  });

  it('rejects text that is not YAML, with the file name', () => {
    const run = (): unknown => parseConfig('backup: [unclosed\n', 'my.yaml');
    expect(run).toThrow(InvalidInput);
    expect(run).toThrow(/my\.yaml: not valid YAML/);
  });

  it('rejects a top-level value that is not a mapping', () => {
    expect(() => parseConfig('- a\n- b\n')).toThrow(InvalidInput);
  });
});

describe('parseConfig, limits (architecture 5.4)', () => {
  // The table of 5.4, written out so a change of a preset shows up here.
  const TABLE = {
    moderate: [2, 2, 3, 3, 2, 2, 1, 2, 30, 120],
    economical: [1, 1, 2, 2, 1, 1, 0, 1, 20, 60],
    persistent: [3, 3, 4, 4, 3, 3, 2, 3, 45, 180],
  } as const;

  // N184 [proposta]: below the demand_timeout of each preset.
  const TURN_MINUTES = { moderate: 15, economical: 10, persistent: 25 } as const;

  it.each(Object.entries(TABLE))('the %s preset fills every key', (name, row) => {
    const limits = parseConfig(`limits:\n  preset: ${name}\n`).limits;
    expect(limits).toEqual({
      preset: name,
      plan_reviews: row[0],
      critic_rejections: row[1],
      attempts_per_demand: row[2],
      script_validations: row[3],
      script_vetoes: row[4],
      script_returns: row[5],
      structural_restarts: row[6],
      submit_retries: row[7],
      demand_timeout: row[8] * 60_000,
      demand_timeout_max: row[9] * 60_000,
      turn_timeout: TURN_MINUTES[name as keyof typeof TURN_MINUTES] * 60_000,
      on_turn_timeout: 'cancel',
    });
  });

  it('defaults to the moderate preset', () => {
    expect(parseConfig('').limits.preset).toBe('moderate');
  });

  it('lets one key override only its own value, on top of any preset', () => {
    const limits = parseConfig(
      'limits:\n  preset: economical\n  plan_reviews: 5\n  submit_retries: 0\n  demand_timeout: 10m\n',
    ).limits;
    expect(limits).toEqual({
      ...LIMIT_PRESETS.economical,
      preset: 'economical',
      turn_timeout: 600_000,
      on_turn_timeout: 'cancel',
      plan_reviews: 5,
      submit_retries: 0,
      demand_timeout: 600_000,
    });
  });

  it('keeps submit_retries at 2 by default (N79) and checks the timeout against the ceiling', () => {
    expect(parseConfig('').limits.submit_retries).toBe(2);
    expect(() => parseConfig('limits:\n  preset: economical\n  demand_timeout: 90m\n')).toThrow(
      /demand_timeout must not exceed/,
    );
    expect(
      parseConfig('limits:\n  preset: economical\n  demand_timeout_max: 4h\n').limits
        .demand_timeout_max,
    ).toBe(14_400_000);
  });

  it('limits.turn_timeout (N184): preset value, own value, off, and never above demand_timeout', () => {
    expect(parseConfig('').limits).toMatchObject({
      turn_timeout: 900_000,
      on_turn_timeout: 'cancel',
    });
    expect(
      parseConfig('limits:\n  turn_timeout: 5m\n  on_turn_timeout: notice\n').limits,
    ).toMatchObject({ turn_timeout: 300_000, on_turn_timeout: 'notice' });
    expect(parseConfig('limits:\n  on_turn_timeout: off\n').limits.on_turn_timeout).toBe('off');
    // Written by the user: checked against demand_timeout (the preset's, or the user's own).
    expect(() => parseConfig('limits:\n  turn_timeout: 31m\n')).toThrow(
      /turn_timeout must not exceed demand_timeout/,
    );
    expect(() => parseConfig('limits:\n  turn_timeout: 20m\n  demand_timeout: 10m\n')).toThrow(
      /turn_timeout must not exceed demand_timeout/,
    );
    expect(parseConfig('limits:\n  turn_timeout: 30m\n').limits.turn_timeout).toBe(1_800_000);
    // The preset value alone never goes above a shorter demand_timeout of the user.
    expect(parseConfig('limits:\n  demand_timeout: 5m\n').limits.turn_timeout).toBe(300_000);
    expect(() => parseConfig('limits:\n  on_turn_timeout: stop\n')).toThrow(/on_turn_timeout/);
  });

  it('rejects an unknown preset, an unknown key, a negative count and zero attempts', () => {
    expect(() => parseConfig('limits:\n  preset: lazy\n')).toThrow(/limits\.preset/);
    expect(() => parseConfig('limits:\n  retries: 3\n')).toThrow(InvalidInput);
    expect(() => parseConfig('limits:\n  plan_reviews: -1\n')).toThrow(/plan_reviews/);
    expect(() => parseConfig('limits:\n  attempts_per_demand: 0\n')).toThrow(/attempts_per_demand/);
  });
});

describe('parseConfig, execution keys', () => {
  it('has the pool, limits and resume defaults of the architecture (5.2, 5.4, 5.16)', () => {
    const config = parseConfig('');
    expect(config.pool).toEqual({
      sessions_per_process: 4,
      max_sessions: 'unlimited',
      idle: 120_000,
      shared_cancel: 'escalate',
      admission: {
        mode: 'ram',
        min_free_mb: 1024,
        recheck: 5000,
        unknown_ram: 'admit',
        fallback_max_sessions: 4,
        director: 'admit',
      },
      'claude-code': { session_mb: 320 },
      codex: { sessions_per_process: 6, session_mb: 150 },
      opencode: { sessions_per_process: 4, session_mb: 520, process_model: 'per_profile' },
    });
    expect(config.limits).toEqual({
      preset: 'moderate',
      ...LIMIT_PRESETS.moderate,
      demand_timeout: 1_800_000,
      demand_timeout_max: 7_200_000,
      turn_timeout: 900_000,
      on_turn_timeout: 'cancel',
    });
    expect(config.resume).toMatchObject({
      preset: 'balanced',
      max_resumes: 5,
      max_free_resumes: 3,
      quota_wait_max: 1_800_000,
      checkpoint_every: 600_000,
      stuck: { no_event_for: 600_000, same_error_times: 3 },
      transient_backoff: [30_000, 120_000, 600_000],
    });
  });

  it('fills the resume values from the preset, and an individual key overrides only itself', () => {
    expect(parseConfig('resume:\n  preset: agile\n').resume).toMatchObject({
      max_resumes: 3,
      checkpoint_every: 300_000,
      stuck: { no_event_for: 300_000, same_error_times: 2 },
      transient_backoff: [30_000, 120_000, 600_000],
    });
    const patient = parseConfig(
      'resume:\n  preset: patient\n  max_resumes: 1\n  stuck:\n    same_error_times: 2\n  transient_backoff: [1s, 2s]\n',
    ).resume;
    expect(patient).toMatchObject({
      max_resumes: 1,
      quota_wait_max: 7_200_000,
      checkpoint_every: 900_000,
      stuck: { no_event_for: 1_200_000, same_error_times: 2 },
      transient_backoff: [1000, 2000],
    });
  });

  it('takes resume.max_free_resumes as 3 in every preset, and zero turns the free resumes off', () => {
    for (const preset of ['balanced', 'patient', 'agile']) {
      expect(parseConfig(`resume:\n  preset: ${preset}\n`).resume.max_free_resumes).toBe(3);
    }
    expect(parseConfig('resume:\n  max_free_resumes: 0\n').resume.max_free_resumes).toBe(0);
    expect(() => parseConfig('resume:\n  max_free_resumes: -1\n')).toThrow(/max_free_resumes/);
  });

  it('takes resume.transient_exhausted and resume.client_crash_counts with the behaviour of before as default', () => {
    for (const preset of ['balanced', 'patient', 'agile']) {
      const { resume } = parseConfig(`resume:\n  preset: ${preset}\n`);
      expect(resume.transient_exhausted).toBe('last');
      expect(resume.client_crash_counts).toBe('repeat');
    }
    const set = parseConfig(
      'resume:\n  transient_exhausted: handoff\n  client_crash_counts: always\n',
    ).resume;
    expect(set).toMatchObject({ transient_exhausted: 'handoff', client_crash_counts: 'always' });
    expect(parseConfig('resume:\n  client_crash_counts: never\n').resume.client_crash_counts).toBe(
      'never',
    );
    expect(() => parseConfig('resume:\n  transient_exhausted: forever\n')).toThrow(
      /transient_exhausted/,
    );
    expect(() => parseConfig('resume:\n  client_crash_counts: sometimes\n')).toThrow(
      /client_crash_counts/,
    );
  });

  it('takes the keys of the wait for the reset with the documented defaults (P19)', () => {
    for (const preset of ['balanced', 'patient', 'agile']) {
      const { resume } = parseConfig(`resume:\n  preset: ${preset}\n`);
      expect(resume).toMatchObject({
        quota_wait_grace: 60_000,
        quota_wait_deadline: 'pause',
        quota_wait_counts: 'resume',
        quota_wait_missed: 'handoff',
      });
    }
    expect(
      parseConfig(
        'resume:\n  quota_wait_grace: 5m\n  quota_wait_deadline: count\n  quota_wait_counts: free\n  quota_wait_missed: park\n',
      ).resume,
    ).toMatchObject({
      quota_wait_grace: 300_000,
      quota_wait_deadline: 'count',
      quota_wait_counts: 'free',
      quota_wait_missed: 'park',
    });
    for (const key of ['quota_wait_deadline', 'quota_wait_counts', 'quota_wait_missed']) {
      expect(() => parseConfig(`resume:\n  ${key}: sometimes\n`)).toThrow(new RegExp(key));
    }
  });

  it('takes resume.on_profile_removed with the baton as default (P21b, N152)', () => {
    for (const preset of ['balanced', 'patient', 'agile']) {
      expect(parseConfig(`resume:\n  preset: ${preset}\n`).resume.on_profile_removed).toBe(
        'handoff',
      );
    }
    expect(parseConfig('resume:\n  on_profile_removed: park\n').resume.on_profile_removed).toBe(
      'park',
    );
    expect(() => parseConfig('resume:\n  on_profile_removed: sometimes\n')).toThrow(
      /on_profile_removed/,
    );
  });

  it('takes resume.on_restart with the native resume as default', () => {
    for (const preset of ['balanced', 'patient', 'agile']) {
      expect(parseConfig(`resume:\n  preset: ${preset}\n`).resume.on_restart).toBe('native');
    }
    expect(parseConfig('resume:\n  on_restart: handoff\n').resume.on_restart).toBe('handoff');
    expect(() => parseConfig('resume:\n  on_restart: later\n')).toThrow(/on_restart/);
  });

  it('takes resume.when_unstarted with the task sent again as default', () => {
    for (const preset of ['balanced', 'patient', 'agile']) {
      expect(parseConfig(`resume:\n  preset: ${preset}\n`).resume.when_unstarted).toBe('prompt');
    }
    expect(parseConfig('resume:\n  when_unstarted: continue\n').resume.when_unstarted).toBe(
      'continue',
    );
    expect(() => parseConfig('resume:\n  when_unstarted: later\n')).toThrow(/when_unstarted/);
  });

  it('takes resume.package with the deterministic summary as default (N126, P18)', () => {
    for (const preset of ['balanced', 'patient', 'agile']) {
      expect(parseConfig(`resume:\n  preset: ${preset}\n`).resume.package).toEqual({
        summarize: 'deterministic',
        max_chars: 48_000,
        diff: 'stat',
        diff_max_chars: 12_000,
        short_output_roles: ['reviewer', 'scriptwriter', 'critic'],
        short_output: 'redo',
      });
    }
    const set = parseConfig(
      'resume:\n  package:\n    summarize: director_model\n    diff: full\n    short_output: continue\n    short_output_roles: [author]\n    max_chars: 9000\n',
    ).resume.package;
    expect(set).toMatchObject({
      summarize: 'director_model',
      diff: 'full',
      short_output: 'continue',
      short_output_roles: ['author'],
      max_chars: 9000,
      diff_max_chars: 12_000,
    });
    expect(parseConfig('resume:\n  package:\n    diff: none\n').resume.package.diff).toBe('none');
    expect(() => parseConfig('resume:\n  package:\n    summarize: gpt\n')).toThrow(/summarize/);
    expect(() => parseConfig('resume:\n  package:\n    diff: patch\n')).toThrow(/diff/);
    expect(() => parseConfig('resume:\n  package:\n    short_output: skip\n')).toThrow(
      /short_output/,
    );
    expect(() => parseConfig('resume:\n  package:\n    short_output_roles: [wizard]\n')).toThrow(
      /short_output_roles/,
    );
    expect(() => parseConfig('resume:\n  package:\n    max_chars: 10\n')).toThrow(/max_chars/);
  });

  it('faults: off by default, takes env and plan, and refuses the rest (Phase 11, P1)', () => {
    expect(parseConfig('').faults).toEqual({ inject: 'off', plan_file: 'fault-plan.json' });
    for (const inject of FAULT_INJECT_MODES) {
      expect(parseConfig(`faults:\n  inject: ${inject}\n`).faults.inject).toBe(inject);
    }
    expect(parseConfig('faults:\n  plan_file: plans/one.json\n').faults.plan_file).toBe(
      'plans/one.json',
    );
    expect(() => parseConfig('faults:\n  inject: always\n')).toThrow(/inject/);
    expect(() => parseConfig('faults:\n  plan_file: ""\n')).toThrow(/plan_file/);
    expect(() => parseConfig('faults:\n  crash_at: x\n')).toThrow(/crash_at/);
  });

  it('disk: pause by default (N279), takes every mode and size, and refuses the rest (Phase 11, P5)', () => {
    expect(parseConfig('').disk).toEqual({
      on_full: 'pause',
      min_free: 256 * 1024 ** 2,
      notify: 'once',
      check_every: 30_000,
    });
    for (const onFull of DISK_ON_FULL_MODES) {
      expect(parseConfig(`disk:\n  on_full: ${onFull}\n`).disk.on_full).toBe(onFull);
    }
    for (const notify of DISK_NOTIFY_MODES) {
      expect(parseConfig(`disk:\n  notify: ${notify}\n`).disk.notify).toBe(notify);
    }
    expect(parseConfig('disk:\n  min_free: 1GB\n').disk.min_free).toBe(1024 ** 3);
    expect(parseConfig('disk:\n  min_free: off\n').disk.min_free).toBeNull();
    expect(parseConfig('disk:\n  check_every: 5s\n').disk.check_every).toBe(5000);
    expect(() => parseConfig('disk:\n  on_full: ignore\n')).toThrow(/on_full/);
    expect(() => parseConfig('disk:\n  notify: always\n')).toThrow(/notify/);
    expect(() => parseConfig('disk:\n  min_free: lots\n')).toThrow(/min_free/);
    expect(() => parseConfig('disk:\n  check_every: 0s\n')).toThrow(/check_every/);
    expect(() => parseConfig('disk:\n  limit: 1\n')).toThrow(/limit/);
  });

  it('defaults delivery to a PR without direct merge (N5) and takes the four modes', () => {
    expect(parseConfig('').delivery).toEqual({
      mode: 'pr',
      allow_direct_merge: false,
      base_drift: 'update',
      changelog: 'always',
      ask: { timeout: 600_000, on_leave: 'pr' },
      applied_change: { approval: 'always', undo: 'offer', receipt_retention: 7_776_000_000 },
    });
    for (const mode of ['pr', 'direct_merge', 'ask', 'applied_change']) {
      expect(parseConfig(`delivery:\n  mode: ${mode}\n`).delivery.mode).toBe(mode);
    }
    expect(parseConfig('delivery:\n  allow_direct_merge: true\n').delivery).toEqual({
      mode: 'pr',
      allow_direct_merge: true,
      base_drift: 'update',
      changelog: 'always',
      ask: { timeout: 600_000, on_leave: 'pr' },
      applied_change: { approval: 'always', undo: 'offer', receipt_retention: 7_776_000_000 },
    });
    expect(() => parseConfig('delivery:\n  mode: merge\n')).toThrow(/mode/);
    expect(() => parseConfig('delivery:\n  allow_direct_merge: yes please\n')).toThrow(
      /allow_direct_merge/,
    );
    expect(() => parseConfig('delivery:\n  extra: 1\n')).toThrow(/extra/);
  });

  it('defaults delivery.ask to ten minutes and the PR when the Producer leaves (N89)', () => {
    expect(parseConfig('').delivery.ask).toEqual({ timeout: 600_000, on_leave: 'pr' });
    expect(parseConfig('delivery:\n  ask:\n    timeout: 90s\n').delivery.ask.timeout).toBe(90_000);
    expect(parseConfig('delivery:\n  ask:\n    timeout: 0\n').delivery.ask.timeout).toBe(0);
    for (const mode of ['pr', 'wait']) {
      expect(parseConfig(`delivery:\n  ask:\n    on_leave: ${mode}\n`).delivery.ask.on_leave).toBe(
        mode,
      );
    }
    expect(() => parseConfig('delivery:\n  ask:\n    on_leave: merge\n')).toThrow(/on_leave/);
    expect(() => parseConfig('delivery:\n  ask:\n    timeout: soon\n')).toThrow(/timeout/);
    expect(() => parseConfig('delivery:\n  ask:\n    extra: 1\n')).toThrow(/extra/);
  });

  it('defaults delivery.applied_change to always-ask, undo on offer and 90 days (N342, P9)', () => {
    expect(parseConfig('').delivery.applied_change).toEqual({
      approval: 'always',
      undo: 'offer',
      receipt_retention: 90 * 24 * 3_600_000,
    });
    for (const mode of ['always', 'first_per_target']) {
      expect(
        parseConfig(`delivery:\n  applied_change:\n    approval: ${mode}\n`).delivery.applied_change
          .approval,
      ).toBe(mode);
    }
    for (const mode of ['offer', 'off']) {
      expect(
        parseConfig(`delivery:\n  applied_change:\n    undo: ${mode}\n`).delivery.applied_change
          .undo,
      ).toBe(mode);
    }
    expect(
      parseConfig('delivery:\n  applied_change:\n    receipt_retention: 30d\n').delivery
        .applied_change.receipt_retention,
    ).toBe(30 * 24 * 3_600_000);
    expect(() => parseConfig('delivery:\n  applied_change:\n    approval: never\n')).toThrow(
      /approval/,
    );
    expect(() => parseConfig('delivery:\n  applied_change:\n    undo: maybe\n')).toThrow(/undo/);
    expect(() =>
      parseConfig('delivery:\n  applied_change:\n    receipt_retention: forever\n'),
    ).toThrow(/receipt_retention/);
    expect(() => parseConfig('delivery:\n  applied_change:\n    extra: 1\n')).toThrow(/extra/);
  });

  it('defaults delivery.base_drift to update (N83) and takes the four modes', () => {
    expect(parseConfig('').delivery.base_drift).toBe('update');
    for (const mode of ['update', 'deliver_and_warn', 'ask']) {
      expect(parseConfig(`delivery:\n  base_drift: ${mode}\n`).delivery.base_drift).toBe(mode);
    }
    expect(() => parseConfig('delivery:\n  base_drift: rebase\n')).toThrow(/base_drift/);
  });

  it('defaults delivery.changelog to always (N100) and takes the four modes', () => {
    expect(parseConfig('').delivery.changelog).toBe('always');
    for (const mode of ['auto', 'always', 'never']) {
      expect(parseConfig(`delivery:\n  changelog: ${mode}\n`).delivery.changelog).toBe(mode);
    }
    expect(() => parseConfig('delivery:\n  changelog: sometimes\n')).toThrow(/changelog/);
  });

  it('defaults project.conventions to ask and takes the four modes (P7)', () => {
    expect(parseConfig('').project).toEqual({ conventions: 'ask' });
    for (const mode of ['ask', 'detect', 'off']) {
      expect(parseConfig(`project:\n  conventions: ${mode}\n`).project.conventions).toBe(mode);
    }
    expect(() => parseConfig('project:\n  conventions: guess\n')).toThrow(/conventions/);
    expect(() => parseConfig('project:\n  extra: 1\n')).toThrow(/extra/);
  });

  it('defaults integration.rebase_conflict to redo (N82) and takes the four modes', () => {
    expect(parseConfig('').integration).toEqual({ rebase_conflict: 'redo' });
    for (const mode of ['redo', 'script_failure', 'resolve_attempt']) {
      expect(
        parseConfig(`integration:\n  rebase_conflict: ${mode}\n`).integration.rebase_conflict,
      ).toBe(mode);
    }
    expect(() => parseConfig('integration:\n  rebase_conflict: ignore\n')).toThrow(
      /rebase_conflict/,
    );
    expect(() => parseConfig('integration:\n  extra: 1\n')).toThrow(/extra/);
  });

  it('defaults projects.init to ask with the initial-commit message and takes the modes and empty_modes (N332)', () => {
    expect(parseConfig('').projects).toEqual({
      init: {
        mode: 'ask',
        empty_mode: 'ask',
        message: 'chore: initial commit',
        profile: 'software',
      },
    });
    for (const mode of ['ask', 'commit_all', 'empty_commit', 'refuse']) {
      expect(parseConfig(`projects:\n  init:\n    mode: ${mode}\n`).projects.init.mode).toBe(mode);
    }
    expect(
      parseConfig('projects:\n  init:\n    message: "feat: start"\n').projects.init.message,
    ).toBe('feat: start');
    expect(() => parseConfig('projects:\n  init:\n    mode: always\n')).toThrow(/mode/);
    for (const mode of ['ask', 'software', 'empty_repo', 'refuse']) {
      expect(parseConfig(`projects:\n  init:\n    empty_mode: ${mode}\n`).projects.init).toEqual({
        mode: 'ask',
        empty_mode: mode,
        message: 'chore: initial commit',
        profile: 'software',
      });
    }
    expect(() => parseConfig('projects:\n  init:\n    empty_mode: commit_all\n')).toThrow(
      /empty_mode/,
    );
    expect(() => parseConfig('projects:\n  init:\n    message: ""\n')).toThrow(/message/);
    expect(() => parseConfig('projects:\n  extra: 1\n')).toThrow(/extra/);
  });

  it('defaults rescript.reuse to keep_unchanged (N84) and takes the four modes', () => {
    expect(parseConfig('').rescript).toEqual({ reuse: 'keep_unchanged' });
    for (const mode of ['keep_unchanged', 'redo_all', 'from_previous']) {
      expect(parseConfig(`rescript:\n  reuse: ${mode}\n`).rescript.reuse).toBe(mode);
    }
    expect(() => parseConfig('rescript:\n  reuse: always\n')).toThrow(/reuse/);
    expect(() => parseConfig('rescript:\n  extra: 1\n')).toThrow(/extra/);
  });

  it('defaults pause.mode to drain (N176) and takes the two modes', () => {
    expect(parseConfig('').pause).toEqual({ mode: 'drain' });
    expect(parseConfig('pause:\n  mode: interrupt\n').pause.mode).toBe('interrupt');
    expect(() => parseConfig('pause:\n  mode: kill\n')).toThrow(/mode/);
    expect(() => parseConfig('pause:\n  extra: 1\n')).toThrow(/extra/);
  });

  it('defaults security.catalog_probe to allow and takes refuse', () => {
    expect(parseConfig('').security.catalog_probe).toBe('allow');
    expect(parseConfig('security:\n  catalog_probe: refuse\n').security.catalog_probe).toBe(
      'refuse',
    );
    expect(() => parseConfig('security:\n  catalog_probe: maybe\n')).toThrow(/catalog_probe/);
  });

  it('defaults security.catalog_probe_log to once and takes every and off', () => {
    expect(parseConfig('').security.catalog_probe_log).toBe('once');
    for (const mode of ['once', 'every', 'off']) {
      expect(
        parseConfig(`security:\n  catalog_probe_log: ${mode}\n`).security.catalog_probe_log,
      ).toBe(mode);
    }
    expect(() => parseConfig('security:\n  catalog_probe_log: sometimes\n')).toThrow(
      /catalog_probe_log/,
    );
  });

  it('defaults notices.client_login_expiring to event and takes off (Phase 10b, P2d)', () => {
    expect(parseConfig('').notices.client_login_expiring).toBe('event');
    expect(
      parseConfig('notices:\n  client_login_expiring: off\n').notices.client_login_expiring,
    ).toBe('off');
    expect(() => parseConfig('notices:\n  client_login_expiring: sometimes\n')).toThrow(
      /client_login_expiring/,
    );
    expect(() => parseConfig('notices:\n  other: event\n')).toThrow(/other/);
  });

  it('rejects a timeout above the ceiling, a bad preset and a bad process model', () => {
    expect(() => parseConfig('limits:\n  demand_timeout: 3h\n')).toThrow(/demand_timeout/);
    expect(() => parseConfig('resume:\n  preset: lazy\n')).toThrow(/resume\.preset/);
    expect(() => parseConfig('pool:\n  opencode:\n    process_model: shared\n')).toThrow(
      /process_model/,
    );
    expect(() => parseConfig('pool:\n  sessions_per_process: 0\n')).toThrow(/sessions_per_process/);
  });

  describe('pool.<client>.sessions_per_process', () => {
    it('has the per-client defaults of N74 without any config', () => {
      const pool = parseConfig('').pool;
      expect(sessionsPerProcessOf(pool, 'claude-code')).toBe(4);
      expect(sessionsPerProcessOf(pool, 'codex')).toBe(6);
      expect(sessionsPerProcessOf(pool, 'opencode')).toBe(4);
      expect(pool['claude-code'].sessions_per_process).toBeUndefined();
      expect(pool.codex.sessions_per_process).toBe(6);
      expect(pool.opencode.sessions_per_process).toBe(4);
    });

    it('changes only Claude Code when the global key changes', () => {
      const pool = parseConfig('pool:\n  sessions_per_process: 7\n').pool;
      expect(sessionsPerProcessOf(pool, 'claude-code')).toBe(7);
      expect(sessionsPerProcessOf(pool, 'codex')).toBe(6);
      expect(sessionsPerProcessOf(pool, 'opencode')).toBe(4);
    });

    it('lets each client override its own value, and Claude Code override the global', () => {
      const pool = parseConfig(
        'pool:\n  sessions_per_process: 6\n  codex:\n    sessions_per_process: 2\n  opencode:\n    sessions_per_process: 9\n  claude-code:\n    sessions_per_process: 3\n',
      ).pool;
      expect(sessionsPerProcessOf(pool, 'claude-code')).toBe(3);
      expect(sessionsPerProcessOf(pool, 'codex')).toBe(2);
      expect(sessionsPerProcessOf(pool, 'opencode')).toBe(9);
      // Overriding one client leaves the others on their defaults.
      const only = parseConfig('pool:\n  codex:\n    sessions_per_process: 1\n').pool;
      expect(sessionsPerProcessOf(only, 'codex')).toBe(1);
      expect(sessionsPerProcessOf(only, 'opencode')).toBe(4);
      expect(sessionsPerProcessOf(only, 'claude-code')).toBe(4);
    });

    it('reaches the pool settings as the effective K of each client', () => {
      const defaults = executionSettingsOf(parseConfig('')).pool;
      expect(sessionsPerProcessFor(defaults, 'claude-code')).toBe(4);
      expect(sessionsPerProcessFor(defaults, 'codex')).toBe(6);
      expect(sessionsPerProcessFor(defaults, 'opencode')).toBe(4);
      expect(defaults.sessionsPerProcessByClient).toEqual({
        'claude-code': 4,
        codex: 6,
        opencode: 4,
      });
      const { pool } = executionSettingsOf(
        parseConfig('pool:\n  sessions_per_process: 5\n  codex:\n    sessions_per_process: 2\n'),
      );
      expect(sessionsPerProcessFor(pool, 'codex')).toBe(2);
      expect(sessionsPerProcessFor(pool, 'claude-code')).toBe(5);
      expect(sessionsPerProcessFor(pool, 'opencode')).toBe(4);
      // A client the settings do not name uses the global value.
      expect(sessionsPerProcessFor(pool, 'fake')).toBe(5);
    });

    it('rejects a value below 1, a non-integer and an unknown client', () => {
      for (const client of CLIENT_IDS) {
        expect(() => parseConfig(`pool:\n  ${client}:\n    sessions_per_process: 0\n`)).toThrow(
          /sessions_per_process/,
        );
        expect(() => parseConfig(`pool:\n  ${client}:\n    sessions_per_process: 1.5\n`)).toThrow(
          /sessions_per_process/,
        );
      }
      expect(() => parseConfig('pool:\n  gemini:\n    sessions_per_process: 2\n')).toThrow(
        /gemini/,
      );
      expect(() => parseConfig('pool:\n  codex:\n    nope: 2\n')).toThrow(/nope/);
    });
  });

  it('takes the four modes of pool.shared_cancel and rejects any other', () => {
    for (const mode of ['escalate', 'always_kill', 'release']) {
      expect(parseConfig(`pool:\n  shared_cancel: ${mode}\n`).pool.shared_cancel).toBe(mode);
    }
    expect(() => parseConfig('pool:\n  shared_cancel: kill\n')).toThrow(/shared_cancel/);
  });
});

describe('parseConfig, pool.admission and session_mb (Phase 5, P4)', () => {
  it('defaults to the RAM (mode ram; N378, owner, 2026-11-30)', () => {
    expect(parseConfig('').pool.admission.mode).toBe('ram');
  });

  it('keeps a configuration from before N378 working: mode slots and a number of sessions', () => {
    const { pool } = parseConfig('pool:\n  max_sessions: 4\n  admission:\n    mode: slots\n');
    expect(pool.max_sessions).toBe(4);
    expect(pool.admission.mode).toBe('slots');
  });

  it('takes unlimited or an integer from 1 in pool.max_sessions, and refuses the rest (N378)', () => {
    expect(parseConfig('').pool.max_sessions).toBe('unlimited');
    expect(parseConfig('pool:\n  max_sessions: unlimited\n').pool.max_sessions).toBe('unlimited');
    expect(parseConfig('pool:\n  max_sessions: 1\n').pool.max_sessions).toBe(1);
    expect(parseConfig('pool:\n  max_sessions: 12\n').pool.max_sessions).toBe(12);
    for (const bad of ['0', '-1', '2.5', 'many', 'null']) {
      expect(() => parseConfig(`pool:\n  max_sessions: ${bad}\n`)).toThrow(/max_sessions/);
    }
  });

  it('has the safety net fallback_max_sessions, default 4, an integer from 1 (N378, [proposta])', () => {
    expect(parseConfig('').pool.admission.fallback_max_sessions).toBe(4);
    const set = 'pool:\n  admission:\n    fallback_max_sessions: 9\n';
    expect(parseConfig(set).pool.admission.fallback_max_sessions).toBe(9);
    for (const bad of ['0', '1.5', 'unlimited']) {
      expect(() => parseConfig(`pool:\n  admission:\n    fallback_max_sessions: ${bad}\n`)).toThrow(
        /fallback_max_sessions/,
      );
    }
  });

  it('takes the four modes of pool.admission.mode and rejects any other', () => {
    for (const mode of ['slots', 'ram', 'ram_and_quota']) {
      expect(parseConfig(`pool:\n  admission:\n    mode: ${mode}\n`).pool.admission.mode).toBe(
        mode,
      );
    }
    expect(() => parseConfig('pool:\n  admission:\n    mode: quota\n')).toThrow(/mode/);
  });

  it('reads min_free_mb, recheck and unknown_ram, and refuses nonsense', () => {
    const admission = parseConfig(
      'pool:\n  admission:\n    min_free_mb: 4096\n    recheck: 10s\n    unknown_ram: wait\n',
    ).pool.admission;
    expect(admission).toMatchObject({ min_free_mb: 4096, recheck: 10_000, unknown_ram: 'wait' });
    expect(() => parseConfig('pool:\n  admission:\n    min_free_mb: -1\n')).toThrow(/min_free_mb/);
    expect(() => parseConfig('pool:\n  admission:\n    recheck: 0s\n')).toThrow(/recheck/);
    expect(() => parseConfig('pool:\n  admission:\n    unknown_ram: maybe\n')).toThrow(
      /unknown_ram/,
    );
    expect(() => parseConfig('pool:\n  admission:\n    other: 1\n')).toThrow(InvalidInput);
    expect(parseConfig('pool:\n  admission:\n    director: wait\n').pool.admission.director).toBe(
      'wait',
    );
    expect(() => parseConfig('pool:\n  admission:\n    director: maybe\n')).toThrow(/director/);
  });

  it('has a session_mb per client from the N74 measurement, and takes a number or auto', () => {
    const { pool } = parseConfig('');
    expect(pool['claude-code'].session_mb).toBe(320);
    expect(pool.codex.session_mb).toBe(150);
    expect(pool.opencode.session_mb).toBe(520);
    const set = parseConfig(
      'pool:\n  codex:\n    session_mb: auto\n  opencode:\n    session_mb: 900\n',
    ).pool;
    expect(set.codex.session_mb).toBe('auto');
    expect(set.opencode.session_mb).toBe(900);
    expect(sessionMbOf(set, 'codex')).toBe('auto');
    expect(() => parseConfig('pool:\n  codex:\n    session_mb: 0\n')).toThrow(/session_mb/);
    expect(() => parseConfig('pool:\n  codex:\n    session_mb: big\n')).toThrow(/session_mb/);
  });
});

describe('parseConfig, mcp and submit_retries (P3)', () => {
  it('defaults mcp.port to auto (N81) and takes a fixed port from 1024 to 65535', () => {
    expect(parseConfig('').mcp).toEqual({
      port: 'auto',
      long_calls: 'block',
      skills: 'off',
      elicitation: 'off',
      progress: { mode: 'auto', interval: 15_000 },
      task: { ttl: 3_600_000, poll_interval: 2000 },
    });
    expect(parseConfig('mcp:\n  port: auto\n').mcp.port).toBe('auto');
    expect(parseConfig('mcp:\n  port: 1024\n').mcp.port).toBe(1024);
    expect(parseConfig('mcp:\n  port: 65535\n').mcp.port).toBe(65535);
  });

  it('rejects a port out of range, a non-integer, any other word and unknown keys of mcp', () => {
    for (const bad of ['1023', '65536', '0', '-1', '80.5', 'random', '"8080"']) {
      expect(() => parseConfig(`mcp:\n  port: ${bad}\n`)).toThrow(/mcp\.port/);
    }
    expect(() => parseConfig('mcp:\n  host: 0.0.0.0\n')).toThrow(/host/);
  });

  it('takes mcp.long_calls (block, task, auto) and mcp.skills (off, role_prompts) (P13, N336)', () => {
    for (const mode of ['block', 'task', 'auto']) {
      expect(parseConfig(`mcp:\n  long_calls: ${mode}\n`).mcp.long_calls).toBe(mode);
    }
    for (const mode of ['off', 'role_prompts']) {
      expect(parseConfig(`mcp:\n  skills: ${mode}\n`).mcp.skills).toBe(mode);
    }
    for (const mode of ['off', 'producer']) {
      expect(parseConfig(`mcp:\n  elicitation: ${mode}\n`).mcp.elicitation).toBe(mode);
    }
    expect(() => parseConfig('mcp:\n  elicitation: client\n')).toThrow(/elicitation/);
    expect(() => parseConfig('mcp:\n  long_calls: now\n')).toThrow(/long_calls/);
    expect(() => parseConfig('mcp:\n  skills: all\n')).toThrow(/skills/);
  });

  it('defaults limits.submit_retries to 2 (N79) and takes any integer from 0', () => {
    expect(parseConfig('').limits.submit_retries).toBe(2);
    expect(parseConfig('limits:\n  submit_retries: 0\n').limits.submit_retries).toBe(0);
    expect(parseConfig('limits:\n  submit_retries: 5\n').limits.submit_retries).toBe(5);
    expect(() => parseConfig('limits:\n  submit_retries: -1\n')).toThrow(/submit_retries/);
    expect(() => parseConfig('limits:\n  submit_retries: 1.5\n')).toThrow(/submit_retries/);
  });
});

describe('parseConfig, scenarios (architecture 5.20)', () => {
  it('defaults: 15 minutes to sleep, 50 MB per attachment, 8 MB per read, no alternatives', () => {
    const { scenarios } = parseConfig('');
    expect(scenarios.director_idle_after).toBe(900_000);
    expect(scenarios.attachment_max_size).toBe(50 * 1024 * 1024);
    expect(scenarios.attachment_read_max).toBe(8 * 1024 * 1024);
    expect(scenarios.consultant_alternatives).toEqual([]);
  });

  it('takes the modes: never sleep, no limit, sizes and alternatives', () => {
    const custom = parseConfig(
      'scenarios:\n  director_idle_after: 0\n  attachment_max_size: 0\n  attachment_read_max: 512KB\n' +
        '  consultant_alternatives:\n    - { client: codex, profile: p, model: m }\n',
    );
    expect(custom.scenarios.director_idle_after).toBe(0);
    expect(custom.scenarios.attachment_max_size).toBe(0);
    expect(custom.scenarios.attachment_read_max).toBe(512 * 1024);
    expect(custom.scenarios.consultant_alternatives).toEqual([
      { client: 'codex', profile: 'p', model: 'm' },
    ]);
    expect(
      parseConfig('scenarios:\n  director_idle_after: 2h\n').scenarios.director_idle_after,
    ).toBe(7_200_000);
  });

  it('consultant_writes defaults to merge and takes merge, keep and discard (P10)', () => {
    expect(parseConfig('').scenarios.consultant_writes).toBe('merge');
    for (const mode of ['merge', 'keep', 'discard'] as const) {
      expect(
        parseConfig(`scenarios:\n  consultant_writes: ${mode}\n`).scenarios.consultant_writes,
      ).toBe(mode);
    }
    expect(() => parseConfig('scenarios:\n  consultant_writes: always\n')).toThrow(
      /consultant_writes/,
    );
  });

  it('consultant_web defaults to native and takes native, policy and off (#563, N418)', () => {
    expect(parseConfig('').scenarios.consultant_web).toBe('native');
    for (const mode of ['native', 'policy', 'off'] as const) {
      expect(parseConfig(`scenarios:\n  consultant_web: ${mode}\n`).scenarios.consultant_web).toBe(
        mode,
      );
    }
    expect(() => parseConfig('scenarios:\n  consultant_web: always\n')).toThrow(/consultant_web/);
  });

  it('chat_trajectory defaults to full and takes full, tools and off (#568, N419)', () => {
    expect(parseConfig('').scenarios.chat_trajectory).toBe('full');
    for (const mode of ['full', 'tools', 'off'] as const) {
      expect(
        parseConfig(`scenarios:\n  chat_trajectory: ${mode}\n`).scenarios.chat_trajectory,
      ).toBe(mode);
    }
    expect(() => parseConfig('scenarios:\n  chat_trajectory: all\n')).toThrow(/chat_trajectory/);
  });

  it('director_failover defaults to next and takes next, quota_only and off (P20)', () => {
    expect(parseConfig('').scenarios.director_failover).toBe('next');
    for (const mode of ['next', 'quota_only', 'off'] as const) {
      expect(
        parseConfig(`scenarios:\n  director_failover: ${mode}\n`).scenarios.director_failover,
      ).toBe(mode);
    }
    expect(() => parseConfig('scenarios:\n  director_failover: always\n')).toThrow(
      /director_failover/,
    );
  });

  it('scenarios.director_switch.in_turn: wait by default, interrupt on request (P14, N242)', () => {
    expect(parseConfig('').scenarios.director_switch.in_turn).toBe('wait');
    for (const mode of ['wait', 'interrupt'] as const) {
      expect(
        parseConfig(`scenarios:\n  director_switch:\n    in_turn: ${mode}\n`).scenarios
          .director_switch.in_turn,
      ).toBe(mode);
    }
    expect(() => parseConfig('scenarios:\n  director_switch:\n    in_turn: never\n')).toThrow(
      /in_turn/,
    );
    expect(() => parseConfig('scenarios:\n  director_switch:\n    other: 1\n')).toThrow(/other/);
  });

  it('scenarios.open.director: background by default, wait on request (issue #533)', () => {
    expect(parseConfig('').scenarios.open.director).toBe('background');
    for (const mode of ['background', 'wait'] as const) {
      expect(
        parseConfig(`scenarios:\n  open:\n    director: ${mode}\n`).scenarios.open.director,
      ).toBe(mode);
    }
    expect(() => parseConfig('scenarios:\n  open:\n    director: never\n')).toThrow(/director/);
    expect(() => parseConfig('scenarios:\n  open:\n    other: 1\n')).toThrow(/other/);
  });

  it('rejects a bad duration, a bad size and an unknown key', () => {
    expect(() => parseConfig('scenarios:\n  director_idle_after: soon\n')).toThrow(
      /director_idle_after/,
    );
    expect(() => parseConfig('scenarios:\n  attachment_max_size: big\n')).toThrow(
      /attachment_max_size/,
    );
    expect(() => parseConfig('scenarios:\n  other: 1\n')).toThrow(/other/);
  });
});

describe('parseConfig, directives (architecture 5.17)', () => {
  it('defaults to the Sao Paulo time zone and a notice 24 hours before the end', () => {
    const { directives } = parseConfig('');
    expect(directives.timezone).toBe('America/Sao_Paulo');
    expect(directives.expiring_notice).toBe(86_400_000);
  });

  it('takes another time zone and notice, and 0 turns the notice off', () => {
    const custom = parseConfig('directives:\n  timezone: UTC\n  expiring_notice: 2h\n');
    expect(custom.directives).toEqual({ timezone: 'UTC', expiring_notice: 7_200_000 });
    expect(parseConfig('directives:\n  expiring_notice: 0\n').directives.expiring_notice).toBe(0);
  });

  it('rejects an unknown time zone, a bad notice and unknown keys', () => {
    expect(() => parseConfig('directives:\n  timezone: Mars/Olympus\n')).toThrow(/timezone/);
    expect(() => parseConfig('directives:\n  expiring_notice: soon\n')).toThrow(/expiring_notice/);
    expect(() => parseConfig('directives:\n  other: 1\n')).toThrow(/other/);
  });
});

describe('parseConfig, prompt_queue (P7)', () => {
  it('defaults to the Producer first and ten messages in the summary', () => {
    expect(parseConfig('').prompt_queue).toEqual({ order: 'producer_first', summary_messages: 10 });
  });

  it('takes each mode of the order and any count of messages from 0', () => {
    for (const mode of PROMPT_ORDER_MODES) {
      expect(parseConfig(`prompt_queue:\n  order: ${mode}\n`).prompt_queue.order).toBe(mode);
    }
    expect(
      parseConfig('prompt_queue:\n  summary_messages: 0\n').prompt_queue.summary_messages,
    ).toBe(0);
    expect(
      parseConfig('prompt_queue:\n  summary_messages: 25\n').prompt_queue.summary_messages,
    ).toBe(25);
  });

  it('rejects an unknown mode, a bad count and unknown keys', () => {
    expect(() => parseConfig('prompt_queue:\n  order: lifo\n')).toThrow(/prompt_queue\.order/);
    for (const bad of ['-1', '1.5', '"ten"']) {
      expect(() => parseConfig(`prompt_queue:\n  summary_messages: ${bad}\n`)).toThrow(
        /summary_messages/,
      );
    }
    expect(() => parseConfig('prompt_queue:\n  size: 3\n')).toThrow(InvalidInput);
  });
});

describe('parseConfig, plugins (Phase 9, P5)', () => {
  it('defaults to ten minutes idle, three restarts and a minute per call', () => {
    expect(parseConfig('').plugins).toEqual({
      idle_timeout: 600_000,
      max_restarts: 3,
      call_timeout: 60_000,
      start_timeout: 30_000,
      restart_backoff: { initial: 1_000, max: 60_000 },
      http: 'loopback',
      events: 'declared',
      event_max_bytes: 16_384,
      event_rate: { max: 100, window: 10_000 },
      project_dir: 'scenario',
      targets: { default: 'default', on_missing: 'fail' },
      panel: { max_rows: 200, max_bytes: 1_048_576 },
      install: { sources: [...PLUGIN_INSTALL_SOURCES], timeout: 300_000, npm: 'auto' },
      permissions: {
        local_write: 'writes',
        network: 'network_allow',
        external_write: 'writes',
        external_write_approval: 'ask',
        approval_detail: 'keys',
      },
    });
  });

  it('takes durations, off for the idle timeout, and each mode of http', () => {
    const plugins = parseConfig(
      'plugins:\n  idle_timeout: off\n  call_timeout: 90s\n  max_restarts: 0\n  http: off\n  restart_backoff:\n    initial: 500ms\n    max: 10s\n',
    ).plugins;
    expect(plugins.idle_timeout).toBeNull();
    expect(plugins.call_timeout).toBe(90_000);
    expect(plugins.max_restarts).toBe(0);
    expect(plugins.http).toBe('off');
    expect(plugins.restart_backoff).toEqual({ initial: 500, max: 10_000 });
    expect(parseConfig('plugins:\n  idle_timeout: 2h\n').plugins.idle_timeout).toBe(7_200_000);
  });

  it('rejects a bad value and unknown keys', () => {
    expect(() => parseConfig('plugins:\n  http: any\n')).toThrow(/plugins\.http/);
    expect(() => parseConfig('plugins:\n  max_restarts: -1\n')).toThrow(/max_restarts/);
    expect(() => parseConfig('plugins:\n  max_restarts: 1.5\n')).toThrow(/max_restarts/);
    expect(() => parseConfig('plugins:\n  call_timeout: soon\n')).toThrow(/call_timeout/);
    expect(() => parseConfig('plugins:\n  pool: 3\n')).toThrow(InvalidInput);
  });
});

describe('parseConfig, plugins events (Phase 9, P8)', () => {
  it('takes each mode of events and a size for the payload', () => {
    expect(parseConfig('plugins:\n  events: off\n').plugins.events).toBe('off');
    expect(parseConfig('plugins:\n  event_max_bytes: 4096\n').plugins.event_max_bytes).toBe(4096);
  });

  it('rejects an unknown mode and a size that is not a positive count of bytes', () => {
    expect(() => parseConfig('plugins:\n  events: any\n')).toThrow(/plugins\.events/);
    for (const bad of ['0', '-1', '1.5', '2000000', '"big"']) {
      expect(() => parseConfig(`plugins:\n  event_max_bytes: ${bad}\n`)).toThrow(/event_max_bytes/);
    }
  });
});

describe('parseConfig, plugins event_rate (N243 item 67)', () => {
  it('is 100 events per 10 s by default, and takes off, a count and a window on their own', () => {
    expect(parseConfig('').plugins.event_rate).toEqual({ max: 100, window: 10_000 });
    expect(parseConfig('plugins:\n  event_rate: off\n').plugins.event_rate).toBeNull();
    expect(parseConfig('plugins:\n  event_rate:\n    max: 5\n').plugins.event_rate).toEqual({
      max: 5,
      window: 10_000,
    });
    expect(parseConfig('plugins:\n  event_rate:\n    window: 1m\n').plugins.event_rate).toEqual({
      max: 100,
      window: 60_000,
    });
  });

  it('rejects a count that is not positive, a window that is not a duration and an unknown mode', () => {
    for (const bad of ['0', '-1', '1.5', '"many"']) {
      expect(() => parseConfig(`plugins:\n  event_rate:\n    max: ${bad}\n`)).toThrow(/event_rate/);
    }
    expect(() => parseConfig('plugins:\n  event_rate:\n    window: soon\n')).toThrow(/event_rate/);
    expect(() => parseConfig('plugins:\n  event_rate: on\n')).toThrow(/event_rate/);
    expect(() => parseConfig('plugins:\n  event_rate:\n    extra: 1\n')).toThrow(/event_rate/);
  });
});

describe('parseConfig, plugins project_dir', () => {
  it('takes each mode and rejects an unknown one', () => {
    expect(parseConfig('plugins:\n  project_dir: off\n').plugins.project_dir).toBe('off');
    expect(() => parseConfig('plugins:\n  project_dir: repo\n')).toThrow(/project_dir/);
  });
});

describe('parseConfig, plugins targets (Phase 11c, P7)', () => {
  it('takes each mode of on_missing and a name for the default target', () => {
    expect(parseConfig('plugins:\n  targets:\n    on_missing: ask\n').plugins.targets).toEqual({
      default: 'default',
      on_missing: 'ask',
    });
    expect(
      parseConfig('plugins:\n  targets:\n    default: staging\n').plugins.targets.default,
    ).toBe('staging');
  });

  it('rejects an unknown mode, a name that is not a target name and a key that does not exist', () => {
    expect(() => parseConfig('plugins:\n  targets:\n    on_missing: skip\n')).toThrow(/on_missing/);
    expect(() => parseConfig('plugins:\n  targets:\n    default: Prod\n')).toThrow(/default/);
    expect(() => parseConfig('plugins:\n  targets:\n    extra: 1\n')).toThrow(/targets/);
  });
});

describe('parseConfig, plugins panel (Phase 9, P10)', () => {
  it('takes a row limit and a size or off for the bytes of a block', () => {
    expect(parseConfig('plugins:\n  panel:\n    max_rows: 50\n').plugins.panel.max_rows).toBe(50);
    expect(parseConfig('plugins:\n  panel:\n    max_bytes: 64KB\n').plugins.panel.max_bytes).toBe(
      65_536,
    );
    expect(
      parseConfig('plugins:\n  panel:\n    max_bytes: off\n').plugins.panel.max_bytes,
    ).toBeNull();
  });

  it('rejects a limit that is not a positive count, a size of zero and a key it does not know', () => {
    for (const bad of ['0', '-1', '1.5', '100001', '"many"']) {
      expect(() => parseConfig(`plugins:\n  panel:\n    max_rows: ${bad}\n`)).toThrow(/max_rows/);
    }
    expect(() => parseConfig('plugins:\n  panel:\n    max_bytes: 0B\n')).toThrow(/max_bytes/);
    expect(() => parseConfig('plugins:\n  panel:\n    max_bytes: lots\n')).toThrow(/max_bytes/);
    expect(() => parseConfig('plugins:\n  panel:\n    pages: 3\n')).toThrow(InvalidInput);
  });
});

describe('orchestration', () => {
  it('defaults to no Executor, no role overrides and running the verify steps', () => {
    expect(parseConfig('').orchestration).toEqual({ roles: {}, verify: 'run' });
  });

  it('reads the Executor of the plays and one per role', () => {
    const { orchestration } = parseConfig(
      [
        'orchestration:',
        '  executor: { client: claude-code, profile: work, model: sonnet, effort: high }',
        '  roles:',
        '    critic: { client: codex, profile: alt, model: gpt }',
      ].join('\n'),
    );
    expect(orchestration.executor).toEqual({
      client: 'claude-code',
      profile: 'work',
      model: 'sonnet',
      effort: 'high',
    });
    expect(orchestration.roles.critic?.client).toBe('codex');
  });

  it('takes each mode of verify', () => {
    for (const mode of VERIFY_MODES) {
      expect(parseConfig(`orchestration:\n  verify: ${mode}\n`).orchestration.verify).toBe(mode);
    }
  });

  it('rejects a bad mode, an incomplete Executor and unknown keys', () => {
    expect(() => parseConfig('orchestration:\n  verify: maybe\n')).toThrow(/orchestration\.verify/);
    expect(() => parseConfig('orchestration:\n  executor: { client: codex }\n')).toThrow(
      InvalidInput,
    );
    expect(() => parseConfig('orchestration:\n  mode: fast\n')).toThrow(InvalidInput);
  });
});

describe('chat', () => {
  it('defaults to 200 replies of history', () => {
    expect(parseConfig('').chat).toEqual({
      history: 200,
      presence: 'connected',
      presence_window: 30_000,
      silent_turn: 'notice',
      slash_commands: 'on',
      client_commands: 'on',
      client_commands_allow: [],
      slash_confirm: 'always',
      slash_logs_lines: 20,
      slash_access: 'full',
      slash_templates: {
        plan: 'Make a plan, without changing anything yet, for: ',
        explain: 'Explain: ',
        review: 'Review the work done so far and tell me what is missing: ',
      },
      shell_command: { mode: 'on', timeout: 300_000, context: 'auto', max_running: 4 },
      unanswered: { mode: 'wait_then_recommended', wait_for: 1_800_000 },
    });
  });

  it('takes each mode of the / commands and refuses any other (P3)', () => {
    expect(SLASH_COMMAND_MODES).toEqual(['on', 'off']);
    expect(CLIENT_COMMAND_MODES).toEqual(['on', 'off', 'allowlist']);
    expect(SLASH_CONFIRM_MODES).toEqual(['always', 'never']);
    expect(SLASH_ACCESS_MODES).toEqual(['full', 'read_only']);
    for (const [key, modes] of [
      ['slash_commands', SLASH_COMMAND_MODES],
      ['client_commands', CLIENT_COMMAND_MODES],
      ['slash_confirm', SLASH_CONFIRM_MODES],
      ['slash_access', SLASH_ACCESS_MODES],
    ] as const) {
      for (const mode of modes) {
        expect(parseConfig(`chat:\n  ${key}: ${mode}\n`).chat[key]).toBe(mode);
      }
      expect(() => parseConfig(`chat:\n  ${key}: loud\n`)).toThrow(new RegExp(`chat\\.${key}`));
    }
    expect(parseConfig('chat:\n  slash_logs_lines: 500\n').chat.slash_logs_lines).toBe(500);
    expect(() => parseConfig('chat:\n  slash_logs_lines: 501\n')).toThrow(/slash_logs_lines/);
    expect(() => parseConfig('chat:\n  slash_templates:\n    Bad Name: x\n')).toThrow(
      /slash_templates/,
    );
  });

  it('takes each silent_turn mode and refuses any other (N183)', () => {
    expect(SILENT_TURN_MODES).toEqual(['notice', 'none']);
    for (const mode of SILENT_TURN_MODES) {
      expect(parseConfig(`chat:\n  silent_turn: ${mode}\n`).chat.silent_turn).toBe(mode);
    }
    expect(() => parseConfig('chat:\n  silent_turn: loud\n')).toThrow(/chat\.silent_turn/);
  });

  it('takes any history from 1', () => {
    expect(parseConfig('chat:\n  history: 1\n').chat.history).toBe(1);
  });

  it('takes each presence mode, and refuses the old name `poll` (N175, no alias)', () => {
    expect(CHAT_PRESENCE_MODES).toEqual(['connected', 'always', 'never']);
    for (const mode of CHAT_PRESENCE_MODES) {
      expect(parseConfig(`chat:\n  presence: ${mode}\n`).chat.presence).toBe(mode);
    }
    let message = '';
    try {
      parseConfig('chat:\n  presence: poll\n');
    } catch (error) {
      message = String(error);
    }
    expect(message).toMatch(/chat\.presence/);
    for (const mode of CHAT_PRESENCE_MODES) expect(message).toContain(mode);
  });

  it('rejects a bad history and unknown keys (the old `channel` key included)', () => {
    expect(() => parseConfig('chat:\n  channel: auto\n')).toThrow(InvalidInput);
    for (const bad of ['0', '1.5', '"all"']) {
      expect(() => parseConfig(`chat:\n  history: ${bad}\n`)).toThrow(/history/);
    }
    expect(() => parseConfig('chat:\n  port: 80\n')).toThrow(InvalidInput);
  });
});

describe('the ! command (N43, N187)', () => {
  it('is on, with a 5 minute timeout and the output going to the Director by default', () => {
    const config = parseConfig('');
    expect(config.chat.shell_command).toEqual({
      mode: 'on',
      timeout: 300_000,
      context: 'auto',
      max_running: 4,
    });
    expect(config.app).toEqual({
      terminal: 'sandbox',
      deep_link: 'on',
      quick_chat: { shortcut: 'Ctrl+Alt+K', target: 'new_chat' },
      files: {
        edit: 'idle_only',
        max_size: 8 * 1024 * 1024,
        hidden: ['.git'],
        external: 'frame',
        limits: 'standard',
        pdf_passwords: 'session',
        markdown: 'formatted',
        wrap: 'off',
        zoom: 'auto',
      },
      keymap: { preset: 'claude', digits: 'on', overrides: {} },
      dictation: {
        engine: 'auto',
        fallback: 'warn',
        language: 'auto',
        max_duration: 120_000,
        local: { threads: 4, timeout: 60_000, partial_interval: 2_000 },
      },
      desktop: {
        close: 'tray',
        start: 'manual',
        instance: 'single',
        no_service: 'assistant',
        zoom: 'remember',
        gpu: 'auto',
        update_restart: 'idle',
        update_quit_timeout: 60_000,
        update_ask_timeout: 300_000,
        update_poll: 500,
        about: { splash: 'first_run', splash_min: 2_500 },
      },
    });
    expect(config.terminal).toEqual({
      snippet: { max_lines: 200, keep: 'tail' },
      log_max_size: 16 * 1024 * 1024,
      session: {
        adapter: 'pipe',
        max_sessions: 4,
        buffer_size: 256 * 1024,
        keep_exited: 8,
        shell: [],
        run_wait: 30_000,
        run_timeout: 600_000,
        output_max: 32 * 1024,
      },
    });
  });

  it('takes chat.shell_command as the scalar on | off or as a section', () => {
    expect(parseConfig('chat:\n  shell_command: off\n').chat.shell_command).toEqual({
      mode: 'off',
      timeout: 300_000,
      context: 'auto',
      max_running: 4,
    });
    expect(
      parseConfig('chat:\n  shell_command:\n    timeout: 30s\n    context: ask\n').chat
        .shell_command,
    ).toEqual({ mode: 'on', timeout: 30_000, context: 'ask', max_running: 4 });
    expect(
      parseConfig('chat:\n  shell_command: { timeout: off }\n').chat.shell_command.timeout,
    ).toBe(null);
  });

  it('refuses a bad mode, timeout, context, terminal mode or snippet size', () => {
    for (const bad of [
      'chat:\n  shell_command: maybe\n',
      'chat:\n  shell_command: { timeout: 0 }\n',
      'chat:\n  shell_command: { timeout: soon }\n',
      'chat:\n  shell_command: { context: sometimes }\n',
      'chat:\n  shell_command: { other: 1 }\n',
      'chat:\n  shell_command: { max_running: 0 }\n',
      'app:\n  terminal: docker\n',
      'terminal:\n  snippet: { max_lines: 0 }\n',
      'terminal:\n  snippet: { keep: middle }\n',
      'terminal:\n  log_max_size: 0B\n',
    ]) {
      expect(() => parseConfig(bad), bad).toThrow(InvalidInput);
    }
  });

  it('takes each app.terminal mode and the snippet keys', () => {
    for (const mode of ['sandbox', 'host', 'off']) {
      expect(parseConfig(`app:\n  terminal: ${mode}\n`).app.terminal).toBe(mode);
    }
    const terminal = parseConfig(
      'terminal:\n  snippet: { max_lines: 5, keep: head }\n  log_max_size: 1MB\n',
    ).terminal;
    expect(terminal.snippet).toEqual({ max_lines: 5, keep: 'head' });
    expect(terminal.log_max_size).toBe(1_048_576);
  });
});

describe('the direct session (P19, N44, N190)', () => {
  it('opens in its own worktree by default, asks for the scenario and times out at 30 minutes', () => {
    expect(parseConfig('').direct_session).toEqual({
      workspace: 'worktree',
      confirm_scenario: 'ask',
      max_open: 3,
      on_close: 'keep',
      history_max: 200,
      closed_kept: 10,
      idle_timeout: 1_800_000,
      orphans: 'on_close',
      readonly_sandbox: 'sandbox',
    });
  });

  it('takes each workspace, confirm and close mode and the idle timeout', () => {
    for (const workspace of ['worktree', 'readonly', 'scenario']) {
      expect(
        parseConfig(`direct_session:\n  workspace: ${workspace}\n`).direct_session.workspace,
      ).toBe(workspace);
    }
    const section = parseConfig(
      'direct_session:\n  confirm_scenario: never\n  on_close: discard\n  max_open: 1\n  idle_timeout: off\n',
    ).direct_session;
    expect(section).toMatchObject({
      confirm_scenario: 'never',
      on_close: 'discard',
      max_open: 1,
      idle_timeout: null,
    });
    for (const mode of ['sandbox', 'check_writes', 'off']) {
      expect(
        parseConfig(`direct_session:\n  readonly_sandbox: ${mode}\n`).direct_session
          .readonly_sandbox,
      ).toBe(mode);
    }
    for (const orphans of ['on_close', 'keep', 'discard', 'off']) {
      expect(parseConfig(`direct_session:\n  orphans: ${orphans}\n`).direct_session.orphans).toBe(
        orphans,
      );
    }
  });

  it('refuses a bad mode, size or key', () => {
    for (const bad of [
      'direct_session:\n  workspace: host\n',
      'direct_session:\n  confirm_scenario: maybe\n',
      'direct_session:\n  on_close: move\n',
      'direct_session:\n  max_open: 0\n',
      'direct_session:\n  history_max: 0\n',
      'direct_session:\n  closed_kept: -1\n',
      'direct_session:\n  idle_timeout: soon\n',
      'direct_session:\n  orphans: sometimes\n',
      'direct_session:\n  readonly_sandbox: maybe\n',
      'direct_session:\n  other: 1\n',
    ]) {
      expect(() => parseConfig(bad), bad).toThrow(InvalidInput);
    }
  });
});

describe('the asynchronous approval of permissions (P15, N390)', () => {
  it('is off by default, with a deadline of 10 minutes', () => {
    expect(parseConfig('').permissions).toEqual({ async: 'off', deadline: 600_000 });
  });

  it('takes each mode and a deadline, or none', () => {
    expect(parseConfig('permissions:\n  async: on\n').permissions.async).toBe('on');
    expect(parseConfig('permissions:\n  deadline: 30s\n').permissions.deadline).toBe(30_000);
    expect(parseConfig('permissions:\n  deadline: off\n').permissions.deadline).toBeNull();
  });

  it('refuses a bad mode, deadline or key', () => {
    for (const bad of [
      'permissions:\n  async: maybe\n',
      'permissions:\n  deadline: soon\n',
      'permissions:\n  other: 1\n',
    ]) {
      expect(() => parseConfig(bad), bad).toThrow(InvalidInput);
    }
  });
});

describe('recovery', () => {
  it('tells the chat on every start-up that took something up, by default', () => {
    expect(parseConfig('').recovery).toEqual({ notice: 'always', orphans: 'kill' });
  });

  it('takes each mode of the notice', () => {
    for (const mode of RECOVERY_NOTICE_MODES) {
      expect(parseConfig(`recovery:\n  notice: ${mode}\n`).recovery.notice).toBe(mode);
    }
  });

  it('ends the orphans of a dead daemon by default, and takes each mode of recovery.orphans', () => {
    expect(parseConfig('').recovery.orphans).toBe('kill');
    for (const mode of RECOVERY_ORPHAN_MODES) {
      expect(parseConfig(`recovery:\n  orphans: ${mode}\n`).recovery.orphans).toBe(mode);
    }
    expect(() => parseConfig('recovery:\n  orphans: maybe\n')).toThrow(/recovery\.orphans/);
  });

  it('rejects an unknown mode and unknown keys', () => {
    expect(() => parseConfig('recovery:\n  notice: sometimes\n')).toThrow(/recovery\.notice/);
    expect(() => parseConfig('recovery:\n  chat: true\n')).toThrow(InvalidInput);
  });
});

describe('notification (Phase 9b, P3)', () => {
  it('uses the three channels, the OS only with a graphical session, and 10 s by default', () => {
    expect(parseConfig('').notification).toEqual({
      channels: ['chat', 'os', 'plugin'],
      os: 'when_graphical',
      timeout: 10_000,
    });
  });

  it('takes a list of channels, counts a repeated one once and takes an empty list', () => {
    expect(
      parseConfig('notification:\n  channels: [plugin, chat, plugin]\n').notification.channels,
    ).toEqual(['plugin', 'chat']);
    expect(parseConfig('notification:\n  channels: []\n').notification.channels).toEqual([]);
  });

  it('takes each mode of notification.os and a timeout', () => {
    for (const mode of NOTIFICATION_OS_MODES) {
      expect(parseConfig(`notification:\n  os: ${mode}\n`).notification.os).toBe(mode);
    }
    expect(parseConfig('notification:\n  timeout: 3s\n').notification.timeout).toBe(3000);
  });

  it('rejects an unknown channel, an unknown mode and unknown keys', () => {
    expect(() => parseConfig('notification:\n  channels: [sms]\n')).toThrow(
      /notification\.channels/,
    );
    expect(() => parseConfig('notification:\n  os: sometimes\n')).toThrow(/notification\.os/);
    expect(() => parseConfig('notification:\n  email: true\n')).toThrow(InvalidInput);
  });
});

describe('tasks (Phase 9b, P8)', () => {
  it('defaults to every version, 30 whole runs, the artifact and the record of the older ones', () => {
    expect(parseConfig('').tasks).toEqual({
      definition_versions: { mode: 'all', keep: 10 },
      runs: { keep_full: 30, older: 'artifact_and_record', settle_poll: 2000 },
      rehearsal: 'advisory',
      step_failed: { mode: 'director', wake_after: 1, max_retries: 2 },
    });
  });

  it('takes each mode of the three keys with modes', () => {
    for (const mode of TASK_DEFINITION_VERSION_MODES) {
      const yaml = `tasks:\n  definition_versions:\n    mode: ${mode}\n    keep: 3\n`;
      expect(parseConfig(yaml).tasks.definition_versions).toEqual({ mode, keep: 3 });
    }
    for (const older of TASK_RUN_OLDER_MODES) {
      const yaml = `tasks:\n  runs:\n    keep_full: 5\n    older: ${older}\n`;
      expect(parseConfig(yaml).tasks.runs).toMatchObject({ keep_full: 5, older });
    }
    for (const mode of TASK_REHEARSAL_MODES) {
      expect(parseConfig(`tasks:\n  rehearsal: ${mode}\n`).tasks.rehearsal).toBe(mode);
    }
  });

  it('takes each mode of tasks.step_failed (Phase 9b, P14)', () => {
    for (const mode of TASK_STEP_FAILED_MODES) {
      const yaml = `tasks:\n  step_failed:\n    mode: ${mode}\n    wake_after: 3\n    max_retries: 0\n`;
      expect(parseConfig(yaml).tasks.step_failed).toEqual({
        mode,
        wake_after: 3,
        max_retries: 0,
      });
    }
    expect(() => parseConfig('tasks:\n  step_failed:\n    mode: ignore\n')).toThrow(
      /tasks\.step_failed\.mode/,
    );
    expect(() => parseConfig('tasks:\n  step_failed:\n    wake_after: 0\n')).toThrow(
      /tasks\.step_failed\.wake_after/,
    );
    expect(() => parseConfig('tasks:\n  step_failed:\n    max_retries: -1\n')).toThrow(
      /tasks\.step_failed\.max_retries/,
    );
  });

  it('rejects an unknown mode, a keep below one and unknown keys', () => {
    expect(() => parseConfig('tasks:\n  runs:\n    older: archive\n')).toThrow(
      /tasks\.runs\.older/,
    );
    expect(() => parseConfig('tasks:\n  definition_versions:\n    keep: 0\n')).toThrow(
      /tasks\.definition_versions\.keep/,
    );
    expect(() => parseConfig('tasks:\n  history: 3\n')).toThrow(InvalidInput);
  });
});

describe('sandbox.mcp_bridge (N115, N161)', () => {
  it('bridges the MCP server of the daemon into the sandbox by default, and takes each mode', () => {
    expect(parseConfig('').sandbox.mcp_bridge).toBe('auto');
    expect(SANDBOX_MCP_BRIDGE_MODES).toEqual(['auto', 'proxy', 'unix', 'off']);
    for (const mode of SANDBOX_MCP_BRIDGE_MODES) {
      expect(parseConfig(`sandbox:\n  mcp_bridge: ${mode}\n`).sandbox.mcp_bridge).toBe(mode);
    }
  });

  it('rejects a mode that does not exist', () => {
    expect(() => parseConfig('sandbox:\n  mcp_bridge: socket\n')).toThrow(/sandbox\.mcp_bridge/);
  });

  it('resolves auto per platform, and refuses unix where the sandbox blocks Unix sockets', () => {
    expect(resolveMcpBridge('auto', 'darwin')).toBe('unix');
    expect(resolveMcpBridge('auto', 'linux')).toBe('proxy');
    expect(resolveMcpBridge('proxy', 'darwin')).toBe('proxy');
    expect(resolveMcpBridge('off', 'linux')).toBe('off');
    expect(resolveMcpBridge('unix', 'darwin')).toBe('unix');
    expect(() => resolveMcpBridge('unix', 'linux')).toThrow(/macOS only/);
  });
});

describe('sandbox and security.secret_paths', () => {
  it('turns layer 3 on by default where an adapter exists, with nothing extra', () => {
    expect(parseConfig('').sandbox).toEqual({
      mode: 'runtime',
      extra_write_paths: [],
      extra_domains: [],
      mcp_bridge: 'auto',
    });
    expect(parseConfig('').security.secret_paths).toEqual({ add: [], remove: [] });
    expect(SANDBOX_MODES).toEqual(['runtime', 'off']);
  });

  it('takes each mode and the extra folders and domains', () => {
    for (const mode of SANDBOX_MODES) {
      expect(parseConfig(`sandbox:\n  mode: ${mode}\n`).sandbox.mode).toBe(mode);
    }
    const { sandbox } = parseConfig(
      'sandbox:\n  extra_write_paths: [/var/cache/x]\n  extra_domains: [registry.npmjs.org]\n',
    );
    expect(sandbox.extra_write_paths).toEqual(['/var/cache/x']);
    expect(sandbox.extra_domains).toEqual(['registry.npmjs.org']);
  });

  it('rejects an unknown mode, a relative folder and unknown keys', () => {
    expect(() => parseConfig('sandbox:\n  mode: docker\n')).toThrow(/sandbox\.mode/);
    expect(() => parseConfig('sandbox:\n  extra_write_paths: [cache]\n')).toThrow(
      /sandbox\.extra_write_paths/,
    );
    expect(() => parseConfig('sandbox:\n  other: 1\n')).toThrow(InvalidInput);
  });

  it('adds to and removes from the secret paths', () => {
    const { secret_paths } = parseConfig(
      'security:\n  secret_paths:\n    add: ["~/.vault"]\n    remove: ["~/.aws"]\n',
    ).security;
    expect(secret_paths).toEqual({ add: ['~/.vault'], remove: ['~/.aws'] });
    expect(() => parseConfig('security:\n  secret_paths:\n    add: [""]\n')).toThrow(InvalidInput);
  });
});

describe('setup (the setup assistant, P4 of Phase 7)', () => {
  it('proposes a cap of 20 a day and 200 a month, and writes explicit lists, by default', () => {
    const { setup } = parseConfig('');
    expect(setup.suggested_budget).toEqual({ daily_usd: 20, monthly_usd: 200 });
    expect(setup.role_lists).toBe('explicit');
    expect(setup.preset_match).toBe('newest');
    // N334 [proposta]: the assistant asks about security.unenforced by default.
    expect(setup.unenforced_prompt).toBe('ask');
  });

  it('takes setup.unenforced_prompt: never and refuses an unknown mode (N334, [proposta])', () => {
    expect(parseConfig('setup:\n  unenforced_prompt: never\n').setup.unenforced_prompt).toBe(
      'never',
    );
    expect(() => parseConfig('setup:\n  unenforced_prompt: always\n')).toThrow(InvalidInput);
  });

  it('has ui.security.banner on by default, takes off and refuses an unknown mode (N334, [proposta])', () => {
    expect(parseConfig('').ui.security.banner).toBe('on');
    expect(parseConfig('ui:\n  security:\n    banner: off\n').ui.security.banner).toBe('off');
    expect(() => parseConfig('ui:\n  security:\n    banner: soft\n')).toThrow(InvalidInput);
    expect(() => parseConfig('ui:\n  security:\n    extra: 1\n')).toThrow(InvalidInput);
  });

  it('has ui.about with its defaults, takes each mode and refuses an unknown one (N404, [proposta])', () => {
    expect(parseConfig('').ui.about).toEqual({
      splash: 'first_run',
      art: 'auto',
      color: 'auto',
      splashSeconds: 3,
    });
    const { about } = parseConfig(
      'ui:\n  about:\n    splash: always\n    art: compact\n    color: mono\n    splashSeconds: 5\n',
    ).ui;
    expect(about).toEqual({ splash: 'always', art: 'compact', color: 'mono', splashSeconds: 5 });
    expect(() => parseConfig('ui:\n  about:\n    splash: once\n')).toThrow(InvalidInput);
    expect(() => parseConfig('ui:\n  about:\n    art: big\n')).toThrow(InvalidInput);
    expect(() => parseConfig('ui:\n  about:\n    color: rgb\n')).toThrow(InvalidInput);
    expect(() => parseConfig('ui:\n  about:\n    splashSeconds: 0\n')).toThrow(InvalidInput);
    expect(() => parseConfig('ui:\n  about:\n    extra: 1\n')).toThrow(InvalidInput);
  });

  it('takes each mode and a cap of its own', () => {
    expect(parseConfig('setup:\n  role_lists: preset\n').setup.role_lists).toBe('preset');
    expect(parseConfig('setup:\n  preset_match: exact\n').setup.preset_match).toBe('exact');
    const { setup } = parseConfig('setup:\n  suggested_budget:\n    daily_usd: 5\n');
    expect(setup.suggested_budget).toEqual({ daily_usd: 5, monthly_usd: 200 });
  });

  it('rejects an unknown mode, a cap that is not positive and unknown keys', () => {
    expect(() => parseConfig('setup:\n  role_lists: some\n')).toThrow(InvalidInput);
    expect(() => parseConfig('setup:\n  preset_match: closest\n')).toThrow(InvalidInput);
    expect(() => parseConfig('setup:\n  suggested_budget:\n    daily_usd: 0\n')).toThrow(
      InvalidInput,
    );
    expect(() => parseConfig('setup:\n  extra: 1\n')).toThrow(InvalidInput);
  });
});

describe('loadConfig', () => {
  it('treats a missing file as the defaults and reads an existing one', async () => {
    const tmp = await makeTempDataDir();
    try {
      const file = join(tmp.dir, 'config.yaml');
      expect((await loadConfig(file)).ui.locale).toBe('auto');
      await writeFile(file, 'ui:\n  locale: pt-BR\n');
      expect((await loadConfig(file)).ui.locale).toBe('pt-BR');
    } finally {
      await tmp.dispose();
    }
  });

  it('reads the ui.* keys of the terminal from the file and refuses a repeated shortcut (N35)', async () => {
    const tmp = await makeTempDataDir();
    try {
      const file = join(tmp.dir, 'config.yaml');
      await writeFile(
        file,
        'ui:\n  mouse: off\n  keymap:\n    overrides:\n      tabs.add: Alt+Q\n',
      );
      const config = await loadConfig(file);
      expect(config.ui.mouse).toBe('off');
      expect(config.ui.keymap.overrides).toEqual({ 'tabs.add': 'Alt+Q' });
      await writeFile(
        file,
        'ui:\n  keymap:\n    preset: agents\n    overrides:\n      tabs.add: Alt+S\n',
      );
      await expect(loadConfig(file)).rejects.toThrow(/ui\.keymap\.overrides\.tabs\.add/);
    } finally {
      await tmp.dispose();
    }
  });
});

describe('telemetry (P1 of Phase 8)', () => {
  it('has the defaults of the plan', () => {
    const config = parseConfig('');
    expect(config.telemetry).toEqual({
      enabled: 'on',
      file: 'telemetry.sqlite',
      synchronous: 'normal',
      write: { batch: 500, queue_max: 20_000, flush_interval: 1000, retry_after: 60_000 },
      clients: {
        'claude-code': { enabled: 'on', traces: 'off', metrics_interval: 5000 },
        codex: { enabled: 'on' },
        opencode: { enabled: 'on', ai_spans: 'off' },
      },
      receiver: { port: 'auto', max_body: 8 * 1024 * 1024, reparent: 'session' },
      redaction: 'default',
      vault_warning: 'on_change',
      daemon_spans: { enabled: 'on', waits: 'all' },
      export: 'off',
      otlp: {
        endpoint: null,
        protocol: 'http/json',
        headers: {},
        compression: 'none',
        timeout: 10_000,
        interval: 10_000,
        batch: 500,
        signals: { traces: 'on', metrics: 'on', logs: 'on' },
        retry: { retries: 3, backoff: 'exponential', initial: 1000, max: 30_000 },
        on_failure: 'drop',
        failure_report: 60_000,
      },
      prometheus: { cache_ttl: 5000 },
      retention: { mode: 'daily', interval: 86_400_000, days: 30, max_mb: 1024, guard: 'rollups' },
    });
    expect(config.log.rotate).toEqual({ mode: 'size', max_mb: 20, keep: 5 });
    expect(config.backup.telemetry).toBe('exclude');
  });

  it('takes every mode of the new keys', () => {
    const config = parseConfig(
      [
        'telemetry:',
        '  enabled: off',
        '  file: sub/t.sqlite',
        '  synchronous: full',
        '  write:',
        '    batch: 10',
        '    queue_max: 100',
        '    flush_interval: 500ms',
        '    retry_after: 5m',
        '  clients:',
        '    claude-code: off',
        '    codex:',
        '      enabled: off',
        '    opencode:',
        '      ai_spans: on',
        'backup:',
        '  telemetry: include',
        '',
      ].join('\n'),
    );
    expect(config.telemetry.enabled).toBe('off');
    expect(config.telemetry.file).toBe('sub/t.sqlite');
    expect(config.telemetry.synchronous).toBe('full');
    expect(config.telemetry.write).toEqual({
      batch: 10,
      queue_max: 100,
      flush_interval: 500,
      retry_after: 300_000,
    });
    expect(config.telemetry.clients['claude-code']).toEqual({
      enabled: 'off',
      traces: 'off',
      metrics_interval: 5000,
    });
    expect(config.telemetry.clients.codex).toEqual({ enabled: 'off' });
    expect(config.telemetry.clients.opencode).toEqual({ enabled: 'on', ai_spans: 'on' });
    expect(config.backup.telemetry).toBe('include');
    expect(
      parseConfig('telemetry:\n  clients:\n    claude-code:\n      traces: on\n').telemetry.clients[
        'claude-code'
      ],
    ).toEqual({ enabled: 'on', traces: 'on', metrics_interval: 5000 });
  });

  it('takes metrics_interval of Claude Code as a duration or client, and refuses anything else', () => {
    const clients = (yaml: string) => parseConfig(yaml).telemetry.clients['claude-code'];
    expect(
      clients('telemetry:\n  clients:\n    claude-code:\n      metrics_interval: 30s\n')
        .metrics_interval,
    ).toBe(30_000);
    expect(
      clients('telemetry:\n  clients:\n    claude-code:\n      metrics_interval: client\n')
        .metrics_interval,
    ).toBe('client');
    expect(() =>
      parseConfig('telemetry:\n  clients:\n    claude-code:\n      metrics_interval: soon\n'),
    ).toThrow();
  });

  it('takes the receiver and redaction keys of P2', () => {
    const config = parseConfig(
      'telemetry:\n  receiver:\n    port: 4318\n    max_body: 1MB\n  redaction: full\n',
    );
    expect(config.telemetry.receiver).toEqual({
      port: 4318,
      max_body: 1024 * 1024,
      reparent: 'session',
    });
    expect(config.telemetry.redaction).toBe('full');
    expect(parseConfig('telemetry:\n  receiver:\n    port: auto\n').telemetry.receiver.port).toBe(
      'auto',
    );
  });

  it('takes the modes of telemetry.vault_warning (N331) and refuses another', () => {
    for (const mode of ['on_change', 'every', 'off'] as const) {
      expect(parseConfig(`telemetry:\n  vault_warning: ${mode}\n`).telemetry.vault_warning).toBe(
        mode,
      );
    }
    expect(() => parseConfig('telemetry:\n  vault_warning: always\n')).toThrow();
  });

  it('takes the modes of telemetry.receiver.reparent (Phase 9, P1) and refuses another', () => {
    expect(
      parseConfig('telemetry:\n  receiver:\n    reparent: session\n').telemetry.receiver.reparent,
    ).toBe('session');
    expect(
      parseConfig("telemetry:\n  receiver:\n    reparent: 'off'\n").telemetry.receiver.reparent,
    ).toBe('off');
    expect(() => parseConfig('telemetry:\n  receiver:\n    reparent: always\n')).toThrow(
      /reparent/,
    );
  });

  it('takes the modes of the spans of the daemon (P4)', () => {
    const spans = (yaml: string) => parseConfig(`telemetry:\n${yaml}`).telemetry.daemon_spans;
    expect(spans('  daemon_spans: off\n')).toEqual({ enabled: 'off', waits: 'all' });
    expect(spans('  daemon_spans: on\n')).toEqual({ enabled: 'on', waits: 'all' });
    expect(spans('  daemon_spans:\n    enabled: off\n    waits: off\n')).toEqual({
      enabled: 'off',
      waits: 'off',
    });
  });

  it('takes the modes of the export (P7)', () => {
    const export_ = (yaml: string) => parseConfig(`telemetry:\n${yaml}`).telemetry;
    for (const mode of ['off', 'prometheus']) {
      expect(export_(`  export: ${mode}\n`).export).toBe(mode);
    }
    const otlp = export_(
      [
        '  export: both',
        '  otlp:',
        '    endpoint: https://collector.example.org:4318',
        '    headers:',
        '      Authorization: otlp.auth',
        '    compression: gzip',
        '    timeout: 3s',
        '    interval: 500ms',
        '    batch: 50',
        '    signals:',
        '      logs: off',
        '    retry:',
        '      retries: 0',
        '      backoff: fixed',
        '      initial: 200ms',
        '      max: 2s',
        '    on_failure: hold',
        '    failure_report: 5m',
        '  prometheus:',
        '    cache_ttl: 1s',
        '',
      ].join('\n'),
    );
    expect(otlp.export).toBe('both');
    expect(otlp.otlp).toEqual({
      endpoint: 'https://collector.example.org:4318',
      protocol: 'http/json',
      headers: { Authorization: 'otlp.auth' },
      compression: 'gzip',
      timeout: 3000,
      interval: 500,
      batch: 50,
      signals: { traces: 'on', metrics: 'on', logs: 'off' },
      retry: { retries: 0, backoff: 'fixed', initial: 200, max: 2000 },
      on_failure: 'hold',
      failure_report: 300_000,
    });
    expect(otlp.prometheus.cache_ttl).toBe(1000);
    // Plain http is fine on this machine, and with no headers anywhere.
    expect(
      export_(
        '  export: otlp\n  otlp:\n    endpoint: http://127.0.0.1:4318\n    headers:\n      X-Key: k\n',
      ).otlp.endpoint,
    ).toBe('http://127.0.0.1:4318');
    expect(
      export_('  export: otlp\n  otlp:\n    endpoint: http://collector.internal:4318\n').otlp
        .endpoint,
    ).toBe('http://collector.internal:4318');
  });

  it('refuses the export that cannot work', () => {
    for (const bad of [
      'telemetry:\n  export: otlp\n',
      'telemetry:\n  export: both\n',
      'telemetry:\n  export: sometimes\n',
      'telemetry:\n  enabled: off\n  export: otlp\n  otlp:\n    endpoint: http://127.0.0.1:4318\n',
      'telemetry:\n  otlp:\n    endpoint: ftp://x\n',
      'telemetry:\n  otlp:\n    endpoint: not a url\n',
      'telemetry:\n  otlp:\n    protocol: http/protobuf\n',
      'telemetry:\n  otlp:\n    protocol: grpc\n',
      'telemetry:\n  otlp:\n    protocol: carrier-pigeon\n',
      'telemetry:\n  otlp:\n    headers:\n      "bad name": k\n',
      'telemetry:\n  otlp:\n    headers:\n      X-Key: "not a key!"\n',
      'telemetry:\n  otlp:\n    endpoint: http://collector.internal:4318\n    headers:\n      X-Key: k\n',
      'telemetry:\n  otlp:\n    compression: brotli\n',
      'telemetry:\n  otlp:\n    batch: 0\n',
      'telemetry:\n  otlp:\n    retry:\n      retries: -1\n',
      'telemetry:\n  otlp:\n    retry:\n      backoff: random\n',
      'telemetry:\n  otlp:\n    on_failure: crash\n',
      'telemetry:\n  otlp:\n    signals:\n      events: on\n',
      'telemetry:\n  prometheus:\n    cache_ttl: soon\n',
      'telemetry:\n  prometheus:\n    other: 1\n',
    ]) {
      expect(() => parseConfig(bad), bad).toThrow(InvalidInput);
    }
    expect(() => parseConfig('telemetry:\n  otlp:\n    protocol: grpc\n')).toThrow(/future modes/);
    // Prometheus alone needs no telemetry base: `/metrics` answers with the telemetry off.
    expect(() => parseConfig('telemetry:\n  enabled: off\n  export: prometheus\n')).not.toThrow();
  });

  it('takes the retention of the raw telemetry and the rotation of daemon.log', () => {
    const config = parseConfig(
      [
        'telemetry:',
        '  retention:',
        '    mode: startup',
        '    interval: 6h',
        '    days: 0',
        '    max_mb: 0',
        '    guard: none',
        'log:',
        '  rotate:',
        '    mode: off',
        '    max_mb: 1',
        '    keep: 0',
        '',
      ].join('\n'),
    );
    expect(config.telemetry.retention).toEqual({
      mode: 'startup',
      interval: 6 * 3_600_000,
      days: 0,
      max_mb: 0,
      guard: 'none',
    });
    expect(config.log.rotate).toEqual({ mode: 'off', max_mb: 1, keep: 0 });
    for (const mode of ['daily', 'startup', 'off']) {
      expect(
        parseConfig(`telemetry:\n  retention:\n    mode: ${mode}\n`).telemetry.retention.mode,
      ).toBe(mode);
    }
    for (const mode of ['size', 'off']) {
      expect(parseConfig(`log:\n  rotate:\n    mode: ${mode}\n`).log.rotate.mode).toBe(mode);
    }
  });

  it('refuses bad values and unknown keys of the retention and the rotation', () => {
    for (const bad of [
      'telemetry:\n  retention:\n    mode: hourly\n',
      'telemetry:\n  retention:\n    interval: often\n',
      'telemetry:\n  retention:\n    days: -1\n',
      'telemetry:\n  retention:\n    days: 1.5\n',
      'telemetry:\n  retention:\n    max_mb: -5\n',
      'telemetry:\n  retention:\n    guard: maybe\n',
      'telemetry:\n  retention:\n    other: 1\n',
      'log:\n  rotate:\n    mode: daily\n',
      'log:\n  rotate:\n    max_mb: 0\n',
      'log:\n  rotate:\n    keep: -1\n',
      'log:\n  rotate:\n    keep: 2.5\n',
      'log:\n  rotate:\n    other: 1\n',
    ]) {
      expect(() => parseConfig(bad), bad).toThrow(InvalidInput);
    }
  });

  it('refuses unknown values and keys', () => {
    for (const bad of [
      'telemetry:\n  enabled: maybe\n',
      'telemetry:\n  synchronous: off\n',
      'telemetry:\n  file: ""\n',
      'telemetry:\n  write:\n    batch: 0\n',
      'telemetry:\n  write:\n    queue_max: 1.5\n',
      'telemetry:\n  write:\n    flush_interval: soon\n',
      'telemetry:\n  clients:\n    codex: maybe\n',
      'telemetry:\n  clients:\n    codex:\n      traces: on\n',
      'telemetry:\n  clients:\n    gemini: on\n',
      'telemetry:\n  receiver:\n    port: 1\n',
      'telemetry:\n  receiver:\n    port: 70000\n',
      'telemetry:\n  receiver:\n    max_body: 0\n',
      'telemetry:\n  receiver:\n    max_body: huge\n',
      'telemetry:\n  receiver:\n    other: 1\n',
      'telemetry:\n  redaction: none\n',
      'telemetry:\n  other: 1\n',
      'telemetry:\n  daemon_spans: maybe\n',
      'telemetry:\n  daemon_spans:\n    waits: some\n',
      'telemetry:\n  daemon_spans:\n    waits: log\n',
      'telemetry:\n  daemon_spans:\n    other: on\n',
      'backup:\n  telemetry: sometimes\n',
    ]) {
      expect(() => parseConfig(bad), bad).toThrow(InvalidInput);
    }
  });
});

describe('plugins.install (Phase 9, P4)', () => {
  it('defaults to every source, with a 5 minute timeout', () => {
    const config = parseConfig('');
    expect(config.plugins.install.sources).toEqual([...PLUGIN_INSTALL_SOURCES]);
    expect(config.plugins.install.timeout).toBe(5 * 60_000);
    expect(config.plugins.install.npm).toBe('auto');
  });

  it('takes the path of npm, and refuses an empty one', () => {
    expect(
      parseConfig('plugins:\n  install:\n    npm: /opt/npm/bin/npm-cli.js\n').plugins.install.npm,
    ).toBe('/opt/npm/bin/npm-cli.js');
    expect(() => parseConfig('plugins:\n  install:\n    npm: ""\n')).toThrow(InvalidInput);
  });

  it('takes a subset of sources, none included, and a duration', () => {
    expect(
      parseConfig('plugins:\n  install:\n    sources: [path]\n').plugins.install.sources,
    ).toEqual(['path']);
    expect(parseConfig('plugins:\n  install:\n    sources: []\n').plugins.install.sources).toEqual(
      [],
    );
    expect(parseConfig('plugins:\n  install:\n    timeout: 30s\n').plugins.install.timeout).toBe(
      30_000,
    );
  });

  it('refuses an unknown source, a repeated one, an unknown key and a bad duration', () => {
    for (const bad of [
      'plugins:\n  install:\n    sources: [ftp]\n',
      'plugins:\n  install:\n    sources: [path, path]\n',
      'plugins:\n  install:\n    other: 1\n',
      'plugins:\n  install:\n    timeout: soon\n',
      'plugins:\n  other: 1\n',
    ]) {
      expect(() => parseConfig(bad), bad).toThrow(InvalidInput);
    }
  });
});

describe('plugins.permissions (Phase 9, P6) [proposta]', () => {
  it('takes each mode of each key', () => {
    const modes: Record<string, readonly string[]> = {
      local_write: PLUGIN_LOCAL_WRITE_MODES,
      network: PLUGIN_NETWORK_MODES,
      external_write: PLUGIN_EXTERNAL_WRITE_MODES,
      external_write_approval: PLUGIN_EXTERNAL_WRITE_APPROVAL_MODES,
      approval_detail: PLUGIN_APPROVAL_DETAIL_MODES,
    };
    for (const [key, values] of Object.entries(modes)) {
      for (const value of values) {
        const { permissions } = parseConfig(
          `plugins:\n  permissions:\n    ${key}: ${value}\n`,
        ).plugins;
        expect(permissions[key as keyof typeof permissions], `${key}: ${value}`).toBe(value);
      }
    }
  });

  it('refuses a value that is no mode, a key that does not exist and a section that is no object', () => {
    for (const bad of [
      'plugins:\n  permissions:\n    local_write: always\n',
      'plugins:\n  permissions:\n    network: true\n',
      'plugins:\n  permissions:\n    external_write_approval: never\n',
      'plugins:\n  permissions:\n    approval_detail: all\n',
      'plugins:\n  permissions:\n    critic: allow\n',
      'plugins:\n  permissions: deny\n',
    ]) {
      expect(() => parseConfig(bad), bad).toThrow(InvalidInput);
    }
  });
});

describe('updates, the application (Phase 10, P8) [proposta]', () => {
  it('takes each mode of each key', () => {
    for (const when of ['idle', 'park', 'next_start']) {
      expect(parseConfig(`updates:\n  apply_when: ${when}\n`).updates.apply_when).toBe(when);
    }
    for (const rollback of ['auto', 'off']) {
      expect(parseConfig(`updates:\n  rollback: ${rollback}\n`).updates.rollback).toBe(rollback);
    }
    for (const flag of [true, false]) {
      expect(
        parseConfig(`updates:\n  backup_before_migration: ${String(flag)}\n`).updates
          .backup_before_migration,
      ).toBe(flag);
    }
    for (const expiry of ['enforce', 'require', 'off']) {
      expect(parseConfig(`updates:\n  manifest_expiry: ${expiry}\n`).updates.manifest_expiry).toBe(
        expiry,
      );
    }
    expect(parseConfig('updates:\n  max_wait: 2h\n').updates.max_wait).toBe(7_200_000);
    expect(parseConfig('updates:\n  health_timeout: 90s\n').updates.health_timeout).toBe(90_000);
  });

  it('refuses what is not a mode and a wait under one second', () => {
    for (const bad of [
      'updates:\n  apply_when: now\n',
      'updates:\n  rollback: maybe\n',
      'updates:\n  backup_before_migration: sometimes\n',
      'updates:\n  max_wait: 500ms\n',
      'updates:\n  max_wait: forever\n',
      'updates:\n  health_timeout: 0s\n',
      'updates:\n  manifest_expiry: sometimes\n',
      'updates:\n  manifest_expiry: true\n',
    ]) {
      expect(() => parseConfig(bad), bad).toThrow(InvalidInput);
    }
  });
});

describe('updates.apply, the repetition of a refused file call (N305) [proposta]', () => {
  it('takes each mode of fs_retry and a timeout between 1s and 5m', () => {
    for (const mode of ['auto', 'always', 'off']) {
      const text = `updates:\n  apply:\n    fs_retry: ${mode}\n`;
      expect(parseConfig(text).updates.apply).toEqual({
        fs_retry: mode,
        fs_retry_timeout: 15_000,
      });
    }
    for (const [text, ms] of [
      ['1s', 1000],
      ['45s', 45_000],
      ['2m', 120_000],
      ['5m', 300_000],
    ] as const) {
      const config = parseConfig(`updates:\n  apply:\n    fs_retry_timeout: ${text}\n`);
      expect(config.updates.apply).toEqual({ fs_retry: 'auto', fs_retry_timeout: ms });
    }
  });

  it('leaves the flat keys of updates as they are', () => {
    const config = parseConfig('updates:\n  rollback: off\n  apply:\n    fs_retry: off\n');
    expect(config.updates).toMatchObject({ rollback: 'off', apply: { fs_retry: 'off' } });
    expect(parseConfig('updates:\n  apply: {}\n').updates.apply.fs_retry_timeout).toBe(15_000);
  });

  it('refuses what is not a mode, a timeout outside 1s to 5m and an unknown key', () => {
    for (const bad of [
      'updates:\n  apply:\n    fs_retry: sometimes\n',
      'updates:\n  apply:\n    fs_retry: true\n',
      'updates:\n  apply:\n    fs_retry_timeout: 999ms\n',
      'updates:\n  apply:\n    fs_retry_timeout: 0s\n',
      'updates:\n  apply:\n    fs_retry_timeout: 301s\n',
      'updates:\n  apply:\n    fs_retry_timeout: 1h\n',
      'updates:\n  apply:\n    fs_retry_timeout: off\n',
      'updates:\n  apply:\n    fs_retry_timeout: forever\n',
      'updates:\n  apply:\n    retries: 3\n',
      'updates:\n  apply: auto\n',
    ]) {
      expect(() => parseConfig(bad), bad).toThrow(InvalidInput);
    }
  });
});

describe('schedule.keep_awake* (Phase 9b, P4; D6/N361) [proposta]', () => {
  it('holds the machine while a workflow runs, checks 500ms and gives 5s by default', () => {
    expect(parseConfig('').schedule).toEqual({
      preset: 'balanced',
      missed: { mode: 'run_once', grace: 60_000, max_moments: 100 },
      overlap: 'skip',
      quota: {},
      check_every: 10_000,
      keep_awake: 'while_running',
      keep_awake_startup_check: 500,
      keep_awake_release_grace: 5000,
      os_trigger: 'next_due',
      unattended_decision: {
        mode: 'wait_then_recommended',
        wait_for: 3_600_000,
        irreversible: 'safe_option',
      },
      budget: { combine: 'min' },
    });
  });

  it('schedule.unattended_decision.mode takes the names of 5.15; the old `recommended` is refused (no alias) [proposta]', () => {
    for (const mode of ['wait_then_recommended', 'pause_notify']) {
      expect(
        parseConfig(`schedule:\n  unattended_decision:\n    mode: ${mode}\n`).schedule
          .unattended_decision.mode,
      ).toBe(mode);
    }
    expect(() => parseConfig('schedule:\n  unattended_decision:\n    mode: recommended\n')).toThrow(
      InvalidInput,
    );
  });

  it('takes each mode, 0 or a duration for the check and a duration for the grace', () => {
    for (const mode of KEEP_AWAKE_MODES) {
      expect(parseConfig(`schedule:\n  keep_awake: ${mode}\n`).schedule.keep_awake).toBe(mode);
    }
    const config = parseConfig(
      'schedule:\n  keep_awake_startup_check: 0\n  keep_awake_release_grace: 2s\n',
    );
    expect(config.schedule.keep_awake_startup_check).toBe(0);
    expect(config.schedule.keep_awake_release_grace).toBe(2000);
    expect(
      parseConfig('schedule:\n  keep_awake_startup_check: 1s\n').schedule.keep_awake_startup_check,
    ).toBe(1000);
  });

  it('refuses what is not a mode, a wait above 1m, a zero grace and an unknown key', () => {
    for (const bad of [
      'schedule:\n  keep_awake: sometimes\n',
      'schedule:\n  keep_awake: true\n',
      'schedule:\n  keep_awake_startup_check: 2m\n',
      'schedule:\n  keep_awake_startup_check: off\n',
      'schedule:\n  keep_awake_release_grace: 0\n',
      'schedule:\n  keep_awake_release_grace: 61s\n',
      'schedule:\n  keep_awake_hold: yes\n',
      'schedule: while_running\n',
    ]) {
      expect(() => parseConfig(bad), bad).toThrow(InvalidInput);
    }
    expect(() => parseConfig('schedule:\n  keep_awake_startup_check: 2m\n')).toThrow(
      /schedule\.keep_awake_startup_check must be 1m or less/,
    );
  });
});

describe('temporaries (N306, continuation) [proposta]', () => {
  it('cleans by pid after one hour by default', () => {
    expect(parseConfig('').temporaries).toEqual({ cleanup: 'pid', max_age: 3_600_000 });
  });

  it('takes each mode and a max_age from 1m to 30d', () => {
    for (const mode of TEMPORARY_CLEANUP_MODES) {
      expect(parseConfig(`temporaries:\n  cleanup: ${mode}\n`).temporaries.cleanup).toBe(mode);
    }
    for (const [text, ms] of [
      ['1m', 60_000],
      ['90m', 5_400_000],
      ['2h', 7_200_000],
      ['30d', 30 * 86_400_000],
    ] as const) {
      const config = parseConfig(`temporaries:\n  cleanup: age\n  max_age: ${text}\n`);
      expect(config.temporaries).toEqual({ cleanup: 'age', max_age: ms });
    }
  });

  it('refuses what is not a mode, an age outside 1m to 30d and an unknown key', () => {
    for (const bad of [
      'temporaries:\n  cleanup: sometimes\n',
      'temporaries:\n  cleanup: true\n',
      'temporaries:\n  max_age: 59s\n',
      'temporaries:\n  max_age: 31d\n',
      'temporaries:\n  max_age: 0s\n',
      'temporaries:\n  max_age: off\n',
      'temporaries:\n  max_age: forever\n',
      'temporaries:\n  wildcard: "*.tmp"\n',
      'temporaries: pid\n',
    ]) {
      expect(() => parseConfig(bad), bad).toThrow(InvalidInput);
    }
    expect(() => parseConfig('temporaries:\n  max_age: 59s\n')).toThrow(/between 1m and 30d/);
  });
});

describe('updates (Phase 10, P7) [proposta]', () => {
  it('has the defaults: auto, stable, GitHub, every 6 hours', () => {
    expect(parseConfig('').updates).toEqual({
      mode: 'auto',
      channel: 'stable',
      source: 'github',
      check_interval: 6 * 3_600_000,
      apply_when: 'idle',
      max_wait: 24 * 3_600_000,
      rollback: 'auto',
      backup_before_migration: true,
      manifest_expiry: 'enforce',
      health_timeout: 60_000,
      elevation: 'prompt',
      elevation_timeout: 120_000,
      apply: { fs_retry: 'auto', fs_retry_timeout: 15_000 },
    });
  });

  it('takes each mode of updates.elevation and a wait between 10s and 30m (P23b) [proposta]', () => {
    for (const mode of ['auto', 'prompt', 'never']) {
      expect(parseConfig(`updates:\n  elevation: ${mode}\n`).updates.elevation).toBe(mode);
    }
    for (const [text, ms] of [
      ['10s', 10_000],
      ['5m', 300_000],
      ['30m', 1_800_000],
    ] as const) {
      expect(
        parseConfig(`updates:\n  elevation_timeout: ${text}\n`).updates.elevation_timeout,
      ).toBe(ms);
    }
    for (const bad of [
      'updates:\n  elevation: always\n',
      'updates:\n  elevation: true\n',
      'updates:\n  elevation_timeout: 9s\n',
      'updates:\n  elevation_timeout: 31m\n',
      'updates:\n  elevation_timeout: off\n',
    ]) {
      expect(() => parseConfig(bad), bad).toThrow(InvalidInput);
    }
    expect(() => parseConfig('updates:\n  elevation_timeout: 9s\n')).toThrow(/between 10s and 30m/);
  });

  it('takes each mode of each key', () => {
    for (const mode of ['auto', 'notify', 'check', 'off']) {
      expect(parseConfig(`updates:\n  mode: ${mode}\n`).updates.mode).toBe(mode);
    }
    for (const channel of ['stable', 'beta']) {
      expect(parseConfig(`updates:\n  channel: ${channel}\n`).updates.channel).toBe(channel);
    }
    expect(parseConfig('updates:\n  check_interval: 30m\n').updates.check_interval).toBe(1_800_000);
    expect(parseConfig('updates:\n  check_interval: off\n').updates.check_interval).toBeNull();
    const own = parseConfig('updates:\n  source: url\n  url: https://updates.example.org/r/\n');
    expect(own.updates).toMatchObject({ source: 'url', url: 'https://updates.example.org/r/' });
    expect(
      parseConfig('updates:\n  source: url\n  url: http://127.0.0.1:8080/r\n').updates.url,
    ).toBe('http://127.0.0.1:8080/r');
  });

  it('refuses what is not a mode, an interval under 5 minutes, and an address that is not safe', () => {
    for (const bad of [
      'updates:\n  mode: now\n',
      'updates:\n  channel: nightly\n',
      'updates:\n  source: ftp\n',
      'updates:\n  check_interval: 1m\n',
      'updates:\n  check_interval: never\n',
      'updates:\n  source: url\n',
      'updates:\n  source: url\n  url: http://updates.example.org/r\n',
      'updates:\n  source: url\n  url: https://user:pw@updates.example.org/r\n',
      'updates:\n  source: url\n  url: https://updates.example.org/r?x=1\n',
      'updates:\n  source: url\n  url: not a url\n',
      'updates:\n  key: abc\n',
      'updates: auto\n',
    ]) {
      expect(() => parseConfig(bad), bad).toThrow(InvalidInput);
    }
  });
});

describe('the security review of Phase 11 (P8b) [proposta]', () => {
  it('has the defaults of the review', () => {
    const config = parseConfig('');
    expect(config.security.attachment_roots).toEqual({
      mode: 'list',
      defaults: ['project', 'worktrees', 'documents', 'downloads'],
      add: [],
    });
    expect(config.shell.node_inline).toBe('deny');
    expect(config.shell.http_get.block_private).toBe('on');
    expect(config.api.idempotency_max_entries).toBe(10_000);
    expect(config.api.max_json_depth).toBe(64);
    expect(config.api.chat.max_tickets).toBe(64);
    expect(config.api.chat.max_sockets).toBe(32);
    expect(config.api.chat.max_queued_messages).toBe(256);
    expect(config.api.chat.client_id_dedupe).toBe('on');
    expect(config.api.chat.client_id_window).toBe(600_000);
    expect(config.api.chat.client_id_max).toBe(1000);
  });

  it('takes each mode of each key', () => {
    for (const mode of ['list', 'any']) {
      expect(
        parseConfig(`security:\n  attachment_roots:\n    mode: ${mode}\n`).security.attachment_roots
          .mode,
      ).toBe(mode);
    }
    expect(
      parseConfig('security:\n  attachment_roots:\n    defaults: [project, downloads]\n').security
        .attachment_roots.defaults,
    ).toEqual(['project', 'downloads']);
    expect(
      parseConfig('security:\n  attachment_roots:\n    defaults: []\n').security.attachment_roots
        .defaults,
    ).toEqual([]);
    expect(
      parseConfig(
        'security:\n  attachment_roots:\n    add: [/srv/shared, "~/Pictures", "C:\\\\Users\\\\x\\\\Desktop", "\\\\\\\\nas\\\\share"]\n',
      ).security.attachment_roots.add,
    ).toEqual(['/srv/shared', '~/Pictures', 'C:\\Users\\x\\Desktop', '\\\\nas\\share']);
    for (const mode of ['deny', 'allow']) {
      expect(parseConfig(`shell:\n  node_inline: ${mode}\n`).shell.node_inline).toBe(mode);
    }
    for (const mode of ['on', 'off']) {
      expect(
        parseConfig(`shell:\n  http_get:\n    block_private: ${mode}\n`).shell.http_get
          .block_private,
      ).toBe(mode);
    }
    const limits = parseConfig(
      'api:\n  idempotency_max_entries: 5\n  max_json_depth: 8\n  chat:\n    max_tickets: 2\n    max_sockets: 3\n    max_queued_messages: 4\n',
    ).api;
    expect(limits).toMatchObject({ idempotency_max_entries: 5, max_json_depth: 8 });
    expect(limits.chat).toMatchObject({ max_tickets: 2, max_sockets: 3, max_queued_messages: 4 });
  });

  it('refuses what is not a mode, a relative root, a ceiling under 1 and unknown keys', () => {
    for (const bad of [
      'security:\n  attachment_roots:\n    mode: some\n',
      'security:\n  attachment_roots:\n    defaults: [desktop]\n',
      'security:\n  attachment_roots:\n    add: [relative/dir]\n',
      'security:\n  attachment_roots:\n    add: [""]\n',
      'security:\n  attachment_roots:\n    add: [~other/x]\n',
      'security:\n  attachment_roots:\n    extra: 1\n',
      'shell:\n  node_inline: maybe\n',
      'shell:\n  http_get:\n    block_private: yes please\n',
      'shell:\n  other: 1\n',
      'api:\n  idempotency_max_entries: 0\n',
      'api:\n  max_json_depth: 0\n',
      'api:\n  chat:\n    max_tickets: 0\n',
      'api:\n  chat:\n    max_sockets: -1\n',
      'api:\n  chat:\n    max_queued_messages: 0\n',
      'api:\n  chat:\n    max_queued_messages: 1.5\n',
    ]) {
      expect(() => parseConfig(bad), bad).toThrow(InvalidInput);
    }
  });
});

describe('bundle_author (Phase 11c, P15)', () => {
  it('defaults: a folder in the data directory, with the code of a plugin allowed', () => {
    expect(parseConfig('').bundle_author).toEqual({
      delivery: 'folder',
      generate_plugin_code: 'on',
      output_dir: 'auto',
    });
  });

  it('takes each key with its modes', () => {
    const text =
      'bundle_author:\n  delivery: pr\n  generate_plugin_code: off\n  output_dir: drafts\n';
    expect(parseConfig(text).bundle_author).toEqual({
      delivery: 'pr',
      generate_plugin_code: 'off',
      output_dir: 'drafts',
    });
  });

  it('refuses what is not a mode, an empty folder and unknown keys', () => {
    for (const bad of [
      'bundle_author:\n  delivery: email\n',
      'bundle_author:\n  generate_plugin_code: maybe\n',
      'bundle_author:\n  output_dir: ""\n',
      'bundle_author:\n  install: true\n',
    ]) {
      expect(() => parseConfig(bad), bad).toThrow(InvalidInput);
    }
  });
});

describe('schedule.os_trigger (Phase 9b, P9)', () => {
  it('is next_due by default and takes the three modes', () => {
    expect(parseConfig('').schedule.os_trigger).toBe('next_due');
    expect(SCHEDULE_OS_TRIGGER_MODES).toEqual(['next_due', 'per_task', 'off']);
    for (const mode of SCHEDULE_OS_TRIGGER_MODES) {
      expect(parseConfig(`schedule:\n  os_trigger: ${mode}\n`).schedule.os_trigger).toBe(mode);
    }
  });

  it('rejects another mode and a key that does not exist, naming the key', () => {
    expect(() => parseConfig('schedule:\n  os_trigger: always\n')).toThrow(/schedule\.os_trigger/);
    expect(() => parseConfig('schedule:\n  os_trigger_mode: off\n')).toThrow(/schedule/);
  });
});

describe('schedule.preset, missed, overlap, quota and check_every (Phase 9b, P6) [proposta]', () => {
  it('have the defaults of the balanced preset, with no window and no max_delay written', () => {
    const { schedule } = parseConfig('');
    expect(schedule.preset).toBe('balanced');
    expect(schedule.missed).toEqual({ mode: 'run_once', grace: 60_000, max_moments: 100 });
    expect(schedule.missed.window).toBeUndefined();
    expect(schedule.overlap).toBe('skip');
    expect(schedule.quota.max_delay).toBeUndefined();
    expect(schedule.check_every).toBe(10_000);
    expect(SCHEDULE_PRESET_NAMES).toEqual(['balanced', 'conservative', 'relaxed']);
    expect(SCHEDULE_MISSED_MODES).toEqual(['run_once', 'skip', 'run_all']);
    expect(SCHEDULE_OVERLAP_MODES).toEqual(['skip', 'queue', 'replace']);
  });

  it('take every mode and every preset', () => {
    for (const preset of SCHEDULE_PRESET_NAMES) {
      expect(parseConfig(`schedule:\n  preset: ${preset}\n`).schedule.preset).toBe(preset);
    }
    for (const mode of SCHEDULE_MISSED_MODES) {
      expect(parseConfig(`schedule:\n  missed:\n    mode: ${mode}\n`).schedule.missed.mode).toBe(
        mode,
      );
    }
    for (const mode of SCHEDULE_OVERLAP_MODES) {
      expect(parseConfig(`schedule:\n  overlap: ${mode}\n`).schedule.overlap).toBe(mode);
    }
  });

  it('take the window, the grace, the max moments, the max delay and the check', () => {
    const config = parseConfig(
      'schedule:\n  missed:\n    window: 3h\n    grace: 30s\n    max_moments: 5\n  quota:\n    max_delay: 90m\n  check_every: 2s\n',
    );
    expect(config.schedule.missed).toEqual({
      window: 3 * 3_600_000,
      mode: 'run_once',
      grace: 30_000,
      max_moments: 5,
    });
    expect(config.schedule.quota.max_delay).toBe(90 * 60_000);
    expect(config.schedule.check_every).toBe(2000);
  });

  it('reads `unlimited` of quota.max_delay as no cap (null)', () => {
    expect(parseConfig('schedule:\n  quota:\n    max_delay: unlimited\n').schedule.quota).toEqual({
      max_delay: null,
    });
  });

  it('reject a bad value and a key that does not exist', () => {
    for (const bad of [
      'schedule:\n  preset: fast\n',
      'schedule:\n  missed:\n    mode: all\n',
      'schedule:\n  missed:\n    max_moments: 0\n',
      'schedule:\n  missed:\n    max_moments: 5000\n',
      'schedule:\n  missed:\n    other: 1\n',
      'schedule:\n  overlap: parallel\n',
      'schedule:\n  quota:\n    max_delay: forever\n',
      'schedule:\n  check_every: 500ms\n',
      'schedule:\n  check_every: 2h\n',
    ]) {
      expect(() => parseConfig(bad), bad).toThrow(InvalidInput);
    }
  });
});

describe('vault.seal_key (Phase 10b, P3a) [proposta]', () => {
  it('is auto by default and reads each mode', () => {
    expect(parseConfig('').vault.seal_key).toBe('auto');
    expect([...VAULT_SEAL_KEY_MODES]).toEqual(['auto', 'user', 'host']);
    for (const mode of VAULT_SEAL_KEY_MODES) {
      expect(parseConfig(`vault:\n  seal_key: ${mode}\n`).vault.seal_key).toBe(mode);
    }
  });

  it('rejects a mode that does not exist', () => {
    expect(() => parseConfig('vault:\n  seal_key: machine\n')).toThrow(InvalidInput);
  });
});

describe('vault.blob_acl (Phase 10b, P3b) [proposta]', () => {
  it('is user_only by default and reads each mode', () => {
    expect(parseConfig('').vault.blob_acl).toBe('user_only');
    expect([...VAULT_BLOB_ACL_MODES]).toEqual(['user_only', 'inherit']);
    for (const mode of VAULT_BLOB_ACL_MODES) {
      expect(parseConfig(`vault:\n  blob_acl: ${mode}\n`).vault.blob_acl).toBe(mode);
    }
  });

  it('rejects a mode that does not exist', () => {
    expect(() => parseConfig('vault:\n  blob_acl: everyone\n')).toThrow(InvalidInput);
  });
});

describe('vault.keychain_access (Phase 10b, P3c) [proposta]', () => {
  it('is security_tool by default and reads each mode', () => {
    expect(parseConfig('').vault.keychain_access).toBe('security_tool');
    expect([...VAULT_KEYCHAIN_ACCESS_MODES]).toEqual(['security_tool', 'any']);
    for (const mode of VAULT_KEYCHAIN_ACCESS_MODES) {
      expect(parseConfig(`vault:\n  keychain_access: ${mode}\n`).vault.keychain_access).toBe(mode);
    }
  });

  it('rejects a mode that does not exist', () => {
    expect(() => parseConfig('vault:\n  keychain_access: user\n')).toThrow(InvalidInput);
  });
});

describe('vault.unlock (Phase 10b, P3) [proposta]', () => {
  it('is service_credential by default, with or without the vault section', () => {
    expect(parseConfig('').vault.unlock).toBe('service_credential');
    expect(parseConfig('vault:\n  other: 1\n').vault.unlock).toBe('service_credential');
    expect([...VAULT_UNLOCK_MODES]).toEqual(['service_credential', 'prompt']);
  });

  it('reads each mode and keeps the keys of the adapters of the vault', () => {
    expect(parseConfig('vault:\n  unlock: prompt\n').vault.unlock).toBe('prompt');
    const config = parseConfig('vault:\n  unlock: service_credential\n  path: secrets.enc\n');
    expect(config.vault).toEqual({
      unlock: 'service_credential',
      seal_key: 'auto',
      keychain_access: 'security_tool',
      blob_acl: 'user_only',
      path: 'secrets.enc',
    });
  });

  it('rejects a mode that does not exist', () => {
    for (const bad of ['vault:\n  unlock: never\n', 'vault:\n  unlock: true\n']) {
      expect(() => parseConfig(bad), bad).toThrow(InvalidInput);
    }
  });
});

describe('the Arquivos panel and show_file (Phase 12, P12b; N376)', () => {
  it('saves only with the demand idle, shows the files of the Actors and hides .git by default', () => {
    const config = parseConfig('');
    expect(config.app.files).toEqual({
      edit: 'idle_only',
      max_size: 8 * 1024 * 1024,
      hidden: ['.git'],
      external: 'frame',
      limits: 'standard',
      pdf_passwords: 'session',
      markdown: 'formatted',
      wrap: 'off',
      zoom: 'auto',
    });
    expect(config.actors).toEqual({ show_file: 'auto', terminal_tools: 'ask' });
  });

  it('takes every mode of app.files.edit and actors.show_file, a size and a list of hidden names', () => {
    for (const mode of ['idle_only', 'always', 'off']) {
      expect(parseConfig(`app:\n  files: { edit: ${mode} }\n`).app.files.edit).toBe(mode);
    }
    for (const mode of ['auto', 'ask', 'off']) {
      expect(parseConfig(`actors:\n  show_file: ${mode}\n`).actors.show_file).toBe(mode);
    }
    const files = parseConfig('app:\n  files: { max_size: 1MB, hidden: [".git", node_modules] }\n')
      .app.files;
    expect(files.max_size).toBe(1_048_576);
    expect(files.hidden).toEqual(['.git', 'node_modules']);
    expect(parseConfig('app:\n  files: { hidden: [] }\n').app.files.hidden).toEqual([]);
  });

  it('takes every viewer mode of app.files (P12c) and refuses one that does not exist', () => {
    const modes = {
      external: ['frame', 'block', 'inline'],
      limits: ['standard', 'strict', 'generous'],
      pdf_passwords: ['session', 'never'],
      markdown: ['formatted', 'source'],
      wrap: ['off', 'on'],
      zoom: ['auto', 'fit-width', 'actual'],
    } as const;
    for (const [key, list] of Object.entries(modes)) {
      for (const mode of list) {
        const files = parseConfig(`app:\n  files: { ${key}: ${mode} }\n`).app.files;
        expect((files as Record<string, unknown>)[key], `${key}: ${mode}`).toBe(mode);
      }
      expect(() => parseConfig(`app:\n  files: { ${key}: nope }\n`), key).toThrow(InvalidInput);
    }
  });

  it('refuses a bad mode, a bad size and an unknown key', () => {
    for (const bad of [
      'app:\n  files: { edit: sometimes }\n',
      'app:\n  files: { max_size: big }\n',
      'app:\n  files: { hidden: [""] }\n',
      'app:\n  files: { other: 1 }\n',
      'actors:\n  show_file: maybe\n',
      'actors:\n  other: 1\n',
    ]) {
      expect(() => parseConfig(bad), bad).toThrow(InvalidInput);
    }
  });
});

describe('the interactive terminal and its tools (Phase 12, P13a) [proposta]', () => {
  it('asks before an Actor runs a command, with the pipe adapter and four sessions', () => {
    const config = parseConfig('');
    expect(config.actors.terminal_tools).toBe('ask');
    expect(config.terminal.session.adapter).toBe('pipe');
    expect(config.terminal.session.max_sessions).toBe(4);
  });

  it('takes every mode of actors.terminal_tools and the keys of terminal.session', () => {
    for (const mode of ['off', 'read', 'ask', 'auto']) {
      expect(parseConfig(`actors:\n  terminal_tools: ${mode}\n`).actors.terminal_tools).toBe(mode);
    }
    const session = parseConfig(
      'terminal:\n  session:\n    max_sessions: 2\n    buffer_size: 64KB\n    keep_exited: 0\n    shell: [/bin/bash, --norc]\n    run_wait: 5s\n    run_timeout: off\n    output_max: 4KB\n',
    ).terminal.session;
    expect(session).toEqual({
      adapter: 'pipe',
      max_sessions: 2,
      buffer_size: 65_536,
      keep_exited: 0,
      shell: ['/bin/bash', '--norc'],
      run_wait: 5000,
      run_timeout: null,
      output_max: 4096,
    });
  });

  it('refuses a bad mode, a size of zero and an unknown key', () => {
    for (const bad of [
      'actors:\n  terminal_tools: maybe\n',
      'terminal:\n  session: { adapter: pty }\n',
      'terminal:\n  session: { max_sessions: 0 }\n',
      'terminal:\n  session: { buffer_size: 0B }\n',
      'terminal:\n  session: { output_max: 0B }\n',
      'terminal:\n  session: { run_wait: soon }\n',
      'terminal:\n  session: { shell: [""] }\n',
      'terminal:\n  session: { other: 1 }\n',
    ]) {
      expect(() => parseConfig(bad), bad).toThrow(InvalidInput);
    }
  });
});

describe('web (Phase 12, P4, N388) [proposta]', () => {
  it('serves from the daemon, opens the browser on its own and keeps a session 12 h', () => {
    const { web } = parseConfig('');
    expect(web.serve).toBe('daemon');
    expect(web.open).toBe('auto');
    expect(web.dist_dir).toBeUndefined();
    expect(web.session).toEqual({ ttl: 12 * 3_600_000, code_ttl: 60_000, max: 8 });
    expect(web.terminal).toEqual({ input: 'auto' });
    expect(parseConfig('web:\n  open: off\n').web.session.ttl).toBe(12 * 3_600_000);
  });

  it('reads each mode, the folder and the times', () => {
    expect([...WEB_SERVE_MODES]).toEqual(['daemon', 'off']);
    expect([...WEB_OPEN_MODES]).toEqual(['auto', 'print', 'off']);
    const config = parseConfig(
      'web:\n  serve: off\n  open: print\n  dist_dir: ~/site\n  session:\n    ttl: 1h\n    code_ttl: 30s\n    max: 2\n  terminal:\n    input: line\n',
    );
    expect(config.web).toEqual({
      serve: 'off',
      open: 'print',
      dist_dir: '~/site',
      session: { ttl: 3_600_000, code_ttl: 30_000, max: 2 },
      terminal: { input: 'line' },
      workflows: { editor: 'sync', graph_fit: 'mockup', graph_max_height: 430 },
      dictation: { partial: 'show', on_stop: 'insert' },
      setup: { git_init: 'ask', first_run: 'auto', project: 'optional' },
      roles: { add_at: 'end', add_accounts: 'signed_in', new_executor: 'only_here' },
      side_chat: { dock: 'auto', context: 'active_tab' },
      about: { curtain: 'auto' },
    });
    expect([...WEB_TERMINAL_INPUT_MODES]).toEqual(['auto', 'line', 'raw']);
    expect(parseConfig('web:\n  terminal:\n    input: raw\n').web.terminal.input).toBe('raw');
  });

  it('web.workflows.editor (P15b, N393): sync by default, graph and yaml by choice', () => {
    expect(parseConfig('').web.workflows).toEqual({
      editor: 'sync',
      graph_fit: 'mockup',
      graph_max_height: 430,
    });
    for (const editor of ['sync', 'graph', 'yaml']) {
      expect(parseConfig(`web:\n  workflows:\n    editor: ${editor}\n`).web.workflows.editor).toBe(
        editor,
      );
    }
    expect(() => parseConfig('web:\n  workflows:\n    editor: both\n')).toThrow(InvalidInput);
    expect(() => parseConfig('web:\n  workflows:\n    extra: 1\n')).toThrow(InvalidInput);
  });

  it('web.workflows.graph_fit and graph_max_height (P21e, N441): mockup and 430 by default, the range is checked', () => {
    for (const graphFit of ['mockup', 'fit']) {
      expect(
        parseConfig(`web:\n  workflows:\n    graph_fit: ${graphFit}\n`).web.workflows.graph_fit,
      ).toBe(graphFit);
    }
    expect(() => parseConfig('web:\n  workflows:\n    graph_fit: shrink\n')).toThrow(InvalidInput);
    for (const height of [120, 430, 2000]) {
      expect(
        parseConfig(`web:\n  workflows:\n    graph_max_height: ${String(height)}\n`).web.workflows
          .graph_max_height,
      ).toBe(height);
    }
    for (const bad of ['119', '2001', '0', '-5', '430.5', 'tall', '"430"']) {
      expect(() => parseConfig(`web:\n  workflows:\n    graph_max_height: ${bad}\n`)).toThrow(
        InvalidInput,
      );
    }
  });

  it('app.dictation (P14): local first by default, the modes, the local engine keys and bad values', () => {
    expect(parseConfig('').app.dictation).toEqual({
      engine: 'auto',
      fallback: 'warn',
      language: 'auto',
      max_duration: 120_000,
      local: { threads: 4, timeout: 60_000, partial_interval: 2_000 },
    });
    for (const engine of ['auto', 'local', 'browser', 'off']) {
      expect(parseConfig(`app:\n  dictation:\n    engine: ${engine}\n`).app.dictation.engine).toBe(
        engine,
      );
    }
    const local = parseConfig(
      'app:\n  dictation:\n    fallback: deny\n    language: pt-BR\n    max_duration: 30s\n    local:\n      binary: /opt/whisper/whisper-cli\n      model: /opt/whisper/ggml-base.bin\n      threads: 2\n      timeout: 20s\n      partial_interval: off\n',
    ).app.dictation;
    expect(local.fallback).toBe('deny');
    expect(local.language).toBe('pt-BR');
    expect(local.max_duration).toBe(30_000);
    expect(local.local).toEqual({
      binary: '/opt/whisper/whisper-cli',
      model: '/opt/whisper/ggml-base.bin',
      threads: 2,
      timeout: 20_000,
      partial_interval: null,
    });
    expect(() => parseConfig('app:\n  dictation:\n    engine: cloud\n')).toThrow(InvalidInput);
    expect(() => parseConfig('app:\n  dictation:\n    fallback: ask\n')).toThrow(InvalidInput);
    expect(() => parseConfig('app:\n  dictation:\n    local:\n      threads: 0\n')).toThrow(
      InvalidInput,
    );
    expect(() => parseConfig('app:\n  dictation:\n    extra: 1\n')).toThrow(InvalidInput);
  });

  it('app.desktop (Phase 13, P5, [proposta]): the defaults, every mode and bad values', () => {
    expect(parseConfig('').app.desktop).toEqual({
      close: 'tray',
      start: 'manual',
      instance: 'single',
      no_service: 'assistant',
      zoom: 'remember',
      gpu: 'auto',
      update_restart: 'idle',
      update_quit_timeout: 60_000,
      update_ask_timeout: 300_000,
      update_poll: 500,
      about: { splash: 'first_run', splash_min: 2_500 },
    });
    const modes = {
      close: ['tray', 'quit'],
      start: ['manual', 'login'],
      instance: ['single', 'multi'],
      no_service: ['assistant', 'message'],
      zoom: ['remember', 'reset'],
      gpu: ['auto', 'off'],
      update_restart: ['idle', 'ask', 'next_start'],
    } as const;
    for (const [key, values] of Object.entries(modes)) {
      for (const value of values) {
        const desktop = parseConfig(`app:\n  desktop:\n    ${key}: ${value}\n`).app
          .desktop as unknown as Record<string, string>;
        expect(desktop[key]).toBe(value);
      }
      expect(() => parseConfig(`app:\n  desktop:\n    ${key}: nope\n`)).toThrow(InvalidInput);
    }
    expect(() => parseConfig('app:\n  desktop:\n    extra: 1\n')).toThrow(InvalidInput);
  });

  it('app.quick_chat (Phase 13, P6c, [proposta]): Ctrl+Alt+K and a new chat by default', () => {
    expect(parseConfig('').app.quick_chat).toEqual({ shortcut: 'Ctrl+Alt+K', target: 'new_chat' });
    const custom = parseConfig(
      'app:\n  quick_chat:\n    shortcut: Cmd+Shift+Space\n    target: last_scenario\n',
    );
    expect(custom.app.quick_chat).toEqual({ shortcut: 'Cmd+Shift+Space', target: 'last_scenario' });
    expect(parseConfig('app:\n  quick_chat:\n    target: ask\n').app.quick_chat).toEqual({
      shortcut: 'Ctrl+Alt+K',
      target: 'ask',
    });
  });

  it('app.quick_chat.shortcut takes `off` in any case and refuses what is not a combination', () => {
    expect(parseConfig('app:\n  quick_chat:\n    shortcut: off\n').app.quick_chat.shortcut).toBe(
      'off',
    );
    expect(parseConfig('app:\n  quick_chat:\n    shortcut: OFF\n').app.quick_chat.shortcut).toBe(
      'off',
    );
    for (const bad of ['"nonsense"', '"Ctrl+"', '"Ctrl+Alt+K+L"', '""', '"Ctrl Alt K"', '42']) {
      expect(() => parseConfig(`app:\n  quick_chat:\n    shortcut: ${bad}\n`), bad).toThrow(
        InvalidInput,
      );
    }
  });

  it('app.quick_chat.target refuses a value out of the three modes, and an unknown key', () => {
    expect(() => parseConfig('app:\n  quick_chat:\n    target: elsewhere\n')).toThrow(InvalidInput);
    expect(() => parseConfig('app:\n  quick_chat:\n    size: big\n')).toThrow(InvalidInput);
  });

  it('app.deep_link (Phase 13, P6b, [proposta]): on by default, off, and bad values', () => {
    expect(parseConfig('').app.deep_link).toBe('on');
    expect(parseConfig('app:\n  deep_link: off\n').app.deep_link).toBe('off');
    expect(parseConfig('app:\n  deep_link: on\n').app.deep_link).toBe('on');
    expect(() => parseConfig('app:\n  deep_link: maybe\n')).toThrow(InvalidInput);
  });

  it('app.desktop.update_*_timeout and update_poll (Phase 13, P8b, [proposta]): durations with limits', () => {
    const desktop = parseConfig(
      'app:\n  desktop:\n    update_quit_timeout: 2m\n    update_ask_timeout: 10m\n    update_poll: 1s\n',
    ).app.desktop;
    expect(desktop.update_quit_timeout).toBe(120_000);
    expect(desktop.update_ask_timeout).toBe(600_000);
    expect(desktop.update_poll).toBe(1_000);
    const edges: Record<string, [string, string]> = {
      update_quit_timeout: ['5s', '30m'],
      update_ask_timeout: ['10s', '1h'],
      update_poll: ['100ms', '10s'],
    };
    for (const [key, [low, high]] of Object.entries(edges)) {
      expect(() => parseConfig(`app:\n  desktop:\n    ${key}: ${low}\n`)).not.toThrow();
      expect(() => parseConfig(`app:\n  desktop:\n    ${key}: ${high}\n`)).not.toThrow();
      expect(() => parseConfig(`app:\n  desktop:\n    ${key}: 1ms\n`)).toThrow(InvalidInput);
      expect(() => parseConfig(`app:\n  desktop:\n    ${key}: 2d\n`)).toThrow(InvalidInput);
      expect(() => parseConfig(`app:\n  desktop:\n    ${key}: soon\n`)).toThrow(InvalidInput);
    }
  });

  it('app.desktop.about.splash_min (Phase 13, P12, N463): 0 to 10s, 2.5s by default', () => {
    const read = (value: string) =>
      parseConfig(`app:\n  desktop:\n    about:\n      splash_min: ${value}\n`).app.desktop.about
        .splash_min;
    expect(read('0')).toBe(0);
    expect(read('0s')).toBe(0);
    expect(read('0ms')).toBe(0);
    expect(read('1ms')).toBe(1);
    expect(read('2500ms')).toBe(2_500);
    expect(read('3s')).toBe(3_000);
    expect(read('10s')).toBe(10_000);
    expect(read('10000ms')).toBe(10_000);
    for (const bad of ['10001ms', '11s', '1m', '-1', 'soon', '1.5s']) {
      expect(() => read(bad), bad).toThrow(InvalidInput);
    }
  });

  it('app.desktop.about.splash (Phase 13, P12, [proposta]): first_run by default, three modes, bad values', () => {
    expect(parseConfig('').app.desktop.about).toEqual({
      splash: 'first_run',
      splash_min: 2_500,
    });
    for (const mode of ['first_run', 'off', 'always']) {
      expect(
        parseConfig(`app:\n  desktop:\n    about:\n      splash: ${mode}\n`).app.desktop.about,
      ).toEqual({ splash: mode, splash_min: 2_500 });
    }
    expect(() => parseConfig('app:\n  desktop:\n    about:\n      splash: never\n')).toThrow(
      InvalidInput,
    );
    expect(() => parseConfig('app:\n  desktop:\n    about:\n      other: 1\n')).toThrow(
      InvalidInput,
    );
  });

  it('web.about.curtain (Phase 13, P12, [proposta]): auto by default, three modes, bad values', () => {
    expect(parseConfig('').web.about).toEqual({ curtain: 'auto' });
    for (const mode of ['auto', 'once', 'off']) {
      expect(parseConfig(`web:\n  about:\n    curtain: ${mode}\n`).web.about.curtain).toBe(mode);
    }
    expect(() => parseConfig('web:\n  about:\n    curtain: always\n')).toThrow(InvalidInput);
    expect(() => parseConfig('web:\n  about:\n    other: 1\n')).toThrow(InvalidInput);
  });

  it('web.dictation (P14, [proposta]): partial and on_stop, defaults, modes and bad values', () => {
    expect(parseConfig('').web.dictation).toEqual({ partial: 'show', on_stop: 'insert' });
    for (const partial of ['show', 'hide']) {
      expect(
        parseConfig(`web:\n  dictation:\n    partial: ${partial}\n`).web.dictation.partial,
      ).toBe(partial);
    }
    for (const onStop of ['insert', 'send', 'discard']) {
      expect(
        parseConfig(`web:\n  dictation:\n    on_stop: ${onStop}\n`).web.dictation.on_stop,
      ).toBe(onStop);
    }
    expect(() => parseConfig('web:\n  dictation:\n    on_stop: ask\n')).toThrow(InvalidInput);
    expect(() => parseConfig('web:\n  dictation:\n    extra: 1\n')).toThrow(InvalidInput);
  });

  it('web.setup.git_init and web.side_chat (P9b, [proposta]): defaults, modes and bad values', () => {
    expect(parseConfig('').web.setup).toEqual({
      git_init: 'ask',
      first_run: 'auto',
      project: 'optional',
    });
    expect(parseConfig('web:\n  setup:\n    project: required\n').web.setup.project).toBe(
      'required',
    );
    expect(() => parseConfig('web:\n  setup:\n    project: never\n')).toThrow(InvalidInput);
    expect(parseConfig('web:\n  setup:\n    first_run: manual\n').web.setup.first_run).toBe(
      'manual',
    );
    expect(() => parseConfig('web:\n  setup:\n    first_run: later\n')).toThrow(InvalidInput);
    expect(parseConfig('').web.side_chat).toEqual({ dock: 'auto', context: 'active_tab' });
    for (const mode of ['ask', 'always', 'never']) {
      expect(parseConfig(`web:\n  setup:\n    git_init: ${mode}\n`).web.setup.git_init).toBe(mode);
    }
    const chat = parseConfig('web:\n  side_chat:\n    dock: tab\n    context: none\n').web
      .side_chat;
    expect(chat).toEqual({ dock: 'tab', context: 'none' });
    expect(() => parseConfig('web:\n  setup:\n    git_init: maybe\n')).toThrow(InvalidInput);
    expect(() => parseConfig('web:\n  side_chat:\n    dock: float\n')).toThrow(InvalidInput);
    expect(() => parseConfig('web:\n  side_chat:\n    context: all\n')).toThrow(InvalidInput);
  });

  it('web.roles (N448, [proposta]): defaults, modes and bad values', () => {
    expect(parseConfig('').web.roles).toEqual({
      add_at: 'end',
      add_accounts: 'signed_in',
      new_executor: 'only_here',
    });
    const roles = parseConfig(
      'web:\n  roles:\n    add_at: start\n    add_accounts: all\n    new_executor: presets\n',
    ).web.roles;
    expect(roles).toEqual({ add_at: 'start', add_accounts: 'all', new_executor: 'presets' });
    expect(() => parseConfig('web:\n  roles:\n    add_at: middle\n')).toThrow(InvalidInput);
    expect(() => parseConfig('web:\n  roles:\n    add_accounts: none\n')).toThrow(InvalidInput);
    expect(() => parseConfig('web:\n  roles:\n    new_executor: always\n')).toThrow(InvalidInput);
    expect(() => parseConfig('web:\n  roles:\n    extra: 1\n')).toThrow(InvalidInput);
  });

  it('rejects a mode that does not exist, a relative folder and a number out of range', () => {
    for (const bad of [
      'web:\n  serve: on\n',
      'web:\n  open: yes_please\n',
      'web:\n  dist_dir: relative/dist\n',
      'web:\n  session:\n    max: 0\n',
      'web:\n  session:\n    ttl: soon\n',
      'web:\n  unknown: 1\n',
      'web:\n  terminal:\n    input: keys\n',
      'web:\n  terminal:\n    other: 1\n',
    ]) {
      expect(() => parseConfig(bad), bad).toThrow(InvalidInput);
    }
  });
});

describe('app.keymap, the keymap of the web (Phase 12, P10; N39)', () => {
  it('starts with the `claude` preset and no override [proposta]', () => {
    expect(parseConfig('').app.keymap).toEqual({ preset: 'claude', digits: 'on', overrides: {} });
  });

  it('takes `digits: on | off` (P10b, N416) and refuses another mode', () => {
    expect(parseConfig('app:\n  keymap: { digits: off }\n').app.keymap.digits).toBe('off');
    expect(() => parseConfig('app:\n  keymap: { digits: maybe }\n')).toThrow(InvalidInput);
  });

  it('takes the three presets and refuses one that does not exist', () => {
    for (const preset of ['claude', 'agents', 'classic']) {
      expect(parseConfig(`app:\n  keymap: { preset: ${preset} }\n`).app.keymap.preset).toBe(preset);
    }
    expect(() => parseConfig('app:\n  keymap: { preset: vim }\n')).toThrow(InvalidInput);
  });

  it('takes an override of an action of the web, a list and the empty list', () => {
    const keymap = parseConfig(
      'app:\n  keymap:\n    overrides:\n      scenarios.rename: Ctrl+Alt+E\n      scenarios.archive: [Ctrl+Alt+Z, Ctrl+Alt+X]\n      navigation.back: []\n',
    ).app.keymap;
    expect(keymap.overrides['scenarios.rename']).toBe('Ctrl+Alt+E');
    expect(keymap.overrides['scenarios.archive']).toEqual(['Ctrl+Alt+Z', 'Ctrl+Alt+X']);
    expect(keymap.overrides['navigation.back']).toEqual([]);
  });

  it('refuses an action neither the web nor the desktop has, a bad combination and a repeated shortcut', () => {
    const bad = [
      'app:\n  keymap:\n    overrides: { not.anAction: Ctrl+Alt+E }\n',
      // An action of the terminal only.
      'app:\n  keymap:\n    overrides: { theme.open: Ctrl+Alt+E }\n',
      'app:\n  keymap:\n    overrides: { scenarios.rename: Banana+E }\n',
      // Ctrl+K is the palette's in `claude`.
      'app:\n  keymap:\n    overrides: { scenarios.rename: Ctrl+K }\n',
    ];
    for (const text of bad) expect(() => parseConfig(text), text).toThrow(InvalidInput);
  });

  it('takes an override of an action of the desktop only, as window.zoomIn (Phase 13, P3b)', () => {
    const keymap = parseConfig(
      'app:\n  keymap:\n    overrides: { window.zoomIn: Ctrl+Alt+Up, app.quit: Ctrl+Alt+Q, edit.undo: [] }\n',
    ).app.keymap;
    expect(keymap.overrides['window.zoomIn']).toBe('Ctrl+Alt+Up');
    expect(keymap.overrides['app.quit']).toBe('Ctrl+Alt+Q');
  });

  it('refuses an override that repeats a shortcut only on the desktop, naming the surface', () => {
    // Ctrl+0 is window.zoomReset on the desktop, and scenarios.rename is on the web too.
    const text = 'app:\n  keymap:\n    overrides: { scenarios.rename: Ctrl+0 }\n';
    expect(() => parseConfig(text)).toThrow(/app\.keymap\.overrides\.scenarios\.rename.*desktop/s);
    // The same repeat among desktop actions.
    expect(() =>
      parseConfig('app:\n  keymap:\n    overrides: { window.zoomIn: Ctrl+0 }\n'),
    ).toThrow(/Ctrl\+0.*desktop/s);
    // A repeat on the web is told on the action of the override, as before.
    expect(() =>
      parseConfig('app:\n  keymap:\n    overrides: { scenarios.rename: Ctrl+K }\n'),
    ).toThrow(/app\.keymap\.overrides\.scenarios\.rename/);
  });

  it('checks the overrides against the chosen preset', () => {
    // Ctrl+B is the sidebar in `claude` and in `classic`, and free in `agents` (there it is Alt+S).
    const text = (preset: string) =>
      `app:\n  keymap:\n    preset: ${preset}\n    overrides: { scenarios.rename: Ctrl+B }\n`;
    expect(() => parseConfig(text('claude'))).toThrow(InvalidInput);
    expect(() => parseConfig(text('classic'))).toThrow(InvalidInput);
    expect(parseConfig(text('agents')).app.keymap.overrides['scenarios.rename']).toBe('Ctrl+B');
  });

  it('does not apply the checks of a terminal: Cmd and bare function keys are fine on the web', () => {
    const keymap = parseConfig(
      'app:\n  keymap:\n    overrides: { scenarios.rename: Cmd+Alt+E, scenarios.copyLink: F8 }\n',
    ).app.keymap;
    expect(keymap.overrides['scenarios.rename']).toBe('Cmd+Alt+E');
  });
});
