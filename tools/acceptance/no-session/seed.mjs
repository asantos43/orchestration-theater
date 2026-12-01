// SPDX-License-Identifier: MPL-2.0
/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument -- a plain script: its data comes from JSON or from the daemon at run time, with no types to check against */
// The "before the power goes" step of the acceptance of Phase 10b (P6b; docs/31). A module for the
// `--after-start` flag of `tools/acceptance/chaos-daemon.mjs`, run by the seed daemon of
// `no-session.mjs` (the fake vault, the fault plan `crash-push`):
//
// 1. opens a chat (the scenario that the schedule and the plugin belong to) and saves its id;
// 2. installs the workflow `boot-alert` in the library of the store: two `notify` steps and a limit of
//    one step, so the run stops after the first and the daemon notifies the limit (`limits.exceeded`).
//    That notification is the only one of the daemon that carries a project, so it is the one that
//    reaches the plugins of the scenario;
// 3. sends a play to the chat. The daemon kills itself at the push of the play (the plan), which leaves
//    a play to be resumed by the reconciliation of the boot.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** The workflow the schedule runs. */
export const BOOT_ALERT = {
  id: 'boot-alert',
  version: '1.0.0',
  engine: '>=1 <2',
  limits: { max_steps: 1 },
  nodes: {
    first: { step: 'notify', params: { message: 'the machine came back, nobody logged on' } },
    second: { step: 'notify', params: { message: 'never reached: the limit stops the run first' } },
  },
  edges: ['first -> second', 'second -> done'],
};

export default async function seed({ daemon, runDir }) {
  const { scenarioId } = await daemon.producer.openChat({ repo: join(runDir, 'repo') });
  await daemon.workflowLibrary.install(BOOT_ALERT, { source: 'user' });
  writeFileSync(join(runDir, 'scenario.json'), `${JSON.stringify({ scenarioId })}\n`);
  await daemon.producer.send(
    scenarioId,
    '#ot-play write alpha and beta #outcome:approved no-session',
  );
}
