// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { aboutProblems, DEFAULT_UI_SETTINGS, parseUiSettings } from './settings.js';

describe('parseUiSettings', () => {
  it('gives the documented defaults for anything that is not an object', () => {
    for (const value of [undefined, null, 'tui', 7, [], [1]]) {
      expect(parseUiSettings(value)).toEqual(DEFAULT_UI_SETTINGS);
    }
    expect(DEFAULT_UI_SETTINGS).toEqual({
      locale: 'auto',
      render: {
        keyRender: 'flush',
        maxFps: 30,
        coalesceMs: 16,
        memo: true,
        inkPatches: ['cache', 'grid'],
        historyWindow: 0,
      },
      runtime: { maxSemiSpaceMB: 2, maxOldSpaceMB: undefined, exitGraceMs: 2000 },
      keyboard: { protocol: 'auto' },
      keymap: { preset: 'classic', environment: 'auto', labels: 'caret', overrides: {} },
      tuiLayout: {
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
      },
      trajectories: { open: 'last', keep: 5000, diffLines: 200, follow: 'latest' },
      chat: {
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
      },
      input: DEFAULT_UI_SETTINGS.input,
      overview: { confirm: 'always', recentEvents: 8, hiddenEvents: ['session.update'] },
      usage: {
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
      },
      mouse: 'full',
      theme: 'otheater',
      themePreview: 'live',
      focusBorder: 'thick',
      paletteLayout: 'sections',
      clipboardCopy: 'osc52',
      tuiMouse: { wheelLines: 3, copyMaxBytes: 100_000 },
      setup: {
        open: 'auto',
        readTimeoutMs: 5000,
        reviewNotes: 'grouped',
        modelPick: 'preset',
        effortStart: 'preset',
        executorsInput: 'list',
        executorsLayout: 'table',
      },
      newProject: { repo: 'cwd', type: 'chat', picker: 'browser', hidden: 'hide', favorites: [] },
      sidebar: { finishedPlays: 'collapsed', finishedLimit: 20 },
      login: { browser: 'auto' },
      settingsTab: { limits: 'folded', roles: 'line', modelsAfterLogin: 'empty' },
      workflowsTab: {
        validate: 'typing',
        validateDelayMs: 250,
        activate: 'confirm',
        indent: 2,
        onLibraryChange: 'reload',
      },
      agenda: { historyRows: 10, confirm: 'ask' },
      quota: { show: 'remaining' },
      security: { banner: 'on' },
      about: { splash: 'first_run', art: 'auto', color: 'auto', splashSeconds: 3 },
      bundlePluginHash: 'short',
    });
  });

  it('reads ui.trajectories (snake_case keys, as the daemon writes them) and falls back key by key', () => {
    expect(
      parseUiSettings({ trajectories: { open: 'all', keep: 1000, diff_lines: 50 } }).trajectories,
    ).toEqual({ open: 'all', keep: 1000, diffLines: 50, follow: 'latest' });
    expect(parseUiSettings({ trajectories: { follow: 'direct' } }).trajectories.follow).toBe(
      'direct',
    );
    expect(
      parseUiSettings({ trajectories: { open: 'some', keep: 5, diff_lines: 50 } }).trajectories,
    ).toEqual({ open: 'last', keep: 5000, diffLines: 50, follow: 'latest' });
  });

  it('reads ui.chat and ui.input, and falls back for what is not valid (P12)', () => {
    const settings = parseUiSettings({
      chat: {
        queue: 'hold',
        suggestions: 0,
        decisionFocus: 'sometimes',
        decisionClick: 'select',
        esc: 'off',
        history: 12,
        noScenario: 'notice',
        working: 'text',
        tools: 'expanded',
        turnFooter: 'time',
        options: 'text',
        colors: 'mono',
        links: 'osc8',
        diff: 'plain',
        highlight: 'off',
        bang: 'interactive',
        bangSession: 'keep',
        bangInput: 'line',
      },
      input: { maxVisibleLines: 3 },
    });
    expect(settings.chat).toEqual({
      queue: 'hold',
      suggestions: 0,
      decisionFocus: 'auto',
      decisionClick: 'select',
      esc: 'off',
      directorFooter: 'on',
      history: 12,
      noScenario: 'notice',
      working: 'text',
      markdown: 'director',
      tools: 'expanded',
      turnFooter: 'time',
      options: 'text',
      colors: 'mono',
      links: 'osc8',
      diff: 'plain',
      highlight: 'off',
      bang: 'interactive',
      bangSession: 'keep',
      bangInput: 'line',
    });
    expect(parseUiSettings({ chat: { bang: 'always' } }).chat.bang).toBe('auto');
    expect(parseUiSettings({ chat: { bangSession: 'forever' } }).chat.bangSession).toBe('close');
    expect(parseUiSettings({ chat: { bangInput: 'keys' } }).chat.bangInput).toBe('auto');
    expect(parseUiSettings({ chat: { highlight: 'rainbow' } }).chat.highlight).toBe('on');
    expect(parseUiSettings({ chat: { markdown: 'all' } }).chat.markdown).toBe('all');
    expect(parseUiSettings({ chat: { markdown: 'rich' } }).chat.markdown).toBe('director');
    expect(parseUiSettings({ chat: { working: 'loud' } }).chat.working).toBe('spinner');
    expect(parseUiSettings({ chat: { tools: 'all' } }).chat.tools).toBe('collapsed');
    expect(parseUiSettings({ chat: { turnFooter: 'long' } }).chat.turnFooter).toBe('full');
    expect(parseUiSettings({ chat: { options: 'menu' } }).chat.options).toBe('list');
    expect(parseUiSettings({ chat: { colors: 'neon' } }).chat.colors).toBe('auto');
    expect(parseUiSettings({ chat: { links: 'hover' } }).chat.links).toBe('click');
    expect(parseUiSettings({ chat: { diff: 'off' } }).chat.diff).toBe('off');
    expect(parseUiSettings({ chat: { diff: 'rainbow' } }).chat.diff).toBe('color');
    expect(parseUiSettings({ chat: { directorFooter: 'off' } }).chat.directorFooter).toBe('off');
    expect(parseUiSettings({ chat: { directorFooter: 'maybe' } }).chat.directorFooter).toBe('on');
    expect(parseUiSettings({ chat: { decisionClick: 'double' } }).chat.decisionClick).toBe(
      'answer',
    );
    expect(parseUiSettings({ chat: { history: 500 } }).chat.history).toBe(40);
    expect(parseUiSettings({ chat: { history: 0 } }).chat.history).toBe(0);
    expect(settings.input.maxVisibleLines).toBe(3);
  });

  it('reads ui.keymap and ui.tuiLayout, and falls back for what is not valid', () => {
    const settings = parseUiSettings({
      keymap: {
        preset: 'agents',
        environment: 'none',
        labels: 'plain',
        overrides: { 'app.quit': ['Ctrl+X'], bad: 3 },
      },
      tuiLayout: { sidebarWidth: 40, railWidth: 99, chatStep: 4, scrollStep: 'line' },
    });
    expect(settings.keymap).toEqual({
      preset: 'agents',
      environment: 'none',
      labels: 'plain',
      overrides: { 'app.quit': ['Ctrl+X'] },
    });
    expect(settings.tuiLayout).toMatchObject({
      sidebarWidth: 40,
      railWidth: 5,
      contextWidth: 40,
      chatStep: 4,
      scrollStep: 'line',
    });
    expect(parseUiSettings({ keymap: { preset: 'vim' } }).keymap.preset).toBe('classic');
    expect(parseUiSettings({ keymap: { labels: 'emacs' } }).keymap.labels).toBe('caret');
  });

  it('reads ui.tuiLayout.density and falls back to comfortable', () => {
    expect(parseUiSettings({}).tuiLayout.density).toBe('comfortable');
    expect(parseUiSettings({ tuiLayout: { density: 'compact' } }).tuiLayout.density).toBe(
      'compact',
    );
    expect(parseUiSettings({ tuiLayout: { density: 'tight' } }).tuiLayout.density).toBe(
      'comfortable',
    );
    expect(parseUiSettings({ tuiLayout: { density: 4 } }).tuiLayout.density).toBe('comfortable');
  });

  it('reads ui.tuiLayout.sidebarEdge and falls back to tab', () => {
    expect(parseUiSettings({}).tuiLayout.sidebarEdge).toBe('tab');
    for (const mode of ['tab', 'mouse', 'off'] as const) {
      expect(parseUiSettings({ tuiLayout: { sidebarEdge: mode } }).tuiLayout.sidebarEdge).toBe(
        mode,
      );
    }
    expect(parseUiSettings({ tuiLayout: { sidebarEdge: 'drag' } }).tuiLayout.sidebarEdge).toBe(
      'tab',
    );
    expect(parseUiSettings({ tuiLayout: { sidebarEdge: 1 } }).tuiLayout.sidebarEdge).toBe('tab');
  });

  it('reads ui.tuiLayout.columns, contextColumn and diffView and falls back to the defaults (N403)', () => {
    const base = parseUiSettings({}).tuiLayout;
    expect([base.columns, base.contextColumn, base.diffView]).toEqual(['three', 'auto', 'unified']);
    const set = parseUiSettings({
      tuiLayout: { columns: 'two', contextColumn: 'attention', diffView: 'side_by_side' },
    }).tuiLayout;
    expect([set.columns, set.contextColumn, set.diffView]).toEqual([
      'two',
      'attention',
      'side_by_side',
    ]);
    const bad = parseUiSettings({
      tuiLayout: { columns: 'four', contextColumn: 1, diffView: 'split' },
    }).tuiLayout;
    expect([bad.columns, bad.contextColumn, bad.diffView]).toEqual(['three', 'auto', 'unified']);
  });

  it('reads ui.tuiLayout.quotaForecast and falls back to linear (N403)', () => {
    expect(parseUiSettings({}).tuiLayout.quotaForecast).toBe('linear');
    for (const mode of ['linear', 'recent', 'off'] as const) {
      expect(parseUiSettings({ tuiLayout: { quotaForecast: mode } }).tuiLayout.quotaForecast).toBe(
        mode,
      );
    }
    expect(parseUiSettings({ tuiLayout: { quotaForecast: 'cubic' } }).tuiLayout.quotaForecast).toBe(
      'linear',
    );
  });

  it('keeps ui.tuiLayout.contextWidth inside 24..80 (N403)', () => {
    expect(parseUiSettings({}).tuiLayout.contextWidth).toBe(40);
    expect(parseUiSettings({ tuiLayout: { contextWidth: 30 } }).tuiLayout.contextWidth).toBe(30);
    expect(parseUiSettings({ tuiLayout: { contextWidth: 5 } }).tuiLayout.contextWidth).toBe(40);
    expect(parseUiSettings({ tuiLayout: { contextWidth: 'wide' } }).tuiLayout.contextWidth).toBe(
      40,
    );
  });

  it('reads valid values', () => {
    const settings = parseUiSettings({
      locale: 'pt-BR',
      render: {
        keyRender: 'throttle',
        maxFps: 60,
        coalesceMs: 0,
        memo: false,
        inkPatches: ['grid'],
        historyWindow: 500,
      },
      runtime: { maxSemiSpaceMB: 4, maxOldSpaceMB: 192, exitGraceMs: 500 },
    });
    expect(settings).toEqual({
      locale: 'pt-BR',
      render: {
        keyRender: 'throttle',
        maxFps: 60,
        coalesceMs: 0,
        memo: false,
        inkPatches: ['grid'],
        historyWindow: 500,
      },
      runtime: { maxSemiSpaceMB: 4, maxOldSpaceMB: 192, exitGraceMs: 500 },
      keyboard: DEFAULT_UI_SETTINGS.keyboard,
      keymap: DEFAULT_UI_SETTINGS.keymap,
      tuiLayout: DEFAULT_UI_SETTINGS.tuiLayout,
      trajectories: DEFAULT_UI_SETTINGS.trajectories,
      chat: DEFAULT_UI_SETTINGS.chat,
      input: DEFAULT_UI_SETTINGS.input,
      overview: DEFAULT_UI_SETTINGS.overview,
      usage: DEFAULT_UI_SETTINGS.usage,
      mouse: DEFAULT_UI_SETTINGS.mouse,
      theme: DEFAULT_UI_SETTINGS.theme,
      themePreview: DEFAULT_UI_SETTINGS.themePreview,
      focusBorder: DEFAULT_UI_SETTINGS.focusBorder,
      paletteLayout: DEFAULT_UI_SETTINGS.paletteLayout,
      clipboardCopy: DEFAULT_UI_SETTINGS.clipboardCopy,
      tuiMouse: DEFAULT_UI_SETTINGS.tuiMouse,
      setup: DEFAULT_UI_SETTINGS.setup,
      newProject: DEFAULT_UI_SETTINGS.newProject,
      sidebar: DEFAULT_UI_SETTINGS.sidebar,
      login: DEFAULT_UI_SETTINGS.login,
      settingsTab: DEFAULT_UI_SETTINGS.settingsTab,
      workflowsTab: DEFAULT_UI_SETTINGS.workflowsTab,
      agenda: DEFAULT_UI_SETTINGS.agenda,
      quota: DEFAULT_UI_SETTINGS.quota,
      security: DEFAULT_UI_SETTINGS.security,
      bundlePluginHash: DEFAULT_UI_SETTINGS.bundlePluginHash,
      about: DEFAULT_UI_SETTINGS.about,
    });
  });

  it('reads the mouse keys of P11 and falls back key by key', () => {
    expect(parseUiSettings({}).mouse).toBe('full');
    expect(parseUiSettings({}).clipboardCopy).toBe('osc52');
    expect(parseUiSettings({}).tuiMouse).toEqual({ wheelLines: 3, copyMaxBytes: 100_000 });
    const set = parseUiSettings({
      mouse: 'wheel',
      clipboard: { copy: 'auto' },
      tuiMouse: { wheelLines: 5, copyMaxBytes: 'x' },
    });
    expect(set.mouse).toBe('wheel');
    expect(set.clipboardCopy).toBe('auto');
    expect(set.tuiMouse).toEqual({ wheelLines: 5, copyMaxBytes: 100_000 });
    const bad = parseUiSettings({ mouse: 'some', clipboard: { copy: 'paste' }, tuiMouse: 4 });
    expect(bad.mouse).toBe('full');
    expect(bad.clipboardCopy).toBe('osc52');
    expect(bad.tuiMouse).toEqual(DEFAULT_UI_SETTINGS.tuiMouse);
  });

  it('reads ui.setup of P17 and falls back key by key', () => {
    expect(parseUiSettings({}).setup).toEqual({
      open: 'auto',
      readTimeoutMs: 5000,
      reviewNotes: 'grouped',
      modelPick: 'preset',
      effortStart: 'preset',
      executorsInput: 'list',
      executorsLayout: 'table',
    });
    expect(
      parseUiSettings({
        setup: {
          open: 'never',
          readTimeoutMs: 900,
          reviewNotes: 'all',
          modelPick: 'none',
          effortStart: 'high',
          executorsInput: 'prompt',
          executorsLayout: 'list',
        },
      }).setup,
    ).toEqual({
      open: 'never',
      readTimeoutMs: 900,
      reviewNotes: 'all',
      modelPick: 'none',
      effortStart: 'high',
      executorsInput: 'prompt',
      executorsLayout: 'list',
    });
    // N335: a layout the TUI does not know falls back to table.
    expect(parseUiSettings({ setup: { executorsLayout: 'grid' } }).setup.executorsLayout).toBe(
      'table',
    );
    // N333: a mode of executorsInput the TUI does not know falls back to list.
    expect(parseUiSettings({ setup: { executorsInput: 'some' } }).setup.executorsInput).toBe(
      'list',
    );
    // N324: a mode of modelPick the TUI does not know falls back to preset.
    expect(parseUiSettings({ setup: { modelPick: 'some' } }).setup.modelPick).toBe('preset');
    // N449: a mode of effortStart the TUI does not know falls back to preset.
    expect(parseUiSettings({ setup: { effortStart: 'low' } }).setup.effortStart).toBe('preset');
    // N324: a mode the TUI does not know falls back to grouped.
    expect(parseUiSettings({ setup: { reviewNotes: 'some' } }).setup.reviewNotes).toBe('grouped');
    expect(parseUiSettings({ setup: { open: 'always', readTimeoutMs: 5 } }).setup).toEqual(
      DEFAULT_UI_SETTINGS.setup,
    );
    expect(parseUiSettings({ setup: 3 }).setup).toEqual(DEFAULT_UI_SETTINGS.setup);
  });

  it('reads ui.newProject of P22 and falls back key by key', () => {
    expect(parseUiSettings({}).newProject).toEqual({
      repo: 'cwd',
      type: 'chat',
      picker: 'browser',
      hidden: 'hide',
      favorites: [],
    });
    expect(parseUiSettings({ newProject: { repo: 'git_root' } }).newProject.repo).toBe('git_root');
    expect(parseUiSettings({ newProject: { repo: 'empty' } }).newProject.repo).toBe('empty');
    expect(parseUiSettings({ newProject: { repo: 'home' } }).newProject).toEqual(
      DEFAULT_UI_SETTINGS.newProject,
    );
    expect(parseUiSettings({ newProject: 3 }).newProject).toEqual(DEFAULT_UI_SETTINGS.newProject);
  });

  it('reads ui.newProject of N332 (picker, hidden, favorites) and falls back key by key', () => {
    expect(parseUiSettings({ newProject: { picker: 'path' } }).newProject.picker).toBe('path');
    expect(parseUiSettings({ newProject: { picker: 'tree' } }).newProject.picker).toBe('browser');
    expect(parseUiSettings({ newProject: { hidden: 'show' } }).newProject.hidden).toBe('show');
    expect(parseUiSettings({ newProject: { hidden: 'all' } }).newProject.hidden).toBe('hide');
    expect(
      parseUiSettings({ newProject: { favorites: ['/a', 3, '', '/b'] } }).newProject.favorites,
    ).toEqual(['/a', '/b']);
    expect(parseUiSettings({ newProject: { favorites: '/a' } }).newProject.favorites).toEqual([]);
  });

  it('reads ui.sidebar of P11 and falls back key by key', () => {
    expect(parseUiSettings({}).sidebar).toEqual({ finishedPlays: 'collapsed', finishedLimit: 20 });
    expect(
      parseUiSettings({ sidebar: { finishedPlays: 'expanded', finishedLimit: 5 } }).sidebar,
    ).toEqual({ finishedPlays: 'expanded', finishedLimit: 5 });
    expect(parseUiSettings({ sidebar: { finishedPlays: 'hidden' } }).sidebar.finishedPlays).toBe(
      'hidden',
    );
    expect(
      parseUiSettings({ sidebar: { finishedPlays: 'always', finishedLimit: 0 } }).sidebar,
    ).toEqual(DEFAULT_UI_SETTINGS.sidebar);
    expect(parseUiSettings({ sidebar: 3 }).sidebar).toEqual(DEFAULT_UI_SETTINGS.sidebar);
  });

  it('reads ui.theme and falls back to otheater', () => {
    expect(parseUiSettings({}).theme).toBe('otheater');
    expect(parseUiSettings({ theme: 'terminal' }).theme).toBe('terminal');
    expect(parseUiSettings({ theme: 'otheater' }).theme).toBe('otheater');
    expect(parseUiSettings({ theme: 'solarized' }).theme).toBe('otheater');
    expect(parseUiSettings({ theme: 3 }).theme).toBe('otheater');
  });

  it('reads the light and the automatic theme of N403', () => {
    expect(parseUiSettings({ theme: 'otheater-light' }).theme).toBe('otheater-light');
    expect(parseUiSettings({ theme: 'auto' }).theme).toBe('auto');
  });

  it('reads ui.themePreview, ui.focusBorder and ui.paletteLayout and falls back key by key', () => {
    const set = parseUiSettings({
      themePreview: 'off',
      focusBorder: 'round',
      paletteLayout: 'flat',
    });
    expect(set.themePreview).toBe('off');
    expect(set.focusBorder).toBe('round');
    expect(set.paletteLayout).toBe('flat');
    const bad = parseUiSettings({ themePreview: 'maybe', focusBorder: 'double', paletteLayout: 3 });
    expect(bad.themePreview).toBe('live');
    expect(bad.focusBorder).toBe('thick');
    expect(bad.paletteLayout).toBe('sections');
  });

  it('reads ui.settingsTab and falls back key by key', () => {
    expect(
      parseUiSettings({
        settingsTab: { limits: 'open', roles: 'list', modelsAfterLogin: 'always' },
      }).settingsTab,
    ).toEqual({ limits: 'open', roles: 'list', modelsAfterLogin: 'always' });
    expect(
      parseUiSettings({ settingsTab: { limits: 'shut', modelsAfterLogin: 'never' } }).settingsTab,
    ).toEqual({ limits: 'folded', roles: 'line', modelsAfterLogin: 'empty' });
  });

  it('reads ui.workflowsTab and falls back key by key (P11 of Phase 11b, [proposta])', () => {
    expect(parseUiSettings({}).workflowsTab).toEqual({
      validate: 'typing',
      validateDelayMs: 250,
      activate: 'confirm',
      indent: 2,
      onLibraryChange: 'reload',
    });
    expect(
      parseUiSettings({
        workflowsTab: {
          validate: 'save',
          validateDelayMs: 0,
          activate: 'direct',
          indent: 4,
          onLibraryChange: 'notify',
        },
      }).workflowsTab,
    ).toEqual({
      validate: 'save',
      validateDelayMs: 0,
      activate: 'direct',
      indent: 4,
      onLibraryChange: 'notify',
    });
    expect(
      parseUiSettings({
        workflowsTab: {
          validate: 'never',
          validateDelayMs: -1,
          activate: 3,
          indent: 99,
          onLibraryChange: 'poll',
        },
      }).workflowsTab,
    ).toEqual({
      validate: 'typing',
      validateDelayMs: 250,
      activate: 'confirm',
      indent: 2,
      onLibraryChange: 'reload',
    });
  });

  it('reads ui.agenda and falls back key by key (P12 of Phase 9b, [proposta])', () => {
    expect(parseUiSettings({}).agenda).toEqual({ historyRows: 10, confirm: 'ask' });
    expect(parseUiSettings({ agenda: { historyRows: 30, confirm: 'direct' } }).agenda).toEqual({
      historyRows: 30,
      confirm: 'direct',
    });
    expect(parseUiSettings({ agenda: { historyRows: 0, confirm: 'never' } }).agenda).toEqual({
      historyRows: 10,
      confirm: 'ask',
    });
    expect(parseUiSettings({ agenda: 3 }).agenda.historyRows).toBe(10);
  });

  it('reads ui.quota and falls back to remaining (N330, [proposta])', () => {
    expect(parseUiSettings({}).quota).toEqual({ show: 'remaining' });
    expect(parseUiSettings({ quota: { show: 'used' } }).quota.show).toBe('used');
    expect(parseUiSettings({ quota: { show: 'left' } }).quota.show).toBe('remaining');
    expect(parseUiSettings({ quota: 3 }).quota.show).toBe('remaining');
  });

  it('reads ui.about and falls back key by key (N404, [proposta])', () => {
    expect(parseUiSettings({}).about).toEqual({
      splash: 'first_run',
      art: 'auto',
      color: 'auto',
      splashSeconds: 3,
    });
    expect(
      parseUiSettings({
        about: { splash: 'always', art: 'compact', color: 'ansi16', splashSeconds: 8 },
      }).about,
    ).toEqual({ splash: 'always', art: 'compact', color: 'ansi16', splashSeconds: 8 });
    expect(
      parseUiSettings({ about: { splash: 'sometimes', art: 'full', splashSeconds: 99 } }).about,
    ).toEqual({ splash: 'first_run', art: 'full', color: 'auto', splashSeconds: 3 });
    expect(parseUiSettings({ about: 7 }).about.splash).toBe('first_run');
  });

  it('says which keys of ui.about hold a value that is not known (N404, [proposta])', () => {
    expect(aboutProblems({})).toEqual([]);
    expect(aboutProblems({ about: { splash: 'always', art: 'auto' } })).toEqual([]);
    expect(aboutProblems({ about: { splash: 'once', color: 'rgb', splashSeconds: 0 } })).toEqual([
      'ui.about.splash',
      'ui.about.color',
      'ui.about.splashSeconds',
    ]);
  });

  it('reads ui.security.banner and falls back to on (N334, [proposta])', () => {
    expect(parseUiSettings({}).security).toEqual({ banner: 'on' });
    expect(parseUiSettings({ security: { banner: 'off' } }).security.banner).toBe('off');
    expect(parseUiSettings({ security: { banner: 'hide' } }).security.banner).toBe('on');
    expect(parseUiSettings({ security: 3 }).security.banner).toBe('on');
  });

  it('reads ui.bundle_plugin_hash and falls back to short (P16d, [proposta])', () => {
    expect(parseUiSettings({}).bundlePluginHash).toBe('short');
    expect(parseUiSettings({ bundle_plugin_hash: 'full' }).bundlePluginHash).toBe('full');
    expect(parseUiSettings({ bundle_plugin_hash: 'off' }).bundlePluginHash).toBe('off');
    expect(parseUiSettings({ bundle_plugin_hash: 16 }).bundlePluginHash).toBe(16);
    expect(parseUiSettings({ bundle_plugin_hash: 7 }).bundlePluginHash).toBe('short');
    expect(parseUiSettings({ bundle_plugin_hash: 'long' }).bundlePluginHash).toBe('short');
  });

  it('reads ui.login and falls back to auto', () => {
    expect(parseUiSettings({}).login).toEqual({ browser: 'auto' });
    expect(parseUiSettings({ login: { browser: 'key' } }).login.browser).toBe('key');
    expect(parseUiSettings({ login: { browser: 'off' } }).login.browser).toBe('off');
    expect(parseUiSettings({ login: { browser: 'always' } }).login).toEqual(
      DEFAULT_UI_SETTINGS.login,
    );
    expect(parseUiSettings({ login: 3 }).login).toEqual(DEFAULT_UI_SETTINGS.login);
  });

  it('falls back key by key: a bad value does not spoil the good ones', () => {
    const settings = parseUiSettings({
      locale: 'fr',
      render: { keyRender: 'sometimes', maxFps: 0, memo: 'yes', historyWindow: -1, coalesceMs: 5 },
      runtime: { maxSemiSpaceMB: 1.5, maxOldSpaceMB: 'big', exitGraceMs: -5 },
      unknown: true,
    });
    expect(settings.locale).toBe('auto');
    expect(settings.render).toEqual({ ...DEFAULT_UI_SETTINGS.render, coalesceMs: 5 });
    expect(settings.runtime).toEqual(DEFAULT_UI_SETTINGS.runtime);
  });

  it('ui.keyboard.protocol is auto by default, takes the other modes and falls back on the rest', () => {
    expect(DEFAULT_UI_SETTINGS.keyboard).toEqual({ protocol: 'auto' });
    expect(parseUiSettings({}).keyboard).toEqual({ protocol: 'auto' });
    expect(parseUiSettings({ keyboard: { protocol: 'kitty' } }).keyboard.protocol).toBe('kitty');
    expect(parseUiSettings({ keyboard: { protocol: 'off' } }).keyboard.protocol).toBe('off');
    expect(parseUiSettings({ keyboard: { protocol: 'legacy' } }).keyboard.protocol).toBe('auto');
    expect(parseUiSettings({ keyboard: 'kitty' }).keyboard).toEqual({ protocol: 'auto' });
  });

  it('inkPatches: [] turns the patches off; unknown names are dropped; repeats are merged', () => {
    expect(parseUiSettings({ render: { inkPatches: [] } }).render.inkPatches).toEqual([]);
    expect(
      parseUiSettings({ render: { inkPatches: ['cache', 'bogus', 'cache'] } }).render.inkPatches,
    ).toEqual(['cache']);
    expect(parseUiSettings({ render: { inkPatches: 'cache' } }).render.inkPatches).toEqual([
      'cache',
      'grid',
    ]);
  });

  it('keeps maxOldSpaceMB unset (V8 default) unless it is a sane number', () => {
    for (const value of [0, 8, -4, 1e9, 'x', null]) {
      expect(parseUiSettings({ runtime: { maxOldSpaceMB: value } }).runtime.maxOldSpaceMB).toBe(
        undefined,
      );
    }
    expect(parseUiSettings({ runtime: { maxOldSpaceMB: 16 } }).runtime.maxOldSpaceMB).toBe(16);
  });
});
