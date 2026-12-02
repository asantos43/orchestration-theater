// SPDX-License-Identifier: MPL-2.0
import {
  paletteOf,
  type GraphEdge,
  type GraphNode,
  type StepField,
  type StepInfo,
  type WorkflowGraph,
} from '@otheater/client';
import { type KeyboardEvent, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge } from '../../components/ui.js';
import type { GraphPick } from './GraphView.js';

/*
 * The properties panel of the tab Workflows: what the picked node or edge says and lets the person
 * change (the id, the step type, the role, the params of the step, the `when` of an edge). It writes
 * nothing itself: every change goes out through a callback and comes back as a new text, so the YAML
 * is the single truth. The text fields commit when they lose the focus or on Enter; the selects commit
 * when they change. (P15b of Phase 12)
 */

export interface NodeProblem {
  readonly tone: 'err' | 'warn';
  readonly text: string;
}

export interface PropertiesProps {
  readonly graph: WorkflowGraph;
  readonly pick: GraphPick | undefined;
  readonly link: string | undefined;
  readonly editable: boolean;
  readonly catalog: ReadonlyMap<string, StepInfo>;
  /** The ids of the roles a node may name. */
  readonly roles: readonly string[];
  /** The node the flow enters. */
  readonly entry: string | undefined;
  /** What the validator said about the picked node. */
  readonly problems: readonly NodeProblem[];
  readonly onRename: (id: string, to: string) => void;
  readonly onStep: (id: string, step: string) => void;
  readonly onRole: (id: string, role: string | undefined) => void;
  readonly onParam: (id: string, name: string, value: unknown) => void;
  readonly onWhen: (index: number, when: string) => void;
  readonly onDeleteNode: (id: string) => void;
  readonly onDeleteEdge: (index: number) => void;
  readonly onLink: (id: string | undefined) => void;
}

/** A text field that commits on blur or Enter; it starts again when the value under it changes. */
function TextBox(props: {
  readonly name: string;
  readonly value: string;
  readonly disabled: boolean;
  readonly mono?: boolean;
  readonly placeholder?: string;
  readonly area?: boolean;
  readonly label: string;
  readonly onCommit: (value: string) => void;
}) {
  const { value, onCommit } = props;
  const commit = (text: string): void => {
    if (text !== value) onCommit(text);
  };
  const className = `in${props.mono === true ? ' mono' : ''}`;
  const key = `${props.name}:${value}`;
  const common = {
    className,
    'data-wf': props.name,
    'aria-label': props.label,
    defaultValue: value,
    disabled: props.disabled,
    ...(props.placeholder === undefined ? {} : { placeholder: props.placeholder }),
  };
  if (props.area === true) {
    return (
      <textarea
        key={key}
        {...common}
        rows={3}
        onBlur={(event) => {
          commit(event.currentTarget.value);
        }}
      />
    );
  }
  return (
    <input
      key={key}
      {...common}
      onBlur={(event) => {
        commit(event.currentTarget.value);
      }}
      onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
        if (event.key === 'Enter') event.currentTarget.blur();
      }}
    />
  );
}

