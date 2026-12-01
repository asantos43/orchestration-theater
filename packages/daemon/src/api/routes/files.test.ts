// SPDX-License-Identifier: MPL-2.0
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-argument -- the answers of the API are read as loose JSON */
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { FakeClock, InMemoryStore } from '@otheater/core/testing';
import type { AttemptRecord } from '@otheater/core';
import type { DaemonId, FilesEditMode } from '@otheater/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { createSilentLogger } from '../../logger.js';
import { WorktreeFiles } from '../../files/service.js';
import { RecoveryGate } from '../../recovery/gate.js';
import { makeTempDataDir, RecordingSituations } from '../../test-helpers.js';
import { ApiServer } from '../server.js';
import { commandRegistrar } from './command.js';
import type { CommandRouteDeps, ReadRouteDeps } from './deps.js';
import { registerFileCommands, registerFileRoutes } from './files.js';
import { IdempotencyCache } from './idempotency.js';

/**
 * The routes of the files of a worktree (Phase 12, P12b): over the real HTTP server (ephemeral
 * port) and the real `WorktreeFiles`, on a real temporary worktree. No client runs: the attempts
 * are records in the in-memory store.
 */

const DAEMON_ID = '3f2b8a52-6a9a-4a0e-9c7e-7d3e0f6a1b11' as DaemonId;
const TOKEN = 'c'.repeat(43);
const SECRET_LOOKING = 'sk-this-must-not-reach-the-events-0123456789';

interface Rig {
  readonly worktree: string;
  readonly outside: string;
  readonly situations: RecordingSituations;
  readonly store: InMemoryStore;
  settings: { edit: FilesEditMode; maxSize: number; hidden: string[] };
  attempt(state: AttemptRecord['state'], attempt?: number): Promise<string>;
  get(path: string): Promise<{ status: number; json: any }>;
  put(body: Record<string, unknown>): Promise<{ status: number; json: any }>;
}

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});

async function makeRig(
  options: { withAttempt?: boolean; withService?: boolean } = {},
): Promise<Rig> {
  const tmp = await makeTempDataDir();
  const worktree = join(tmp.dir, 'worktree');
  const outside = join(tmp.dir, 'outside');
  await mkdir(join(worktree, 'src'), { recursive: true });
  await mkdir(join(worktree, '.git'), { recursive: true });
  await mkdir(outside, { recursive: true });
  await writeFile(join(worktree, 'README.md'), '# Hello\n');
  await writeFile(join(worktree, 'src', 'a.ts'), `export const key = '${SECRET_LOOKING}';\n`);
  await writeFile(join(worktree, 'src', 'b.ts'), 'export const b = 2;\n');
  await writeFile(join(worktree, '.git', 'config'), '[core]\n');
  await writeFile(join(outside, 'secret.txt'), 'outside the worktree');
  await symlink(outside, join(worktree, 'escape'));
  await symlink(join(outside, 'secret.txt'), join(worktree, 'link.txt'));
  const clock = new FakeClock();
  const store = new InMemoryStore({ clock });
  const situations = new RecordingSituations();
  const settings = { edit: 'idle_only' as FilesEditMode, maxSize: 64 * 1024, hidden: ['.git'] };
  const files =
    options.withService === false
      ? undefined
      : new WorktreeFiles({ store, situations, settings: () => settings });
  const gate = new RecoveryGate();
  gate.open();
  const server = await ApiServer.start({
    port: 'auto',
    token: TOKEN,
    tokenMode: 'persistent',
    tokenFile: join(tmp.dir, 'api-token'),
    discoveryFile: join(tmp.dir, 'api.json'),
    daemonId: DAEMON_ID,
    maxBodyBytes: 256 * 1024,
    rejectionWindowMs: 10_000,
    now: () => 1_000_000,
    logger: createSilentLogger(),
    situations,
    gate,
  });
  cleanups.push(async () => {
    await server.stop();
    await tmp.dispose();
  });
  await store.scenarios.create({
    id: 's1',
    kind: 'project',
    flowId: 'play',
    name: 's1',
    folder: tmp.dir,
    baseBranch: 'main',
  });
  await store.plays.create({
    id: 'p1',
    scenarioId: 's1',
    need: 'Do it',
    flowId: 'software',
    flowVersion: 1,
    state: 'EXECUTING',
  });
  registerFileRoutes(server.handlers, { store, files } as unknown as ReadRouteDeps);
  registerFileCommands(
    commandRegistrar(
      server.handlers,
      new IdempotencyCache({ clock, ttlMs: () => 60_000 }),
      createSilentLogger(),
    ),
    { store, files } as unknown as CommandRouteDeps,
  );
  const rig: Rig = {
    worktree,
    outside,
    situations,
    store,
    settings,
    async attempt(state, attempt = 1) {
      const attemptId = `p1/d1/${String(attempt)}`;
      await store.attempts.put({
        attemptId,
        playId: 'p1',
        demandId: 'd1',
        attempt,
        client: 'fake',
        profile: 'one',
        state,
        cause: null,
        sessionId: 'session-1',
        worktree,
        branch: 'attempt/d1',
        lastCheckpoint: null,
        lastCheckpointAt: null,
        lastEventAt: null,
        resumes: 0,
        freeResumes: 0,
      });
      await clock.advance(10);
      return attemptId;
    },
    async get(path) {
      const response = await fetch(`${server.url}${path}`, {
        headers: { authorization: `Bearer ${TOKEN}` },
      });
      return { status: response.status, json: await response.json() };
    },
    async put(body) {
      const response = await fetch(`${server.url}/v1/scenarios/s1/files/content`, {
        method: 'PUT',
        headers: {
          authorization: `Bearer ${TOKEN}`,
          'content-type': 'application/json',
          'idempotency-key': randomUUID(),
        },
        body: JSON.stringify(body),
      });
      return { status: response.status, json: await response.json() };
    },
  };
  if (options.withAttempt !== false) await rig.attempt('completed');
  return rig;
}

