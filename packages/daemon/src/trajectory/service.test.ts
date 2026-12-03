// SPDX-License-Identifier: MPL-2.0
import {
  integrationBranch,
  NotFound,
  playBranch,
  type DiffText,
  type Vcs,
  type VcsDiff,
} from '@otheater/core';
import { FakeClock, InMemoryStore } from '@otheater/core/testing';
import { describe, expect, it } from 'vitest';
import { parseConfig } from '../config.js';
import { TrajectoryService } from './service.js';

/** The diff of the integration branch of a play (P11 of docs/32), against a store and a Vcs in memory. */

interface DiffCall {
  readonly repo: string;
  readonly base: string;
  readonly head: string;
}

/** A `Vcs` that only answers `diffBetween`, which is all the service asks of it. */
function diffingVcs(answer: () => DiffText, calls: DiffCall[] = []): Vcs {
  const vcs: VcsDiff = {
    diffBetween: (repo, base, head) => {
      calls.push({ repo, base, head });
      return Promise.resolve(answer());
    },
  };
  return vcs as unknown as Vcs;
}

async function rig(options: { readonly vcs?: Vcs | undefined; readonly withRepo?: boolean }) {
  const clock = new FakeClock();
  const store = new InMemoryStore({ clock });
  await store.scenarios.create({
    id: 's1',
    kind: 'project',
    flowId: 'play',
    name: 's1',
    folder: 'work/s1',
  });
  if (options.withRepo !== false) {
    await store.scenarioRepos.put({ scenarioId: 's1', path: '/repo/s1', mainBranch: 'main' });
  }
  await store.plays.create({
    id: 'p1',
    scenarioId: 's1',
    need: 'a need',
    flowId: 'play',
    flowVersion: 1,
    state: 'EXECUTING',
  });
  const config = parseConfig('');
  const service = new TrajectoryService({ store, config: () => config, vcs: options.vcs });
  return { service, config, store };
}

describe('the diff of the integration branch', () => {
  it('is the diff of the integration branch against the branch of the play, in the repository of the scenario', async () => {
    const calls: DiffCall[] = [];
    const { service } = await rig({
      vcs: diffingVcs(() => ({ text: 'diff --git a/x b/x\n+x\n', truncated: false }), calls),
    });
    const answer = await service.integrationDiff('p1');
    expect(answer).toEqual({
      playId: 'p1',
      available: true,
      unavailable: null,
      diff: 'diff --git a/x b/x\n+x\n',
      truncated: false,
    });
    expect(calls).toEqual([
      { repo: '/repo/s1', base: playBranch('p1'), head: integrationBranch('p1') },
    ]);
  });

  it('says the diff was cut when the adapter clipped it', async () => {
    const { service } = await rig({ vcs: diffingVcs(() => ({ text: '+x\n', truncated: true })) });
    expect((await service.integrationDiff('p1')).truncated).toBe(true);
  });

  it('is empty, and still there, when nothing was integrated', async () => {
    const { service } = await rig({ vcs: diffingVcs(() => ({ text: '', truncated: false })) });
    expect(await service.integrationDiff('p1')).toMatchObject({ available: true, diff: '' });
  });

  it('is `no_vcs` without an adapter that shows diffs', async () => {
    const none = await rig({ vcs: undefined });
    expect(await none.service.integrationDiff('p1')).toMatchObject({
      available: false,
      unavailable: 'no_vcs',
    });
    const plain = await rig({ vcs: {} as unknown as Vcs });
    expect(await plain.service.integrationDiff('p1')).toMatchObject({
      available: false,
      unavailable: 'no_vcs',
    });
  });

  it('is `no_repo` when the scenario has no repository', async () => {
    const { service } = await rig({
      vcs: diffingVcs(() => ({ text: '', truncated: false })),
      withRepo: false,
    });
    expect(await service.integrationDiff('p1')).toMatchObject({
      available: false,
      unavailable: 'no_repo',
    });
  });

  it('is `no_branch` when the branch is gone, and passes any other failure on', async () => {
    const gone = await rig({
      vcs: diffingVcs(() => {
        throw new NotFound('no such ref');
      }),
    });
    expect(await gone.service.integrationDiff('p1')).toMatchObject({
      available: false,
      unavailable: 'no_branch',
    });
    const broken = await rig({
      vcs: diffingVcs(() => {
        throw new Error('disk on fire');
      }),
    });
    await expect(broken.service.integrationDiff('p1')).rejects.toThrow('disk on fire');
  });

  it('is `NotFound` for a play that does not exist', async () => {
    const { service } = await rig({ vcs: diffingVcs(() => ({ text: '', truncated: false })) });
    await expect(service.integrationDiff('nope')).rejects.toBeInstanceOf(NotFound);
  });
});

describe('the trajectory of the chat (#568)', () => {
  it('pages the trajectory events whose subject is the scenario, and only them', async () => {
    const { service, store } = await rig({});
    const append = (type: string, playId: string | undefined, attemptId?: string) =>
      store.events.append({
        type,
        schemaVersion: 1,
        payload: {},
        scenarioId: 's1',
        ...(playId === undefined ? {} : { playId }),
        ...(attemptId === undefined ? {} : { attemptId }),
      });
    await append('session.update', 's1', 'director/s1');
    await append('session.update', 'p1', 'p1/a/1');
    await append('chat.message', undefined);
    await append('session.prompt_finished', 's1', 'director/s1');
    await append('session.update', 's1', 'consult/1');

    const first = await service.chatEvents('s1', 0, 2);
    expect(first.items.map((event) => [event.type, event.attemptId])).toEqual([
      ['session.update', 'director/s1'],
      ['session.prompt_finished', 'director/s1'],
    ]);
    expect(first.nextId).not.toBeNull();
    const rest = await service.chatEvents('s1', first.nextId ?? 0, 2);
    expect(rest.items.map((event) => event.attemptId)).toEqual(['consult/1']);
    expect(rest.nextId).toBeNull();
    // The play keeps its own trajectory, without the chat.
    const play = await service.events('p1', 0, 10);
    expect(play.items.map((event) => event.attemptId)).toEqual(['p1/a/1']);
  });

  it('is `NotFound` for a scenario that does not exist, and an empty page for a quiet one', async () => {
    const { service } = await rig({});
    await expect(service.chatEvents('nope', 0, 10)).rejects.toBeInstanceOf(NotFound);
    await expect(service.chatEvents('s1', 0, 10)).resolves.toEqual({ items: [], nextId: null });
  });
});
