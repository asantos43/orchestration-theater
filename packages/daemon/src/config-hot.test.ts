// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { parseConfig } from './config.js';
import { applyHotSections, isHotPath, splitByReload } from './config-hot.js';
import { executionSettingsOf } from './execution/settings.js';

describe('hot reload of the configuration (N188)', () => {
  it('knows the hot sections by the head of the path', () => {
    expect(isHotPath('limits.preset')).toBe(true);
    expect(isHotPath('ui.locale')).toBe(true);
    expect(isHotPath('chat.presence')).toBe(true);
    expect(isHotPath('roles.reviewer.executors')).toBe(true);
    expect(isHotPath('pool.max_sessions')).toBe(false);
    expect(isHotPath('api.idempotency_ttl')).toBe(false);
    // N461: the dedupe of the clientId of the chat is read at the start, so it waits for a restart.
    expect(isHotPath('api.chat.client_id_dedupe')).toBe(false);
    expect(splitByReload(['limits.preset', 'pool.idle', 'ui.locale'])).toEqual({
      hot: ['limits.preset', 'ui.locale'],
      restart: ['pool.idle'],
    });
  });

  it('takes in security.unenforced alone, not the rest of security (N405)', () => {
    expect(isHotPath('security.unenforced')).toBe(true);
    expect(isHotPath('security.catalog_probe')).toBe(false);
    expect(isHotPath('security.min_layers.write_scope')).toBe(false);
    const live = parseConfig('security:\n  unenforced: refuse\n  catalog_probe: allow\n');
    const next = parseConfig('security:\n  unenforced: warn\n  catalog_probe: refuse\n');
    applyHotSections(live, next, ['security.unenforced']);
    expect(live.security.unenforced).toBe('warn');
    expect(live.security.catalog_probe).toBe('allow');
  });

  it('takes in the update keys of app.desktop alone, not the rest of app (Phase 13, P8b)', () => {
    for (const key of [
      'update_restart',
      'update_quit_timeout',
      'update_ask_timeout',
      'update_poll',
    ]) {
      expect(isHotPath(`app.desktop.${key}`), key).toBe(true);
    }
    for (const path of [
      'app.desktop.close',
      'app.desktop.gpu',
      'app.desktop.about.splash',
      'app.desktop.about.splash_min',
      'app.desktop',
      'app.quick_chat.target',
      'app.quick_chat.shortcut',
      'app.quick_chat',
    ]) {
      expect(isHotPath(path), path).toBe(false);
    }
    const live = parseConfig('app:\n  desktop:\n    close: tray\n    update_restart: idle\n');
    const desktop = live.app.desktop;
    const next = parseConfig(
      'app:\n  desktop:\n    close: quit\n    update_restart: ask\n    update_quit_timeout: 2m\n    update_ask_timeout: 10m\n    update_poll: 1s\n',
    );
    applyHotSections(live, next, ['app.desktop.update_restart']);
    expect(live.app.desktop).toBe(desktop);
    expect(live.app.desktop).toMatchObject({
      update_restart: 'ask',
      update_quit_timeout: 120_000,
      update_ask_timeout: 600_000,
      update_poll: 1_000,
      close: 'tray',
    });
  });

  it('takes in the executors and the budget and local blocks of a profile (P23), not the rest of profiles', () => {
    expect(isHotPath('executors.sonnet-high@claude-code/main')).toBe(true);
    expect(isHotPath('executors.on_register')).toBe(true);
    expect(isHotPath('profiles.opencode/minimax.budget.daily_usd')).toBe(true);
    expect(isHotPath('profiles.opencode/local.local')).toBe(true);
    expect(isHotPath('profiles.opencode/minimax.codex_link')).toBe(false);
    expect(isHotPath('profiles.drain.timeout')).toBe(false);
    expect(isHotPath('profiles.shims.mode')).toBe(false);
    expect(isHotPath('profiles.add.login')).toBe(false);
  });

  it('copies the executors and the profile blocks in place, and keeps codex_link and the fixed keys', () => {
    const live = parseConfig(
      'profiles:\n  opencode/a:\n    codex_link: chatgpt\n  opencode/gone:\n    budget: { daily_usd: 5 }\n  drain: { on_timeout: handoff }\n',
    );
    const executors = live.executors;
    const next = parseConfig(
      [
        'executors:',
        '  sonnet-high@claude-code/main: { client: claude-code, profile: main, model: sonnet, effort: high, provider: anthropic }',
        'profiles:',
        '  opencode/a:',
        '    codex_link: other',
        '    budget: { daily_usd: 7 }',
        '  opencode/new:',
        '    local: { server: ollama, url: "http://127.0.0.1:11434" }',
        '  drain: { on_timeout: force }',
        '',
      ].join('\n'),
    );
    applyHotSections(live, next, [
      'executors.sonnet-high@claude-code/main',
      'profiles.opencode/new.local',
    ]);
    expect(executors).toBe(live.executors);
    expect(Object.keys(live.executors.entries)).toEqual(['sonnet-high@claude-code/main']);
    expect(live.profiles.entries['opencode/a']).toMatchObject({
      codex_link: 'chatgpt',
      budget: { daily_usd: 7 },
    });
    expect(live.profiles.entries['opencode/new']?.local?.server).toBe('ollama');
    expect(live.profiles.entries['opencode/gone']).toBeUndefined();
    expect(live.profiles.drain.on_timeout).toBe('handoff');
  });

  it('leaves executors and profiles alone when the hot paths are only the four sections', () => {
    const live = parseConfig('');
    const next = parseConfig(
      'executors:\n  sonnet-high@claude-code/main: { client: claude-code, profile: main, model: sonnet, effort: high, provider: anthropic }\nlimits:\n  preset: persistent\n',
    );
    applyHotSections(live, next, ['limits.preset']);
    expect(live.limits.preset).toBe('persistent');
    expect(live.executors.entries).toEqual({});
  });

  it('copies the hot sections in place and leaves the other ones alone', () => {
    const live = parseConfig(
      'pool:\n  max_sessions: 3\nroles:\n  reviewer:\n    executors: [sonnet-high@claude-code/work, opus-high@claude-code/work]\n',
    );
    const limits = live.limits;
    const next = parseConfig(
      'pool:\n  max_sessions: 9\nlimits:\n  preset: persistent\nroles:\n  reviewer:\n    executors: [opus-high@claude-code/work, sonnet-high@claude-code/work]\n    when_exhausted: wait\n',
    );
    applyHotSections(live, next);
    expect(live.limits.preset).toBe('persistent');
    // The very object the services hold changed, not a copy.
    expect(limits.preset).toBe('persistent');
    expect(live.roles.reviewer?.executors).toEqual([
      'opus-high@claude-code/work',
      'sonnet-high@claude-code/work',
    ]);
    expect(live.roles.reviewer?.when_exhausted).toBe('wait');
    expect(live.pool.max_sessions).toBe(3);
  });

  it('drops a key the new file no longer has', () => {
    const live = parseConfig('roles:\n  reviewer:\n    when_exhausted: wait\n');
    applyHotSections(live, parseConfig(''));
    expect(live.roles.reviewer).toBeUndefined();
  });

  it('shows in the execution settings the limits that were reloaded', () => {
    const live = parseConfig('');
    const settings = executionSettingsOf(live);
    const before = settings.timeoutMs;
    applyHotSections(
      live,
      parseConfig('limits:\n  demand_timeout: 3h\n  demand_timeout_max: 6h\n'),
    );
    expect(settings.timeoutMs).toBe(3 * 60 * 60 * 1000);
    expect(settings.timeoutMs).not.toBe(before);
    expect(settings.timeoutMaxMs).toBe(6 * 60 * 60 * 1000);
  });

  it('takes in the control keys of the layers (P11): config.* and bundles.presets.*', () => {
    expect(isHotPath('config.layers')).toBe(true);
    expect(isHotPath('bundles.presets.apply')).toBe(true);
    expect(isHotPath('bundles.presets.approved')).toBe(true);
    expect(isHotPath('bundles.packages.sources')).toBe(false);
    expect(isHotPath('bundles.sections.presets.max_presets')).toBe(false);
  });

  it('copies bundles.presets in place, and the rest of bundles stays (P11)', () => {
    const live = parseConfig('bundles:\n  packages:\n    activate: always\n');
    const presets = live.bundles.presets;
    const next = parseConfig(
      'bundles:\n  packages:\n    activate: never\n  presets:\n    apply: on_enable\n    approved: ["acme/strict@1.0.0"]\n',
    );
    applyHotSections(live, next, ['bundles.presets.apply']);
    expect(live.bundles.presets.apply).toBe('on_enable');
    expect(live.bundles.presets.approved).toEqual(['acme/strict@1.0.0']);
    expect(presets).toBe(live.bundles.presets);
    expect(live.bundles.packages.activate).toBe('always');
  });

  it('copies config.layers in place (P11)', () => {
    const live = parseConfig('');
    applyHotSections(live, parseConfig('config:\n  layers: [defaults, user]\n'), ['config.layers']);
    expect(live.config.layers).toEqual(['defaults', 'user']);
  });
});