function isSubBlock(value: unknown): boolean {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function shown(field: StepField, value: unknown): string {
  if (value === undefined || value === null) return '';
  if (field.kind === 'json') return typeof value === 'string' ? value : JSON.stringify(value);
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(value);
}

function EdgeForm({ edge, props }: { readonly edge: GraphEdge; readonly props: PropertiesProps }) {
  const { t } = useTranslation();
  const disabled = !props.editable;
  return (
    <>
      <div className="wh">
        {t('workflows.props.edge')}{' '}
        <span className="mono">
          {edge.from} → {edge.to}
        </span>
      </div>
      <div className="form">
        <label>
          {t('workflows.props.when')}
          <TextBox
            name="when"
            mono
            label={t('workflows.props.when')}
            value={edge.when ?? ''}
            disabled={disabled}
            placeholder={t('workflows.props.whenPlaceholder')}
            onCommit={(text) => {
              props.onWhen(edge.index, text.trim());
            }}
          />
          <small>{t('workflows.props.whenHint')}</small>
        </label>
      </div>
      <div className="actions" style={{ marginTop: 10 }}>
        <button
          type="button"
          className="btn sm danger"
          data-act="w-del"
          disabled={disabled}
          onClick={() => {
            props.onDeleteEdge(edge.index);
          }}
        >
          {t('workflows.props.delEdge')}
        </button>
      </div>
    </>
  );
}

function NodeForm({ node, props }: { readonly node: GraphNode; readonly props: PropertiesProps }) {
  const { t } = useTranslation();
  const disabled = !props.editable;
  const info = props.catalog.get(node.step);
  const groups = useMemo(() => paletteOf(), []);
  const roleList =
    info?.role !== null && info?.role !== undefined && Array.isArray(info.role.allowed)
      ? (info.role.allowed as readonly string[])
      : props.roles;
  const roleOptions = [
    ...(node.role !== undefined && !roleList.includes(node.role) ? [node.role] : []),
    '',
    ...roleList,
  ];
  const showRole = (info?.role !== null && info !== undefined) || node.role !== undefined;
  const known = groups.some((group) => group.steps.includes(node.step));
  const linking = props.link === node.id;
  return (
    <>
      <div className="wh">
        {t('workflows.props.node')} <span className="mono">{node.id}</span>
        {props.entry === node.id ? <Badge tone="info">{t('workflows.props.entry')}</Badge> : null}
      </div>
      {props.problems.map((problem, index) => (
        <div className={`note ${problem.tone}`} key={index}>
          {problem.text}
        </div>
      ))}
      <div className="form">
        <label>
          {t('workflows.props.id')}
          <TextBox
            name="id"
            mono
            label={t('workflows.props.id')}
            value={node.id}
            disabled={disabled}
            onCommit={(text) => {
              props.onRename(node.id, text.trim());
            }}
          />
        </label>
        <label>
          {t('workflows.props.step')}
          <select
            data-wf="step"
            aria-label={t('workflows.props.step')}
            value={node.step}
            disabled={disabled}
            onChange={(event) => {
              props.onStep(node.id, event.currentTarget.value);
            }}
          >
            {known ? null : <option value={node.step}>{node.step}</option>}
            {groups.map((group) => (
              <optgroup key={group.id} label={t(`workflows.groups.${group.id}`)}>
                {group.steps.map((step) => (
                  <option key={step} value={step}>
                    {step}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
        {showRole ? (
          <label>
            {t('workflows.props.role')}
            <select
              data-wf="role"
              aria-label={t('workflows.props.role')}
              value={node.role ?? ''}
              disabled={disabled}
              onChange={(event) => {
                const value = event.currentTarget.value;
                props.onRole(node.id, value === '' ? undefined : value);
              }}
            >
              {roleOptions.map((role) => (
                <option key={role} value={role}>
                  {role === '' ? '—' : role}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {(info?.fields ?? []).map((field) => (
          <FieldInput key={field.name} node={node} field={field} props={props} />
        ))}
      </div>
      <div className="actions" style={{ marginTop: 10 }}>
        <button
          type="button"
          className="btn sm"
          data-act="w-link"
          disabled={disabled}
          onClick={() => {
            props.onLink(linking ? undefined : node.id);
          }}
        >
          {linking ? t('workflows.props.linkCancel') : t('workflows.props.link')}
        </button>
        <button
          type="button"
          className="btn sm danger"
          data-act="w-del"
          disabled={disabled}
          onClick={() => {
            props.onDeleteNode(node.id);
          }}
        >
          {t('workflows.props.delNode')}
        </button>
      </div>
    </>
  );
}

function FieldInput(props: {
  readonly node: GraphNode;
  readonly field: StepField;
  readonly props: PropertiesProps;
}) {
  const { t } = useTranslation();
  const { node, field } = props;
  const value = node.params[field.name];
  const block = isSubBlock(value);
  const disabled = !props.props.editable || block;
  const set = (next: unknown): void => {
    props.props.onParam(node.id, field.name, next);
  };
  const name = `p:${field.name}`;
  let input;
  if (block) {
    input = (
      <TextBox name={name} mono label={field.name} value="" disabled onCommit={() => undefined} />
    );
  } else if (field.kind === 'select' || field.kind === 'boolean') {
    const options = field.kind === 'boolean' ? ['true', 'false'] : (field.options ?? []);
    const current = shown(field, value);
    input = (
      <select
        data-wf={name}
        aria-label={field.name}
        value={current}
        disabled={disabled}
        onChange={(event) => {
          const text = event.currentTarget.value;
          set(text === '' ? undefined : field.kind === 'boolean' ? text === 'true' : text);
        }}
      >
        {current !== '' && !options.includes(current) ? (
          <option value={current}>{current}</option>
        ) : null}
        <option value="">—</option>
        {options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    );
  } else {
    input = (
      <TextBox
        name={name}
        mono={field.kind !== 'text'}
        area={field.kind === 'area' || field.kind === 'json'}
        label={field.name}
        value={shown(field, value)}
        disabled={disabled}
        onCommit={(text) => {
          if (text.trim() === '') {
            set(undefined);
            return;
          }
          if (field.kind === 'number') {
            set(Number.isFinite(Number(text)) ? Number(text) : text);
            return;
          }
          if (field.kind === 'json') {
            try {
              set(JSON.parse(text) as unknown);
              return;
            } catch {
              return undefined;
            }
          }
          set(text);
        }}
      />
    );
  }
  return (
    <label>
      {field.name}
      {field.required ? ' *' : ''}
      {input}
      {block ? <small>{t('workflows.props.subBlock')}</small> : null}
    </label>
  );
}

export function Properties(props: PropertiesProps) {
  const { t } = useTranslation();
  const { pick, graph } = props;
  if (pick?.t === 'e') {
    const edge = graph.edges.find((item) => item.index === pick.index);
    if (edge !== undefined) return <EdgeForm edge={edge} props={props} />;
  }
  if (pick?.t === 'n') {
    const node = graph.nodes.find((item) => item.id === pick.id);
    if (node !== undefined) return <NodeForm node={node} props={props} />;
  }
  return (
    <p className="cmp">
      {t('workflows.props.none')} {props.editable ? t('workflows.props.noneLink') : ''}
    </p>
  );
}
