// SPDX-License-Identifier: MPL-2.0
import type { ChatTurnFigures } from '@otheater/protocol';
import type { NormalizedUpdate, UsageCostKind } from '@otheater/core';

type UsageUpdate = Extract<NormalizedUpdate, { kind: 'usage' }>;

/**
 * The figures of one turn of the Director (#570), for the footer of its reply in the chat
 * (`ui.chat.turnFooter`). They come from the `usage` updates the session sends during the turn.
 *
 * [proposta] How each figure is read:
 * - Tokens: the total of the turn the answer of the prompt gives (`origin: prompt_response`, P25)
 *   wins; without it, the sum of the token counts the stream reported. A count nobody reported is
 *   absent, never zero.
 * - Cost: the `costUsd` of the stream is the cost of the session so far (what ACP `usage_update`
 *   reports), so the turn costs what it grew since the last one this session saw (`costBefore`).
 *   A turn whose cost did not show is absent. The kind is `real` on a profile of API and
 *   `api_equivalent` on any other (the same rule as the usage service: an estimate never becomes
 *   spending).
 * - Duration: from the start of the prompt to its end, when the daemon has a clock.
 */
export class TurnFigures {
  #input: number | undefined;
  #output: number | undefined;
  #total: UsageUpdate | undefined;
  #cost: number | undefined;

  note(update: NormalizedUpdate): void {
    if (update.kind !== 'usage') return;
    if (update.origin === 'prompt_response') {
      this.#total = update;
      return;
    }
    if (update.inputTokens !== undefined) this.#input = (this.#input ?? 0) + update.inputTokens;
    if (update.outputTokens !== undefined) this.#output = (this.#output ?? 0) + update.outputTokens;
    if (update.costUsd !== undefined) this.#cost = update.costUsd;
  }

  /** The cost of the session last seen in this turn: the `costBefore` of the next turn. */
  get costSeen(): number | undefined {
    return this.#cost;
  }

  figures(options: {
    readonly durationMs: number | undefined;
    readonly costBefore: number | undefined;
    readonly costKind: UsageCostKind;
  }): ChatTurnFigures | undefined {
    const inputTokens = this.#total?.inputTokens ?? this.#input;
    const outputTokens = this.#total?.outputTokens ?? this.#output;
    const costUsd =
      this.#cost === undefined ? undefined : Math.max(0, this.#cost - (options.costBefore ?? 0));
    const durationMs =
      options.durationMs === undefined ? undefined : Math.max(0, Math.round(options.durationMs));
    const figures: ChatTurnFigures = {
      ...(durationMs === undefined ? {} : { durationMs }),
      ...(inputTokens === undefined ? {} : { inputTokens }),
      ...(outputTokens === undefined ? {} : { outputTokens }),
      ...(costUsd === undefined ? {} : { costUsd, costKind: options.costKind }),
    };
    return Object.keys(figures).length === 0 ? undefined : figures;
  }
}
