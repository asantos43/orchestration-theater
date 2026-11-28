// SPDX-License-Identifier: MPL-2.0
import {
  CODE_HOST_PORT_VERSION,
  ISSUE_TRACKER_PORT_VERSION,
  type Clock,
  type CodeHost,
  type CodeHostPushTo,
  type CommentOptions,
  type IssueComment,
  type IssueTracker,
  type LabelOptions,
} from '@otheater/core';
import type { SimulationRecorder } from './recorder.js';

/**
 * The code host and the issue tracker of a simulated run (P10f-c; [proposta]). They answer what the
 * steps read with a fixed, open item (an open issue and pull request, a CI run that failed) and
 * only write down what the steps ask them to write: a comment, a label, a push, a pull request, a
 * merge. Nothing leaves the process; there is no network, no git and no token. A caller that wants
 * another answer sets the output of the reading node (`outputs`), as in the dry walk.
 */

/** The `repo` the simulated steps use: it names nothing on disk. */
export const SIMULATED_REPO = 'simulated://repo';

/** The number of the first pull request a simulated play opens. [proposta] */
export const SIMULATED_FIRST_PR = 9001;

export interface SimulatedHosts {
  readonly codeHost: CodeHost & CodeHostPushTo;
  readonly issueTracker: IssueTracker;
}

export function createSimulatedHosts(recorder: SimulationRecorder, clock: Clock): SimulatedHosts {
  let comments = 0;
  const labelsOf = new Map<string, Set<string>>();
  const keyOf = (ref: { readonly number: number }): string => String(ref.number);

  const comment = (kind: 'issue' | 'pr', options: CommentOptions): IssueComment => {
    comments += 1;
    const target = `${kind}#${String(options.number)}`;
    recorder.effect('comment', target, { body: options.body });
    return {
      id: `simulated-comment-${String(comments)}`,
      url: `simulated://${target}/comment/${String(comments)}`,
      createdAt: clock.now(),
    };
  };

  const change = (kind: 'label_add' | 'label_remove', options: LabelOptions): readonly string[] => {
    const set = labelsOf.get(keyOf(options)) ?? new Set<string>(['otheater']);
    for (const label of options.labels) {
      if (kind === 'label_add') set.add(label);
      else set.delete(label);
    }
    labelsOf.set(keyOf(options), set);
    recorder.effect(kind, `#${String(options.number)}`, { labels: [...options.labels] });
    return [...set];
  };

  const issueTracker: IssueTracker = {
    id: 'simulated',
    implements: { port: 'IssueTracker', range: `^${ISSUE_TRACKER_PORT_VERSION}` },
    fetchIssue: (ref) =>
      Promise.resolve({
        number: ref.number,
        url: `simulated://issue#${String(ref.number)}`,
        title: `Simulated issue ${String(ref.number)}`,
        body: 'The text of a simulated issue.',
        state: 'open',
        labels: [...(labelsOf.get(keyOf(ref)) ?? ['otheater'])],
        author: 'simulated-author',
        createdAt: clock.now(),
        updatedAt: clock.now(),
      }),
    listIssues: () => Promise.resolve([]),
    commentOnIssue: (options) => Promise.resolve(comment('issue', options)),
    commentOnPullRequest: (options) => Promise.resolve(comment('pr', options)),
    addLabels: (options) => Promise.resolve(change('label_add', options)),
    removeLabels: (options) => Promise.resolve(change('label_remove', options)),
  };

  let pulls = 0;
  const codeHost: CodeHost & CodeHostPushTo = {
    id: 'simulated',
    implements: { port: 'CodeHost', range: `^${CODE_HOST_PORT_VERSION}` },
    pushRef: (target) => {
      recorder.effect('push', target.branch, { remote: target.remote ?? 'origin' });
      return Promise.resolve('0'.repeat(40));
    },
    pushRefTo: (target) => {
      recorder.effect('push', target.remoteBranch, {
        remote: target.remote ?? 'origin',
        from: target.branch,
      });
      return Promise.resolve('0'.repeat(40));
    },
    // The branch of a simulated pull request is at its head, so a `pr_branch` push goes through.
    remoteRef: (target) =>
      Promise.resolve(target.branch.startsWith('simulated/pr-') ? '2'.repeat(40) : undefined),
    openPullRequest: (options) => {
      const number = SIMULATED_FIRST_PR + pulls;
      pulls += 1;
      recorder.effect('pull_request', `pr#${String(number)}`, {
        head: options.head,
        base: options.base,
        title: options.title,
        draft: options.draft ?? false,
      });
      return Promise.resolve({
        number,
        url: `simulated://pr#${String(number)}`,
        state: 'open',
        headBranch: options.head,
        baseBranch: options.base,
        title: options.title,
        draft: options.draft ?? false,
        createdAt: clock.now(),
      });
    },
    findPullRequest: () => Promise.resolve(undefined),
    mergeBranch: (options) => {
      recorder.effect('merge', options.head, { base: options.base });
      return Promise.resolve({ sha: '1'.repeat(40) });
    },
    isBranchMerged: () => Promise.resolve(false),
    fetchPullRequest: (options) =>
      Promise.resolve({
        number: options.number,
        url: `simulated://pr#${String(options.number)}`,
        state: 'open',
        headBranch: `simulated/pr-${String(options.number)}`,
        baseBranch: 'main',
        title: `Simulated pull request ${String(options.number)}`,
        draft: false,
        createdAt: clock.now(),
        body: 'The text of a simulated pull request.',
        author: 'simulated-author',
        headSha: '2'.repeat(40),
        labels: [...(labelsOf.get(keyOf(options)) ?? [])],
      }),
    fetchCiLog: () =>
      Promise.resolve({
        headSha: '2'.repeat(40),
        runs: [
          {
            id: 'simulated-run-1',
            name: 'simulated-check',
            status: 'completed',
            conclusion: 'failure',
            url: 'simulated://ci/simulated-run-1',
          },
        ],
        log: '== simulated-check (simulated-run-1) ==\nThe log of a simulated failed check.\n',
        truncated: false,
      }),
  };

  return { codeHost, issueTracker };
}
