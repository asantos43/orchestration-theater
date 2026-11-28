// SPDX-License-Identifier: MPL-2.0
// Shared by the tests of the `agent` step and of the ready workflows only.
import type { JsonValue } from '@otheater/core';
import type { AgentRunPort, AgentRunRequest, AgentRunResult } from './agent.js';

/** What the fake answers for a request: a result, or a function of the request. */
export type FakeAgentReply = AgentRunResult | ((request: AgentRunRequest) => AgentRunResult);

/**
 * An `AgentRunPort` in memory: no session, no client. The replies of a node are queued in order
 * (`reply`, `answer`); a node with no reply left fails with `no_answer`. `hold` makes a node wait
 * until its signal aborts, as an agent that never answers does.
 */
export class FakeAgentRunPort implements AgentRunPort {
  /** Every request that reached the port, in order. */
  readonly requests: AgentRunRequest[] = [];
  /** Every `cancel` that reached the port, in order. */
  readonly cancelled: { readonly key: string; readonly runId: string }[] = [];
  readonly #replies = new Map<string, FakeAgentReply[]>();
  readonly #held = new Set<string>();

  /** Queues what the next visit of `node` gets. */
  reply(node: string, ...replies: FakeAgentReply[]): this {
    this.#replies.set(node, [...(this.#replies.get(node) ?? []), ...replies]);
    return this;
  }

  /** Queues an answer that is the object `value`. */
  answer(node: string, value: Record<string, unknown>): this {
    return this.reply(node, { kind: 'answer', value: value as JsonValue });
  }

  /** The node waits for its signal to abort. */
  hold(node: string): this {
    this.#held.add(node);
    return this;
  }

  run(request: AgentRunRequest, signal: AbortSignal): Promise<AgentRunResult> {
    this.requests.push(request);
    if (this.#held.has(request.node)) {
      return new Promise((resolve) => {
        const abort = (): void => {
          resolve({ kind: 'aborted' });
        };
        if (signal.aborted) abort();
        else signal.addEventListener('abort', abort, { once: true });
      });
    }
    const next = this.#replies.get(request.node)?.shift();
    if (next === undefined) {
      return Promise.resolve({ kind: 'failed', code: 'no_answer', message: 'no reply was queued' });
    }
    try {
      return Promise.resolve(typeof next === 'function' ? next(request) : next);
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  }

  cancel(key: string, runId: string): Promise<void> {
    this.cancelled.push({ key, runId });
    return Promise.resolve();
  }
}
