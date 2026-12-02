// SPDX-License-Identifier: MPL-2.0
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Card } from '../../components/Card.js';
import { SAMPLE_DIRECT_EXECUTORS, SAMPLE_DIRECT_SESSIONS } from '../../sample.js';
import { DirectBoard, WorkspaceSeg, type DirectWorkspaceView } from './direct-board.js';

interface Item {
  readonly id: string;
  readonly executor: string;
  readonly workspace: DirectWorkspaceView;
  readonly active: boolean;
  /** `undefined` for the sessions of the example, which have their own text in the catalog. */
  readonly opened?: string;
}

interface Say {
  readonly tone: 'warn' | 'ok' | 'info';
  readonly text: string;
}

/** The tab "Sessão direta" of the mockup over the example data (the `sample` data mode). */
export function SampleDirect() {
  const { t } = useTranslation();
  const [items, setItems] = useState<readonly Item[]>(() =>
    SAMPLE_DIRECT_SESSIONS.map((session) => ({
      id: session.id,
      executor: session.executor,
      workspace: session.workspace === 'readonly' ? 'readonly' : 'worktree',
      active: session.active,
    })),
  );
  const [executor, setExecutor] = useState(SAMPLE_DIRECT_EXECUTORS[0] ?? '');
  const [workspace, setWorkspace] = useState<DirectWorkspaceView>('worktree');
  const [text, setText] = useState('');
  const [say, setSay] = useState<Say | undefined>(undefined);

  const open = () => {
    setItems((before) => [
      {
        id: `d${String(before.length + 1)}`,
        executor,
        workspace,
        active: true,
        opened: t('direct.sample.now'),
      },
      ...before,
    ]);
    setText('');
  };

  return (
    <DirectBoard
      rows={items.map((item) => ({
        id: item.id,
        executor: item.executor,
        workspace: t(`direct.workspace.${item.workspace}`),
        state: item.active ? t('direct.sample.active') : t('direct.sample.ended'),
        tone: item.active ? 'run' : '',
        opened: item.opened ?? t(`direct.sample.${item.id}.opened`),
        active: item.active,
      }))}
      notes={
        say === undefined ? null : (
          <div className={`note ${say.tone}`} role="status">
            {say.text}
          </div>
        )
      }
      onAction={(action, row) => {
        if (action === 'stop') {
          setSay({ tone: 'warn', text: t('direct.sample.stopped', { executor: row.executor }) });
        } else if (action === 'close') {
          setItems((before) =>
            before.map((item) => (item.id === row.id ? { ...item, active: false } : item)),
          );
        } else if (action === 'demand') {
          setSay({ tone: 'info', text: t('direct.sample.toDemand') });
        } else if (action === 'piece') {
          setSay({ tone: 'ok', text: t('direct.sample.toPiece') });
        }
      }}
      form={
        <Card id="direct.open" title={t('direct.openTitle')}>
          <div className="form">
            <label>
              {t('direct.field.executor')}
              <select
                value={executor}
                onChange={(event) => {
                  setExecutor(event.target.value);
                }}
              >
                {SAMPLE_DIRECT_EXECUTORS.map((id) => (
                  <option key={id}>{id}</option>
                ))}
              </select>
            </label>
            <label>
              {t('direct.field.workspace')}
              <WorkspaceSeg value={workspace} onChange={setWorkspace} />
            </label>
          </div>
          <textarea
            className="in"
            rows={3}
            style={{ marginTop: '12px' }}
            placeholder={t('direct.placeholder')}
            value={text}
            onChange={(event) => {
              setText(event.target.value);
            }}
          />
          <div className="actions" style={{ marginTop: '10px' }}>
            <button className="btn pri sm" onClick={open}>
              {t('direct.open')}
            </button>
          </div>
        </Card>
      }
    />
  );
}
