// SPDX-License-Identifier: MPL-2.0
import {
  DEFAULT_EFFORTS,
  dropped,
  effortOptionsOf,
  effortsStartOf,
  type SetupEffortStartMode,
} from '@otheater/client';
import type { ApiExecutor, SetupModels } from '@otheater/protocol';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';
import { Badge } from '../../components/ui.js';
import '../../styles/work.css';
import {
  newItem,
  withAdded,
  withEffort,
  withMoved,
  withoutAt,
  type EditorItem,
} from './role-editor-model.js';

/*
 * The editor of the list of one role (N448, issue #630): the Roles tab and the step Confirmar of the
 * assistant use it. It adds an Executor (an account, a model of its catalog and one or more efforts),
 * changes the effort of an item, removes it and reorders it (drag, Alt+Up and Alt+Down, or the
 * buttons). It only edits the list it is given: what the edit means (the ids and the Executors to
 * create) is `resolved` of `role-editor-model.ts`, and who saves it is the page that uses it.
 */

/** An account the editor may offer. */
export interface EditorAccount {
  readonly profileId: string;
  /** Can serve now (`web.roles.add_accounts: signed_in` offers only these). */
  readonly usable: boolean;
}

/** What the editor reads of the daemon: the models an account lists. */
export type ModelsReader = (profileId: string) => Promise<SetupModels>;

type Catalog =
  | { readonly state: 'loading' }
  | { readonly state: 'failed'; readonly message: string }
  | { readonly state: 'ready'; readonly found: SetupModels };

/**
 * The chips of the efforts of a model: one on at a time (the effort of an item) or several (the
 * efforts of an addition, one Executor each). The same look as the chips of the list of models of an
 * account (`models-panel.tsx`, N446); that one is not exported, so this is a small copy.
 */
