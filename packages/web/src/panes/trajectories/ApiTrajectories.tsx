// SPDX-License-Identifier: MPL-2.0
import type { TFunction } from 'i18next';
import {
  DEFAULT_TRAJECTORIES,
  diffLines,
  isDirectorAttempt,
  type ApiClient,
  type DaemonStores,
  type DemandDiffState,
} from '@otheater/client';
import { API_ROUTES, type Trajectory, type TrajectoryAttempt } from '@otheater/protocol';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useSelectedScenario } from '../../selected-scenario.js';
import { formatClock } from '../format.js';
import { downloadJson } from './export.js';
import { attemptFigures, stepOf, type Step, type StepSay } from './steps.js';
import { useTrajectoryData, type TrajectoryView } from './use-trajectory.js';

/*
 * The Trajectories with the daemon's data (P8 of docs/32): the attempts of the latest play of the
 * scenario at the left, the steps of the one chosen at the right, in the look of the mockup
 * (`.traj > .att + .steps`). The events come from the stores, as in the TUI; the diff of a demand
 * is read when its attempt is on screen.
 */

function StepView(props: { readonly step: Step; readonly label: string }) {
  const { step } = props;
  return (
    <details className="step" open={step.kind === 'edit'}>
      <summary>
        <span className={`k ${step.kind}`}>{props.label}</span>
        {step.mono ? <span className="mono">{step.title}</span> : step.title}
        <span className="t">{formatClock(step.at)}</span>
      </summary>
      {step.body === undefined ? null : <pre>{step.body}</pre>}
    </details>
  );
}

function DiffBody(props: { readonly state: DemandDiffState | undefined }) {
  const { t } = useTranslation();
  const { state } = props;
  if (state === undefined || state.load === 'loading') return <>{t('trajectories.diffLoading')}</>;
  if (state.load === 'failed' || state.value === undefined) {
    return <>{t('trajectories.diffFailed', { error: state.error ?? '' })}</>;
  }
  if (!state.value.available) {
    return <>{t(`trajectories.diffUnavailable.${state.value.unavailable ?? 'no_vcs'}`)}</>;
  }
  if (state.value.diff === '') return <>{t('trajectories.diffEmpty')}</>;
  const { lines, hidden } = diffLines(state.value.diff, DEFAULT_TRAJECTORIES.diffLines);
  const tail = [
    hidden > 0 ? t('trajectories.diffMore', { count: hidden }) : undefined,
    state.value.truncated ? t('trajectories.diffCut') : undefined,
  ].filter((line) => line !== undefined);
  return (
    <>
      {lines.map((line, index) => (
        <span
          // The lines of a diff have no identity of their own: the position is stable.
          key={index}
          className={
            line.kind === 'add'
              ? 'add'
              : line.kind === 'remove'
                ? 'del'
                : line.kind === 'hunk'
                  ? 'hunk'
                  : undefined
          }
        >
          {index === 0 ? '' : '\n'}
          {line.text}
        </span>
      ))}
      {tail.map((line) => `\n${line}`).join('')}
    </>
  );
}

function AttemptSteps(props: {
  readonly attempt: TrajectoryAttempt;
  readonly say: StepSay;
  readonly diff: ReactNode;
  readonly demandId: string | undefined;
}) {
  const { t } = useTranslation();
  const { attempt } = props;
  return (
    <>
      {attempt.notices.map((notice) => (
        <div key={notice.eventId} className="note">
          <span className="mono">{notice.type}</span>
          {notice.detail === undefined ? '' : ` ${notice.detail}`}
        </div>
      ))}
      {attempt.turns.map((turn) => (
        <div key={turn.index}>
          <div className="note">
            {[
              t('trajectories.turn', { n: turn.index }),
              turn.stopReason ??
                (turn.endedAt === undefined ? t('trajectories.running') : undefined),
              turn.endedAt === undefined
                ? undefined
                : `${((turn.endedAt - turn.startedAt) / 1000).toFixed(1)} s`,
              t('trajectories.entries', { count: turn.entries.length }),
            ]
              .filter((part) => part !== undefined)
              .join(' · ')}
          </div>
          {turn.entries.length === 0 ? (
            <div className="note">{t('trajectories.emptyTurn')}</div>
          ) : (
            turn.entries.map((entry, index) => {
              const step = stepOf(entry, props.say);
              return (
                <StepView
                  key={`${String(turn.index)}-${String(index)}`}
                  step={step}
                  label={t(`trajectories.kinds.${step.label}`)}
                />
              );
            })
          )}
        </div>
      ))}
      {props.demandId === undefined ? null : (
        <details className="step diff" open>
          <summary>
            <span className="k edit">{t('trajectories.kinds.diff')}</span>
            {t('trajectories.diff', { demand: props.demandId })}
          </summary>
          <pre>{props.diff}</pre>
        </details>
      )}
    </>
  );
}

function Transitions(props: { readonly trajectory: Trajectory }) {
  const { t } = useTranslation();
  const { transitions } = props.trajectory;
  if (transitions.length === 0) return null;
  return (
    <details className="step">
      <summary>
        <span className="k msg">{t('trajectories.kinds.transitions')}</span>
        {t('trajectories.transitions')}
        <span className="t">{transitions.length}</span>
      </summary>
      <pre>
        {transitions
          .map((move) => `${move.demandId}: ${move.from ?? '-'} -> ${move.to}`)
          .join('\n')}
      </pre>
    </details>
  );
}

function attemptTitle(
  attempt: TrajectoryAttempt,
  number: number,
  t: TFunction,
  chat: boolean,
): string {
  if (chat && isDirectorAttempt(attempt.attemptId)) return t('trajectories.director');
  return attempt.demandId === undefined
    ? t('trajectories.session', { n: number })
    : t('trajectories.attempt', { n: number, demand: attempt.demandId });
}

