// SPDX-License-Identifier: MPL-2.0
import type { TFunction } from 'i18next';
import {
  commentIndication,
  commentLabel,
  pairDiffLines,
  statLabel,
  stepHunk,
  type DiffFile,
  type DiffHunk,
  type DiffView,
  type HunkStop,
  type UnifiedDiffLine,
} from '@otheater/client';
import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';
import { useIndicationRegistry } from '../../components/chat/chat-context.js';
import { Badge } from '../../components/ui.js';
import { Seg } from '../../files/parts.js';

/*
 * The diff of the Changes tab (P11 of docs/32), with the DOM of the mockup
 * (docs/framework-ideas/mockup/app.html, "3. MUDANÇAS"): the bar with the figures and the
 * Unified / Side by side control, the files at the left, one hunk at the right with a "＋ comentar"
 * button on each line. A comment on a line or range (shift-click) becomes a `code_snippet` in the
 * tray of the chat, through the registry of indications (P7). The `sample` and the `api` data modes
 * both draw it; the files come already read (`parseDiffFiles` of the client).
 */

/** The id of the tab, carried by the indication (the tray may take the person back here). */
export const CHANGES_TAB = 'changes';

/** The kind of indication a comment becomes (named in the hint above the diff). */
const INDICATION_KIND = 'code_snippet';

/** The record without one key (the comments are never mutated in place). */
function without(record: Comments, key: string): Record<string, Comment> {
  return Object.fromEntries(Object.entries(record).filter(([name]) => name !== key));
}

const SIGN = { add: '+ ', del: '− ', ctx: '  ', hunk: '  ' } as const;

/** What the person is writing about some lines of a hunk (`from` and `to` are indexes of its lines). */
interface Comment {
  readonly from: number;
  readonly to: number;
  readonly text: string;
  readonly sent: boolean;
}

type Comments = Readonly<Record<string, Comment>>;

const START: HunkStop = { file: 0, hunk: 0 };

const commentKey = (stop: HunkStop, from: number, to: number): string =>
  `${String(stop.file)}:${String(stop.hunk)}:${String(from)}-${String(to)}`;

function CommentBox(props: {
  readonly label: string;
  readonly comment: Comment;
  readonly onChange: (text: string) => void;
  readonly onSend: () => void;
  readonly onCancel: () => void;
}) {
  const { t } = useTranslation();
  const field = useRef<HTMLTextAreaElement>(null);
  const { comment } = props;
  const sent = comment.sent;
  useEffect(() => {
    if (!sent) field.current?.focus({ preventScroll: true });
  }, [sent]);
  if (comment.sent) {
    return (
      <div className="dcm">
        <Badge tone="ok">{t('changes.sent')}</Badge>{' '}
        <b className="mono" style={{ fontSize: '12px' }}>
          {props.label}
        </b>
        {` · “${comment.text}”`}
      </div>
    );
  }
  return (
    <div className="dcm">
      <b>
        {t('changes.commentOn')}{' '}
        <span className="mono" style={{ fontSize: '12px' }}>
          {props.label}
        </span>
      </b>{' '}
      <span className="faint">{t('changes.becomes')}</span>
      <textarea
        ref={field}
        className="in"
        rows={2}
        placeholder={t('changes.placeholder')}
        value={comment.text}
        onChange={(event) => {
          props.onChange(event.target.value);
        }}
      />
      <div className="acts">
        <button className="btn pri sm" disabled={comment.text.trim() === ''} onClick={props.onSend}>
          {t('changes.send')}
        </button>
        <button className="btn ghost sm" onClick={props.onCancel}>
          {t('changes.cancel')}
        </button>
      </div>
    </div>
  );
}

