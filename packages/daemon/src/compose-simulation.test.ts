// SPDX-License-Identifier: MPL-2.0
import { existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseWorkflowYaml } from '@otheater/workflows';
import { describe, expect, it } from 'vitest';
import { simulationEnvironment } from './compose.js';
import { parseConfig } from './config.js';
import { READY_WORKFLOWS } from './workflows/definitions/ready-workflows.js';
import { simulateWithFakeAgent } from './workflows/simulate-run.js';
import { VirtualClock } from './workflows/simulation/clock.js';

const folders = (): string[] =>
  readdirSync(tmpdir()).filter((name) => name.startsWith('ot-simulate-'));

describe('simulationEnvironment (the SQLite file of a simulation)', () => {
  it('opens a real store in a folder of its own and deletes the folder at the close', async () => {
    const environment = simulationEnvironment(parseConfig(''));
    const before = new Set(folders());
    const throwaway = await environment.open(new VirtualClock());
    const made = folders().filter((name) => !before.has(name));
    expect(made).toHaveLength(1);
    const dir = join(tmpdir(), made[0] ?? '');
    expect(existsSync(join(dir, 'simulation.db'))).toBe(true);
    expect(await throwaway.store.events.lastId()).toBe(0);
    await throwaway.close();
    expect(existsSync(dir)).toBe(false);
  });

  it('runs a ready workflow over it and leaves nothing behind', async () => {
    const found = READY_WORKFLOWS.find((workflow) => workflow.id === 'github-issues');
    const parsed = parseWorkflowYaml(found?.yaml ?? '');
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const before = new Set(folders());
    const result = await simulateWithFakeAgent(parsed.value, {
      maxSteps: 50,
      onLimit: 'truncate',
      inputs: { issue: 5 },
      environment: simulationEnvironment(parseConfig('')),
    });
    expect(result.ok && result.status).toBe('done');
    expect(result.ok && result.mode).toBe('fake_agent');
    expect(folders().filter((name) => !before.has(name))).toEqual([]);
  });
});
