// SPDX-License-Identifier: MPL-2.0
import {
  type AttachmentRecord,
  Conflict,
  type DecisionRecord,
  type IdeaRecord,
  type JsonObject,
  InvalidInput,
  NotFound,
  type Store,
} from '@otheater/core';
import type { FolderInitChoice } from '@otheater/protocol';
import { z } from 'zod';
import type { ConventionsMode, ScenarioOpenDirectorMode } from '../config.js';
import type { DrainResult, IdeaQueueService } from '../ideas/index.js';
import { IDEA_GROUP_DECISION } from '../ideas/index.js';
import type { Logger } from '../logger.js';
import type { ConventionConfirmer } from '../project/confirm.js';
import type { PlayRunner } from '../pipeline/index.js';
import type { PromptDispatcher } from '../prompt-dispatcher.js';
import type { AttachmentService } from '../scenarios/attachments.js';
import { type ScenarioService, projectScenarioId } from '../scenarios/service.js';
import type { ScenarioTemplateService } from '../scenarios/template-service.js';
import type { DirectorReply, DirectorSessions } from './director.js';
import type { QuestionBoard } from './handlers.js';
import { DECISION_KINDS } from './play-effects.js';
import { isChatAskKind } from './chat-feed.js';
import type { ChatPresence } from './presence.js';
import type { RoleSelection } from './role-selection.js';

export interface ProducerChannelOptions {
  readonly store: Store;
  readonly scenarios: ScenarioService;
  readonly attachments: AttachmentService;
  readonly directors: DirectorSessions;
  readonly dispatcher: PromptDispatcher;
  readonly runner: PlayRunner;
  /** The idea queue of the scenarios (5.20): `/idea` and the approval of a group. */
  readonly ideas?: IdeaQueueService;
  readonly board: QuestionBoard;
  readonly logger: Logger;
  /** Told that a chat polled a scenario: that is what makes a play watched. */
  readonly presence?: ChatPresence;
  /** Asks the Producer to confirm the conventions detected in an imported repository (P7). */
  readonly confirmer?: ConventionConfirmer;
  /** The demands that wait for an Executor (P16): the poll shows them. */
  readonly selection?: Pick<RoleSelection, 'waiting'>;
  /** `project.conventions`: only `ask` opens the question. Default `ask`. */
  readonly conventionsMode?: () => ConventionsMode;
  /**
   * [proposta] `scenarios.open.director` (issue #533): whether `openChat` waits for the session of
   * the Director. Default `background`: it answers when the scenario exists.
   */
  readonly openDirector?: () => ScenarioOpenDirectorMode;
  /** Scenario templates of the bundles (Phase 11c, P8): `openChat` with `template` goes through it. */
  readonly templates?: ScenarioTemplateService;
}

export interface OpenChatInput {
  /** The type of the scenario (a key of the scenario type registry). Default `project`. */
  readonly type?: string;
  /** The repository the Director works on: required by a `project`, not used by a `chat`. */
  readonly repo?: string;
  /** The branch plays start from and deliver to. Default `main`. */
  readonly base?: string;
  /** A name for the scenario. Default: the name of the folder. */
  readonly name?: string;
  /** Create the project in `repo` with the structure of the `software` profile (a `project`). */
  readonly newProject?: boolean;
  /** [proposta] (N332) What to do when `repo` is not a repository: see `CreateScenarioInput.init`. */
  readonly init?: FolderInitChoice;
  /** [proposta] (P8) The project profile of a new project: `software` or `<bundle>/<id>`. */
  readonly profile?: string;
  /** [proposta] (P8) A template of a bundle (`<bundle>/<id>`): the scenario is made from it. */
  readonly template?: string;
  /** [proposta] (P8) The values of the fields of the template, by field id. */
  readonly fields?: Readonly<Record<string, string>>;
}

