// SPDX-License-Identifier: MPL-2.0
import type { McpElicitationAnsweredPayload } from '@otheater/protocol';
import type { AskApproval } from '../browser/approval.js';
import type { SituationSink } from '../situations.js';
import { askProducerToApprove, type ApprovalOutcome } from './approval.js';
import type {
  PluginElicitationHandler,
  PluginElicitationRequest,
  PluginElicitationResult,
} from './mcp-client.js';

/**
 * The elicitation of a plugin server (`elicitation/create`, Phase 11c, P13, N336, the owner's
 * decision of 2026-11-29): a server that needs input in the middle of a call asks the Producer, and
 * not the client that called the tool (the clients do not answer it: P1 spike). The question is a
 * card of the same approval queue as the plugin tools, `Allow` or `Deny`.
 *
 * [proposta] What a yes and a no can answer: the consent a `url` request and a `form` with nothing
 * to fill ask for. A `form` with required fields is declined, because a card has no field to fill;
 * the server is told `decline`, and the event says `unsupported`. Nobody to ask is `cancel`.
 */

/** What a call that waits on one plugin of one project gets told (the MCP task goes `input_required`). */
export type ElicitationWatcher = (state: 'asked' | 'answered') => void;

export interface PluginElicitationsOptions {
  /** The queue the Producer answers on; read at each question (the daemon binds it late). */
  readonly ask: () => AskApproval | undefined;
  /** Where `mcp.elicitation.answered` goes. */
  readonly situations: () => SituationSink | undefined;
}

type ElicitationReason = McpElicitationAnsweredPayload['reason'];

const OUTCOME_OF: Record<
  ApprovalOutcome,
  { readonly action: PluginElicitationResult['action']; readonly reason: ElicitationReason }
> = {
  approved: { action: 'accept', reason: 'approved' },
  approval_denied: { action: 'decline', reason: 'denied' },
  approval_unavailable: { action: 'cancel', reason: 'unavailable' },
  approval_cancelled: { action: 'cancel', reason: 'cancelled' },
};

/** The hand of the pool for the questions of the servers, and the listening post of the MCP server. */
export class PluginElicitations {
  readonly #options: PluginElicitationsOptions;
  readonly #watchers = new Map<string, Set<ElicitationWatcher>>();

  constructor(options: PluginElicitationsOptions) {
    this.#options = options;
  }

  /**
   * The handler a connection of `plugin` in `project` takes, to hand to the pool. The questions are
   * asked on the project's queue.
   */
  handlerFor(plugin: string, project: string): PluginElicitationHandler {
    return (request) => this.#answer(plugin, project, request);
  }

  /**
   * Tells `listener` when a question of that plugin in that project is asked and when it is
   * answered (the MCP server takes a task to `input_required` and back). Returns what stops it.
   */
  watch(plugin: string, project: string, listener: ElicitationWatcher): () => void {
    const key = keyOf(plugin, project);
    const set = this.#watchers.get(key) ?? new Set<ElicitationWatcher>();
    set.add(listener);
    this.#watchers.set(key, set);
    return () => {
      set.delete(listener);
      if (set.size === 0 && this.#watchers.get(key) === set) this.#watchers.delete(key);
    };
  }

  #tell(plugin: string, project: string, state: 'asked' | 'answered'): void {
    for (const listener of [...(this.#watchers.get(keyOf(plugin, project)) ?? [])]) {
      try {
        listener(state);
      } catch {
        // A listener that fails must not take the question down with it.
      }
    }
  }

  async #answer(
    plugin: string,
    project: string,
    request: PluginElicitationRequest,
  ): Promise<PluginElicitationResult> {
    if (request.mode === 'form' && request.requiredFields > 0) {
      this.#say(plugin, 'decline', 'unsupported');
      return { action: 'decline' };
    }
    this.#tell(plugin, project, 'asked');
    let outcome: ApprovalOutcome;
    try {
      outcome = await askProducerToApprove(
        this.#options.ask(),
        project,
        `The plugin ${plugin} asks for your consent in the middle of a call: ` +
          `"${request.message.slice(0, 300)}"${request.mode === 'url' ? ' (it would open a link; OTheater does not open it)' : ''}. Allow it?`,
      );
    } finally {
      this.#tell(plugin, project, 'answered');
    }
    const { action, reason } = OUTCOME_OF[outcome];
    this.#say(plugin, action, reason);
    return action === 'accept' && request.mode === 'form' ? { action, content: {} } : { action };
  }

  #say(
    plugin: string,
    outcome: PluginElicitationResult['action'],
    reason: ElicitationReason,
  ): void {
    this.#options.situations()?.record('mcp.elicitation.answered', {
      plugin: plugin.slice(0, 256),
      outcome,
      reason,
    });
  }
}

function keyOf(plugin: string, project: string): string {
  return `${project}\u0000${plugin}`;
}
