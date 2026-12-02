// SPDX-License-Identifier: MPL-2.0
import type { ApiClient } from '@otheater/client';
import { FileViewer } from '@otheater/file-viewers';
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';
import { useActiveScenarioId } from '../active-scenario.js';
import { Badge } from '../components/ui.js';
import { FileEditor } from './FileEditor.js';
import { WorktreeFileSource } from './file-source.js';
import { emitFileIndication } from './indications.js';
import { takeOpenRequest, usePendingOpenRequest, type OpenRequest } from './open-request.js';
import { FilesLayout, Seg, TreeButton, ViewerFrame } from './parts.js';
import { formatSize } from './save-failure.js';
import { isIndicateShortcut, selectedText } from './selection.js';
import { glyphOf } from './tree.js';
import { useOpenFile } from './use-open-file.js';
import { useWorktreeTree } from './use-worktree-tree.js';
import { PDF_CONFIG, useViewerLabels, useViewerSettings } from './viewer-config.js';

/** The worktree the tab shows: a scenario, and (when an Actor showed a file) the play or demand. */
interface Scope {
  readonly scenarioId: string;
  readonly playId?: string | undefined;
  readonly demandId?: string | undefined;
}

/**
 * The "Files" tab in the `api` data mode (P12c of docs/32): the worktree of the scenario picked in the
 * side bar, read from the daemon; or, when an Actor called `show_file`, the worktree of that
 * scenario and demand. Changing the scenario in the side bar goes back to its own worktree.
 */
export function ApiFiles(props: { readonly client: ApiClient }) {
  const { t } = useTranslation();
  const active = useActiveScenarioId();
  const request = usePendingOpenRequest();
  const [scope, setScope] = useState<Scope | undefined>(undefined);
  const [wanted, setWanted] = useState<OpenRequest | undefined>(undefined);
  const handled = useRef(0);
  const lastActive = useRef(active);

  useEffect(() => {
    if (lastActive.current === active) return;
    lastActive.current = active;
    setScope(undefined);
  }, [active]);

  useEffect(() => {
    if (request === undefined || request.seq <= handled.current) return;
    handled.current = request.seq;
    takeOpenRequest(request.seq);
    setScope({
      scenarioId: request.scenarioId,
      playId: request.playId,
      demandId: request.demandId,
    });
    setWanted(request);
  }, [request]);

  const scenarioId = scope?.scenarioId ?? active;
  if (scenarioId === undefined) {
    return <div className="files-empty">{t('files.empty.noScenario')}</div>;
  }
  return (
    <Worktree
      key={`${scenarioId}\0${scope?.playId ?? ''}\0${scope?.demandId ?? ''}`}
      client={props.client}
      scenarioId={scenarioId}
      playId={scope?.playId}
      demandId={scope?.demandId}
      wanted={wanted}
      onShown={(seq) => {
        setWanted((current) => (current?.seq === seq ? undefined : current));
      }}
    />
  );
}

type Mode = 'view' | 'edit';
type Flash = 'saved' | 'indicated' | 'noSink' | 'noSelection';

const rowStyle = (depth: number): CSSProperties => ({
  paddingLeft: `${String(14 + depth * 14)}px`,
});