/** A demand that waits for an Executor, as the chat shows it (P16). */
export interface WaitView {
  readonly role: string;
  readonly playId: string | null;
  readonly demandId: string | null;
  /** The profiles it waits on, with the reason of each (`quota`, `budget`, `no_slot`, `ram`, `unhealthy`). */
  readonly on: readonly { readonly profile: string; readonly reason: string }[];
  /** The earliest known end (epoch ms), or null. */
  readonly until: number | null;
}

/** What the Producer has to answer, as the chat shows it. */
export interface PendingAsk {
  readonly id: string;
  /** `producer_question` (the Director asks) or `producer_menu` (a play ran out of a counter). */
  readonly kind: string;
  readonly playId: string | null;
  readonly input: JsonObject;
}

/** An idea as the chat shows it. */
export interface IdeaView {
  readonly id: string;
  readonly text: string;
  readonly area: string | null;
  readonly state: string;
  readonly groupId: string | null;
  readonly playId: string | null;
  readonly prNumber: number | null;
  readonly prUrl: string | null;
  readonly reason: string | null;
}

export function ideaViewOf(idea: IdeaRecord): IdeaView {
  return {
    id: idea.id,
    text: idea.text,
    area: idea.area,
    state: idea.state,
    groupId: idea.groupId,
    playId: idea.playId,
    prNumber: idea.prNumber,
    prUrl: idea.prUrl,
    reason: idea.reason,
  };
}

/** What `/idea` can do (5.20): add an idea, list the queue, drain it now, or settle one idea. */
export type IdeaCommand =
  | { readonly action: 'add'; readonly text: string; readonly area?: string | undefined }
  | { readonly action: 'list' }
  | { readonly action: 'drain' }
  | { readonly action: 'discard' | 'defer'; readonly id: string; readonly reason: string }
  | { readonly action: 'requeue'; readonly id: string };

export interface IdeaCommandResult {
  /** The idea the command acted on (`add`, `discard`, `defer`, `requeue`). */
  readonly idea?: IdeaView;
  /** The whole queue of the scenario after the command. */
  readonly ideas: readonly IdeaView[];
  /** `drain`: what the pass did. */
  readonly drain?: DrainResult;
}

/** The answer to a group of ideas that waits for approval. */
const GroupAnswerBody = z.discriminatedUnion('option', [
  z.strictObject({ option: z.literal('approve') }),
  z.strictObject({
    option: z.literal('edit'),
    need: z.string().optional(),
    ideaIds: z.array(z.string()).optional(),
  }),
  z.strictObject({ option: z.literal('refuse'), reason: z.string().optional() }),
]);

/** What is pending and going on in a scenario now (the part of a poll that is state). */
export interface ChatState {
  readonly asks: readonly PendingAsk[];
  readonly plays: readonly { readonly id: string; readonly state: string }[];
  readonly waits: readonly WaitView[];
  readonly busy: boolean;
}

export interface ChatPoll {
  readonly replies: readonly DirectorReply[];
  readonly asks: readonly PendingAsk[];
  readonly plays: readonly { readonly id: string; readonly state: string }[];
  /**
   * What waits for an Executor of this scenario now (P16): "esperando cota de ...". It is the
   * state of the moment, not a message handed out once: the chat shows each wait when it begins
   * and again when its cause changes.
   */
  readonly waits: readonly WaitView[];
  /**
   * True while something is still going on that the Producer does not have to answer: the Director
   * has a turn or a prompt to go, or a play is in a state that moves by itself.
   */
  readonly busy: boolean;
}

/** The id of the scenario of a repository: stable, so `ot chat` in the same folder returns to it. */
export const chatScenarioId = projectScenarioId;

/**
 * The Producer's side of the daemon (decision N78, "ot chat" mínimo): opens the scenario and its
 * Director, puts the Producer's messages in the single queue (source `producer`), lists what the
 * Director said, and takes the Producer's answers to the questions and to the menu of
 * AWAITING_PRODUCER. The API of the daemon (the REST commands and the chat socket, P6 and P7 of
 * docs/17) and the tests call it; `ot chat` reaches it only through the API (P8).
 */