const q = (path: string): string => encodeURIComponent(path);

describe('the listing of the files (P12b)', () => {
  it('lists folders first, hides .git and says the target', async () => {
    const rig = await makeRig();
    const list = await rig.get('/v1/scenarios/s1/files');
    expect(list.status).toBe(200);
    expect(list.json.target).toMatchObject({
      playId: 'p1',
      demandId: 'd1',
      attemptId: 'p1/d1/1',
      active: false,
      editMode: 'idle_only',
      editable: true,
      readOnlyReason: null,
    });
    const names = list.json.items.map((item: any) => item.name);
    // A symlink is not a folder here, so it sorts with the files.
    expect(names).toEqual(['src', 'README.md', 'escape', 'link.txt']);
    expect(names).not.toContain('.git');
    const readme = list.json.items.find((item: any) => item.name === 'README.md');
    expect(readme).toMatchObject({ path: 'README.md', kind: 'file', mime: 'text/markdown' });
    expect(JSON.stringify(list.json)).not.toContain(rig.worktree);
  });

  it('lists a subfolder and pages by cursor', async () => {
    const rig = await makeRig();
    const first = await rig.get(`/v1/scenarios/s1/files?path=${q('src')}&limit=1`);
    expect(first.status).toBe(200);
    expect(first.json.path).toBe('src');
    expect(first.json.items.map((item: any) => item.path)).toEqual(['src/a.ts']);
    expect(first.json.nextCursor).not.toBeNull();
    const second = await rig.get(
      `/v1/scenarios/s1/files?path=${q('src')}&limit=1&after=${q(first.json.nextCursor)}`,
    );
    expect(second.json.items.map((item: any) => item.path)).toEqual(['src/b.ts']);
    expect(second.json.nextCursor).toBeNull();
  });

  it('refuses to list a folder that leaves the worktree', async () => {
    const rig = await makeRig();
    for (const path of ['..', '../outside', '%2e%2e', 'src/../..', 'escape', '/etc']) {
      const answer = await rig.get(
        `/v1/scenarios/s1/files?path=${path.includes('%') ? path : q(path)}`,
      );
      expect(answer.status, path).toBe(403);
      expect(answer.json.error.code).toBe('forbidden');
      expect(answer.json.error.details.reason).toBe('outside_worktree');
    }
  });

  it('answers 404 for a missing folder, a hidden one and a scenario with no worktree', async () => {
    const rig = await makeRig();
    expect((await rig.get(`/v1/scenarios/s1/files?path=${q('nope')}`)).status).toBe(404);
    const hidden = await rig.get(`/v1/scenarios/s1/files?path=${q('.git')}`);
    expect(hidden.status).toBe(404);
    expect(hidden.json.error.details.reason).toBe('hidden');
    expect((await rig.get('/v1/scenarios/nope/files')).status).toBe(404);
    const bare = await makeRig({ withAttempt: false });
    const none = await bare.get('/v1/scenarios/s1/files');
    expect(none.status).toBe(404);
    expect(none.json.error.details.reason).toBe('no_worktree');
  });

  it('answers 503 when the daemon has no service', async () => {
    const rig = await makeRig({ withService: false });
    const answer = await rig.get('/v1/scenarios/s1/files');
    expect(answer.status).toBe(503);
    expect(answer.json.error.code).toBe('unavailable');
  });
});

