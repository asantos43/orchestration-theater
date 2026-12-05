// SPDX-License-Identifier: MPL-2.0
import { replyOptionsOf, type ApiClient, type DaemonStores } from '@otheater/client';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useApiConnection, useStoreState } from '../../api-context.js';
import { useFileIndicationSink } from './chat-context.js';
import { ChatHeader } from './ChatHeader.js';
import { Composer } from './Composer.js';
import { DecisionCard } from './DecisionCard.js';
import { PermissionCard } from './PermissionCard.js';
import { ReplyOptions } from './ReplyOptions.js';
import { Thread } from './Thread.js';
import { useChatSession } from './use-chat-session.js';
import { useChatSettings } from './use-chat-settings.js';
import { useDirector } from './use-director.js';
import { useIndicationNotes } from './use-indication-notes.js';
import { usePermissionCards } from './use-permission-cards.js';
import { Working, type WorkingPhase } from './Working.js';
import { useSecurityBanner, useUpdateHint } from './use-notices.js';

export interface ChatLiveProps {
  readonly client: ApiClient;
  readonly stores: DaemonStores;
  /** The scenario on screen; none: the chat waits for one to be chosen in the sidebar. */
  readonly scenarioId: string | undefined;
  readonly workOn: boolean;
  readonly onToggleWork: () => void;
}

/**
 * The chat on the data of the daemon (`api` data mode, P7 of docs/32): the same thread, decision
 * cards, commands and Director the TUI has, over the `ChatSocket` of the client in cookie mode. The
 * sample mode has its own picture in `Chat.tsx`.
 */
export function ChatLive(props: ChatLiveProps) {
  const { t } = useTranslation();
  const { client, stores, scenarioId } = props;
  const settings = useChatSettings(client);
  useFileIndicationSink();
  const { session, state } = useChatSession(client, scenarioId, settings);
  const link = useApiConnection();
  const live = link === 'open';
  const scenarios = useStoreState(stores.scenarios);
  const scenario = scenarioId === undefined ? undefined : scenarios?.byId[scenarioId];
  const director = useDirector(
    client,
    scenarioId,
    `${scenario?.directorState ?? ''}|${String(state.busy)}|${state.connection}|${String(state.entries.length)}`,
  );
  const permissions = usePermissionCards(stores, scenarioId);
  const notes = useIndicationNotes(scenarioId, state.entries.length);
  const update = useUpdateHint(client, stores, live);
  const banner = useSecurityBanner(client, stores, live, settings.securityBanner);

  const current = director.view?.current ?? null;
  const connection = scenarioId === undefined ? 'closed' : state.connection;
  // Issue #564: the Director waits to open (N417), or is in a turn; nothing while it sleeps.
  const working: WorkingPhase | undefined =
    scenarioId === undefined || scenario?.directorState === 'asleep'
      ? undefined
      : state.waits.some((wait) => wait.role === 'director' && wait.playId === null)
        ? 'waiting'
        : state.busy
          ? 'turn'
          : undefined;

  // A failure to send is shown by the card itself (it keeps its picks and the Producer tries again).
  const answer = (decisionId: string, body: Record<string, unknown>, summary: string): void => {
    if (session === undefined) throw new Error(t('chat.noConnection'));
    session.answer(decisionId, body, summary);
  };

  // Issue #570, part 2 (N421): the numbered list the last reply ends with, as options to pick.
  const replyList = useMemo(
    () => (settings.chat.options === 'list' ? replyOptionsOf(state) : undefined),
    [settings.chat.options, state],
  );
  const pick = (text: string): void => {
    if (session === undefined) throw new Error(t('chat.noConnection'));
    session.submit(text);
  };

  return (
    <section className="chat" data-colors={settings.chat.colors}>
      <ChatHeader
        client={client}
        stores={stores}
        scenarioId={scenarioId}
        state={state}
        permissionCount={permissions.cards.length}
        esc={settings.chat.esc}
        workOn={props.workOn}
        onToggleWork={props.onToggleWork}
      />
      {banner === undefined ? null : (
        <div
          className={banner.kind === 'refuse' ? 'chat-note err' : 'chat-note warn'}
          role="status"
        >
          {t(banner.kind === 'refuse' ? 'chat.security.refuse' : 'chat.security.reduced', {
            value: banner.value,
          })}
        </div>
      )}
      {update === undefined ? null : (
        <div className="chat-note" role="status">
          {t(update.ready ? 'chat.update.ready' : 'chat.update.found', { version: update.version })}
          {update.apply ? <span className="badge">{t('chat.update.apply')}</span> : null}
        </div>
      )}
      <div className="who">
        <div className="avatar">{t('chat.avatar')}</div>
        <b>{t('chat.who')}</b>
        <small>
          {current === null
            ? t('chat.whoNone')
            : `${current.executor} · ${current.model}${current.effort === null ? '' : ` · ${current.effort}`}`}
        </small>
        <span
          className={connection === 'open' ? 'badge ok' : 'badge'}
          style={{ marginLeft: 'auto' }}
        >
          {t(connection === 'open' ? 'chat.connected' : `chat.connection.${connection}`)}
        </span>
      </div>
      {scenarioId === undefined ? (
        <div className="msgs" id="msgs">
          <div className="msgs-in" id="msgs-in">
            <div className="chat-empty">{t('chat.noScenario')}</div>
          </div>
        </div>
      ) : (
        <Thread
          entries={state.entries}
          tail={state.asks.length + permissions.cards.length + (replyList === undefined ? 0 : 1)}
          notes={notes}
          markdown={settings.chat.markdown}
          tools={settings.chat.tools}
          turnFooter={settings.chat.turnFooter}
          diff={settings.chat.diff}
          highlight={settings.chat.highlight === 'on'}
        >
          {permissions.cards.map((card) => (
            <PermissionCard
              key={card.id}
              card={card}
              busy={permissions.busy.has(card.id)}
              failed={permissions.failed.has(card.id)}
              onAnswer={(choice) => {
                permissions.answer(card.id, choice);
              }}
            />
          ))}
          {state.asks.map((ask) => (
            <DecisionCard
              key={ask.decisionId}
              ask={ask}
              click={settings.chat.decisionClick}
              answering={state.answering === ask.decisionId}
              onAnswer={answer}
            />
          ))}
          {replyList === undefined ? null : (
            <ReplyOptions key={replyList.entryId} list={replyList} onPick={pick} />
          )}
        </Thread>
      )}
      <Working phase={working} mode={settings.chat.working} />
      <Composer
        key={scenarioId ?? 'none'}
        client={client}
        scenarioId={scenarioId}
        session={session}
        state={state}
        settings={settings}
        director={director}
      />
    </section>
  );
}
