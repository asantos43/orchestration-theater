// SPDX-License-Identifier: MPL-2.0
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { PaletteButton } from '../keymap/PaletteButton.js';
import { chatLayoutName, CHAT_LAYOUTS, nextChatLayout, type ChatLayout } from './chat-layout.js';
import { WorkToggleIcon } from './icons.js';

/*
 * The still picture of the chat in the `sample` data mode (no session): the same DOM and the same
 * example thread as `docs/framework-ideas/mockup/app.html`, which the fidelity comparison reads
 * (`pnpm --filter @otheater/web fidelity`). The real chat, on the data of the daemon, is `./chat`.
 * The texts are `sample.chat.*`; the paths, hosts and identifiers are not translated.
 */

type SystemTone = '' | 'ok' | 'warn';

interface SystemLine {
  readonly id: string;
  readonly tone: SystemTone;
  readonly time: string;
}

const SYSTEM_LINES: readonly SystemLine[] = [
  { id: 'author', tone: 'ok', time: '09:19' },
  { id: 'reviewer', tone: 'ok', time: '09:23' },
  { id: 'scripter', tone: 'ok', time: '09:27' },
  { id: 'actor', tone: '', time: '09:41' },
  { id: 'selection', tone: 'warn', time: '09:42' },
];

/** The branch the mockup shows in the breadcrumb (an identifier, not translated). */
const SAMPLE_BRANCH = 'peca/14';
/** The hour of the lines the answers add to the thread (the mockup's `MOCK.hora`). */
const ANSWER_HOUR = '09:46';
const DECISION_HOUR = '09:45';

type PermissionChoice = 'approved' | 'refused' | 'always';

interface SamplePermission {
  readonly id: 'pm1' | 'pm2';
  readonly who: string;
  readonly kind: 'network' | 'write';
  readonly code: string;
  readonly choices: readonly PermissionChoice[];
}

/** The two permission cards of the example thread (`MOCK.permissoes` of the mockup). */
const SAMPLE_PERMISSIONS: readonly SamplePermission[] = [
  {
    id: 'pm1',
    who: 'D2',
    kind: 'network',
    code: 'accounts.google.com',
    choices: ['approved', 'refused', 'always'],
  },
  { id: 'pm2', who: 'D3', kind: 'write', code: '.env.test', choices: ['approved', 'refused'] },
];

interface AnswerLine {
  readonly key: string;
  readonly tone: 'ok' | 'warn';
  readonly tag: string;
  readonly text: string;
  readonly time: string;
}

type ReplyId = '1' | '2' | '3';
const REPLY_IDS: readonly ReplyId[] = ['1', '2', '3'];

function LayoutIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <path d="M12 3v18" />
    </svg>
  );
}

function AttachIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="m21 11-8.6 8.6a5 5 0 0 1-7-7L14 4a3.3 3.3 0 0 1 4.7 4.7l-8.6 8.6a1.7 1.7 0 0 1-2.4-2.4L15 7" />
    </svg>
  );
}

function DictationIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
    </svg>
  );
}

/** A step of a turn (`details.tl`): the status mark, the right-hand note, the verb and the subject. */
function Step(props: {
  readonly mark: ReactNode;
  readonly x?: string | undefined;
  readonly verb: string;
  readonly subject: string;
  readonly children: ReactNode;
}) {
  return (
    <details className="tl">
      <summary>
        {props.mark}
        {props.x === undefined ? null : <span className="x">{props.x}</span>}
        {props.verb} <b>{props.subject}</b>
      </summary>
      <div>{props.children}</div>
    </details>
  );
}

/** The buttons under a message of the Producer (`.macts`): invisible until the pointer is over them. */
function MessageActions() {
  const { t } = useTranslation();
  return (
    <div className="macts r">
      <button className="btn ghost sm" title={t('sample.chat.forkTitle')}>
        {t('sample.chat.fork')}
      </button>
      <button className="btn ghost sm" title={t('sample.chat.editTitle')}>
        {t('sample.chat.edit')}
      </button>
    </div>
  );
}