/** The lines of one hunk, unified or side by side, with the comments that end on each line. */
function HunkBody(props: {
  readonly file: DiffFile;
  readonly hunk: DiffHunk;
  readonly stop: HunkStop;
  readonly sideBySide: boolean;
  readonly comments: Comments;
  readonly onOpen: (index: number, extend: boolean) => void;
  readonly onChange: (key: string, text: string) => void;
  readonly onSend: (key: string) => void;
  readonly onCancel: (key: string) => void;
}) {
  const { t } = useTranslation();
  const { file, hunk, stop, sideBySide } = props;
  const indexOf = useMemo(
    () => new Map(hunk.lines.map((line, index) => [line, index] as const)),
    [hunk],
  );
  const rows = useMemo(() => (sideBySide ? pairDiffLines(hunk.lines) : []), [hunk, sideBySide]);

  // The comments of this hunk: by the line they end on, and the lines an open one covers.
  const prefix = `${String(stop.file)}:${String(stop.hunk)}:`;
  const endingAt = new Map<number, [string, Comment][]>();
  const picked = new Set<number>();
  for (const [key, comment] of Object.entries(props.comments)) {
    if (!key.startsWith(prefix)) continue;
    endingAt.set(comment.to, [...(endingAt.get(comment.to) ?? []), [key, comment]]);
    if (!comment.sent) for (let at = comment.from; at <= comment.to; at += 1) picked.add(at);
  }

  const blocks = (index: number | undefined): ReactNode => {
    const here = index === undefined ? undefined : endingAt.get(index);
    if (here === undefined) return null;
    return here.map(([key, comment]) => (
      <CommentBox
        key={key}
        label={commentLabel(file.path, hunk.lines.slice(comment.from, comment.to + 1))}
        comment={comment}
        onChange={(text) => {
          props.onChange(key, text);
        }}
        onSend={() => {
          props.onSend(key);
        }}
        onCancel={() => {
          props.onCancel(key);
        }}
      />
    ));
  };

  const cell = (line: UnifiedDiffLine, cls: string): ReactNode => {
    const index = indexOf.get(line) ?? 0;
    return (
      <span className={picked.has(index) ? `t${cls} pick` : `t${cls}`}>
        {SIGN[line.kind]}
        {line.text}
        <button
          className="cm"
          aria-label={t('changes.commentLine', { line: line.newNo ?? line.oldNo ?? '' })}
          onClick={(event) => {
            props.onOpen(index, event.shiftKey);
          }}
        >
          {t('changes.comment')}
        </button>
      </span>
    );
  };
  const mark = (line: UnifiedDiffLine): string =>
    line.kind === 'add' ? ' add' : line.kind === 'del' ? ' del' : '';

  if (!sideBySide) {
    return (
      <>
        {hunk.lines.map((line, index) => (
          // The lines of a hunk have no identity of their own: the position is stable.
          <Fragment key={index}>
            <div className="dl">
              <span className="n">{line.oldNo ?? ''}</span>
              <span className="n">{line.newNo ?? ''}</span>
              {cell(line, mark(line))}
            </div>
            {blocks(index)}
          </Fragment>
        ))}
      </>
    );
  }
  return (
    <>
      {rows.map(({ before, after }, row) => (
        <Fragment key={row}>
          <div className="dl">
            <span className="n">{before?.oldNo ?? ''}</span>
            {before === undefined ? (
              <span className="t"></span>
            ) : before.kind === 'del' ? (
              cell(before, ' del')
            ) : (
              <span className="t">
                {SIGN.ctx}
                {before.text}
              </span>
            )}
            <span className="n">{after?.newNo ?? ''}</span>
            {after === undefined ? <span className="t"></span> : cell(after, mark(after))}
          </div>
          {before?.kind === 'del' ? blocks(indexOf.get(before)) : null}
          {after === undefined ? null : blocks(indexOf.get(after))}
        </Fragment>
      ))}
    </>
  );
}

