// SPDX-License-Identifier: MPL-2.0
import { readFile, writeFile } from 'node:fs/promises';
import { FakeClock, InMemorySecretVault, InMemoryStore } from '@otheater/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseConfig } from '../../config.js';
import { startDaemon, type DaemonHandle } from '../../daemon.js';
import { dataPaths } from '../../paths.js';
import { captureLogger, makeTempDataDir, NO_CLIENTS } from '../../test-helpers.js';

/**
 * `POST /v1/executors/effort` (N446) against the daemon as it starts, with no client: what the
 * HTTP layer adds (the path, the body, the codes of the errors). The swap of the lists and the
 * events are in `executors/service.test.ts`, where a catalog can answer.
 */

const ID = 'claude-sonnet-medium@claude-code/main';

let tmp: Awaited<ReturnType<typeof makeTempDataDir>>;
let daemon: DaemonHandle;
let token: string;

async function post(path: string, body: unknown): Promise<{ status: number; text: string }> {
  const response = await fetch(`${daemon.api.url}${path}`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      'idempotency-key': `add-${path}-${JSON.stringify(body)}`,
    },
    body: JSON.stringify(body),
  });
  return { status: response.status, text: await response.text() };
}

async function change(body: unknown): Promise<{ status: number; text: string }> {
  const response = await fetch(`${daemon.api.url}/v1/executors/effort`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      'idempotency-key': 'effort-1',
    },
    body: JSON.stringify(body),
  });
  return { status: response.status, text: await response.text() };
}

beforeEach(async () => {
  tmp = await makeTempDataDir();
  const clock = new FakeClock();
  daemon = await startDaemon({
    dataDir: tmp.dir,
    clientSearch: NO_CLIENTS,
    config: parseConfig('backup:\n  when: manual\n'),
    overrides: { clock, vault: new InMemorySecretVault(), store: new InMemoryStore({ clock }) },
    logger: captureLogger().logger,
    version: '0.0.0-test',
  });
  token = (await readFile(dataPaths(tmp.dir).apiToken, 'utf8')).trim();
  await writeFile(
    dataPaths(tmp.dir).config,
    `backup:\n  when: manual\nexecutors:\n  ${ID}:\n    client: claude-code\n    profile: main\n    model: fake-model\n    effort: medium\n`,
  );
});

afterEach(async () => {
  await daemon.stop();
  await tmp.dispose();
});

describe('POST /v1/executors/effort', () => {
  it('answers 404 not_found for an Executor that is not registered', async () => {
    const answer = await change({ executorId: 'nope-high@claude-code/main', effort: 'low' });
    expect(answer.status, answer.text).toBe(404);
    expect(JSON.parse(answer.text)).toMatchObject({ error: { code: 'not_found' } });
  });

  it('answers 400 invalid_input for an effort the levels do not have and for the same effort', async () => {
    const extreme = await change({ executorId: ID, effort: 'extreme' });
    expect(extreme.status, extreme.text).toBe(400);
    expect(JSON.parse(extreme.text)).toMatchObject({ error: { code: 'invalid_input' } });
    const same = await change({ executorId: ID, effort: 'medium' });
    expect(same.status, same.text).toBe(400);
  });

  it('answers 400 for a body that does not fit the schema', async () => {
    const answer = await change({ executorId: ID });
    expect(answer.status, answer.text).toBe(400);
    expect(JSON.parse(answer.text)).toMatchObject({ error: { code: 'invalid_input' } });
  });
});

describe('POST /v1/executors (N448)', () => {
  it('answers 404 not_found for an account that does not exist', async () => {
    const answer = await post('/v1/executors', {
      profileId: 'claude-code/ghost',
      model: 'fake-model',
    });
    expect(answer.status, answer.text).toBe(404);
    expect(JSON.parse(answer.text)).toMatchObject({ error: { code: 'not_found' } });
  });

  it('answers 400 invalid_input for a body that does not fit the schema', async () => {
    for (const body of [
      { profileId: 'claude-code/main' },
      { profileId: 'claude-code/main', model: 'fake-model', extra: 1 },
      { profileId: 'claude-code/main', model: 'fake-model', presetExpand: 'no' },
    ]) {
      const answer = await post('/v1/executors', body);
      expect(answer.status, answer.text).toBe(400);
      expect(JSON.parse(answer.text)).toMatchObject({ error: { code: 'invalid_input' } });
    }
  });
});
