// SPDX-License-Identifier: MPL-2.0
import {
  oneLine,
  playControls,
  runControl,
  SHELL_COMMAND_SHOWN,
  waitReason,
  type ApiClient,
  type ChatState,
  type DaemonStores,
} from '@otheater/client';
import { API_ROUTES, type ApiPlay } from '@otheater/protocol';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useStoreState } from '../../api-context.js';
import { PaletteButton } from '../../keymap/PaletteButton.js';
import { WorkToggleIcon } from '../icons.js';
import { newIdempotencyKey } from './use-director.js';
import { entryTranslate, errorText, type ChatTranslate } from './texts.js';

export interface ChatHeaderProps {
  readonly client: ApiClient;
  readonly stores: DaemonStores;
  readonly scenarioId: string | undefined;
  readonly state: ChatState;
  /** The permissions an Actor asks that wait for the Producer: they count as pending decisions. */
  readonly permissionCount?: number | undefined;
  readonly esc: 'stop' | 'off';
  readonly workOn: boolean;
  readonly onToggleWork: () => void;
}

/** How long the second click of "stop the piece" is waited for. */
const CONFIRM_MS = 5000;

/** The open play of the scenario that moved last, or none. */
function openPlayOf(
  plays: Readonly<Record<string, ApiPlay>>,
  scenarioId: string | undefined,
): ApiPlay | undefined {
  let found: ApiPlay | undefined;
  for (const candidate of Object.values(plays)) {
    if (candidate.scenarioId !== scenarioId || candidate.finishedAt !== null) continue;
    if (found === undefined || candidate.updatedAt > found.updatedAt) found = candidate;
  }
  return found;
}

/**
 * The head of the chat (`.ctx`): what scenario it is, its stage, what waits for the Producer and
 * the pause and stop of the piece in course (the routes that already exist: the same call the
 * `/pause`, `/resume` and `/cancel` commands end in). Stopping a piece asks to be clicked twice,
 * because it cannot be undone. [proposta]
 */
export function ChatHeader(props: ChatHeaderProps) {
  const { t } = useTranslation();
  const translate = t as ChatTranslate;
  const { client, stores, scenarioId, state } = props;
  const scenarios = useStoreState(stores.scenarios);
  const plays = useStoreState(stores.plays);
  const decisions = useStoreState(stores.decisions);
  const scenario = scenarioId === undefined ? undefined : scenarios?.byId[scenarioId];
  const play = useMemo(() => openPlayOf(plays?.byId ?? {}, scenarioId), [plays, scenarioId]);
  const pending =
    (scenarioId === undefined ? 0 : (decisions?.byScenario[scenarioId]?.length ?? 0)) +
    (props.permissionCount ?? 0);
  const controls = playControls(play, new Set());
  const [confirming, setConfirming] = useState(false);
  const [failure, setFailure] = useState<string | undefined>(undefined);

  useEffect(() => {
    setConfirming(false);
    setFailure(undefined);
  }, [play?.id]);
  useEffect(() => {
    if (!confirming) return undefined;
    const timer = setTimeout(() => {
      setConfirming(false);
    }, CONFIRM_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [confirming]);

  const toggle = (): void => {
    if (play === undefined) return;
    setFailure(undefined);
    void runControl(
      client,
      { kind: 'play', playId: play.id },
      controls.pause ? 'pause' : 'resume',
    ).then((result) => {
      if (!result.ok) setFailure(t('chat.controlFailed', { code: result.code }));
    });
  };
  const stop = (): void => {
    if (play === undefined) return;
    if (!confirming) {
      setConfirming(true);
      return;
    }
    setConfirming(false);
    setFailure(undefined);
    client
      .call(API_ROUTES.cancelPlay, {
        params: { playId: play.id },
        body: undefined,
        headers: { 'idempotency-key': newIdempotencyKey() },
      })
      .catch((error: unknown) => {
        setFailure(t('chat.controlFailed', { code: errorText(error) }));
      });
  };

  const stageName =
    play === undefined
      ? undefined
      : t(`chat.stageName.${play.state}`, { defaultValue: play.state });
  const wait = state.waits[0];
  const entryT = entryTranslate(translate);
  const directorPill =
    scenario?.directorState === 'asleep'
      ? t('chat.director.asleep')
      : // N417 (issue #562): the Director waits (the session pool, or an Executor), not in a turn.
        state.waits.some((item) => item.role === 'director' && item.playId === null)
        ? t('chat.director.admission')
        : state.busy
          ? t(props.esc === 'stop' ? 'chat.director.turnStop' : 'chat.director.turn', {
              key: 'Esc',
            })
          : t('chat.director.active');
  const first = state.shells[0];

  return (
    <div className="ctx">
      <div className="ctx-top">
        <div style={{ minWidth: 0 }}>
          <div className="crumb">
            {scenario === undefined ? null : (
              <>
                {t(`chat.kind.${scenario.kind}`)} <span className="mono">{scenario.id}</span>
              </>
            )}
          </div>
          <h1>{scenario?.name ?? t('chat.title')}</h1>
        </div>
        <div className="ctx-acts">
          <button
            type="button"
            className="ib"
            title={t(controls.resume ? 'chat.resume' : 'chat.pause')}
            aria-label={t(controls.resume ? 'chat.resume' : 'chat.pause')}
            disabled={!controls.pause && !controls.resume}
            onClick={toggle}
          >
            {controls.resume ? '▶' : '⏸'}
          </button>
          <button
            type="button"
            className={confirming ? 'ib on-stop on' : 'ib on-stop'}
            title={t(confirming ? 'chat.cancelAsk' : 'chat.cancel')}
            aria-label={t(confirming ? 'chat.cancelAsk' : 'chat.cancel')}
            style={{ color: 'var(--err)' }}
            disabled={play === undefined}
            onClick={stop}
          >
            ■
          </button>
          <PaletteButton />
          <button
            type="button"
            className={props.workOn ? 'ib on' : 'ib'}
            id="work-toggle"
            title={t('chat.workToggle')}
            onClick={props.onToggleWork}
          >
            <WorkToggleIcon />
          </button>
        </div>
      </div>
      <div className="pills">
        {state.connection === 'open' || scenarioId === undefined ? null : (
          <span className="pill chat-conn">{t(`chat.connection.${state.connection}`)}</span>
        )}
        {stageName === undefined ? null : (
          <span className="pill run">{t('chat.stage', { state: stageName })}</span>
        )}
        <span className="pill">{directorPill}</span>
        {first === undefined ? null : (
          <span className="pill">
            {t(state.shells.length === 1 ? 'chat.shellRunningOne' : 'chat.shellRunningMany', {
              n: state.shells.length,
              command: oneLine(first.command, SHELL_COMMAND_SHOWN),
            })}
          </span>
        )}
        {wait === undefined ? null : (
          <span className="pill warn">{t('chat.waits', { what: waitReason(entryT, wait) })}</span>
        )}
        {pending === 0 ? null : (
          <span className="pill warn" id="pend">
            {t(pending === 1 ? 'chat.pendingOne' : 'chat.pendingMany', { n: pending })}
          </span>
        )}
      </div>
      {failure === undefined ? null : <div className="chat-note err">{failure}</div>}
    </div>
  );
}
