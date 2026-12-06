// SPDX-License-Identifier: MPL-2.0
import {
  clockOf,
  entryTextOf,
  highlightLines,
  languageOfTag,
  type ChatDiffMode,
  type CodeSpan,
  type ChatEntry,
  type ChatMarkdownMode,
  type ChatToolsMode,
  type ChatTurnFooterMode,
  type EntryText,
  type TurnRow,
} from '@otheater/client';
import { renderMarkdown, type CodeHighlight } from '@otheater/file-viewers';
import { Fragment, useEffect, useMemo, useRef, type MouseEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { roleName } from '../../role-name.js';
import { entryTranslate, type ChatTranslate } from './texts.js';
import type { IndicationNote } from './use-indication-notes.js';

type SysTone = '' | 'ok' | 'warn';

/** The tag of a line of the system: the kind of notice, or the kind of the entry. */
function tagOf(entry: ChatEntry): string {
  const { body } = entry;
  switch (body.kind) {
    case 'system':
      return body.notice.kind;
    case 'shellRefused':
      return 'shell_refused';
    default:
      return body.kind;
  }
}

/** [proposta] The tone of a line: a wait, a refusal or a failure warns; the rest is neutral. */
function toneOf(entry: ChatEntry): SysTone {
  const { body } = entry;
  switch (body.kind) {
    case 'error':
    case 'held':
    case 'shellRefused':
      return 'warn';
    case 'system':
      return body.notice.kind === 'selection_wait' ||
        body.notice.kind === 'reset_wait' ||
        body.notice.kind === 'director_failover' ||
        body.notice.kind === 'workflow_budget' ||
        // N417: the Director waits for the pool, or opened with little free RAM.
        (body.notice.kind === 'director_admission' &&
          (body.notice.outcome === 'waiting' || body.notice.lowRam))
        ? 'warn'
        : '';
    default:
      return '';
  }
}

function Terminal(props: { readonly text: EntryText }) {
  const block = props.text.terminal;
  if (block === undefined) return null;
  return (
    <div className="term">
      <div className="hd">{block.header}</div>
      {block.output.map((line, at) => (
        <div key={at}>{line}</div>
      ))}
      {block.notes.map((note, at) => (
        <div key={`n${String(at)}`} className={`n-${note.tone}`}>
          {note.text}
        </div>
      ))}
    </div>
  );
}

/**
 * A link of a message opens in a new tab: followed in place, it would take the page of the chat
 * away. `renderMarkdown` keeps only web and mail addresses, so nothing else reaches here.
 */
function openLink(event: MouseEvent<HTMLDivElement>): void {
  const target = event.target instanceof Element ? event.target.closest('a[href]') : null;
  const href = target?.getAttribute('href');
  if (href === null || href === undefined) return;
  event.preventDefault();
  window.open(href, '_blank', 'noopener,noreferrer');
}

const escapeHtml = (text: string): string =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

/**
 * The code of a code block of the chat coloured by the language of its tag (N424), as the
 * `tok-*` spans the code viewer styles; `undefined` (a block as it is) when the tag names none.
 */
const codeHtml: CodeHighlight = (code, lang) => {
  const language = languageOfTag(lang);
  if (language === undefined) return undefined;
  return highlightLines(code, language)
    .map((line) =>
      line
        .map((span) =>
          span.classes === ''
            ? escapeHtml(span.text)
            : `<span class="${escapeHtml(span.classes)}">${escapeHtml(span.text)}</span>`,
        )
        .join(''),
    )
    .join('\n');
};

/**
 * The text of a message as markdown (issue #566). The HTML comes from `renderMarkdown`, which shows
 * raw HTML as text, keeps only web and mail links and loads no picture. With `highlight`
 * (`ui.chat.highlight: on`, N424) the code blocks are coloured by their language.
 */
function Markdown(props: { readonly text: string; readonly highlight: boolean }) {
  const html = useMemo(
    () =>
      renderMarkdown(props.text, {
        breaks: true,
        ...(props.highlight ? { highlight: codeHtml } : {}),
      }),
    [props.text, props.highlight],
  );
  // The links inside are what takes the focus; Enter on one fires this click too.
  return <div className="md" onClick={openLink} dangerouslySetInnerHTML={{ __html: html }} />;
}

/** Whether a message of `who` is drawn as markdown under `mode` (the lines of the system never are). */
export function isMarkdown(mode: ChatMarkdownMode, who: ChatEntry['who']): boolean {
  return mode === 'all' ? who !== 'system' : mode === 'director' && who === 'director';
}

/**
 * The live turn of the Director (issue #570): one line per row, the mark in the color of its tone and
 * the depth as an indent, as the TUI draws it.
 */
function Turn(props: { readonly rows: readonly TurnRow[] }) {
  return (
    <div className="turn">
      {props.rows.map((row, index) => (
        <div
          // The rows of a turn have no identity of their own: the position is stable.
          key={index}
          className={`tr t-${row.tone}`}
          style={row.depth > 0 ? { paddingLeft: `${String(row.depth * 1.2)}em` } : undefined}
        >
          {row.mark === '' ? null : <span className="mk">{row.mark}</span>}
          {row.code === undefined ? row.text : <Code text={row.text} code={row.code} />}
        </div>
      ))}
    </div>
  );
}

/**
 * A diff line with its syntax colours (N424): the mark (`+`, `-`, space) as it is, then the tokens as
 * `tok-*` spans; a token with no class keeps the colour of the line.
 */
function Code(props: { readonly text: string; readonly code: readonly CodeSpan[] }) {
  return (
    <>
      {Array.from(props.text)[0] ?? ''}
      {props.code.map((span, index) =>
        span.classes === '' ? (
          // The spans of a line have no identity of their own: the position is stable.
          <Fragment key={index}>{span.text}</Fragment>
        ) : (
          <span key={index} className={span.classes}>
            {span.text}
          </span>
        ),
      )}
    </>
  );
}

function Line(props: {
  readonly entry: ChatEntry;
  readonly text: EntryText;
  readonly t: ChatTranslate;
  readonly markdown: ChatMarkdownMode;
  readonly highlight: boolean;
}) {
  const { entry, text, t } = props;
  const body = isMarkdown(props.markdown, entry.who) ? (
    <Markdown text={text.text} highlight={props.highlight} />
  ) : (
    text.text
  );
  if (text.terminal !== undefined) {
    return (
      <div className="m orq">
        <Terminal text={text} />
        <div className="meta">{text.at}</div>
      </div>
    );
  }
  if (entry.who === 'you') {
    return <div className={entry.queued === true ? 'm you q' : 'm you'}>{body}</div>;
  }
  if (text.turn !== undefined) {
    return (
      <div className="m orq">
        <Turn rows={text.turn} />
        <div className="meta">{text.at}</div>
      </div>
    );
  }
  if (entry.who === 'director') {
    return (
      <div className="m orq">
        {body}
        {text.footer === undefined ? null : <div className="meta turn-foot">{text.footer}</div>}
        <div className="meta">{text.at}</div>
      </div>
    );
  }
  const tone = toneOf(entry);
  return (
    <div className={tone === '' ? 'sys' : `sys ${tone}`}>
      <span className="tag">{t(`chat.tag.${tagOf(entry)}`, { defaultValue: tagOf(entry) })}</span>
      {text.text}
      <time>{text.at}</time>
    </div>
  );
}

/**
 * The line of an indication that went to the tray (N414), as `chatSys` of the mockup draws it: the
 * kind as the tag, the label in mono, the detail in quotes when there is one, and what was attached.
 */
function Note(props: { readonly note: IndicationNote; readonly t: ChatTranslate }) {
  const { note, t } = props;
  const what = t(
    note.kind === 'web_element' ? 'chat.indicationNote.captured' : 'chat.indicationNote.attached',
  );
  return (
    <div className="sys" data-indication={note.id}>
      <span className="tag">{t(`chat.tag.${note.kind}`, { defaultValue: note.kind })}</span>
      <span>
        <span className="mono">{note.label}</span>
        {note.detail === '' ? '' : ` · “${note.detail}”`}
        {` · ${what}`}
      </span>
      <time>{clockOf(note.at)}</time>
    </div>
  );
}

export interface ThreadProps {
  readonly entries: readonly ChatEntry[];
  /** What follows the messages: the cards of the pending decisions. */
  readonly children?: ReactNode;
  /** Changes when something new is drawn after the entries (a card), so the thread scrolls to it. */
  readonly tail: number;
  /** The lines of the indications that went to the tray, each after the entry it followed. */
  readonly notes?: readonly IndicationNote[] | undefined;
  /** `ui.chat.markdown` (issue #566): which messages are drawn as markdown; `director` when absent. */
  readonly markdown?: ChatMarkdownMode | undefined;
  /** `ui.chat.tools` (issue #570): how the tool calls of a live turn are drawn; `collapsed` when absent. */
  readonly tools?: ChatToolsMode | undefined;
  /** `ui.chat.turnFooter` (issue #570): what the footer of a reply of the Director says; `full` when absent. */
  readonly turnFooter?: ChatTurnFooterMode | undefined;
  /** `ui.chat.diff` (issue #570, N423): the diffs of the edit tools; `color` when absent. */
  readonly diff?: ChatDiffMode | undefined;
  /** `ui.chat.highlight` (issue #570, N424): syntax colours in code blocks and diffs; on when absent. */
  readonly highlight?: boolean | undefined;
}

/**
 * The thread of the chat (`.msgs`): the messages of the Producer and of the Director, the lines of
 * the system (the author, the reviewer, the script, a wait, a notice) and the blocks of the `!`
 * commands, with the words of the same catalog the TUI reads (`chat.entry`). It stays at the end
 * while something new arrives, unless the Producer scrolled up to read.
 */
export function Thread(props: ThreadProps) {
  const { t, i18n } = useTranslation();
  const element = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const texts = useMemo(() => {
    const translate = entryTranslate(t as ChatTranslate);
    const options = {
      tools: props.tools ?? 'collapsed',
      turnFooter: props.turnFooter ?? 'full',
      diff: props.diff ?? 'color',
      highlight: props.highlight ?? true,
      roleName: (id: string) => roleName(t, id),
    };
    return props.entries.map((entry) => entryTextOf(translate, entry, options));
    // `i18n.language` makes the words follow the language that changes without a new `t`.
  }, [props.entries, props.tools, props.turnFooter, props.diff, props.highlight, t, i18n.language]);

  useEffect(() => {
    const node = element.current;
    if (node !== null && atEnd.current) node.scrollTop = node.scrollHeight;
  }, [texts, props.tail, props.notes]);

  const notes = props.notes ?? [];
  const notesAfter = (count: number, last: boolean) =>
    notes
      .filter((note) => (last ? note.after >= count : note.after === count))
      .map((note) => <Note key={note.id} note={note} t={t as ChatTranslate} />);

  return (
    <div
      className="msgs"
      id="msgs"
      ref={element}
      onScroll={(event) => {
        const node = event.currentTarget;
        atEnd.current = node.scrollHeight - node.scrollTop - node.clientHeight < 48;
      }}
    >
      <div className="msgs-in" id="msgs-in">
        {props.entries.length === 0 && props.children === undefined && notes.length === 0 ? (
          <div className="chat-empty">{t('chat.empty')}</div>
        ) : null}
        {notesAfter(0, props.entries.length === 0)}
        {props.entries.map((entry, at) => {
          const text = texts[at];
          return (
            <Fragment key={entry.id}>
              {text === undefined ? null : (
                <Line
                  entry={entry}
                  text={text}
                  t={t as ChatTranslate}
                  markdown={props.markdown ?? 'director'}
                  highlight={props.highlight ?? true}
                />
              )}
              {notesAfter(at + 1, at + 1 === props.entries.length)}
            </Fragment>
          );
        })}
        {props.children}
      </div>
    </div>
  );
}