/** The text of the hunk header: the `@@` line, the file and which hunk of its file this is. */
function HunkHeader(props: {
  readonly file: DiffFile;
  readonly hunk: DiffHunk;
  readonly number: number;
  readonly summary: boolean;
  readonly nav: { readonly prev: boolean; readonly next: boolean } | undefined;
  readonly onStep: (delta: -1 | 1) => void;
}) {
  const { t } = useTranslation();
  const { file, hunk, nav } = props;
  const text = [
    `${hunk.header} · ${file.path} · ${t('changes.hunkOf', { n: props.number, total: file.hunks.length })}`,
    props.summary ? t('changes.summary') : '',
  ]
    .filter((part) => part !== '')
    .join(' ');
  if (nav === undefined) return <div className="dh">{text}</div>;
  return (
    <div className="dh nav">
      <span>{text}</span>
      <span className="sp"></span>
      <button
        className="btn sm"
        disabled={!nav.prev}
        onClick={() => {
          props.onStep(-1);
        }}
      >
        {t('changes.prevHunk')}
      </button>
      <button
        className="btn sm"
        disabled={!nav.next}
        onClick={() => {
          props.onStep(1);
        }}
      >
        {t('changes.nextHunk')}
      </button>
    </div>
  );
}

const STATUS_KEY = {
  added: 'changes.status.added',
  deleted: 'changes.status.deleted',
  renamed: 'changes.status.renamed',
} as const;

function fileNote(file: DiffFile, t: TFunction): string {
  const parts = [statLabel(file)];
  if (file.binary) parts.push(t('changes.status.binary'));
  else if (file.status !== 'modified') parts.push(t(STATUS_KEY[file.status]));
  return parts.join(' · ');
}

/**
 * The files and hunks of a diff, with the control of the view and the comment on a line. The parent
 * gives a new `files` when the text of the diff changes; the state of the viewer (the hunk on
 * screen and the comments) starts over then, since a line number would mean another line.
 */