export class ProducerChannel {
  readonly #options: ProducerChannelOptions;

  constructor(options: ProducerChannelOptions) {
    this.#options = options;
  }

  /**
   * A chat WebSocket opened on the scenario (P7 of docs/17): it counts as watched until the
   * returned function is called (see `ChatPresence.hold`). Without presence it does nothing.
   */
  watch(scenarioId: string): () => void {
    return this.#options.presence?.hold(scenarioId) ?? (() => undefined);
  }

  /**
   * Makes sure the scenario exists and its Director is open. [proposta] `ot chat` opens a
   * `project` scenario on a repository (the default, as in P8) or, with `type: 'chat'`, a generic
   * chat with a folder of its own; the type comes from the scenario type registry (5.20).
   */
  async openChat(
    input: OpenChatInput,
  ): Promise<{ scenarioId: string; cursor: number; lastEventId: number }> {
    const { store, scenarios, directors, confirmer, conventionsMode, openDirector } = this.#options;
    // N179, item 1: the position of the log before the daemon does anything for this call. The chat
    // socket resumes from it, so what the Director says while the client opens the socket is not lost.
    const lastEventId = await store.events.lastId();
    const { templates } = this.#options;
    if (input.template === undefined && input.fields !== undefined) {
      throw new InvalidInput('fields belong to a template: name it with template');
    }
    if (input.template !== undefined && templates === undefined) {
      throw new InvalidInput('This daemon has no scenario templates');
    }
    const { scenario } =
      input.template !== undefined && templates !== undefined
        ? await templates.create({
            template: input.template,
            ...(input.type === undefined ? {} : { type: input.type }),
            ...(input.repo === undefined ? {} : { repo: input.repo }),
            ...(input.base === undefined ? {} : { base: input.base }),
            ...(input.name === undefined ? {} : { name: input.name }),
            ...(input.newProject === true ? { newProject: true } : {}),
            ...(input.init === undefined ? {} : { init: input.init }),
            ...(input.profile === undefined ? {} : { profile: input.profile }),
            ...(input.fields === undefined ? {} : { fields: input.fields }),
          })
        : await scenarios.create({
            type: input.type ?? 'project',
            ...(input.repo === undefined ? {} : { repo: input.repo }),
            ...(input.base === undefined ? {} : { base: input.base }),
            ...(input.name === undefined ? {} : { name: input.name }),
            ...(input.newProject === true ? { newProject: true } : {}),
            ...(input.init === undefined ? {} : { init: input.init }),
            ...(input.profile === undefined ? {} : { profile: input.profile }),
          });
    const scenarioId = scenario.id;
    // An imported repository: the Producer confirms or corrects what the daemon detected. It does
    // not hold the chat up (the question shows in the next poll).
    if (scenario.kind === 'project' && (conventionsMode?.() ?? 'ask') === 'ask') {
      await confirmer?.ask(scenarioId);
    }
    // [proposta] (issue #533) The Director opens in the background (default): the answer does not
    // wait for the client to start nor for an Executor, which can pass the wait of the HTTP client
    // for a scenario that already exists. A failure of the opening, or its wait for an Executor,
    // reaches the chat as events (`scenario.system_message`, `scenario.director_waiting`). The
    // cursor is read before the opening starts: whatever the Director says after it has a later
    // `seq`, and `lastEventId` already covers the events.
    if ((openDirector?.() ?? 'background') === 'background') {
      const replies = directors.replies(scenarioId, 0);
      directors.openInBackground(scenarioId);
      return { scenarioId, cursor: replies[replies.length - 1]?.seq ?? 0, lastEventId };
    }
    await directors.ensure(scenarioId);
    const replies = directors.replies(scenarioId, 0);
    return { scenarioId, cursor: replies[replies.length - 1]?.seq ?? 0, lastEventId };
  }