export interface SampleChatProps {
  readonly workOn: boolean;
  readonly onToggleWork: () => void;
  readonly layout: ChatLayout;
  readonly onLayout: (layout: ChatLayout) => void;
}

/** The first chat of the picture: the scenario of the piece #14, with its decisions to answer. */
export function SampleChat(props: SampleChatProps) {
  const { t } = useTranslation();
  const messages = useRef<HTMLDivElement>(null);
  const [chosen, setChosen] = useState<Readonly<Record<string, PermissionChoice>>>({});
  const [decided, setDecided] = useState<'mock' | 'wait' | undefined>(undefined);
  const [reply, setReply] = useState<ReplyId | undefined>(undefined);
  const [answers, setAnswers] = useState<readonly AnswerLine[]>([]);

  // The decisions not answered yet (`updPend` of the mockup): the Producer's, the reply options and the permissions.
  const pending =
    (decided === undefined ? 1 : 0) +
    (reply === undefined ? 1 : 0) +
    SAMPLE_PERMISSIONS.filter((card) => chosen[card.id] === undefined).length;

  // At the end of the thread when it opens and after each answer (`toBottom` of the mockup).
  useEffect(() => {
    const element = messages.current;
    if (element !== null) element.scrollTop = element.scrollHeight;
  }, [answers]);

  const next = nextChatLayout(props.layout);
  const layoutTitle = t('chat.layout.title', {
    now: t(`chat.layout.names.${chatLayoutName(props.layout)}`),
    next: t(`chat.layout.names.${chatLayoutName(next)}`),
  });

  const answerPermission = (card: SamplePermission, choice: PermissionChoice) => {
    setChosen((before) => ({ ...before, [card.id]: choice }));
    setAnswers((before) => [
      ...before,
      {
        key: `perm-${card.id}`,
        tone: choice === 'refused' ? 'warn' : 'ok',
        tag: t('sample.chat.perm.sys.tag'),
        text: t(
          choice === 'refused'
            ? 'sample.chat.perm.sys.refused'
            : choice === 'always'
              ? 'sample.chat.perm.sys.always'
              : 'sample.chat.perm.sys.approved',
          { who: card.who },
        ),
        time: ANSWER_HOUR,
      },
    ]);
  };
  const decide = (choice: 'mock' | 'wait') => {
    setDecided(choice);
    setAnswers((before) => [
      ...before,
      {
        key: 'decision',
        tone: 'ok',
        tag: t('sample.chat.decisionDone.sys.tag'),
        text: t('sample.chat.decisionDone.sys.text', {
          choice: t(`sample.chat.decisionDone.${choice}`),
        }),
        time: DECISION_HOUR,
      },
    ]);
  };
  const replyLabel = (id: ReplyId) => `${id}. ${t(`sample.chat.choices.items.${id}.label`)}`;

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
              className={props.layout === 'normal' ? 'ib' : 'ib on'}
              id="layout-toggle"
              title={layoutTitle}
              onClick={() => {
                props.onLayout(next);
              }}
            >
              <LayoutIcon />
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
          <span className="pill warn" id="pend" hidden={pending === 0}>
            {t(pending === 1 ? 'chat.pendingOne' : 'chat.pendingMany', { n: pending })}
          </span>
        </div>
      </div>
      <div className="who">
        <div className="avatar">{t('sample.chat.avatar')}</div>
        <b>{t('sample.chat.who')}</b>
        <small id="who-sub">{t('sample.chat.whoMeta')}</small>
        <span className="badge ok" style={{ marginLeft: 'auto' }}>
          {t('chat.connected')}
        </span>
      </div>

      <div className="msgs" id="msgs" ref={messages}>
        <div className="msgs-in" id="msgs-in">
          <div className="m you" data-mid="s0">
            {t('sample.chat.you')}
          </div>
          <MessageActions />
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
          <div className={decided === undefined ? 'decision' : 'decision done'} id="decision">
            <h4>
              {decided === undefined
                ? t('sample.chat.decision.title')
                : t('sample.chat.decisionDone.title')}
            </h4>
            {decided === undefined ? (
              <p>{t('sample.chat.decision.text')}</p>
            ) : (
              <p>{t('sample.chat.decision.text')}</p>
            )}
            <div className="opts">
              {decided === undefined ? (
                <>
                  <button
                    className="btn pri"
                    onClick={() => {
                      decide('mock');
                    }}
                  >
                    {t('sample.chat.decision.mock')}
                  </button>
                  <button
                    className="btn"
                    onClick={() => {
                      decide('wait');
                    }}
                  >
                    {t('sample.chat.decision.wait')}
                  </button>
                </>
              ) : (
                <span className="muted">
                  {t('sample.chat.decisionDone.chose')}{' '}
                  <b>{t(`sample.chat.decisionDone.${decided}`)}</b>
                </span>
              )}
            </div>
          </div>
          {/* The turn that ended, with its foot; then the one running, live (#570 of the mockup). */}
          <div className="m you" data-mid="s1">
            {t('sample.chat.you1')}
          </div>
          <MessageActions />
          <div className="m orq live">
            <Step
              mark={<span className="st ok">✓</span>}
              x={t('sample.chat.turn1.read.x')}
              verb={t('sample.chat.turn1.read.verb')}
              subject={t('sample.chat.turn1.read.subject')}
            >
              {t('sample.chat.turn1.read.body')}
            </Step>
            <Step
              mark={<span className="st ok">✓</span>}
              x={t('sample.chat.turn1.ran.x')}
              verb={t('sample.chat.turn1.ran.verb')}
              subject={t('sample.chat.turn1.ran.subject')}
            >
              {t('sample.chat.turn1.ran.body')}
            </Step>
            <div className="say">{t('sample.chat.turn1.say')}</div>
            <div className="turnfoot">
              <span className="ok">✓</span> {t('sample.chat.turn1.foot')}
            </div>
          </div>
          <div className="m orq">
            {t('sample.chat.choices.lead')}
            <br />
            <br />
            {REPLY_IDS.map((id, index) => (
              <span key={id}>
                {index === 0 ? null : <br />}
                {replyLabel(id)} — {t(`sample.chat.choices.items.${id}.hint`)}
              </span>
            ))}
            <div className="meta">09:43</div>
          </div>
          {reply === undefined ? (
            <div className="decision reply-options" id="reply-options">
              <h4>{t('chat.options.title')}</h4>
              <div className="opts col" role="listbox" aria-label={t('chat.options.title')}>
                {REPLY_IDS.map((id) => (
                  <button
                    key={id}
                    className="btn chat-opt"
                    role="option"
                    aria-selected="false"
                    onClick={() => {
                      setReply(id);
                    }}
                  >
                    {replyLabel(id)}
                    <small>{t(`sample.chat.choices.items.${id}.hint`)}</small>
                  </button>
                ))}
              </div>
              <div className="foot">{t('chat.options.hint')}</div>
            </div>
          ) : (
            <div className="m you">{replyLabel(reply)}</div>
          )}
          <div className="m you" data-mid="s2">
            {t('sample.chat.you2')}
          </div>
          <MessageActions />
          <div className="m orq live" aria-live="polite">
            <details className="tl">
              <summary>
                <span className="st" style={{ color: 'var(--sys)' }}>
                  ∴
                </span>
                {t('sample.chat.turn2.think.label')}
              </summary>
              <div>{t('sample.chat.turn2.think.body')}</div>
            </details>
            <Step
              mark={<span className="st ok">✓</span>}
              x={t('sample.chat.turn2.read.x')}
              verb={t('sample.chat.turn2.read.verb')}
              subject={t('sample.chat.turn2.read.subject')}
            >
              {t('sample.chat.turn2.read.body')}
            </Step>
            <Step
              mark={<span className="st ok">✓</span>}
              x={t('sample.chat.turn2.consult.x')}
              verb={t('sample.chat.turn2.consult.verb')}
              subject={t('sample.chat.turn2.consult.subject')}
            >
              {t('sample.chat.turn2.consult.body')}
              <br />
              {t('sample.chat.turn2.consult.result')}
            </Step>
            <details className="tl" open>
              <summary>
                <span className="st" style={{ color: 'var(--accent)' }}>
                  ☰
                </span>
                {t('sample.chat.turn2.plan.label')} <b>{t('sample.chat.turn2.plan.of')}</b>
              </summary>
              <div>
                <ol>
                  {(['0', '1', '2', '3'] as const).map((index) => (
                    <li key={index}>
                      {index === '2' ? (
                        <b>{t(`sample.chat.turn2.plan.items.${index}`)}</b>
                      ) : (
                        t(`sample.chat.turn2.plan.items.${index}`)
                      )}
                    </li>
                  ))}
                </ol>
              </div>
            </details>
            <Step
              mark={<span className="st run">⠹</span>}
              x={t('sample.chat.turn2.run.x')}
              verb={t('sample.chat.turn2.run.verb')}
              subject={t('sample.chat.turn2.run.subject')}
            >
              {t('sample.chat.turn2.run.body')}
            </Step>
            <div className="say">
              {t('sample.chat.turn2.say')}
              <span className="caret"></span>
            </div>
            <div className="working">
              {t('sample.chat.turn2.working.before')} <kbd>Esc</kbd>{' '}
              {t('sample.chat.turn2.working.stop')} <kbd>Ctrl</kbd>+<kbd>T</kbd>{' '}
              {t('sample.chat.turn2.working.tools')}
            </div>
          </div>
          {SAMPLE_PERMISSIONS.map((card) => {
            const choice = chosen[card.id];
            const kind = t(`sample.chat.perm.kinds.${card.kind}`);
            const after = t(`sample.chat.perm.${card.id}.after`);
            const label = (id: PermissionChoice) =>
              t(
                id === 'approved'
                  ? 'sample.chat.perm.approve'
                  : id === 'refused'
                    ? 'sample.chat.perm.refuse'
                    : 'sample.chat.perm.always',
              );
            return (
              <div
                key={card.id}
                className={choice === undefined ? 'decision perm' : 'decision perm done'}
                id={`perm-${card.id}`}
                data-permission={card.id}
              >
                <h4>
                  {t(choice === undefined ? 'chat.permission.title' : 'chat.permission.doneTitle', {
                    who: card.who,
                    kind,
                  })}
                </h4>
                <p>
                  {t(`sample.chat.perm.${card.id}.before`)} <code>{card.code}</code>
                  {/^[,.;:]/.test(after) ? '' : ' '}
                  {after}
                </p>
                <div className="opts">
                  {choice === undefined ? (
                    card.choices.map((id) => (
                      <button
                        key={id}
                        className={id === 'approved' ? 'btn pri' : 'btn'}
                        onClick={() => {
                          answerPermission(card, id);
                        }}
                      >
                        {label(id)}
                      </button>
                    ))
                  ) : (
                    <span className="muted">
                      {t('chat.permission.chose')} <b>{label(choice)}</b>
                    </span>
                  )}
                </div>
                <div className="meta">{t(`sample.chat.perm.${card.id}.meta`)}</div>
              </div>
            );
          })}
          {answers.map((line) => (
            <div key={line.key} className={`sys ${line.tone}`}>
              <span className="tag">{line.tag}</span>
              <span>{line.text}</span>
              <time>{line.time}</time>
            </div>
          ))}
        </div>
      </div>

      <div className="composer">
        <div className="tray" id="tray" hidden></div>
        <div className="queue" id="queue" hidden></div>
        <div className="box" id="cbox">
          <div className="cx a" id="cx-att"></div>
          <div className="dict" id="dict" hidden></div>
          <textarea
            id="cta"
            placeholder={t('sample.chat.placeholder')}
            aria-label={t('sample.chat.messageLabel')}
          ></textarea>
          <div className="tools" id="ctools">
            <span>{t('chat.target', { piece: 14 })}</span>
            <span>·</span>
            <div className="menu">
              <button
                className="ib"
                title={t('sample.chat.attach')}
                aria-label={t('sample.chat.attachLabel')}
                aria-haspopup="true"
              >
                <AttachIcon />
              </button>
            </div>
            <button
              className="ib"
              title={t('sample.chat.dictation')}
              aria-label={t('sample.chat.dictLabel')}
              aria-pressed="false"
            >
              <DictationIcon />
            </button>
            <span>{t('chat.file')}</span>
            <span>{t('chat.commands')}</span>
            <button className="btn pri sm" title={`${t('chat.send')} (Enter)`}>
              {t('chat.send')}
            </button>
          </div>
          <div className="dwrap" id="dwrap">
            <span title={t('sample.chat.directorTitle')}>{t('sample.chat.director')}</span>
            <div className="menu">
              <button className="chip" aria-haspopup="true" aria-expanded="false">
                {t('sample.chat.model')}
              </button>
            </div>
            <div className="menu">
              <button className="chip" aria-haspopup="true" aria-expanded="false">
                {t('sample.chat.effort')}
              </button>
            </div>
            <button className="chip" title={t('sample.chat.directorSwap')}>
              {t('sample.chat.executor')}
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}

