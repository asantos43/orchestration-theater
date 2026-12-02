// SPDX-License-Identifier: MPL-2.0
import { dropped, moved, type RolesDraft } from '@otheater/client';
import type { ApiRole, ApiRoleExecutor, ApiRoles } from '@otheater/protocol';
import { useState, type DragEvent, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import '../../styles/work.css';
import { Card } from '../../components/Card.js';
import { Badge } from '../../components/ui.js';
import { useTuiTranslate } from '../../tui-translate.js';

interface DropMark {
  readonly id: string;
  readonly after: boolean;
}

/** One role: its Executors in the order they are tried (drag to reorder) and the rule when they run out. */
function RoleCard(props: {
  readonly role: ApiRole;
  readonly ids: readonly string[];
  readonly rule: 'next' | 'wait';
  readonly onIds: (ids: readonly string[]) => void;
  readonly onRule: (rule: 'next' | 'wait') => void;
}) {
  const { t } = useTranslation();
  const tui = useTuiTranslate();
  const [dragging, setDragging] = useState<string | undefined>(undefined);
  const [mark, setMark] = useState<DropMark | undefined>(undefined);
  const byId = new Map<string, ApiRoleExecutor>(props.role.executors.map((e) => [e.id, e]));

  const end = () => {
    setDragging(undefined);
    setMark(undefined);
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
      const next = dropped(props.ids, dragging, id, mark?.id === id && mark.after);
      if (next !== undefined) props.onIds(next);
    }
    end();
  };
  const key = (event: KeyboardEvent<HTMLLIElement>, index: number) => {
    if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
    event.preventDefault();
    const next = moved(props.ids, index, event.key === 'ArrowUp' ? -1 : 1);
    if (next !== undefined) props.onIds(next);
  };

  return (
    <Card
      id={`settings.role.${props.role.role}`}
      title={t(`settings.roles.names.${props.role.role}`, { defaultValue: props.role.role })}
    >
      {props.ids.length === 0 ? (
        <p className="faint">{tui('settings.role.none')}</p>
      ) : (
        <ul className="ord">
          {props.ids.map((id, index) => {
            const executor = byId.get(id);
            const blocked = executor?.blockedBy ?? null;
            const classes = [
              dragging === id ? 'dragging' : undefined,
              mark?.id === id && dragging !== id ? (mark.after ? 'drop-after' : 'drop-before') : '',
            ]
              .filter((c) => c !== undefined && c !== '')
              .join(' ');
            return (
              <li
                key={id}
                draggable
                tabIndex={0}
                title={t('settings.roles.dragHint')}
                {...(classes === '' ? {} : { className: classes })}
                onDragStart={(event) => {
                  event.dataTransfer.effectAllowed = 'move';
                  event.dataTransfer.setData('text/plain', id);
                  setDragging(id);
                }}
                onDragOver={(event) => {
                  over(event, id);
                }}
                onDrop={(event) => {
                  drop(event, id);
                }}
                onDragEnd={end}
                onKeyDown={(event) => {
                  key(event, index);
                }}
              >
                <span className="grip">⋮⋮</span>
                <span className="n">{index + 1}</span>
                {id}
                {blocked === null ? (
                  <Badge tone="ok">{t('settings.roles.ok')}</Badge>
                ) : (
                  <Badge tone={blocked === 'invalid' ? 'err' : 'warn'}>
                    {tui(`settings.role.blocked.${blocked}`)}
                  </Badge>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <div className="seg">
        {(['next', 'wait'] as const).map((rule) => (
          <button
            key={rule}
            className={props.rule === rule ? 'on' : undefined}
            onClick={() => {
              props.onRule(rule);
            }}
          >
            {t(`settings.roles.${rule}`)}
          </button>
        ))}
      </div>
      {props.role.role === 'critic' ? (
        <p className="faint" style={{ fontSize: '11.5px', margin: '8px 0 0' }}>
          {t('settings.roles.waitHint')}
        </p>
      ) : null}
    </Card>
  );
}

/**
 * The Roles page over the daemon: every role with its Executors, which a drag (or Alt+Up and
 * Alt+Down on the focused one) reorders, and the rule when the list runs out. The changes stay in
 * `draft` until the Save of the bar writes them.
 */
export function LiveRoles(props: {
  readonly roles: ApiRoles;
  readonly draft: RolesDraft;
  readonly onDraft: (draft: RolesDraft) => void;
}) {
  const tui = useTuiTranslate();
  if (props.roles.roles.length === 0)
    return <p className="pane-state">{tui('settings.empty.roles')}</p>;
  const change = (role: string, patch: RolesDraft[string]) => {
    props.onDraft({ ...props.draft, [role]: { ...props.draft[role], ...patch } });
  };
  return (
    <div className="roles">
      {props.roles.roles.map((role) => (
        <RoleCard
          key={role.role}
          role={role}
          ids={props.draft[role.role]?.executors ?? role.executors.map((e) => e.id)}
          rule={props.draft[role.role]?.rule ?? role.whenExhausted}
          onIds={(ids) => {
            change(role.role, { executors: ids });
          }}
          onRule={(rule) => {
            change(role.role, { rule });
          }}
        />
      ))}
    </div>
  );
}
