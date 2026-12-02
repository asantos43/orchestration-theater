// SPDX-License-Identifier: MPL-2.0
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Card } from '../../components/Card.js';
import { SAMPLE_ORDERS } from '../../sample.js';
import {
  OrdersBoard,
  type OrderGroupView,
  type OrderKind,
  type OrderListId,
  type OrderRowView,
} from './orders-board.js';

/** The scenarios the mockup offers in the scope of an order. */
const SAMPLE_SCOPES = ['loja-api', 'relatorio-mensal'] as const;

interface Item {
  readonly id: string;
  readonly scope: string;
  readonly kind: OrderKind;
  readonly list: OrderListId;
  /** The text of an order given here; the ones of the example have theirs in the catalog. */
  readonly text?: string;
  /** What the person did here to an order of the example (extended, suspended, given now). */
  readonly since?: string;
  readonly until?: string;
  readonly suspended?: boolean;
}

/** The tab "Ordens" of the mockup over the example data (the `sample` data mode). */
export function SampleOrders() {
  const { t } = useTranslation();
  const [items, setItems] = useState<readonly Item[]>(() =>
    SAMPLE_ORDERS.map((order) => ({
      id: order.id,
      scope: order.scope,
      kind: order.kind,
      list: order.state,
    })),
  );
  const [list, setList] = useState<OrderListId>('inForce');
  const [scope, setScope] = useState('global');
  const [kind, setKind] = useState<OrderKind>('instruction');
  const [text, setText] = useState('');

  const give = () => {
    const value = text.trim();
    if (value === '') return;
    setItems((before) => [
      {
        id: `o${String(before.length + 1)}`,
        scope,
        kind,
        list: 'inForce',
        text: value,
        since: t('orders.sample.now'),
        until: t('orders.noEnd'),
      },
      ...before,
    ]);
    setText('');
    setList('inForce');
  };
  const act = (action: 'extend' | 'suspend' | 'revoke', row: OrderRowView) => {
    setItems((before) =>
      before.map((item) => {
        if (item.id !== row.id) return item;
        if (action === 'extend') return { ...item, until: t('orders.sample.extended') };
        if (action === 'suspend') return { ...item, suspended: true };
        return { ...item, list: 'ended', until: t('orders.sample.now') };
      }),
    );
  };

  const rows = items
    .filter((item) => item.list === list)
    .map((item): { scope: string; row: OrderRowView } => ({
      scope: item.scope,
      row: {
        id: item.id,
        kind: item.kind,
        text: item.text ?? t(`orders.sample.${item.id}.text`),
        suspendedIn: item.suspended === true ? [SAMPLE_SCOPES[0]] : [],
        since: item.since ?? t(`orders.sample.${item.id}.since`),
        until: item.until ?? t(`orders.sample.${item.id}.until`),
        list: item.list,
        ...(item.scope === 'global' && item.list === 'inForce'
          ? { suspendLabel: t('orders.suspendSample') }
          : {}),
      },
    }));
  const keys = [...new Set(rows.map((entry) => entry.scope))].sort((a, b) =>
    a === 'global' ? -1 : b === 'global' ? 1 : a.localeCompare(b),
  );
  const groups: OrderGroupView[] = keys.map((key) => ({
    key,
    ...(key === 'global' ? {} : { scenario: key }),
    rows: rows.filter((entry) => entry.scope === key).map((entry) => entry.row),
  }));

  return (
    <OrdersBoard
      list={list}
      onList={setList}
      groups={groups}
      onAction={act}
      give={
        <Card id="orders.give" title={t('orders.giveTitle')} aside={t('orders.giveAside')}>
          <div className="rowbar" style={{ margin: 0 }}>
            <select
              value={scope}
              onChange={(event) => {
                setScope(event.target.value);
              }}
            >
              <option value="global">{t('orders.scopeGlobal')}</option>
              {SAMPLE_SCOPES.map((id) => (
                <option key={id} value={id}>
                  {t('orders.scopeLocal', { name: id })}
                </option>
              ))}
            </select>
            <select
              value={kind}
              onChange={(event) => {
                setKind(event.target.value as OrderKind);
              }}
            >
              {(['instruction', 'rule', 'suspension'] as const).map((id) => (
                <option key={id} value={id}>
                  {t(`orders.kind.${id}`)}
                </option>
              ))}
            </select>
            <input
              className="in"
              style={{ flex: 1, minWidth: '180px' }}
              placeholder={t('orders.placeholder')}
              value={text}
              onChange={(event) => {
                setText(event.target.value);
              }}
            />
            <button className="btn pri sm" onClick={give}>
              {t('orders.emit')}
            </button>
          </div>
        </Card>
      }
    />
  );
}