  /**
   * Attaches a file of the Producer's machine (or a pasted text) to the scenario: it becomes
   * `A<n>`, which the Director and the consultant read with `read_attachment` (5.20).
   */
  async attach(
    scenarioId: string,
    input:
      | { readonly path: string; readonly mode?: 'copy' | 'reference' }
      | { readonly text: string; readonly name?: string },
  ): Promise<AttachmentRecord> {
    const { store, attachments } = this.#options;
    if ((await store.scenarios.get(scenarioId)) === undefined) {
      throw new NotFound(`There is no scenario "${scenarioId}"`);
    }
    return 'text' in input
      ? attachments.addText(scenarioId, input)
      : attachments.addFile(scenarioId, input);
  }

  /** Puts a message of the Producer in the queue; the Director gets it when its turn comes. */
  async send(
    scenarioId: string,
    text: string,
    attachmentIds: readonly string[] = [],
  ): Promise<void> {
    const { store, dispatcher, directors } = this.#options;
    if ((await store.scenarios.get(scenarioId)) === undefined) {
      throw new NotFound(`There is no scenario "${scenarioId}"`);
    }
    if (text.trim() === '') throw new InvalidInput('The message is empty');
    // [proposta] The message names its attachments (id, name, type, size); their content is read
    // with `read_attachment`, never pasted into the prompt.
    const lines: string[] = [];
    for (const id of attachmentIds) {
      const record = await store.attachments.get(scenarioId, id);
      if (record === undefined)
        throw new NotFound(`There is no attachment "${id}" in this scenario`);
      lines.push(`- ${record.id}: ${record.name} (${record.mime}, ${String(record.size)} bytes)`);
    }
    const body = lines.length === 0 ? text : `${text}\n\nAttachments:\n${lines.join('\n')}`;
    await directors.ensure(scenarioId);
    await dispatcher.submit({ scenarioId, source: 'producer', text: body });
  }