export function ApiTrajectories(props: {
  readonly stores: DaemonStores;
  readonly client: ApiClient | undefined;
}) {
  const { t } = useTranslation();
  const { selected } = useSelectedScenario();
  const [chosen, setChosen] = useState<string | undefined>(undefined);
  const [view, setView] = useState<TrajectoryView | undefined>(undefined);
  const [exportError, setExportError] = useState<string | undefined>(undefined);
  const [exporting, setExporting] = useState(false);

  const data = useTrajectoryData(props.stores, selected, chosen, view);
  const { subject, followed, held, trajectory, index } = data;
  const attempts = trajectory?.attempts ?? [];
  const number = index + 1;

  const say: StepSay = (key, bytes) =>
    t(`trajectories.entry.${key}`, bytes === undefined ? {} : { bytes });

  if (subject === undefined) {
    return <p className="pane-note">{t('trajectories.noScenario')}</p>;
  }
  const isChat = subject.kind === 'chat';
  const followedTitle =
    followed === undefined
      ? undefined
      : t(followed.kind === 'direct' ? 'trajectories.direct' : 'trajectories.play', {
          id: followed.id,
        });
  // The entries of the pane (#568): the chat of the scenario, always, and the followed subject;
  // without a play nor a direct session, the pane says so above the chat, as the TUI does.
  const entries = (
    <>
      <div className="seg" role="tablist" style={{ marginBottom: '8px' }}>
        <button
          role="tab"
          aria-selected={isChat}
          className={isChat ? 'on' : undefined}
          onClick={() => {
            setView('chat');
            setChosen(undefined);
          }}
        >
          {t('trajectories.chat')}
        </button>
        {followedTitle === undefined ? null : (
          <button
            role="tab"
            aria-selected={!isChat}
            className={isChat ? undefined : 'on'}
            onClick={() => {
              setView('followed');
              setChosen(undefined);
            }}
          >
            {followedTitle}
          </button>
        )}
      </div>
      {followed === undefined ? <p className="pane-note">{t('trajectories.noPlay')}</p> : null}
    </>
  );
  if (held === undefined || (held.load === 'loading' && held.events.length === 0)) {
    return (
      <>
        {entries}
        <p className="pane-note">{t('trajectories.loading')}</p>
      </>
    );
  }
  if (held.load === 'failed' && held.events.length === 0) {
    return (
      <>
        {entries}
        <p className="pane-note err">{t('trajectories.failed', { error: held.error ?? '' })}</p>
      </>
    );
  }

  const attempt = index >= 0 ? attempts[index] : undefined;
  const isDirect = subject.kind === 'direct';
  const demandId = data.owners.get(number);
  const diffState = demandId === undefined ? undefined : data.diffs[`${subject.id}/${demandId}`];

  const exportAtif = (): void => {
    if (props.client === undefined || isDirect || isChat || exporting) return;
    setExporting(true);
    setExportError(undefined);
    props.client
      .call(API_ROUTES.getPlayAtif, { params: { playId: subject.id } })
      .then((atif) => {
        downloadJson(`${subject.id}.atif.json`, atif);
      })
      .catch((error: unknown) => {
        setExportError(error instanceof Error ? error.message : String(error));
      })
      .finally(() => {
        setExporting(false);
      });
  };

  const figures = attempt === undefined ? undefined : attemptFigures(attempt);
  return (
    <>
      {entries}
      {held.dropped > 0 ? (
        <p className="pane-note warn">{t('trajectories.dropped', { count: held.dropped })}</p>
      ) : null}
      {held.load === 'failed' ? (
        <p className="pane-note warn">{t('trajectories.stale', { error: held.error ?? '' })}</p>
      ) : null}
      {exportError === undefined ? null : (
        <p className="pane-note err">{t('trajectories.exportFailed', { error: exportError })}</p>
      )}
      <div className="traj">
        <div className="att">
          {attempts.map((item, position) => (
            <button
              key={item.attemptId}
              className={position === index ? 'on' : undefined}
              onClick={() => {
                setChosen(item.attemptId);
              }}
            >
              <b>{attemptTitle(item, position + 1, t, isChat)}</b>
              <small>
                {t(`trajectories.state.${item.state}`)} ·{' '}
                {t('trajectories.turns', { count: item.turns.length })}
              </small>
            </button>
          ))}
          <button
            className="btn sm"
            style={{ textAlign: 'center' }}
            disabled={isDirect || isChat || props.client === undefined || exporting}
            onClick={exportAtif}
          >
            {t('trajectories.export')}
          </button>
        </div>
        <div className="steps">
          <div
            className="card"
            style={{
              margin: 0,
              padding: '10px 12px',
              display: 'flex',
              gap: '16px',
              flexWrap: 'wrap',
              fontSize: '12.5px',
            }}
          >
            <b>{isChat ? t('trajectories.chat') : followedTitle}</b>
            {attempt === undefined || figures === undefined ? (
              <span className="muted">
                {t(isChat ? 'trajectories.chatEmpty' : 'trajectories.empty')}
              </span>
            ) : (
              <>
                <span className="muted">{attemptTitle(attempt, number, t, isChat)}</span>
                <span className="muted">{t('trajectories.turns', { count: figures.turns })}</span>
                <span className="muted">
                  {t('trajectories.entries', { count: figures.entries })}
                </span>
              </>
            )}
          </div>
          {attempt === undefined || trajectory === undefined ? null : (
            <AttemptSteps
              attempt={attempt}
              say={say}
              demandId={demandId}
              diff={<DiffBody state={diffState} />}
            />
          )}
          {trajectory === undefined || isChat ? null : <Transitions trajectory={trajectory} />}
        </div>
      </div>
    </>
  );
}
