// SPDX-License-Identifier: MPL-2.0
import {
  dateText,
  firstLine,
  groupOrders,
  lineOf,
  openForm,
  ordersInOrder,
  problemOf,
  requestOf,
  sectionOf,
  type ApiClient,
  type FieldId,
  type FormAction,
  type FormState,
  type LineState,
  type OrderRequest,
} from '@otheater/client';
import type { ApiOrder } from '@otheater/protocol';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import '../../styles/work.css';
import { useDaemonStores, useStoreState } from '../../api-context.js';
import { Card } from '../../components/Card.js';
import { useSidebarScenarios } from '../../scenario-items.js';
import { useTuiTranslate } from '../../tui-translate.js';
import { CommandError } from '../shared/pane-state.js';
import { useCommand } from '../shared/use-load.js';
import {
  OrdersBoard,
  type OrderAction,
  type OrderGroupView,
  type OrderListId,
  type OrderRowView,
} from './orders-board.js';

type Values = Readonly<Partial<Record<FieldId, string>>>;

/** What the Producer typed or picked, as the form model of the TUI reads it. */
function formOf(
  action: FormAction,
  scenarios: readonly { readonly id: string; readonly name: string }[],
  order: ApiOrder | undefined,
  values: Values,
  picks: Readonly<Partial<Record<FieldId, string>>>,
): FormState {
  const base = openForm(action, { orderId: order?.id, subject: order?.id, scenarios });
  const texts: Partial<Record<FieldId, LineState>> = {};
  for (const [field, value] of Object.entries(values)) texts[field as FieldId] = lineOf(value);
  return { ...base, texts, choices: { ...base.choices, ...picks } };
}

async function send(
  client: ApiClient,
  request: OrderRequest,
  control: { readonly idempotencyKey: string },
): Promise<ApiOrder> {
  switch (request.action) {
    case 'new':
      return (await client.createOrder(request.body, control)).order;
    case 'extend':
      return (await client.extendOrder(request.orderId, request.validity, control)).order;
    case 'suspend':
      return (await client.suspendOrder(request.orderId, request.body, control)).order;
    case 'revoke':
      return (await client.revokeOrder(request.orderId, request.reason, control)).order;
  }
}

const DONE = {
  new: 'created',
  extend: 'extended',
  suspend: 'suspended',
  revoke: 'revoked',
} as const;

/** The three fields of the validity, in the words the Producer writes (the daemon has the last word). */
function ValidityFields(props: {
  readonly values: Values;
  readonly onChange: (field: FieldId, value: string) => void;
  readonly forever?: { readonly on: boolean; readonly onChange: (on: boolean) => void };
}) {
  const tui = useTuiTranslate();
  const input = (field: 'from' | 'until' | 'for') => (
    <input
      className="in"
      style={{ flex: 1, minWidth: '140px' }}
      placeholder={tui(`directives.form.field.${field}`)}
      aria-label={tui(`directives.form.field.${field}`)}
      value={props.values[field] ?? ''}
      onChange={(event) => {
        props.onChange(field, event.target.value);
      }}
    />
  );
  return (
    <>
      {input('from')}
      {input('until')}
      {input('for')}
      {props.forever === undefined ? null : (
        <label>
          <input
            type="checkbox"
            checked={props.forever.on}
            onChange={(event) => {
              props.forever?.onChange(event.target.checked);
            }}
          />{' '}
          {tui('directives.form.field.forever')}
        </label>
      )}
    </>
  );
}

interface Note {
  readonly tone: 'ok' | 'err';
  readonly text: string;
}

/**
 * The Ordens tab over the daemon: the orders of the store (kept right by the `directive.*`
 * events), the form that gives one, and Prorrogar, Suspender and Revogar on each row, each with the
 * fields the TUI asks, checked by the same model (`problemOf`, `requestOf`) and sent with an
 * idempotency key. [proposta] The type select offers instruction and rule: a suspension is given
 * with the button of a global order, as in the TUI, which needs the scenario.
 */