/** The second chat, drawn only in the split screen (`#chat2` of the mockup). */
export function SampleChat2(props: { readonly onLayout: (layout: ChatLayout) => void }) {
  const { t } = useTranslation();
  return (
    <section className="chat chat2" id="chat2" aria-label={t('sample.chat.second.label')}>
      <div className="ctx">
        <div className="ctx-top">
          <div style={{ minWidth: 0 }}>
            <div className="crumb">{t('sample.chat.second.crumb')}</div>
            <h1>{t('sample.chat.second.title')}</h1>
          </div>
          <div className="ctx-acts">
            <button
              className="ib"
              title={t('chat.layout.closeSplit')}
              onClick={() => {
                props.onLayout(CHAT_LAYOUTS[0] ?? 'normal');
              }}
            >
              ×
            </button>
          </div>
        </div>
        <div className="pills">
          <span className="pill warn">{t('sample.chat.second.pills.wait')}</span>
          <span className="pill">{t('sample.chat.second.pills.piece')}</span>
          <span className="pill">{t('sample.chat.second.pills.elapsed')}</span>
        </div>
      </div>
      <div className="who">
        <div className="avatar">{t('sample.chat.avatar')}</div>
        <b>{t('sample.chat.who')}</b>
        <small>{t('sample.chat.second.whoMeta')}</small>
      </div>
      <div className="msgs">
        <div className="msgs-in">
          <div className="m you">{t('sample.chat.second.you')}</div>
          <div className="m orq">
            {t('sample.chat.second.orq.before')} <b>{t('sample.chat.second.orq.piece')}</b>
            {t('sample.chat.second.orq.after')}
            <div className="meta">09:30</div>
          </div>
          <div className="sys">
            <span className="tag">{t('sample.chat.second.author.tag')}</span>
            {t('sample.chat.second.author.text')}
            <time>09:36</time>
          </div>
          <div className="sys warn">
            <span className="tag">{t('sample.chat.second.decision.tag')}</span>
            {t('sample.chat.second.decision.text')}
            <time>09:44</time>
          </div>
        </div>
      </div>
      <div className="composer">
        <div className="box">
          <textarea placeholder={t('sample.chat.second.placeholder')}></textarea>
          <div className="tools">
            <span>{t('sample.chat.second.target')}</span>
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