describe('the content of a file (P12b)', () => {
  it('reads a text file with its type, version and editability', async () => {
    const rig = await makeRig();
    const file = await rig.get(`/v1/scenarios/s1/files/content?path=${q('src/b.ts')}`);
    expect(file.status).toBe(200);
    expect(file.json).toMatchObject({
      path: 'src/b.ts',
      name: 'b.ts',
      mime: 'text/typescript',
      kind: 'text',
      binary: false,
      encoding: 'utf8',
      content: 'export const b = 2;\n',
      truncated: false,
      editable: true,
      readOnlyReason: null,
    });
    expect(file.json.version).toMatch(/^[0-9a-f]{24}$/);
    const opened = rig.situations.of('files.opened');
    expect(opened).toHaveLength(1);
    expect(opened[0]).toMatchObject({ scenarioId: 's1', path: 'src/b.ts', binary: false });
  });

  it('never puts the content of a file in an event', async () => {
    const rig = await makeRig();
    await rig.get(`/v1/scenarios/s1/files/content?path=${q('src/a.ts')}`);
    expect(JSON.stringify(rig.situations.recorded)).not.toContain(SECRET_LOOKING);
  });

  it('refuses a path that leaves the worktree: .., %2e%2e, absolute and symlinks', async () => {
    const rig = await makeRig();
    const bad = [
      '../outside/secret.txt',
      '%2e%2e/outside/secret.txt',
      'src/../../outside/secret.txt',
      join(rig.outside, 'secret.txt'),
      'link.txt',
      'escape/secret.txt',
    ];
    for (const path of bad) {
      const raw = path.includes('%') ? path : q(path);
      const answer = await rig.get(`/v1/scenarios/s1/files/content?path=${raw}`);
      expect(answer.status, path).toBe(403);
      expect(answer.json.error.details.reason).toBe('outside_worktree');
      expect(JSON.stringify(answer.json)).not.toContain('outside the worktree');
    }
    expect(rig.situations.of('files.opened')).toHaveLength(0);
  });

  it('answers 404 for a missing file, a folder and a hidden file', async () => {
    const rig = await makeRig();
    expect((await rig.get(`/v1/scenarios/s1/files/content?path=${q('nope.txt')}`)).status).toBe(
      404,
    );
    const folder = await rig.get(`/v1/scenarios/s1/files/content?path=${q('src')}`);
    expect(folder.status).toBe(404);
    expect(folder.json.error.details.reason).toBe('not_a_file');
    const hidden = await rig.get(`/v1/scenarios/s1/files/content?path=${q('.git/config')}`);
    expect(hidden.status).toBe(404);
    expect(hidden.json.error.details.reason).toBe('hidden');
    expect((await rig.get('/v1/scenarios/s1/files/content')).status).toBe(400);
  });

  it('cuts a text over app.files.max_size and makes it read-only', async () => {
    const rig = await makeRig();
    rig.settings.maxSize = 10;
    const file = await rig.get(`/v1/scenarios/s1/files/content?path=${q('src/b.ts')}`);
    expect(file.status).toBe(200);
    expect(file.json.truncated).toBe(true);
    expect(file.json.content).toBe('export con');
    expect(file.json.size).toBe(20);
    expect(file.json).toMatchObject({ editable: false, readOnlyReason: 'too_large' });
  });

  it('answers a binary file in base64, and 413 when it is over the limit', async () => {
    const rig = await makeRig();
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3]);
    await writeFile(join(rig.worktree, 'logo.png'), png);
    await writeFile(join(rig.worktree, 'blob'), Buffer.from([1, 0, 2, 0, 3]));
    const image = await rig.get(`/v1/scenarios/s1/files/content?path=${q('logo.png')}`);
    expect(image.json).toMatchObject({
      kind: 'image',
      binary: true,
      encoding: 'base64',
      mime: 'image/png',
      editable: false,
      readOnlyReason: 'not_text',
    });
    expect(Buffer.from(image.json.content, 'base64').equals(png)).toBe(true);
    const blob = await rig.get(`/v1/scenarios/s1/files/content?path=${q('blob')}`);
    expect(blob.json).toMatchObject({ kind: 'binary', mime: 'application/octet-stream' });
    rig.settings.maxSize = 4;
    const big = await rig.get(`/v1/scenarios/s1/files/content?path=${q('logo.png')}`);
    expect(big.status).toBe(413);
    expect(big.json.error.code).toBe('payload_too_large');
    expect(big.json.error.details.reason).toBe('too_large');
  });

  it('says the file is read-only while an Actor works, and editable when it is off or always', async () => {
    const rig = await makeRig({ withAttempt: false });
    await rig.attempt('executing');
    const busy = await rig.get(`/v1/scenarios/s1/files/content?path=${q('README.md')}`);
    expect(busy.json.target).toMatchObject({ active: true, editable: false });
    expect(busy.json).toMatchObject({ editable: false, readOnlyReason: 'actor_active' });
    rig.settings.edit = 'always';
    const always = await rig.get(`/v1/scenarios/s1/files/content?path=${q('README.md')}`);
    expect(always.json).toMatchObject({ editable: true, readOnlyReason: null });
    rig.settings.edit = 'off';
    const off = await rig.get(`/v1/scenarios/s1/files/content?path=${q('README.md')}`);
    expect(off.json).toMatchObject({ editable: false, readOnlyReason: 'off' });
  });
});

