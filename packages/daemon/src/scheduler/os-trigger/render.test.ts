// SPDX-License-Identifier: MPL-2.0
import type { OsTriggerSpec } from '@otheater/core';
import { describe, expect, it } from 'vitest';
import { renderLaunchdTriggerPlist } from './launchd-trigger.js';
import { renderSystemdTimer, renderSystemdTriggerService } from './systemd-timer.js';
import { ringMinute, utcCalendarText, utcIsoText, zonedMinute } from './time.js';
import { renderTaskTriggerXml } from './windows-task-trigger.js';

/** 2026-11-30 12:00:00 UTC. */
const NOON = Date.UTC(2026, 10, 30, 12, 0, 0);

const SPEC: OsTriggerSpec = {
  id: 'next',
  at: NOON,
  command: { command: '/opt/ot/node', args: ['/opt/ot/cli.js', 'run', '--data-dir', '/data dir'] },
  path: '/usr/bin:/bin',
};

describe('the minute a trigger rings', () => {
  it('rounds up to the minute, never down, and keeps a whole minute as it is', () => {
    expect(ringMinute(NOON)).toBe(NOON);
    expect(ringMinute(NOON + 1)).toBe(NOON + 60_000);
    expect(ringMinute(NOON + 59_999)).toBe(NOON + 60_000);
  });

  it('writes the same absolute moment for systemd and for the Task Scheduler', () => {
    expect(utcCalendarText(NOON + 1)).toBe('2026-11-30 12:01:00 UTC');
    expect(utcIsoText(NOON + 1)).toBe('2026-11-30T12:01:00Z');
  });

  it('reads the wall clock of a time zone for launchd', () => {
    expect(zonedMinute(NOON, 'UTC')).toEqual({ month: 11, day: 30, hour: 12, minute: 0 });
    // São Paulo is UTC-3 (no daylight saving time since 2019).
    expect(zonedMinute(NOON, 'America/Sao_Paulo')).toEqual({
      month: 11,
      day: 30,
      hour: 9,
      minute: 0,
    });
    // The day changes with the zone.
    expect(zonedMinute(Date.UTC(2026, 11, 31, 23, 30), 'Asia/Tokyo')).toEqual({
      month: 1,
      day: 1,
      hour: 8,
      minute: 30,
    });
  });
});

describe('the timer of systemd --user', () => {
  it('holds the absolute moment, wakes the system and catches up after a night off', () => {
    const timer = renderSystemdTimer(SPEC);
    expect(timer).toContain('[Timer]\nOnCalendar=2026-11-30 12:00:00 UTC\n');
    expect(timer).toContain('\nWakeSystem=true\n');
    expect(timer).toContain('\nPersistent=true\n');
    expect(timer).toContain('\nUnit=otheater-run-next.service\n');
    expect(timer).toContain('\nWantedBy=timers.target\n');
  });

  it('uses the prefix it is given, so a real test never meets the product trigger', () => {
    expect(renderSystemdTimer(SPEC, 'ot-test-123-')).toContain('Unit=ot-test-123-next.service');
  });

  it('is the same text for the same moment and another one for another moment', () => {
    expect(renderSystemdTimer(SPEC)).toBe(renderSystemdTimer({ ...SPEC }));
    expect(renderSystemdTimer({ ...SPEC, at: NOON + 60_000 })).not.toBe(renderSystemdTimer(SPEC));
  });

  it('runs `ot run` once, with the quoted arguments and the PATH of the shell', () => {
    const service = renderSystemdTriggerService(SPEC);
    expect(service).toContain('Type=oneshot');
    expect(service).toContain('ExecStart=/opt/ot/node /opt/ot/cli.js run --data-dir "/data dir"\n');
    expect(service).toContain('Environment=PATH=/usr/bin:/bin\n');
    expect(renderSystemdTriggerService({ ...SPEC, path: undefined })).not.toContain('Environment=');
  });
});

describe('the task of the Windows Task Scheduler', () => {
  const xml = renderTaskTriggerXml(SPEC, 'otheater-run-next');

  it('has a single time trigger at the absolute moment and wakes the computer', () => {
    expect(xml).toContain('<TimeTrigger>');
    expect(xml).toContain('<StartBoundary>2026-11-30T12:00:00Z</StartBoundary>');
    expect(xml).toContain('<WakeToRun>true</WakeToRun>');
    expect(xml).toContain('<StartWhenAvailable>true</StartWhenAvailable>');
    expect(xml).not.toContain('<LogonTrigger');
    expect(xml).toContain('<URI>\\otheater-run-next</URI>');
  });

  it('runs as the user with no elevation, hidden, with the arguments quoted', () => {
    expect(xml).toContain('<RunLevel>LeastPrivilege</RunLevel>');
    expect(xml).toContain('<Command>conhost.exe</Command>');
    expect(xml).toContain(
      '<Arguments>--headless /opt/ot/node /opt/ot/cli.js run --data-dir &quot;/data dir&quot;</Arguments>',
    );
  });

  it('carries the fingerprint of its definition, which changes with the moment', () => {
    const mark = /\[def:[0-9a-f]{16}\]/.exec(xml)?.[0];
    expect(mark).toBeDefined();
    const later = renderTaskTriggerXml({ ...SPEC, at: NOON + 60_000 }, 'otheater-run-next');
    expect(/\[def:[0-9a-f]{16}\]/.exec(later)?.[0]).not.toBe(mark);
    expect(renderTaskTriggerXml(SPEC, 'otheater-run-next')).toBe(xml);
  });
});

describe('the LaunchAgent of launchd', () => {
  const plist = renderLaunchdTriggerPlist(SPEC, 'com.otheater.run.next', 'America/Sao_Paulo');

  it('has the label, the program and a calendar interval in the time zone of the machine', () => {
    expect(plist).toContain('<key>Label</key>\n  <string>com.otheater.run.next</string>');
    expect(plist).toContain('<string>/opt/ot/node</string>');
    expect(plist).toContain('<string>/data dir</string>');
    expect(plist).toContain('<key>StartCalendarInterval</key>');
    expect(plist).toContain('<key>Month</key>\n    <integer>11</integer>');
    expect(plist).toContain('<key>Day</key>\n    <integer>30</integer>');
    expect(plist).toContain('<key>Hour</key>\n    <integer>9</integer>');
    expect(plist).toContain('<key>Minute</key>\n    <integer>0</integer>');
  });

  it('does not run at load, carries the PATH and escapes what is XML', () => {
    expect(plist).toContain('<key>RunAtLoad</key>\n  <false/>');
    expect(plist).toContain('<key>PATH</key>\n    <string>/usr/bin:/bin</string>');
    const odd = renderLaunchdTriggerPlist(
      { ...SPEC, command: { command: '/a&b', args: ['<x>'] }, path: undefined },
      'com.otheater.run.next',
      'UTC',
    );
    expect(odd).toContain('<string>/a&amp;b</string>');
    expect(odd).toContain('<string>&lt;x&gt;</string>');
    expect(odd).not.toContain('EnvironmentVariables');
  });
});
