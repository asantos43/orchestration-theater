// SPDX-License-Identifier: MPL-2.0
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import '../../styles/work.css';
import { Card } from '../../components/Card.js';
import { Badge, type BadgeTone } from '../../components/ui.js';
import type { Ago } from './format.js';

/*
 * The pieces of the Daemons tab (P18b of Phase 12), drawn from the screen "Daemons e pareamento" of
 * docs/framework-ideas/mockup/app.html (`#dm-ach`, `#dm-cod`, `#dm-ap`). The two data modes (the
 * example and the daemon) fill them from their own source.
 */

export type DaemonState = 'connected' | 'available' | 'unpaired' | 'reconnecting' | 'disconnected';

const STATE_TONE: Readonly<Record<DaemonState, BadgeTone>> = {
  connected: 'ok',
  available: 'info',
  unpaired: 'warn',
  reconnecting: 'warn',
  disconnected: 'err',
};

/** One daemon of the table: what the page knows of it. */
export interface FoundRow {
  readonly id: string;
  readonly name: string;
  readonly address: string;
  readonly origin: 'local' | 'tailnet';
  /** The fingerprint to show (already written with colons), or `null` when it is not known yet. */
  readonly fingerprint: string | null;
  readonly state: DaemonState;
}

/** The table "Daemons encontrados" (Daemon, Origem, Impressão digital, Estado and the action of each). */
export function FoundDaemonsCard(props: {
  /** The id of the card; the default is the table of the daemons of the page. */
  readonly id?: string;
  readonly title: string;
  readonly aside: string;
  readonly rows: readonly FoundRow[];
  /** What goes in the last cell of a row; the daemon of this page has no action. */
  readonly action: (row: FoundRow) => ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <Card
      id={props.id ?? 'daemons.found'}
      title={props.title}
      aside={props.aside}
      bodyClassName="tw"
    >
      <table>
        <thead>
          <tr>
            <th>{t('daemons.col.daemon')}</th>
            <th>{t('daemons.col.origin')}</th>
            <th>{t('daemons.col.fingerprint')}</th>
            <th>{t('daemons.col.state')}</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {props.rows.map((row) => (
            <tr key={row.id}>
              <td>
                <b>{row.name}</b>
                <div className="mono faint" style={{ fontSize: '11.5px' }}>
                  {row.address}
                </div>
              </td>
              <td>
                <Badge tone={row.origin === 'local' ? 'ok' : 'info'}>
                  {t(`daemons.origin.${row.origin}`)}
                </Badge>
              </td>
              <td
                className="mono"
                style={{ fontSize: '11.5px', wordBreak: 'break-all', minWidth: '120px' }}
              >
                {row.fingerprint ?? (
                  <span className="faint">{t('daemons.fingerprintUnknown')}</span>
                )}
              </td>
              <td>
                <Badge tone={STATE_TONE[row.state]}>{t(`daemons.state.${row.state}`)}</Badge>
              </td>
              <td className="right">{props.action(row)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

/** The big digits of a pairing code, as the mockup sets them. */
export function CodeDigits(props: { readonly text: string }) {
  return (
    <div
      className="pair-code"
      data-testid="pair-code"
      style={{
        font: '600 30px var(--mono)',
        letterSpacing: '.12em',
        textAlign: 'center',
        padding: '10px 0',
      }}
    >
      {props.text}
    </div>
  );
}

/** One paired device as the list draws it. */
export interface DeviceRow {
  readonly id: string;
  readonly name: string;
  /** "Último acesso", already in words (`há 3 min`). */
  readonly last: string;
}

/** "Último acesso" in the words of the catalog. */
export function useAgoText(): (ago: Ago) => string {
  const { t } = useTranslation();
  return (ago) => {
    switch (ago.unit) {
      case 'never':
        return t('daemons.ago.never');
      case 'now':
        return t('daemons.ago.now');
      case 'minutes':
        return t('daemons.ago.minutes', { n: ago.n });
      case 'hours':
        return t('daemons.ago.hours', { n: ago.n });
      case 'days':
        return t('daemons.ago.days', { n: ago.n });
    }
  };
}

/** The card "Aparelhos pareados": one row per device, with the button that revokes it. */
export function DevicesCard(props: {
  readonly rows: readonly DeviceRow[];
  readonly busy?: boolean;
  /** The row that is waiting for the answer to "revoke?", if any. */
  readonly asking?: string | undefined;
  readonly onRevoke: (row: DeviceRow) => void;
  readonly onConfirm: (row: DeviceRow) => void;
  readonly onCancel: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Card
      id="daemons.devices"
      title={t('daemons.devicesTitle')}
      aside={
        props.rows.length === 1
          ? t('daemons.devicesOne')
          : t('daemons.devicesMany', { n: props.rows.length })
      }
    >
      {props.rows.length === 0 ? (
        <span className="faint">{t('daemons.devicesEmpty')}</span>
      ) : (
        props.rows.map((row) => (
          <div key={row.id}>
            <div className="kv" style={{ alignItems: 'center' }} data-device={row.id}>
              <span>
                <b>{row.name}</b>
                <div className="faint" style={{ fontSize: '11.5px' }}>
                  {t('daemons.lastSeen', { when: row.last })}
                </div>
              </span>
              <button
                className="btn sm danger"
                disabled={props.busy === true}
                onClick={() => {
                  props.onRevoke(row);
                }}
              >
                {t('daemons.revoke')}
              </button>
            </div>
            {props.asking === row.id ? (
              <div className="note warn" role="alert" style={{ marginTop: '8px' }}>
                <span>{t('daemons.askRevoke', { name: row.name })}</span>
                <span className="sp"></span>
                <button className="btn sm" onClick={props.onCancel}>
                  {t('work.cancel')}
                </button>
                <button
                  className="btn pri sm"
                  disabled={props.busy === true}
                  onClick={() => {
                    props.onConfirm(row);
                  }}
                >
                  {t('daemons.revokeYes')}
                </button>
              </div>
            ) : null}
          </div>
        ))
      )}
    </Card>
  );
}
