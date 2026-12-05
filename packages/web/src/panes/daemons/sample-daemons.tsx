// SPDX-License-Identifier: MPL-2.0
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import '../../styles/work.css';
import { Card } from '../../components/Card.js';
import {
  SAMPLE_DAEMONS,
  SAMPLE_DEVICES,
  SAMPLE_PAIR_CODE,
  SAMPLE_PAIR_LEFT,
  SAMPLE_PAIR_LEFT_NEW,
} from '../../sample.js';
import {
  CodeDigits,
  DevicesCard,
  FoundDaemonsCard,
  type DaemonState,
  type FoundRow,
} from './daemons-view.js';
import { formatCode } from './format.js';

/** The configuration keys the mockup's note names, and the dot between its two halves; none is translated. */
const REMOTE_KEY = 'api.remote: vpn';
const DISCOVERY_KEY = 'discovery.mode: tailnet';
const SEPARATOR = '·';

/**
 * The tab "Daemons" of the mockup over the example data (the `sample` data mode): the three daemons
 * of the tailnet that connect, disconnect and pair, the code with its time left and the three
 * devices. Nothing here reaches a daemon, and the code is not a real one.
 */
export function SampleDaemons() {
  const { t } = useTranslation();
  const [states, setStates] = useState<Readonly<Record<string, DaemonState>>>(() =>
    Object.fromEntries(SAMPLE_DAEMONS.map((daemon) => [daemon.id, daemon.state])),
  );
  const [pending, setPending] = useState<string | undefined>(undefined);
  const [code, setCode] = useState({ text: SAMPLE_PAIR_CODE, left: SAMPLE_PAIR_LEFT });
  const [devices, setDevices] = useState(() => SAMPLE_DEVICES.map((device) => device.id));
  const [asking, setAsking] = useState<string | undefined>(undefined);

  const rows: FoundRow[] = SAMPLE_DAEMONS.map((daemon) => ({
    id: daemon.id,
    name: t(`daemons.sample.${daemon.id}.name`),
    address: daemon.address,
    origin: daemon.origin,
    fingerprint: daemon.fingerprint,
    state: states[daemon.id] ?? daemon.state,
  }));
  const wanted = pending === undefined ? undefined : rows.find((row) => row.id === pending);
  const setState = (id: string, next: DaemonState) => {
    setStates((before) => ({ ...before, [id]: next }));
  };

  return (
    <>
      <div className="note info">
        {t('daemons.sample.note')} <span className="mono">{REMOTE_KEY}</span> {SEPARATOR}{' '}
        {t('daemons.sample.discovery')} <span className="mono">{DISCOVERY_KEY}</span>
      </div>
      <div id="dm-pend">
        {wanted === undefined ? null : (
          <div className="note warn">
            <span>
              {t('daemons.check.before')} <b>{wanted.name}</b> {t('daemons.check.middle')}{' '}
              <span className="mono">{wanted.fingerprint}</span>. {t('daemons.check.after')}
            </span>
            <span className="sp"></span>
            <button
              className="btn pri sm"
              onClick={() => {
                setState(wanted.id, 'connected');
                setPending(undefined);
              }}
            >
              {t('daemons.confirmPair')}
            </button>
            <button
              className="btn ghost sm"
              onClick={() => {
                setPending(undefined);
              }}
            >
              {t('work.cancel')}
            </button>
          </div>
        )}
      </div>
      <FoundDaemonsCard
        title={t('daemons.foundTitle')}
        aside={t('daemons.foundCount', { n: rows.length })}
        rows={rows}
        action={(row) => {
          if (row.origin === 'local')
            return <span className="faint">{t('daemons.thisDevice')}</span>;
          if (row.state === 'connected') {
            return (
              <button
                className="btn sm"
                onClick={() => {
                  setState(row.id, 'available');
                }}
              >
                {t('daemons.disconnect')}
              </button>
            );
          }
          if (row.state === 'available') {
            return (
              <button
                className="btn sm"
                onClick={() => {
                  setState(row.id, 'connected');
                }}
              >
                {t('daemons.connect')}
              </button>
            );
          }
          return (
            <button
              className="btn sm"
              onClick={() => {
                setPending(row.id);
              }}
            >
              {t('daemons.pair')}
            </button>
          );
        }}
      />
      <div className="grid2">
        <Card
          id="daemons.pair"
          title={t('daemons.pairTitle')}
          aside={t('daemons.expiresIn', { left: code.left })}
        >
          <p className="cmp">{t('daemons.pairHelp')}</p>
          <CodeDigits text={code.text} />
          <div className="actions" style={{ justifyContent: 'center' }}>
            <button
              className="btn sm"
              onClick={() => {
                // The example's own digits; a real code is the daemon's, never made here.
                const digits = String(Math.floor(100_000 + Math.random() * 900_000));
                setCode({ text: formatCode(digits), left: SAMPLE_PAIR_LEFT_NEW });
              }}
            >
              {t('daemons.newCode')}
            </button>
          </div>
        </Card>
        <DevicesCard
          rows={devices.map((id) => ({
            id,
            name: t(`daemons.sample.${id}.name`),
            last: t(`daemons.sample.${id}.last`),
          }))}
          asking={asking}
          onRevoke={(row) => {
            setAsking(row.id);
          }}
          onCancel={() => {
            setAsking(undefined);
          }}
          onConfirm={(row) => {
            setDevices((before) => before.filter((id) => id !== row.id));
            setAsking(undefined);
          }}
        />
      </div>
    </>
  );
}
