// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import {
  FILES_EDIT_MODES,
  FILES_EDIT_REFUSAL_REASONS,
  FilesEditRefusedPayloadSchema,
  FilesOpenedPayloadSchema,
  FilesSavedPayloadSchema,
  FilesShownPayloadSchema,
  SHOW_FILE_MODES,
} from './files-events.js';
import { buildDaemonEvent } from './events.js';

const place = { scenarioId: 's1', playId: 'p1', demandId: 'd1', attemptId: 'a1' };

describe('files events', () => {
  it('accepts files.opened with the path, the type and the size, and builds the event', () => {
    const payload = {
      ...place,
      path: 'src/index.ts',
      mime: 'text/plain',
      size: 120,
      binary: false,
      truncated: false,
    };
    expect(FilesOpenedPayloadSchema.parse(payload)).toEqual(payload);
    expect(buildDaemonEvent('files.opened', payload).type).toBe('files.opened');
  });

  it('refuses a content field in any of the events: no file text is ever logged', () => {
    const opened = {
      ...place,
      path: 'a.txt',
      mime: 'text/plain',
      size: 1,
      binary: false,
      truncated: false,
    };
    expect(FilesOpenedPayloadSchema.safeParse({ ...opened, content: 'secret' }).success).toBe(
      false,
    );
    const saved = { ...place, path: 'a.txt', size: 1, mode: 'idle_only', overwritten: false };
    expect(FilesSavedPayloadSchema.safeParse(saved).success).toBe(true);
    expect(FilesSavedPayloadSchema.safeParse({ ...saved, content: 'secret' }).success).toBe(false);
    const refused = { ...place, path: 'a.txt', reason: 'actor_active', mode: 'idle_only' };
    expect(FilesEditRefusedPayloadSchema.safeParse(refused).success).toBe(true);
    expect(FilesEditRefusedPayloadSchema.safeParse({ ...refused, diff: 'x' }).success).toBe(false);
  });

  it('accepts every refusal reason and every edit mode, and nothing else', () => {
    for (const reason of FILES_EDIT_REFUSAL_REASONS) {
      for (const mode of FILES_EDIT_MODES) {
        expect(
          FilesEditRefusedPayloadSchema.safeParse({ scenarioId: 's1', path: 'a', reason, mode })
            .success,
        ).toBe(true);
      }
    }
    expect(
      FilesEditRefusedPayloadSchema.safeParse({
        scenarioId: 's1',
        path: 'a',
        reason: 'because',
        mode: 'always',
      }).success,
    ).toBe(false);
    expect(
      FilesSavedPayloadSchema.safeParse({
        scenarioId: 's1',
        path: 'a',
        size: 1,
        mode: 'sometimes',
        overwritten: false,
      }).success,
    ).toBe(false);
  });

  it('accepts files.shown with a line, for each outcome and mode, and refuses a line below 1', () => {
    for (const mode of SHOW_FILE_MODES) {
      for (const outcome of ['shown', 'denied', 'disabled'] as const) {
        const payload = { ...place, role: 'actor', path: 'README.md', line: 3, mode, outcome };
        expect(FilesShownPayloadSchema.parse(payload)).toEqual(payload);
      }
    }
    expect(
      FilesShownPayloadSchema.safeParse({
        scenarioId: 's1',
        role: 'actor',
        path: 'a',
        line: 0,
        mode: 'auto',
        outcome: 'shown',
      }).success,
    ).toBe(false);
    expect(
      buildDaemonEvent('files.shown', {
        scenarioId: 's1',
        role: 'actor',
        path: 'a',
        mode: 'auto',
        outcome: 'shown',
      }).type,
    ).toBe('files.shown');
  });
});