function Worktree(props: {
  readonly client: ApiClient;
  readonly scenarioId: string;
  readonly playId: string | undefined;
  readonly demandId: string | undefined;
  readonly wanted: OpenRequest | undefined;
  readonly onShown: (seq: number) => void;
}) {
  const { t } = useTranslation();
  const { client, scenarioId, playId, demandId } = props;
  const source = useMemo(
    () => new WorktreeFileSource(client, scenarioId, { playId, demandId }),
    [client, scenarioId, playId, demandId],
  );
  const tree = useWorktreeTree(source);
  const settings = useViewerSettings();
  const labels = useViewerLabels();
  const [open, setOpen] = useState<string | undefined>(undefined);
  const [mode, setMode] = useState<Mode>('view');
  const [flash, setFlash] = useState<Flash | undefined>(undefined);
  const { file, reload, retry } = useOpenFile(source, open);

  const openFile = useCallback((path: string) => {
    setOpen(path);
    setMode('view');
    setFlash(undefined);
  }, []);

  // `show_file`: the Actor asked for this file.
  const show = useEffectEvent((request: OpenRequest): void => {
    openFile(request.path);
    void tree.reveal(request.path);
    props.onShown(request.seq);
  });
  useEffect(() => {
    if (props.wanted !== undefined) show(props.wanted);
  }, [props.wanted]);

  // Ctrl+Shift+L: the selected text becomes an indication of the chat.
  const onBodyKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (open === undefined || !isIndicateShortcut(event.nativeEvent)) return;
    event.preventDefault();
    event.stopPropagation();
    const text = selectedText();
    if (text === '') setFlash('noSelection');
    else setFlash(emitFileIndication({ scenarioId, path: open, text }) ? 'indicated' : 'noSink');
  };

  const flashText = (key: Flash): string => {
    switch (key) {
      case 'saved':
        return t('files.notice.saved');
      case 'indicated':
        return t('files.notice.indicated');
      case 'noSink':
        return t('files.notice.noSink');
      case 'noSelection':
        return t('files.notice.noSelection');
    }
  };

  const treeView = (
    <>
      <div className="tree">
        {tree.rows.map((row): ReactNode => {
          if (row.type === 'entry') {
            const isDir = row.kind === 'dir';
            return (
              <TreeButton
                key={row.path}
                depth={row.depth}
                glyph={glyphOf(row)}
                name={row.name + (isDir ? '/' : '')}
                on={row.path === open}
                onClick={() => {
                  if (isDir) tree.toggle(row.path);
                  else openFile(row.path);
                }}
              />
            );
          }
          if (row.type === 'more') {
            return (
              <TreeButton
                key={row.key}
                depth={row.depth}
                name={row.loading ? t('files.tree.moreLoading') : t('files.tree.more')}
                more
                onClick={() => {
                  tree.loadMore(row.parent);
                }}
              />
            );
          }
          return (
            <div key={row.key} className="files-empty" style={rowStyle(row.depth)}>
              {row.status === 'loading'
                ? t('files.tree.loading')
                : row.status === 'empty'
                  ? t('files.tree.empty')
                  : t('files.tree.failed', { message: row.error ?? '' })}
              {row.status === 'failed' ? (
                <>
                  {' '}
                  <button
                    className="btn sm"
                    onClick={() => {
                      tree.retry(row.parent);
                    }}
                  >
                    {t('files.tree.retry')}
                  </button>
                </>
              ) : null}
            </div>
          );
        })}
      </div>
      <button
        className="btn sm"
        style={{ marginTop: '6px' }}
        onClick={() => {
          tree.reload();
        }}
      >
        {t('files.tree.reload')}
      </button>
    </>
  );

  let viewer: ReactNode;
  if (open === undefined || file === undefined) {
    viewer = (
      <div className="viewer">
        <div className="viewer-b">
          <div className="files-empty">{t('files.empty.noFile')}</div>
        </div>
      </div>
    );
  } else if (file.status !== 'ready') {
    viewer = (
      <ViewerFrame path={open} meta={null} controls={null}>
        {file.status === 'loading' ? (
          <div className="files-empty">{t('files.empty.loading')}</div>
        ) : (
          <div className="note err" role="alert">
            {t('files.notice.loadFailed', { message: file.message })}
            <span className="sp"></span>
            <button className="btn sm" onClick={retry}>
              {t('files.tree.retry')}
            </button>
          </div>
        )}
      </ViewerFrame>
    );
  } else {
    const { content } = file;
    const canEdit =
      content.kind === 'text' && !content.truncated && content.readOnlyReason !== 'too_large';
    viewer = (
      <ViewerFrame
        path={open}
        meta={
          <Badge>
            {t('files.meta.file', { type: content.mime, size: formatSize(content.size) })}
          </Badge>
        }
        controls={
          <>
            {canEdit ? (
              <Seg
                items={[
                  ['view', t('files.mode.view')],
                  ['edit', t('files.mode.edit')],
                ]}
                current={mode}
                onPick={(next) => {
                  setMode(next);
                  setFlash(undefined);
                }}
              />
            ) : null}
            <span className="faint" style={{ fontSize: '11.5px' }}>
              {t('files.actor.label')}
            </span>
            <Badge tone={content.target.active ? 'warn' : 'ok'}>
              {t(content.target.active ? 'files.actor.active' : 'files.actor.idle')}
            </Badge>
          </>
        }
        onBodyKeyDown={onBodyKeyDown}
      >
        {mode === 'edit' && canEdit ? (
          <FileEditor
            key={open}
            source={source}
            path={open}
            content={content}
            reload={reload}
            onDone={(saved) => {
              setMode('view');
              setFlash(saved ? 'saved' : undefined);
            }}
          />
        ) : (
          <>
            {flash === undefined ? null : (
              <div
                className={flash === 'noSelection' || flash === 'noSink' ? 'note warn' : 'note ok'}
                role="status"
              >
                {flashText(flash)}
              </div>
            )}
            <FileViewer
              key={`${open}\0${content.version}`}
              source={source}
              path={open}
              labels={labels}
              settings={settings}
              pdf={PDF_CONFIG}
            />
          </>
        )}
      </ViewerFrame>
    );
  }

  return <FilesLayout tree={treeView} view={viewer} />;
}
