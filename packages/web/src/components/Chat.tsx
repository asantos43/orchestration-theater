// SPDX-License-Identifier: MPL-2.0
import type { PermissionCardView, PermissionChoice } from '@otheater/client';
import { useContext, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiContext } from '../api-context.js';
import { useSelectedScenario } from '../selected-scenario.js';
import { PaletteButton } from '../keymap/PaletteButton.js';
import { ChatLive } from './chat/ChatLive.js';
import { PermissionCard } from './chat/PermissionCard.js';
import { WorkToggleIcon } from './icons.js';

type SystemTone = '' | 'ok' | 'warn';

interface SystemLine {
  readonly id: string;
  readonly tone: SystemTone;
  readonly time: string;
}

/** The example thread of the mockup (`sample` data mode); the texts are `sample.chat.*`. */
const SYSTEM_LINES: readonly SystemLine[] = [
  { id: 'author', tone: 'ok', time: '09:19' },
  { id: 'reviewer', tone: 'ok', time: '09:23' },
  { id: 'scripter', tone: 'ok', time: '09:27' },
  { id: 'actor', tone: '', time: '09:41' },
  { id: 'selection', tone: 'warn', time: '09:42' },
];

/** The branch the mockup shows in the breadcrumb (an identifier, not translated). */
const SAMPLE_BRANCH = 'peca/14';

/**
 * The two permission cards of the example thread (`MOCK.permissoes` of the mockup): the texts are
 * `sample.chat.permissions.<id>.*`; the paths and hosts are identifiers, not translated.
 */
const SAMPLE_PERMISSIONS: readonly PermissionCardView[] = [
  {
    id: 'pm1',
    scenarioId: 'sample',
    source: 'attempt',
    kind: 'network',
    demandId: 'D2',
    title: '',
    tool: 'fetch',
    paths: [],
    morePaths: 0,
    host: 'accounts.google.com',
    position: 1,
    total: 2,
    remainingMs: 252_000,
    totalMs: 300_000,
  },
  {
    id: 'pm2',
    scenarioId: 'sample',
    source: 'attempt',
    kind: 'write',
    demandId: 'D3',
    title: '',
    tool: 'write',
    paths: ['.env.test'],
    morePaths: 0,
    host: undefined,
    position: 2,
    total: 2,
    remainingMs: 252_000,
    totalMs: 300_000,
  },
];

export interface ChatProps {
  readonly workOn: boolean;
  readonly onToggleWork: () => void;
  /** The scenario chosen in the sidebar (`api` data mode); none: the chat waits for one. */
  readonly scenarioId?: string | undefined;
}

/**
 * The chat (`section.chat`), full height. On the data of the daemon (`api` data mode) it is the real
 * chat of `./chat` (P7 of docs/32); in the `sample` data mode (no session) it is the still picture of
 * the mockup, with the same DOM the fidelity comparison reads.
 */
export function Chat(props: ChatProps) {
  const session = useContext(ApiContext);
  const { selected } = useSelectedScenario();
  if (session !== undefined) {
    return (
      <ChatLive
        client={session.client}
        stores={session.stores}
        scenarioId={props.scenarioId ?? selected}
        workOn={props.workOn}
        onToggleWork={props.onToggleWork}
      />
    );
  }
  return <SampleChat workOn={props.workOn} onToggleWork={props.onToggleWork} />;
}

function SampleChat(props: Pick<ChatProps, 'workOn' | 'onToggleWork'>) {
  const { t } = useTranslation();
  const messages = useRef<HTMLDivElement>(null);
  const [chosen, setChosen] = useState<Readonly<Record<string, PermissionChoice>>>({});
  // The decision of the example plus the permissions not answered yet (`updPend` of the mockup).
  const pending = 1 + SAMPLE_PERMISSIONS.filter((card) => chosen[card.id] === undefined).length;

  useEffect(() => {
    const element = messages.current;
    if (element !== null) element.scrollTop = element.scrollHeight;
  }, []);

  return (
    <section className="chat">
      <div className="ctx">
        <div className="ctx-top">
          <div style={{ minWidth: 0 }}>
            <div className="crumb">
              {t('sample.chat.crumbPrefix')} <span className="mono">{SAMPLE_BRANCH}</span>{' '}
              {t('sample.chat.crumbSuffix')}
            </div>
            <h1>{t('sample.chat.title')}</h1>
          </div>
          <div className="ctx-acts">
            <button className="ib" title={t('chat.pause')}>
              ⏸
            </button>
            <button className="ib" title={t('chat.cancel')} style={{ color: 'var(--err)' }}>
              ■
            </button>
            <PaletteButton />
            <button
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
          <span className="pill run">{t('sample.chat.pills.running')}</span>
          <span className="pill">{t('sample.chat.pills.critic')}</span>
          <span className="pill">{t('sample.chat.pills.plan')}</span>
          <span className="pill">{t('sample.chat.pills.elapsed')}</span>
          <span className="pill warn" id="pend">
            {t(pending === 1 ? 'chat.pendingOne' : 'chat.pendingMany', { n: pending })}
          </span>
        </div>
      </div>
      <div className="who">
        <div className="avatar">{t('sample.chat.avatar')}</div>
        <b>{t('sample.chat.who')}</b>
        <small>{t('sample.chat.whoMeta')}</small>
        <span className="badge ok" style={{ marginLeft: 'auto' }}>
          {t('chat.connected')}
        </span>
      </div>

      <div className="msgs" id="msgs" ref={messages}>
        <div className="msgs-in" id="msgs-in">
          <div className="m you">{t('sample.chat.you')}</div>
          <div className="m orq">
            {t('sample.chat.orq1.before')} <b>{t('sample.chat.orq1.piece')}</b>{' '}
            {t('sample.chat.orq1.after')}
            <div className="meta">09:12</div>
          </div>
          {SYSTEM_LINES.map((line) => (
            <div key={line.id} className={line.tone === '' ? 'sys' : `sys ${line.tone}`}>
              <span className="tag">{t(`sample.chat.system.${line.id}.tag`)}</span>
              {t(`sample.chat.system.${line.id}.text`)}
              <time>{line.time}</time>
            </div>
          ))}
          <div className="m orq">
            {t('sample.chat.orq2')}
            <div className="meta">09:42</div>
          </div>
          <div className="decision" id="decision">
            <h4>{t('sample.chat.decision.title')}</h4>
            <p>{t('sample.chat.decision.text')}</p>
            <div className="opts">
              <button className="btn pri">{t('sample.chat.decision.mock')}</button>
              <button className="btn">{t('sample.chat.decision.wait')}</button>
            </div>
          </div>
          {SAMPLE_PERMISSIONS.map((card) => (
            <PermissionCard
              key={card.id}
              card={{ ...card, title: t(`sample.chat.permissions.${card.id}.title`) }}
              busy={false}
              failed={false}
              chosen={chosen[card.id]}
              onAnswer={(choice) => {
                setChosen((before) => ({ ...before, [card.id]: choice }));
              }}
            />
          ))}
        </div>
      </div>

      <div className="composer">
        <div className="box">
          <textarea placeholder={t('chat.placeholder')}></textarea>
          <div className="tools">
            <span>{t('chat.target', { piece: 14 })}</span>
            <span>·</span>
            <span>{t('chat.file')}</span>
            <span>·</span>
            <span>{t('chat.commands')}</span>
            <button className="btn pri sm">{t('chat.send')}</button>
          </div>
        </div>
      </div>
    </section>
  );
}