export function DiffViewer(props: {
  readonly files: readonly DiffFile[];
  /** The view the person has not chosen yet (`ui.tuiLayout.diffView`). */
  readonly defaultView: DiffView;
  /** Controls of the owner of the data, in the bar after the figures (the source and the refresh). */
  readonly extra?: ReactNode;
  /** Draws "(resumo)" after the hunk header, as the mockup's example does. */
  readonly summary?: boolean;
}) {
  const { t } = useTranslation();
  const registry = useIndicationRegistry();
  const { files } = props;
  const [owner, setOwner] = useState(files);
  const [stop, setStop] = useState<HunkStop>(START);
  const [chosen, setChosen] = useState<DiffView | undefined>(undefined);
  const [comments, setComments] = useState<Comments>({});
  const [anchor, setAnchor] = useState<(HunkStop & { readonly index: number }) | undefined>(
    undefined,
  );
  if (owner !== files) {
    setOwner(files);
    setStop(START);
    setComments({});
    setAnchor(undefined);
  }

  const view = chosen ?? props.defaultView;
  const file = files[stop.file];
  const hunk = file?.hunks[stop.hunk];
  const added = files.reduce((sum, item) => sum + item.added, 0);
  const removed = files.reduce((sum, item) => sum + item.removed, 0);

  const open = (index: number, extend: boolean): void => {
    // A range needs the line the first click picked, in this same hunk.
    const first =
      extend && anchor?.file === stop.file && anchor.hunk === stop.hunk ? anchor.index : undefined;
    const from = first === undefined ? index : Math.min(first, index);
    const to = first === undefined ? index : Math.max(first, index);
    const key = commentKey(stop, from, to);
    if (first === undefined) setAnchor({ ...stop, index });
    setComments((before) => {
      // The first click opened a comment on one line; the range replaces it if nothing was written.
      const single = first === undefined ? undefined : commentKey(stop, first, first);
      const draft = single === undefined ? undefined : before[single];
      const dropSingle = single !== undefined && single !== key && draft?.sent === false;
      const next = dropSingle && draft.text === '' ? without(before, single) : { ...before };
      const old = next[key];
      if (old === undefined || old.sent) next[key] = { from, to, text: '', sent: false };
      return next;
    });
  };
  const change = (key: string, text: string): void => {
    setComments((before) => {
      const old = before[key];
      return old === undefined ? before : { ...before, [key]: { ...old, text } };
    });
  };
  const cancel = (key: string): void => {
    setComments((before) => without(before, key));
  };
  const send = (key: string): void => {
    const comment = comments[key];
    if (file === undefined || hunk === undefined) return;
    if (comment === undefined || comment.sent || comment.text.trim() === '') return;
    registry.add(
      commentIndication({
        path: file.path,
        lines: hunk.lines.slice(comment.from, comment.to + 1),
        comment: comment.text,
        tab: CHANGES_TAB,
      }),
    );
    setComments((before) => ({
      ...before,
      [key]: { ...comment, text: comment.text.trim(), sent: true },
    }));
  };

  const step = (delta: -1 | 1): void => {
    const next = stepHunk(files, stop, delta);
    if (next !== undefined) setStop(next);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    const target = event.target;
    if (
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLInputElement ||
      target instanceof HTMLSelectElement
    ) {
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const delta = event.key === 'n' ? 1 : event.key === 'p' ? -1 : 0;
    if (delta === 0) return;
    event.preventDefault();
    step(delta);
  };

  const views: readonly (readonly [DiffView, string])[] = [
    ['unified', t('changes.unified')],
    ['side_by_side', t('changes.sideBySide')],
  ];
  const before = file === undefined ? undefined : stepHunk(files, stop, -1);
  const after = file === undefined ? undefined : stepHunk(files, stop, 1);
  const moved = (to: HunkStop | undefined): boolean =>
    to !== undefined && (to.file !== stop.file || to.hunk !== stop.hunk);

  return (
    <>
      <div className="rowbar">
        <b>{t('changes.filesChanged', { count: files.length })}</b>
        <Badge tone="ok">{`+${String(added)}`}</Badge>
        <Badge tone="err">{`−${String(removed)}`}</Badge>
        {props.extra}
        <span className="sp"></span>
        <Seg items={views} current={view} onPick={setChosen} />
      </div>
      <p className="cmp">
        {t('changes.hintBefore')}
        <code>{INDICATION_KIND}</code>
        {t('changes.hintAfter')}
      </p>
      {/* `n` and `p` step through the hunks while the focus is in the panel. */}
      <div className="traj" onKeyDown={onKeyDown}>
        <div className="att">
          {files.map((item, index) => (
            <button
              key={`${item.path}:${String(index)}`}
              className={index === stop.file ? 'on' : undefined}
              title={item.oldPath === undefined ? undefined : `${item.oldPath} → ${item.path}`}
              onClick={() => {
                setStop({ file: index, hunk: 0 });
              }}
            >
              <b className="mono" style={{ fontSize: '12px', overflowWrap: 'anywhere' }}>
                {item.path}
              </b>
              <small>{fileNote(item, t)}</small>
            </button>
          ))}
        </div>
        <div style={{ minWidth: 0 }}>
          <div className={view === 'side_by_side' ? 'diff sbs' : 'diff'}>
            {file === undefined || hunk === undefined ? (
              <>
                <div className="dh">{file?.path ?? ''}</div>
                <div className="dnote">
                  {file?.binary === true ? t('changes.binaryNote') : t('changes.noLines')}
                </div>
              </>
            ) : (
              <>
                <HunkHeader
                  file={file}
                  hunk={hunk}
                  number={stop.hunk + 1}
                  summary={props.summary === true}
                  nav={
                    file.hunks.length > 1 ? { prev: moved(before), next: moved(after) } : undefined
                  }
                  onStep={step}
                />
                <HunkBody
                  file={file}
                  hunk={hunk}
                  stop={stop}
                  sideBySide={view === 'side_by_side'}
                  comments={comments}
                  onOpen={open}
                  onChange={change}
                  onSend={send}
                  onCancel={cancel}
                />
              </>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
