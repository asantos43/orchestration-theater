// SPDX-License-Identifier: MPL-2.0
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge } from '../components/ui.js';
import {
  SAMPLE_FILES_EDIT_MODE,
  SAMPLE_FILES_OPEN,
  SAMPLE_FILES_PDF_PAGES,
  SAMPLE_FILES_TEXTS,
  SAMPLE_FILES_TREE,
} from '../sample.js';
import { highlightLine } from './highlight-line.js';
import { FilesLayout, Seg, TreeButton, ViewerFrame } from './parts.js';

type Mode = 'view' | 'edit';
type ActorState = 'active' | 'idle';

const GLYPHS = { img: '▨', pdf: '▤', txt: '·' } as const;

/**
 * The "Files" tab in the `sample` data mode: the "4. Arquivos" screen of the mockup, with its
 * example tree and texts. The state is local (which file is open, which folders are closed, the
 * simulated state of the Actor, the edited texts), as in the mockup; nothing goes to a daemon.
 */
export function SampleFiles() {
  const { t } = useTranslation();
  const [open, setOpen] = useState<string>(SAMPLE_FILES_OPEN);
  const [closed, setClosed] = useState<Readonly<Record<string, boolean>>>({});
  const [mode, setMode] = useState<Mode>('view');
  const [actor, setActor] = useState<ActorState>('active');
  const [edits, setEdits] = useState<Readonly<Record<string, string>>>({});
  const [page, setPage] = useState(1);

  const hidden = (path: string): boolean =>
    Object.keys(closed).some((folder) => closed[folder] === true && path.startsWith(`${folder}/`));
  const node = SAMPLE_FILES_TREE.find((item) => item.p === open) ?? SAMPLE_FILES_TREE[0];
  if (node === undefined) return null;
  const isText = node.t === 'txt';
  const text = edits[open] ?? SAMPLE_FILES_TEXTS[open] ?? '';
  const lines = text.split('\n');
  const locked = actor === 'active' && SAMPLE_FILES_EDIT_MODE === 'idle_only';
  const editBadge = <Badge>{`app.files.edit: ${SAMPLE_FILES_EDIT_MODE}`}</Badge>;

  const openFile = (path: string): void => {
    setOpen(path);
    setMode('view');
    setPage(1);
  };
  const discard = (): void => {
    setMode('view');
    setEdits((all) => Object.fromEntries(Object.entries(all).filter(([path]) => path !== open)));
  };

  let body: ReactNode = null;
  if (isText && mode === 'view') {
    body = (
      <pre className="code">
        {lines.map((line, index) => (
          <span className="cl" key={index}>
            <i>{index + 1}</i>
            {highlightLine(line)}
          </span>
        ))}
      </pre>
    );
  } else if (isText) {
    body = (
      <>
        <div className={locked ? 'note warn' : 'note ok'} style={{ margin: '10px 10px 0' }}>
          {t(locked ? 'files.edit.locked' : 'files.edit.free')}
          <span className="sp"></span>
          {editBadge}
        </div>
        <textarea
          className="in editor"
          id="f-ed"
          spellCheck={false}
          disabled={locked}
          value={text}
          onChange={(event) => {
            setEdits((all) => ({ ...all, [open]: event.target.value }));
          }}
        />
        <div
          className="actions end"
          style={{ padding: '8px 10px', borderTop: '1px solid var(--line)' }}
        >
          <button className="btn ghost sm" onClick={discard}>
            {t('files.edit.discard')}
          </button>
          <button
            className="btn pri sm"
            disabled={locked}
            onClick={() => {
              setMode('view');
            }}
          >
            {t('files.edit.save')}
          </button>
        </div>
      </>
    );
  } else if (node.t === 'img') {
    body = (
      <div className="imgv">
        <svg viewBox="0 0 520 190" role="img" aria-label={t('sample.files.image.label')}>
          <path d="M150 95 H200" />
          <path d="M320 95 H370" className="h" />
          <path d="M260 70 V30 H100 V60" className="h" />
          <rect x="20" y="62" width="130" height="66" rx="9" />
          <text x="36" y="92">
            {t('sample.files.image.browser')}
          </text>
          <text className="s" x="36" y="110">
            {t('sample.files.image.login')}
          </text>
          <rect className="a" x="200" y="62" width="120" height="66" rx="9" />
          <text x="216" y="92">
            {t('sample.files.image.api')}
          </text>
          <text className="s" x="216" y="110">
            {t('sample.files.image.service')}
          </text>
          <rect x="370" y="62" width="130" height="66" rx="9" />
          <text x="386" y="92">
            {t('sample.files.image.provider')}
          </text>
          <text className="s" x="386" y="110">
            {t('sample.files.image.providers')}
          </text>
          <text className="s" x="110" y="24">
            {t('sample.files.image.redirect')}
          </text>
          <text className="s" x="214" y="156">
            {t('sample.files.image.steps')}
          </text>
        </svg>
      </div>
    );
  } else if (node.t === 'pdf') {
    body = (
      <div className="pdf">
        <div className="pdf-pg">
          {page === 1 ? <div className="tt"></div> : null}
          {Array.from({ length: 14 }, (_, index) => (
            <div
              key={index}
              className="ln"
              style={{ width: index % 5 === 4 ? '60%' : '100%' }}
            ></div>
          ))}
        </div>
        <div className="actions">
          <button
            className="btn sm"
            disabled={page <= 1}
            onClick={() => {
              setPage((p) => Math.max(1, p - 1));
            }}
          >
            ‹
          </button>
          <span className="muted" style={{ fontSize: '12.5px' }}>
            {t('files.pdf.page', { page, total: SAMPLE_FILES_PDF_PAGES })}
          </span>
          <button
            className="btn sm"
            disabled={page >= SAMPLE_FILES_PDF_PAGES}
            onClick={() => {
              setPage((p) => Math.min(SAMPLE_FILES_PDF_PAGES, p + 1));
            }}
          >
            ›
          </button>
        </div>
      </div>
    );
  }

  const meta = isText
    ? t('sample.files.meta.lines', { n: lines.length })
    : node.t === 'img'
      ? t('sample.files.meta.image')
      : t('sample.files.meta.pdf', { n: SAMPLE_FILES_PDF_PAGES });

  return (
    <FilesLayout
      tree={
        <div className="tree">
          {SAMPLE_FILES_TREE.filter((item) => !hidden(item.p)).map((item) => {
            const isDir = item.t === 'dir';
            const glyph = isDir ? (closed[item.p] === true ? '▸' : '▾') : GLYPHS[item.t];
            return (
              <TreeButton
                key={item.p}
                depth={item.d}
                glyph={glyph}
                name={(item.p.split('/').pop() ?? item.p) + (isDir ? '/' : '')}
                on={item.p === open}
                badge={
                  item.mod === undefined ? undefined : (
                    <Badge tone={item.mod === 'A' ? 'ok' : 'warn'}>{item.mod}</Badge>
                  )
                }
                onClick={() => {
                  if (isDir) setClosed((all) => ({ ...all, [item.p]: all[item.p] !== true }));
                  else openFile(item.p);
                }}
              />
            );
          })}
        </div>
      }
      view={
        <ViewerFrame
          path={open}
          meta={<Badge>{meta}</Badge>}
          controls={
            <>
              {isText ? (
                <Seg
                  items={[
                    ['view', t('files.mode.view')],
                    ['edit', t('files.mode.edit')],
                  ]}
                  current={mode}
                  onPick={setMode}
                />
              ) : null}
              <span className="faint" style={{ fontSize: '11.5px' }}>
                {t('files.actor.label')}
              </span>
              <span title={t('files.actor.simulate')}>
                <Seg
                  items={[
                    ['active', t('files.actor.active')],
                    ['idle', t('files.actor.idle')],
                  ]}
                  current={actor}
                  onPick={setActor}
                />
              </span>
            </>
          }
        >
          {body}
        </ViewerFrame>
      }
    />
  );
}