function EffortChips(props: {
  readonly options: readonly string[];
  readonly selected: readonly string[];
  readonly label: string;
  readonly disabled?: boolean;
  readonly className?: string;
  readonly onToggle: (effort: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <span
      className={`mp-efforts${props.className === undefined ? '' : ` ${props.className}`}`}
      role="group"
      aria-label={props.label}
    >
      {props.options.map((effort) => (
        <button
          key={effort}
          type="button"
          className={`btn sm${props.selected.includes(effort) ? ' pri' : ''}`}
          aria-pressed={props.selected.includes(effort)}
          disabled={props.disabled === true}
          data-effort={effort}
          onClick={() => {
            props.onToggle(effort);
          }}
        >
          {t(`efforts.${effort}`, { defaultValue: effort })}
        </button>
      ))}
    </span>
  );
}

/** The panel behind "+ Adicionar": account, model and efforts. */
function AddPanel(props: {
  readonly accounts: readonly EditorAccount[];
  readonly catalogs: ReadonlyMap<string, Catalog>;
  readonly effortStart: SetupEffortStartMode;
  readonly onNeed: (profileId: string) => void;
  readonly onAdd: (profileId: string, model: string, efforts: readonly string[]) => void;
  readonly onCancel: () => void;
}) {
  const { t } = useTranslation();
  const [profileId, setProfileId] = useState(props.accounts[0]?.profileId ?? '');
  const [modelId, setModelId] = useState('');
  const [efforts, setEfforts] = useState<readonly string[]>([]);
  const catalog = props.catalogs.get(profileId);
  const { onNeed } = props;
  useEffect(() => {
    if (profileId !== '') onNeed(profileId);
  }, [profileId, onNeed]);

  const models = catalog?.state === 'ready' ? catalog.found.models : [];
  const model = models.find((candidate) => candidate.id === modelId);
  const options = model === undefined ? [] : effortOptionsOf(model);

  const choose = (id: string) => {
    setModelId(id);
    const picked = models.find((candidate) => candidate.id === id);
    if (picked === undefined) {
      setEfforts([]);
      return;
    }
    const start = effortsStartOf(picked, props.effortStart);
    const all = effortOptionsOf(picked);
    const fallback = all.includes('medium') ? 'medium' : all[0];
    setEfforts(start.length > 0 ? start : fallback === undefined ? [] : [fallback]);
  };
  const toggle = (effort: string) => {
    setEfforts((current) =>
      current.includes(effort) ? current.filter((item) => item !== effort) : [...current, effort],
    );
  };

  return (
    <div className="re-addpanel" role="group" aria-label={t('settings.roles.edit.addTitle')}>
      <label>
        <span className="faint">{t('settings.roles.edit.account')}</span>
        <select
          className="re-account"
          value={profileId}
          onChange={(event) => {
            setProfileId(event.target.value);
            setModelId('');
            setEfforts([]);
          }}
        >
          {props.accounts.map((account) => (
            <option key={account.profileId} value={account.profileId}>
              {account.profileId}
            </option>
          ))}
        </select>
      </label>
      {catalog === undefined || catalog.state === 'loading' ? (
        <p className="faint re-state">{t('settings.roles.edit.loadingModels')}</p>
      ) : catalog.state === 'failed' ? (
        <p className="faint re-state">
          {t('settings.roles.edit.modelsFailed', { message: catalog.message })}
        </p>
      ) : models.length === 0 ? (
        <p className="faint re-state">
          {catalog.found.reason ?? t('settings.roles.edit.noModels')}
        </p>
      ) : (
        <label>
          <span className="faint">{t('settings.roles.edit.model')}</span>
          <select
            className="re-model"
            value={modelId}
            onChange={(event) => {
              choose(event.target.value);
            }}
          >
            <option value="">{t('settings.roles.edit.pickModel')}</option>
            {models.map((candidate) => (
              <option key={candidate.id} value={candidate.id}>
                {candidate.id}
              </option>
            ))}
          </select>
        </label>
      )}
      {model === undefined ? null : (
        <div className="re-pick-efforts">
          <span className="faint">{t('settings.roles.edit.efforts')}</span>
          <EffortChips
            options={options}
            selected={efforts}
            label={t('settings.roles.edit.effortsOf', { model: model.id })}
            className="re-efforts-new"
            onToggle={toggle}
          />
        </div>
      )}
      <div className="actions end">
        <button type="button" className="btn sm re-cancel" onClick={props.onCancel}>
          {t('settings.roles.edit.cancel')}
        </button>
        <button
          type="button"
          className="btn pri sm re-confirm"
          disabled={model === undefined || efforts.length === 0}
          onClick={() => {
            if (model === undefined) return;
            props.onAdd(
              profileId,
              model.id,
              options.filter((effort) => efforts.includes(effort)),
            );
          }}
        >
          {t('settings.roles.edit.add')}
        </button>
      </div>
    </div>
  );
}

interface DropMark {
  readonly id: string;
  readonly after: boolean;
}

/** The list of a role to edit, and the "+ Adicionar" that opens the panel. */
export function RoleEditor(props: {
  readonly role: string;
  readonly items: readonly EditorItem[];
  readonly executors: readonly ApiExecutor[];
  /** Without accounts or without a reader the list is edited but nothing is added. */
  readonly accounts: readonly EditorAccount[];
  readonly models: ModelsReader | undefined;
  readonly addAt: 'end' | 'start';
  /** `ui.setup.effortStart` (N449): the effort a model starts with in the panel; `preset` by default. */
  readonly effortStart?: SetupEffortStartMode;
  readonly disabled?: boolean;
  readonly onItems: (items: readonly EditorItem[]) => void;
  /** What a card shows beside an item (the Roles tab: whether the Executor can take a demand now). */
  readonly status?: (item: EditorItem) => ReactNode;
}) {
  const { t } = useTranslation();
  const [adding, setAdding] = useState(false);
  const [catalogs, setCatalogs] = useState<ReadonlyMap<string, Catalog>>(new Map());
  const [dragging, setDragging] = useState<string | undefined>(undefined);
  const [mark, setMark] = useState<DropMark | undefined>(undefined);
  const { items, executors, disabled = false } = props;
  const ids = items.map((item) => item.id);
  const read = props.models;

  const asked = useRef(new Set<string>());
  const need = useCallback(
    (profileId: string) => {
      if (read === undefined || asked.current.has(profileId)) return;
      asked.current.add(profileId);
      setCatalogs((now) => new Map(now).set(profileId, { state: 'loading' }));
      read(profileId).then(
        (found) => {
          setCatalogs((now) => new Map(now).set(profileId, { state: 'ready', found }));
        },
        (error: unknown) => {
          setCatalogs((now) =>
            new Map(now).set(profileId, {
              state: 'failed',
              message: error instanceof Error ? error.message : String(error),
            }),
          );
        },
      );
    },
    [read],
  );

  const end = () => {
    setDragging(undefined);
    setMark(undefined);
  };
  const reorder = (next: readonly string[] | undefined) => {
    if (next === undefined) return;
    const byId = new Map(items.map((item) => [item.id, item]));
    props.onItems(next.flatMap((id) => byId.get(id) ?? []));
  };
  const over = (event: DragEvent<HTMLLIElement>, id: string) => {
    if (dragging === undefined) return;
    event.preventDefault();
    const box = event.currentTarget.getBoundingClientRect();
    setMark({ id, after: event.clientY > box.top + box.height / 2 });
  };
  const drop = (event: DragEvent<HTMLLIElement>, id: string) => {
    event.preventDefault();
    if (dragging !== undefined) {
      reorder(dropped(ids, dragging, id, mark?.id === id && mark.after));
    }
    end();
  };
  const key = (event: KeyboardEvent<HTMLLIElement>, index: number) => {
    if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
    event.preventDefault();
    const next = withMoved(items, index, event.key === 'ArrowUp' ? -1 : 1);
    if (next !== undefined) props.onItems(next);
  };

  const effortOptions = (item: EditorItem): readonly string[] => {
    const catalog = catalogs.get(item.profileId);
    const model =
      catalog?.state === 'ready'
        ? catalog.found.models.find((candidate) => candidate.id === item.model)
        : undefined;
    const base = model === undefined ? DEFAULT_EFFORTS : effortOptionsOf(model);
    return item.effort === null || base.includes(item.effort) ? base : [...base, item.effort];
  };

  const canAdd = read !== undefined && props.accounts.length > 0;

  return (
    <div className="role-editor" data-role={props.role}>
      {items.length === 0 ? (
        <p className="faint">{t('settings.roles.edit.empty')}</p>
      ) : (
        <ul className="ord">
          {items.map((item, index) => {
            const classes = [
              dragging === item.id ? 'dragging' : '',
              mark?.id === item.id && dragging !== item.id
                ? mark.after
                  ? 'drop-after'
                  : 'drop-before'
                : '',
            ]
              .filter((name) => name !== '')
              .join(' ');
            return (
              <li
                key={item.id}
                data-id={item.id}
                draggable={!disabled}
                tabIndex={0}
                title={t('settings.roles.dragHint')}
                {...(classes === '' ? {} : { className: classes })}
                onDragStart={(event) => {
                  event.dataTransfer.effectAllowed = 'move';
                  event.dataTransfer.setData('text/plain', item.id);
                  setDragging(item.id);
                }}
                onDragOver={(event) => {
                  over(event, item.id);
                }}
                onDrop={(event) => {
                  drop(event, item.id);
                }}
                onDragEnd={end}
                onKeyDown={(event) => {
                  key(event, index);
                }}
              >
                <span className="grip">⋮⋮</span>
                <span className="n">{index + 1}</span>
                <span className="re-id">{item.id}</span>
                {item.exists ? (
                  (props.status?.(item) ?? null)
                ) : (
                  <Badge tone="info">{t('settings.roles.edit.new')}</Badge>
                )}
                <EffortChips
                  options={effortOptions(item)}
                  selected={item.effort === null ? [] : [item.effort]}
                  label={t('settings.roles.edit.effortOf', { id: item.id })}
                  disabled={disabled}
                  className="re-efforts-item"
                  onToggle={(effort) => {
                    const next = withEffort(items, executors, index, effort);
                    if (next !== undefined) props.onItems(next);
                  }}
                />
                <span className="re-tools">
                  <button
                    type="button"
                    className="btn sm re-up"
                    aria-label={t('settings.roles.edit.up', { id: item.id })}
                    disabled={disabled || index === 0}
                    onClick={() => {
                      const next = withMoved(items, index, -1);
                      if (next !== undefined) props.onItems(next);
                    }}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    className="btn sm re-down"
                    aria-label={t('settings.roles.edit.down', { id: item.id })}
                    disabled={disabled || index === items.length - 1}
                    onClick={() => {
                      const next = withMoved(items, index, 1);
                      if (next !== undefined) props.onItems(next);
                    }}
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    className="btn sm re-remove"
                    aria-label={t('settings.roles.edit.remove', { id: item.id })}
                    disabled={disabled}
                    onClick={() => {
                      props.onItems(withoutAt(items, index));
                    }}
                  >
                    ✕
                  </button>
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {adding && canAdd ? (
        <AddPanel
          accounts={props.accounts}
          catalogs={catalogs}
          effortStart={props.effortStart ?? 'preset'}
          onNeed={need}
          onCancel={() => {
            setAdding(false);
          }}
          onAdd={(profileId, model, efforts) => {
            const additions = efforts.map((effort) => newItem(executors, profileId, model, effort));
            props.onItems(withAdded(items, additions, props.addAt));
            setAdding(false);
          }}
        />
      ) : (
        <button
          type="button"
          className="btn sm re-add"
          disabled={disabled || !canAdd}
          title={canAdd ? undefined : t('settings.roles.edit.noAccounts')}
          onClick={() => {
            setAdding(true);
          }}
        >
          {t('settings.roles.edit.addButton')}
        </button>
      )}
    </div>
  );
}