describe('the save of a file (P12b)', () => {
  it('saves a text file when no Actor works and says so in an event, with no content', async () => {
    const rig = await makeRig();
    const answer = await rig.put({ path: 'src/b.ts', content: `// ${SECRET_LOOKING}\n` });
    expect(answer.status).toBe(200);
    expect(answer.json).toMatchObject({ path: 'src/b.ts', overwritten: false });
    expect(await readFile(join(rig.worktree, 'src', 'b.ts'), 'utf8')).toBe(
      `// ${SECRET_LOOKING}\n`,
    );
    const saved = rig.situations.of('files.saved');
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ path: 'src/b.ts', mode: 'idle_only', overwritten: false });
    expect(JSON.stringify(rig.situations.recorded)).not.toContain(SECRET_LOOKING);
  });

  it('refuses with an Actor active under idle_only (409 actor_active) and keeps the file', async () => {
    const rig = await makeRig({ withAttempt: false });
    await rig.attempt('executing');
    const answer = await rig.put({ path: 'README.md', content: 'changed' });
    expect(answer.status).toBe(409);
    expect(answer.json.error).toMatchObject({
      code: 'conflict',
      details: { reason: 'actor_active' },
    });
    expect(await readFile(join(rig.worktree, 'README.md'), 'utf8')).toBe('# Hello\n');
    expect(rig.situations.of('files.edit_refused')).toEqual([
      expect.objectContaining({ path: 'README.md', reason: 'actor_active', mode: 'idle_only' }),
    ]);
    expect(rig.situations.of('files.saved')).toHaveLength(0);
  });

  it('saves with an Actor active when app.files.edit is always', async () => {
    const rig = await makeRig({ withAttempt: false });
    await rig.attempt('executing');
    rig.settings.edit = 'always';
    const answer = await rig.put({ path: 'README.md', content: 'changed' });
    expect(answer.status).toBe(200);
    expect(await readFile(join(rig.worktree, 'README.md'), 'utf8')).toBe('changed');
  });

  it('refuses every save when app.files.edit is off (403)', async () => {
    const rig = await makeRig();
    rig.settings.edit = 'off';
    const answer = await rig.put({ path: 'README.md', content: 'changed' });
    expect(answer.status).toBe(403);
    expect(answer.json.error.details.reason).toBe('off');
    expect(rig.situations.of('files.edit_refused')).toEqual([
      expect.objectContaining({ reason: 'off', mode: 'off' }),
    ]);
  });

  it('refuses a save outside the worktree, and writes nothing there', async () => {
    const rig = await makeRig();
    for (const path of ['../outside/new.txt', 'link.txt', 'escape/secret.txt', '/tmp/x']) {
      const answer = await rig.put({ path, content: 'pwned' });
      expect(answer.status, path).toBe(403);
      expect(answer.json.error.details.reason).toBe('outside_worktree');
    }
    expect(await readFile(join(rig.outside, 'secret.txt'), 'utf8')).toBe('outside the worktree');
    expect(rig.situations.of('files.edit_refused')).toHaveLength(4);
  });

  it('refuses a hidden file, a missing file, a folder and a binary file', async () => {
    const rig = await makeRig();
    await writeFile(join(rig.worktree, 'logo.png'), Buffer.from([0x89, 0, 1]));
    const hidden = await rig.put({ path: '.git/config', content: 'x' });
    expect(hidden.status).toBe(404);
    expect(hidden.json.error.details.reason).toBe('hidden');
    const missing = await rig.put({ path: 'nope.txt', content: 'x' });
    expect(missing.status).toBe(404);
    expect(missing.json.error.details.reason).toBe('not_a_file');
    const folder = await rig.put({ path: 'src', content: 'x' });
    expect(folder.status).toBe(404);
    const binary = await rig.put({ path: 'logo.png', content: 'x' });
    expect(binary.status).toBe(409);
    expect(binary.json.error.details.reason).toBe('not_text');
  });

  it('refuses a text over app.files.max_size (413)', async () => {
    const rig = await makeRig();
    rig.settings.maxSize = 8;
    const answer = await rig.put({ path: 'README.md', content: 'x'.repeat(9) });
    expect(answer.status).toBe(413);
    expect(answer.json.error.details).toMatchObject({ reason: 'too_large', limit: 8 });
  });

  it('detects a file changed on disk by the expected version, and overwrites on request', async () => {
    const rig = await makeRig();
    const opened = await rig.get(`/v1/scenarios/s1/files/content?path=${q('README.md')}`);
    await writeFile(join(rig.worktree, 'README.md'), '# Changed elsewhere\n');
    const stale = await rig.put({
      path: 'README.md',
      content: 'mine',
      expectedVersion: opened.json.version,
    });
    expect(stale.status).toBe(409);
    expect(stale.json.error.details.reason).toBe('changed_on_disk');
    expect(await readFile(join(rig.worktree, 'README.md'), 'utf8')).toBe('# Changed elsewhere\n');
    const forced = await rig.put({
      path: 'README.md',
      content: 'mine',
      expectedVersion: opened.json.version,
      overwrite: true,
    });
    expect(forced.status).toBe(200);
    expect(forced.json.overwritten).toBe(true);
    const next = await rig.put({
      path: 'README.md',
      content: 'again',
      expectedVersion: forced.json.version,
    });
    expect(next.status).toBe(200);
    expect(next.json.overwritten).toBe(false);
  });

  it('rejects a body with a field it does not know (400)', async () => {
    const rig = await makeRig();
    const answer = await rig.put({ path: 'README.md', content: 'x', mode: 'force' });
    expect(answer.status).toBe(400);
  });
});