export function LiveOrders(props: { readonly client: ApiClient }) {
  const { t } = useTranslation();
  const tui = useTuiTranslate();
  const state = useStoreState(useDaemonStores()?.orders);
  const scenarios = useSidebarScenarios();
  const choices = useMemo(
    () => scenarios.items.map((item) => ({ id: item.id, name: item.name })),
    [scenarios.items],
  );
  const nameOf = (id: string) => choices.find((choice) => choice.id === id)?.name ?? id;
  const orders = useMemo(() => (state === undefined ? [] : ordersInOrder(state)), [state]);

  const command = useCommand();
  const [list, setList] = useState<OrderListId>('inForce');
  const [note, setNote] = useState<Note | undefined>(undefined);
  const [scope, setScope] = useState('global');
  const [kind, setKind] = useState<'instruction' | 'rule'>('instruction');
  const [giveValues, setGiveValues] = useState<Values>({});
  const [acting, setActing] = useState<
    { readonly action: Exclude<FormAction, 'new'>; readonly order: ApiOrder } | undefined
  >(undefined);
  const [actValues, setActValues] = useState<Values>({});
  const [forever, setForever] = useState(false);

  if (!state?.loaded) {
    return (
      <p className="pane-state" role="status">
        {t('work.loading')}
      </p>
    );
  }

  const suspensions = orders.filter(
    (order) =>
      order.kind === 'suspension' && (order.state === 'active' || order.state === 'scheduled'),
  );
  const rowOf = (order: ApiOrder): OrderRowView => ({
    id: order.id,
    kind: order.kind,
    text: firstLine(order.text),
    ...(order.kind === 'rule' && order.ruleKey !== null
      ? { detail: `${order.ruleKey} = ${JSON.stringify(order.ruleValue)}` }
      : {}),
    suspendedIn: suspensions
      .filter((item) => item.suspendsId === order.id && item.scenarioId !== null)
      .map((item) => nameOf(item.scenarioId ?? '')),
    since: dateText(order.startsAt, order.timezone),
    until: order.endsAt === null ? t('orders.noEnd') : dateText(order.endsAt, order.timezone),
    list: sectionOf(order),
    ...(order.scope === 'global' && order.state === 'active' && order.kind !== 'suspension'
      ? { suspendLabel: t('orders.suspendIn') }
      : {}),
  });
  const groups: OrderGroupView[] = groupOrders(orders, nameOf)[list].map((group) => ({
    key: group.scenarioId ?? 'global',
    ...(group.scenarioId === null ? {} : { scenario: nameOf(group.scenarioId) }),
    rows: group.orders.map(rowOf),
  }));

  const submit = (form: FormState, after: () => void) => {
    const problem = problemOf(form);
    if (problem !== undefined) {
      setNote({ tone: 'err', text: tui(`directives.form.problem.${problem}`) });
      return;
    }
    const request = requestOf(form);
    if (request === undefined) return;
    setNote(undefined);
    void command
      .run(async () => {
        const order = await send(props.client, request, { idempotencyKey: crypto.randomUUID() });
        setNote({
          tone: 'ok',
          text: tui(`directives.status.${DONE[request.action]}`, { id: order.id }),
        });
      })
      .then((worked) => {
        if (worked) after();
      });
  };

  const give = () => {
    const local = scope !== 'global';
    submit(
      formOf('new', choices, undefined, giveValues, {
        scope: local ? 'local' : 'global',
        kind,
        ...(local ? { scenario: scope } : {}),
      }),
      () => {
        setGiveValues({});
        setList('inForce');
      },
    );
  };
  const act = (action: OrderAction, row: OrderRowView) => {
    const order = orders.find((item) => item.id === row.id);
    if (order === undefined) return;
    setNote(undefined);
    setActValues(
      action === 'suspend' && choices[0] !== undefined ? { scenario: choices[0].id } : {},
    );
    setForever(false);
    if (action === 'suspend' && choices.length === 0) {
      setNote({ tone: 'err', text: tui('directives.status.noScenario') });
      return;
    }
    setActing({ action, order });
  };
  const confirm = () => {
    if (acting === undefined) return;
    submit(
      formOf(acting.action, choices, acting.order, actValues, {
        forever: forever ? 'yes' : 'no',
        ...(actValues.scenario === undefined ? {} : { scenario: actValues.scenario }),
      }),
      () => {
        setActing(undefined);
      },
    );
  };
  const setAct = (field: FieldId, value: string) => {
    setActValues((before) => ({ ...before, [field]: value }));
  };

  const failure =
    command.error === undefined
      ? undefined
      : tui('directives.status.failed', { message: command.error });

  return (
    <OrdersBoard
      list={list}
      onList={setList}
      groups={groups}
      busy={command.busy}
      onAction={act}
      give={
        <Card id="orders.give" title={t('orders.giveTitle')} aside={t('orders.giveAside')}>
          <div className="rowbar" style={{ margin: 0 }}>
            <select
              aria-label={tui('directives.form.field.scope')}
              value={scope}
              onChange={(event) => {
                setScope(event.target.value);
              }}
            >
              <option value="global">{t('orders.scopeGlobal')}</option>
              {choices.map((choice) => (
                <option key={choice.id} value={choice.id}>
                  {t('orders.scopeLocal', { name: choice.name })}
                </option>
              ))}
            </select>
            <select
              aria-label={tui('directives.form.field.kind')}
              value={kind}
              onChange={(event) => {
                setKind(event.target.value as 'instruction' | 'rule');
              }}
            >
              {(['instruction', 'rule'] as const).map((id) => (
                <option key={id} value={id}>
                  {t(`orders.kind.${id}`)}
                </option>
              ))}
            </select>
            <input
              className="in"
              style={{ flex: 1, minWidth: '180px' }}
              placeholder={t('orders.placeholder')}
              value={giveValues.text ?? ''}
              onChange={(event) => {
                setGiveValues((before) => ({ ...before, text: event.target.value }));
              }}
            />
            <button className="btn pri sm" disabled={command.busy} onClick={give}>
              {t('orders.emit')}
            </button>
          </div>
          {kind === 'rule' ? (
            <div className="rowbar">
              <input
                className="in"
                style={{ flex: 1, minWidth: '160px' }}
                placeholder={tui('directives.form.field.ruleKey')}
                aria-label={tui('directives.form.field.ruleKey')}
                value={giveValues.ruleKey ?? ''}
                onChange={(event) => {
                  setGiveValues((before) => ({ ...before, ruleKey: event.target.value }));
                }}
              />
              <input
                className="in"
                style={{ flex: 1, minWidth: '160px' }}
                placeholder={tui('directives.form.field.ruleValue')}
                aria-label={tui('directives.form.field.ruleValue')}
                value={giveValues.ruleValue ?? ''}
                onChange={(event) => {
                  setGiveValues((before) => ({ ...before, ruleValue: event.target.value }));
                }}
              />
            </div>
          ) : null}
          <div className="rowbar">
            <ValidityFields
              values={giveValues}
              onChange={(field, value) => {
                setGiveValues((before) => ({ ...before, [field]: value }));
              }}
            />
          </div>
        </Card>
      }
      notes={
        <>
          {acting === undefined ? null : (
            <Card
              id="orders.action"
              title={tui(`directives.form.title.${acting.action}`, {
                subject: `${acting.order.id} ${firstLine(acting.order.text).slice(0, 40)}`.trim(),
              })}
            >
              <div className="rowbar" style={{ margin: 0 }}>
                {acting.action === 'suspend' ? (
                  <>
                    <select
                      aria-label={tui('directives.form.field.scenario')}
                      value={actValues.scenario ?? ''}
                      onChange={(event) => {
                        setAct('scenario', event.target.value);
                      }}
                    >
                      {choices.map((choice) => (
                        <option key={choice.id} value={choice.id}>
                          {choice.name}
                        </option>
                      ))}
                    </select>
                    <input
                      className="in"
                      style={{ flex: 1, minWidth: '180px' }}
                      placeholder={tui('directives.form.field.text')}
                      aria-label={tui('directives.form.field.text')}
                      value={actValues.text ?? ''}
                      onChange={(event) => {
                        setAct('text', event.target.value);
                      }}
                    />
                  </>
                ) : null}
                {acting.action === 'revoke' ? (
                  <input
                    className="in"
                    style={{ flex: 1, minWidth: '180px' }}
                    placeholder={tui('directives.form.field.reason')}
                    aria-label={tui('directives.form.field.reason')}
                    value={actValues.reason ?? ''}
                    onChange={(event) => {
                      setAct('reason', event.target.value);
                    }}
                  />
                ) : (
                  <ValidityFields
                    values={actValues}
                    onChange={setAct}
                    {...(acting.action === 'extend'
                      ? { forever: { on: forever, onChange: setForever } }
                      : {})}
                  />
                )}
              </div>
              <div className="actions end" style={{ marginTop: '10px' }}>
                <button
                  className="btn sm"
                  onClick={() => {
                    setActing(undefined);
                  }}
                >
                  {t('work.cancel')}
                </button>
                <button className="btn pri sm" disabled={command.busy} onClick={confirm}>
                  {t('work.send')}
                </button>
              </div>
            </Card>
          )}
          {note === undefined ? null : (
            <p className={`note ${note.tone}`} role="status">
              {note.text}
            </p>
          )}
          <CommandError message={failure} />
        </>
      }
    />
  );
}
