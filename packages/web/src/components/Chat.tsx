// SPDX-License-Identifier: MPL-2.0
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { WorkToggleIcon } from './icons.js';

type SystemTone = '' | 'ok' | 'warn';

interface SystemLine {
  readonly id: string;
  readonly tone: SystemTone;
  readonly time: string;
}

/** The example thread of the mockup; the texts are `sample.chat.*`. P8 replaces it with the real chat. */
const SYSTEM_LINES: readonly SystemLine[] = [
  { id: 'author', tone: 'ok', time: '09:19' },
  { id: 'reviewer', tone: 'ok', time: '09:23' },
  { id: 'scripter', tone: 'ok', time: '09:27' },
  { id: 'actor', tone: '', time: '09:41' },
  { id: 'selection', tone: 'warn', time: '09:42' },
];

/** The branch the mockup shows in the breadcrumb (an identifier, not translated). */
const SAMPLE_BRANCH = 'peca/14';

export interface ChatProps {
  readonly workOn: boolean;
  readonly onToggleWork: () => void;
}

/**
 * The chat of the mockup (`section.chat`), full height: header, who answers, the thread and the
 * composer. [proposta] In P2 it is a still picture: the decision block and the send button are P8's.
 */
export function Chat(props: ChatProps) {
  const { t } = useTranslation();
  const messages = useRef<HTMLDivElement>(null);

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
            {t('sample.chat.pills.pending')}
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