  /**
   * What is pending and what is going on in the scenario now, with no side effect: it neither
   * counts as a look of the Producer nor takes the notices (P7 of docs/17, the chat WebSocket
   * reads it every moment). `poll` is this plus the handed-out messages.
   */
  async state(scenarioId: string): Promise<ChatState> {
    const { store, directors, board } = this.#options;
    if ((await store.scenarios.get(scenarioId)) === undefined) {
      throw new NotFound(`There is no scenario "${scenarioId}"`);
    }
    const pending = await store.decisions.list({ scenarioId, states: ['pending'] });
    const asks: PendingAsk[] = [];
    for (const decision of pending) {
      const isMenu = decision.kind === DECISION_KINDS.menu;
      const isRecovery = decision.kind === DECISION_KINDS.recovery;
      const isGroup = decision.kind === IDEA_GROUP_DECISION;
      const isQuestion = decision.kind === DECISION_KINDS.question && board.has(decision.id);
      if (!isMenu && !isQuestion && !isRecovery && !isGroup) continue;
      asks.push({
        id: decision.id,
        kind: decision.kind,
        playId: decision.playId,
        input: decision.input,
      });
    }
    const open = await store.plays.list({ scenarioId, open: true });
    const awaiting = new Set(
      asks.filter((ask) => ask.kind !== DECISION_KINDS.question).map((ask) => ask.playId),
    );
    const moving = open.some((play) => play.state !== 'NEED' && !awaiting.has(play.id));
    // N417 (issue #562): the Director's session waiting in the queue of the pool comes first.
    const admission = directors.admissionWait(scenarioId);
    const waits: WaitView[] = (this.#options.selection?.waiting(scenarioId) ?? []).map((wait) => ({
      role: wait.role,
      playId: wait.playId,
      demandId: wait.demandId,
      on: wait.on.map((item) => ({ profile: item.profile, reason: item.reason })),
      until: wait.until,
    }));
    if (admission !== undefined) {
      waits.unshift({ ...admission, playId: null, demandId: null, until: null });
    }
    return {
      asks,
      plays: open.map((play) => ({ id: play.id, state: play.state })),
      waits,
      busy:
        (await directors.busy(scenarioId)) ||
        moving ||
        this.#options.ideas?.busy(scenarioId) === true ||
        asks.some((a) => board.has(a.id)),
    };
  }

  /**
   * The ask of a decision, if it is still the Producer's to answer (P7): pending, of a kind the
   * chat shows and of this scenario. A question also needs somebody waiting for it on the board,
   * unless `live`: a question that was just created is on the board a moment later, and one the
   * chat reads from the history of a past run (nobody waits for it any more) is not an ask.
   */
  async pendingAsk(
    scenarioId: string,
    decisionId: string,
    options: { readonly live: boolean },
  ): Promise<PendingAsk | undefined> {
    const { store, board } = this.#options;
    const decision = await store.decisions.get(decisionId);
    if (
      decision?.state !== 'pending' ||
      decision.scenarioId !== scenarioId ||
      !isChatAskKind(decision.kind)
    ) {
      return undefined;
    }
    if (decision.kind === DECISION_KINDS.question && !options.live && !board.has(decision.id)) {
      return undefined;
    }
    return {
      id: decision.id,
      kind: decision.kind,
      playId: decision.playId,
      input: decision.input,
    };
  }

  async poll(scenarioId: string, since: number): Promise<ChatPoll> {
    const { directors, presence } = this.#options;
    const state = await this.state(scenarioId);
    presence?.touch(scenarioId);
    return { replies: directors.replies(scenarioId, since), ...state };
  }

  #ideas(): IdeaQueueService {
    const { ideas } = this.#options;
    if (ideas === undefined) throw new InvalidInput('This daemon has no idea queue');
    return ideas;
  }

  /** `/idea`: the idea queue of the scenario (5.20). */
  async idea(scenarioId: string, command: IdeaCommand): Promise<IdeaCommandResult> {
    const { store } = this.#options;
    const ideas = this.#ideas();
    if ((await store.scenarios.get(scenarioId)) === undefined) {
      throw new NotFound(`There is no scenario "${scenarioId}"`);
    }
    const own = async (id: string): Promise<void> => {
      const found = await store.ideas.get(id);
      if (found?.scenarioId !== scenarioId) {
        throw new NotFound(`There is no idea "${id}" in this scenario`);
      }
    };
    let idea: IdeaRecord | undefined;
    let drain: DrainResult | undefined;
    switch (command.action) {
      case 'add':
        idea = await ideas.add(scenarioId, {
          text: command.text,
          source: 'chat',
          ...(command.area === undefined ? {} : { area: command.area }),
        });
        break;
      case 'list':
        break;
      case 'drain':
        drain = await ideas.drain(scenarioId);
        break;
      case 'discard':
        await own(command.id);
        idea = await ideas.discard(command.id, command.reason);
        break;
      case 'defer':
        await own(command.id);
        idea = await ideas.defer(command.id, command.reason);
        break;
      case 'requeue':
        await own(command.id);
        idea = await ideas.requeue(command.id);
        break;
    }
    return {
      ...(idea === undefined ? {} : { idea: ideaViewOf(idea) }),
      ideas: (await ideas.list(scenarioId)).map(ideaViewOf),
      ...(drain === undefined ? {} : { drain }),
    };
  }

  /**
   * The Producer's answer to a question of the Director (`{answers}`), to the menu of a play
   * that ran out of a counter (`{option, need?, reason?}`, 5.4) or to a group of ideas that waits
   * for approval (`{option: approve|edit|refuse}`, 5.20). Anything else is the Director's.
   */
  async answer(decisionId: string, answer: JsonObject): Promise<void> {
    const { store, runner, board } = this.#options;
    const decision = await store.decisions.get(decisionId);
    if (decision === undefined) throw new NotFound(`There is no decision "${decisionId}"`);
    if (decision.state !== 'pending') {
      throw new Conflict(`The decision "${decisionId}" is already ${decision.state}`);
    }
    if (decision.kind === DECISION_KINDS.question) {
      if (!board.has(decisionId)) {
        await store.decisions.cancel(decisionId);
        throw new Conflict(`Nobody waits for the answer to "${decisionId}" any more`);
      }
      await store.decisions.decide(decisionId, { answer, decidedBy: 'producer' });
      board.resolve(decisionId, answer);
      return;
    }
    if (decision.kind === DECISION_KINDS.menu && decision.playId !== null) {
      try {
        await runner.send(decision.playId, { ...answer, type: 'PRODUCER_CHOSE' });
      } catch (error) {
        if (error instanceof Conflict) await store.decisions.cancel(decisionId);
        throw error;
      }
      await store.decisions.decide(decisionId, { answer, decidedBy: 'producer' });
      return;
    }
    if (decision.kind === IDEA_GROUP_DECISION) {
      const parsed = GroupAnswerBody.safeParse(answer);
      if (!parsed.success) {
        throw new InvalidInput(
          'Answer a group of ideas with option "approve", "edit" (need and/or ideaIds) or "refuse" (reason)',
        );
      }
      const given = parsed.data;
      await this.#ideas().answerGroup(
        decisionId,
        given.option === 'edit'
          ? {
              option: 'edit',
              ...(given.need === undefined ? {} : { need: given.need }),
              ...(given.ideaIds === undefined ? {} : { ideaIds: given.ideaIds }),
            }
          : given.option === 'refuse'
            ? { option: 'refuse', ...(given.reason === undefined ? {} : { reason: given.reason }) }
            : { option: 'approve' },
      );
      return;
    }
    if (decision.kind === DECISION_KINDS.recovery && decision.playId !== null) {
      await this.#answerRecovery(decision, answer);
      return;
    }
    throw new InvalidInput(`The decision "${decisionId}" is not for the Producer to answer`);
  }

  /**
   * The Producer says whether an effect the start-up could not check happened (5.21): `not_done`
   * lets the play do it again (the next idempotency key), `done` takes it as done with the result
   * the Producer gives (`result`, or `reason` holding it as JSON), because the play needs what
   * the effect produced (the number and the address of a PR, say). [proposta]
   */
  async #answerRecovery(decision: DecisionRecord, answer: JsonObject): Promise<void> {
    const { store, runner } = this.#options;
    const playId = decision.playId;
    const key = decision.input.key;
    if (playId === null || typeof key !== 'string') {
      throw new InvalidInput(`The decision "${decision.id}" does not say which effect it is about`);
    }
    const record = await store.sideEffects.get(key);
    if (record === undefined) throw new NotFound(`There is no side effect "${key}"`);
    if (answer.option === 'not_done') {
      await store.sideEffects.resolve(key, { state: 'not_done', verifier: 'producer' });
    } else if (answer.option === 'done') {
      const result = recoveryResultOf(answer);
      if (result === undefined) {
        throw new InvalidInput(
          'To say the effect is done, give what it produced as a JSON object (result)',
        );
      }
      await store.sideEffects.resolve(key, { state: 'done', result, verifier: 'producer' });
    } else {
      throw new InvalidInput('The answer must be "done" or "not_done"');
    }
    await store.decisions.decide(decision.id, { answer, decidedBy: 'producer' });
    await runner.resume(playId);
  }
}

function recoveryResultOf(answer: JsonObject): JsonObject | undefined {
  const given = answer.result ?? answer.reason;
  let value: unknown = given;
  if (typeof given === 'string') {
    try {
      value = JSON.parse(given);
    } catch {
      return undefined;
    }
  }
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as JsonObject)
    : undefined;
}
