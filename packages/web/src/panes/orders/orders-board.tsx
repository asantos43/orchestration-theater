// SPDX-License-Identifier: MPL-2.0
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Card } from '../../components/Card.js';
import { Badge, type BadgeTone } from '../../components/ui.js';

export type OrderKind = 'instruction' | 'rule' | 'suspension';
export type OrderListId = 'inForce' | 'scheduled' | 'ended';

/** The three lists the segmented control of the mockup switches between. */
export const ORDER_LISTS: readonly OrderListId[] = ['inForce', 'scheduled', 'ended'];

/** What the board draws of one order; the two data modes fill it from their own source. */
export interface OrderRowView {
  readonly id: string;
  readonly kind: OrderKind;
  readonly text: string;
  /** The rule a rule order sets (`key = value`), shown after the text. */
  readonly detail?: string;
  /** The scenarios this order was suspended in, by name. */
  readonly suspendedIn: readonly string[];
  readonly since: string;
  readonly until: string;
  readonly list: OrderListId;
  /** The label of the suspend button, or `undefined` when the order cannot be suspended. */
  readonly suspendLabel?: string;
}

export interface OrderGroupView {
  readonly key: string;
  /** `undefined` for the global orders. */
  readonly scenario?: string;
  readonly rows: readonly OrderRowView[];
}

export type OrderAction = 'extend' | 'suspend' | 'revoke';

const KIND_TONE: Readonly<Record<OrderKind, BadgeTone>> = {
  instruction: 'info',
  rule: 'run',
  suspension: 'warn',
};

/**
 * The tab Ordens of the mockup: the segmented control, the card that gives an order (`give`, the
 * only part the two data modes draw differently), what the mode wants to say in between (`notes`,
 * the form of an action and the last result) and one card per scope with the table of orders.
 */
export function OrdersBoard(props: {
  readonly list: OrderListId;
  readonly onList: (list: OrderListId) => void;
  readonly give: ReactNode;
  readonly notes?: ReactNode;
  readonly groups: readonly OrderGroupView[];
  readonly busy?: boolean;
  readonly onAction: (action: OrderAction, row: OrderRowView) => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      <div className="cfg-head">
        <div className="seg">
          {ORDER_LISTS.map((id) => (
            <button
              key={id}
              className={id === props.list ? 'on' : undefined}
              onClick={() => {
                props.onList(id);
              }}
            >
              {t(`orders.filter.${id}`)}
            </button>
          ))}
        </div>
        <span className="sp"></span>
      </div>
      {props.give}
      {props.notes}
      <div>
        {props.groups.length === 0 ? (
          <div className="card">
            <div className="cb" style={{ paddingTop: '14px' }}>
              <span className="faint">{t('orders.empty')}</span>
            </div>
          </div>
        ) : (
          props.groups.map((group) => (
            <Card
              key={group.key}
              id={`orders.group.${group.key}`.slice(0, 64)}
              title={
                group.scenario === undefined
                  ? t('orders.groupGlobal')
                  : t('orders.groupScenario', { name: group.scenario })
              }
              aside={
                group.rows.length === 1
                  ? t('orders.countOne')
                  : t('orders.countMany', { n: group.rows.length })
              }
            >
              <table>
                <thead>
                  <tr>
                    <th>{t('orders.col.kind')}</th>
                    <th>{t('orders.col.order')}</th>
                    <th>{t('orders.col.validity')}</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {group.rows.map((row) => (
                    <tr key={row.id}>
                      <td>
                        <Badge tone={KIND_TONE[row.kind]}>{t(`orders.kind.${row.kind}`)}</Badge>
                      </td>
                      <td>
                        {row.text}
                        {row.detail === undefined ? null : (
                          <>
                            {' '}
                            <span className="mono faint">{row.detail}</span>
                          </>
                        )}
                        {row.suspendedIn.map((name) => (
                          <span key={name}>
                            {' '}
                            <Badge tone="warn">{t('orders.suspendedIn', { scenario: name })}</Badge>
                          </span>
                        ))}
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {row.since} → {row.until}
                      </td>
                      <td className="right">
                        {row.list === 'ended' ? null : (
                          <div className="actions end">
                            <button
                              className="btn sm"
                              disabled={props.busy === true}
                              onClick={() => {
                                props.onAction('extend', row);
                              }}
                            >
                              {t('orders.extend')}
                            </button>
                            {row.suspendLabel === undefined ? null : (
                              <button
                                className="btn sm"
                                disabled={props.busy === true}
                                onClick={() => {
                                  props.onAction('suspend', row);
                                }}
                              >
                                {row.suspendLabel}
                              </button>
                            )}
                            <button
                              className="btn sm danger"
                              disabled={props.busy === true}
                              onClick={() => {
                                props.onAction('revoke', row);
                              }}
                            >
                              {t('orders.revoke')}
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          ))
        )}
      </div>
    </>
  );
}
