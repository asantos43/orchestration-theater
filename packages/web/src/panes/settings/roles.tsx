// SPDX-License-Identifier: MPL-2.0
import { ApiRequestError, reorderEdit, type RolesDraft } from '@otheater/client';
import type { ApiExecutor, ApiRole, ApiRoleExecutor, ApiRoles } from '@otheater/protocol';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import '../../styles/work.css';
import { Card } from '../../components/Card.js';
import { Badge } from '../../components/ui.js';
import { roleName } from '../../role-name.js';
import { useTuiTranslate } from '../../tui-translate.js';
import type { PageTools } from './actions.js';
import { RoleEditor, type EditorAccount, type ModelsReader } from './role-editor.js';
import { itemsOf, resolved, type EditorItem } from './role-editor-model.js';
import type { RolesWebConfig } from './roles-config.js';

/** What the Roles page needs to edit the lists beyond a reorder (the TUI tab has none of it). */
export interface RolesEditorEnv {
  readonly tools: PageTools;
  readonly executors: readonly ApiExecutor[];
  readonly accounts: readonly EditorAccount[];
  readonly config: RolesWebConfig;
}

/** The reader of the models of an account, over the route of the assistant (none without it). */
function modelsOf(editor: RolesEditorEnv | undefined): ModelsReader | undefined {
  const setup = editor?.tools.api.setup;
  return setup === undefined ? undefined : (profileId) => setup.models(profileId);
}

/**
 * One role: its Executors in the order they are tried, edited by the role editor (add, change the
 * effort, remove, reorder), and the rule when they run out. A change that needs no new Executor goes
 * to the draft of the page (the Save of the bar writes it); one that adds an Executor that does not
 * exist yet waits in the card, which saves it with its own button: it creates the Executors and then
 * writes the list through the configuration route (N448, issue #630).
 */
function RoleCard(props: {
  readonly role: ApiRole;
  readonly ids: readonly string[];
  readonly rule: 'next' | 'wait';
  readonly editor: RolesEditorEnv | undefined;
  readonly onIds: (ids: readonly string[]) => void;
  /** Drops the unsaved order of the list from the draft (after the card saved it itself). */
  readonly onSaved: () => void;
  readonly onRule: (rule: 'next' | 'wait') => void;
}) {
  const { t } = useTranslation();
  const tui = useTuiTranslate();
  const [pending, setPending] = useState<readonly EditorItem[] | undefined>(undefined);
  const { editor } = props;
  const executors = editor?.executors ?? [];
  const byId = new Map<string, ApiRoleExecutor>(props.role.executors.map((e) => [e.id, e]));
  const items = pending ?? itemsOf(props.ids, executors);

  const change = (next: readonly EditorItem[]) => {
    if (next.every((item) => item.exists)) {
      setPending(undefined);
      props.onIds(next.map((item) => item.id));
    } else {
      setPending(next);
    }
  };

  const save = () => {
    if (editor === undefined || pending === undefined) return;
    const { tools } = editor;
    const { ids, toCreate } = resolved(pending);
    const addExecutor = tools.api.addExecutor;
    if (toCreate.length > 0 && addExecutor === undefined) {
      tools.say(t('settings.roles.edit.noCreate'), 'err');
      return;
    }
    void tools.act(async () => {
      const made = new Map<string, string>();
      const warnings: string[] = [];
      for (const item of toCreate) {
        try {
          const result = await addExecutor?.({
            profileId: item.profileId,
            model: item.model,
            ...(item.effort === null ? {} : { effort: item.effort }),
            ...(editor.config.newExecutor === 'only_here' ? { presetExpand: false } : {}),
          });
          if (result !== undefined) {
            made.set(item.expectedId, result.id);
            warnings.push(...result.warnings);
          }
        } catch (failure) {
          // It exists already (an earlier try created it): the list may name it.
          if (!(failure instanceof ApiRequestError && failure.code === 'conflict')) throw failure;
        }
      }
      const final = [...new Set(ids.map((id) => made.get(id) ?? id))];
      try {
        await tools.api.putConfig(reorderEdit(props.role.role, final));
      } catch (failure) {
        if (failure instanceof ApiRequestError && failure.code === 'invalid_input') {
          tools.say(tui('settings.result.invalid', { message: failure.message }), 'err');
          return;
        }
        throw failure;
      }
      setPending(undefined);
      props.onSaved();
      tools.say(
        [
          t('settings.roles.edit.saved', {
            role: roleName(t, props.role.role),
            count: final.length,
            created: made.size,
          }),
          ...warnings,
        ].join(' '),
        warnings.length > 0 ? 'warn' : 'ok',
      );
      tools.reload();
    });
  };

  return (
    <Card id={`settings.role.${props.role.role}`} title={roleName(t, props.role.role)}>
      <RoleEditor
        role={props.role.role}
        items={items}
        executors={executors}
        accounts={editor?.accounts ?? []}
        models={modelsOf(editor)}
        addAt={editor?.config.addAt ?? 'end'}
        effortStart={editor?.config.effortStart ?? 'preset'}
        disabled={editor?.tools.busy ?? false}
        onItems={change}
        status={(item) => {
          const blocked = byId.get(item.id)?.blockedBy ?? null;
          return blocked === null ? (
            <Badge tone="ok">{t('settings.roles.ok')}</Badge>
          ) : (
            <Badge tone={blocked === 'invalid' ? 'err' : 'warn'}>
              {tui(`settings.role.blocked.${blocked}`)}
            </Badge>
          );
        }}
      />
      {pending === undefined ? null : (
        <div className="actions end re-pending">
          <span className="faint">{t('settings.roles.edit.pending')}</span>
          <button
            type="button"
            className="btn sm re-discard"
            disabled={editor?.tools.busy ?? false}
            onClick={() => {
              setPending(undefined);
            }}
          >
            {t('settings.roles.edit.discard')}
          </button>
          <button
            type="button"
            className="btn pri sm re-save"
            disabled={editor?.tools.busy ?? false}
            onClick={save}
          >
            {t('settings.roles.edit.save')}
          </button>
        </div>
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
 * The Roles page over the daemon: every role with its Executors, edited by the role editor (a drag, or
 * Alt+Up and Alt+Down on the focused one, reorders), and the rule when the list runs out. The changes stay in
 * `draft` until the Save of the bar writes them.
 */
export function LiveRoles(props: {
  readonly roles: ApiRoles;
  readonly draft: RolesDraft;
  readonly onDraft: (draft: RolesDraft) => void;
  /** Without it the page only reorders (no add, no change of effort that creates an Executor). */
  readonly editor?: RolesEditorEnv;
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
          editor={props.editor}
          onIds={(ids) => {
            change(role.role, { executors: ids });
          }}
          onSaved={() => {
            const current = props.draft[role.role];
            if (current === undefined) return;
            const rest = Object.fromEntries(
              Object.entries(props.draft).filter(([name]) => name !== role.role),
            );
            props.onDraft(
              current.rule === undefined ? rest : { ...rest, [role.role]: { rule: current.rule } },
            );
          }}
          onRule={(rule) => {
            change(role.role, { rule });
          }}
        />
      ))}
    </div>
  );
}
