// SPDX-License-Identifier: MPL-2.0
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import '../../styles/work.css';
import { Card } from '../../components/Card.js';
import { Badge, type BadgeTone } from '../../components/ui.js';

export type SignatureView = 'verified' | 'invalid' | 'unverified' | 'absent' | 'skipped';

/** What the table draws of one bundle; the two data modes fill it from their own source. */
export interface BundleRowView {
  readonly id: string;
  readonly version: string;
  readonly signature: SignatureView;
  readonly scope: string;
  readonly content: string;
  readonly on: boolean;
}

export type BundleAction = 'toggle' | 'update' | 'remove' | 'details';

const SIGNATURE_TONE: Readonly<Record<SignatureView, BadgeTone>> = {
  verified: 'ok',
  invalid: 'err',
  unverified: 'warn',
  absent: 'warn',
  skipped: 'warn',
};

/** The rows of a text list the daemon or the example gave (a preview, the detail of a bundle). */
export function TextRows(props: {
  readonly rows: readonly { readonly tone: string; readonly text: string }[];
}) {
  return (
    <div className="rows">
      {props.rows.map((row, index) => (
        <div key={index} className={row.tone === 'text' ? undefined : row.tone}>
          {row.text}
        </div>
      ))}
    </div>
  );
}

/**
 * The tab Bundles of the mockup: the head with the install button, the notes about the bundles that
 * cannot or should not be turned on, what the mode wants to say in between (`panel`: the install
 * form and the preview) and the table with the actions of each bundle. `details` is the extra
 * button of the daemon mode; the example has none.
 */
export function BundlesTable(props: {
  readonly rows: readonly BundleRowView[];
  readonly onInstall: () => void;
  readonly onAction: (action: BundleAction, row: BundleRowView) => void;
  readonly panel?: ReactNode;
  readonly busy?: boolean;
  readonly withDetails?: boolean;
}) {
  const { t } = useTranslation();
  const flagged = props.rows.filter(
    (row) => row.signature === 'invalid' || row.signature === 'absent',
  );
  return (
    <>
      <div className="cfg-head">
        <b>
          {props.rows.length === 1
            ? t('bundles.countOne')
            : t('bundles.countMany', { n: props.rows.length })}
        </b>
        <span className="sp"></span>
        <button className="btn pri sm" disabled={props.busy === true} onClick={props.onInstall}>
          {t('bundles.install')}
        </button>
      </div>
      <div id="b-out">
        {flagged.map((row) => (
          <div key={row.id} className={`note ${row.signature === 'invalid' ? 'err' : 'warn'}`}>
            <b>{row.id}</b>{' '}
            {row.signature === 'invalid' ? t('bundles.noteInvalid') : t('bundles.noteAbsent')}
          </div>
        ))}
        {props.panel}
      </div>
      <Card
        id="bundles.list"
        title={t('bundles.cardTitle')}
        aside={t('bundles.cardAside')}
        bodyClassName="tw"
      >
        {props.rows.length === 0 ? (
          <span className="faint">{t('bundles.empty')}</span>
        ) : (
          <table>
            <thead>
              <tr>
                <th>{t('bundles.col.bundle')}</th>
                <th>{t('bundles.col.version')}</th>
                <th>{t('bundles.col.signature')}</th>
                <th>{t('bundles.col.scope')}</th>
                <th>{t('bundles.col.content')}</th>
                <th>{t('bundles.col.state')}</th>
              </tr>
            </thead>
            <tbody>
              {props.rows.map((row) => (
                <tr key={row.id}>
                  <td>
                    <b>{row.id}</b>
                    <div className="actions" style={{ marginTop: '6px' }}>
                      <button
                        className="btn sm"
                        disabled={props.busy === true || row.signature === 'invalid'}
                        onClick={() => {
                          props.onAction('toggle', row);
                        }}
                      >
                        {row.on ? t('bundles.turnOff') : t('bundles.turnOn')}
                      </button>
                      <button
                        className="btn sm"
                        disabled={props.busy === true}
                        onClick={() => {
                          props.onAction('update', row);
                        }}
                      >
                        {t('bundles.update')}
                      </button>
                      {props.withDetails === true ? (
                        <button
                          className="btn sm"
                          onClick={() => {
                            props.onAction('details', row);
                          }}
                        >
                          {t('bundles.details')}
                        </button>
                      ) : null}
                      <button
                        className="btn sm danger"
                        disabled={props.busy === true}
                        onClick={() => {
                          props.onAction('remove', row);
                        }}
                      >
                        {t('bundles.remove')}
                      </button>
                    </div>
                  </td>
                  <td className="mono">{row.version}</td>
                  <td>
                    <Badge tone={SIGNATURE_TONE[row.signature]}>
                      {t(`bundles.sig.${row.signature}`)}
                    </Badge>
                  </td>
                  <td>{row.scope}</td>
                  <td>{row.content}</td>
                  <td>
                    <Badge tone={row.on ? 'ok' : ''}>
                      {row.on ? t('bundles.stateOn') : t('bundles.stateOff')}
                    </Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}
