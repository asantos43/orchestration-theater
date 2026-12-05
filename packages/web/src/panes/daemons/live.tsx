// SPDX-License-Identifier: MPL-2.0
import { ApiRequestError, type ApiClient } from '@otheater/client';
import {
  API_ROUTES,
  ApiRemoteDegradedPayloadSchema,
  type ApiRemoteDegradedReason,
} from '@otheater/protocol';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import '../../styles/work.css';
import { useApiConnection, useDaemonStores, useStoreState } from '../../api-context.js';
import { Card } from '../../components/Card.js';
import { flattenConfig } from '../../files/viewer-config.js';
import { CommandError, PaneState } from '../shared/pane-state.js';
import { eventMatcher, useEventSignal } from '../shared/use-events.js';
import { useCommand, useLoad } from '../shared/use-load.js';
import {
  CodeDigits,
  DevicesCard,
  FoundDaemonsCard,
  useAgoText,
  type DaemonState,
  type FoundRow,
} from './daemons-view.js';
import { agoOf, colonFingerprint, formatCode, formatRemaining } from './format.js';
import { useCountdown } from './use-countdown.js';

/** A device paired or revoked: the list is read again. */
const DEVICE_EVENTS = eventMatcher(['api.pair.completed', 'api.device.revoked']);
/** The autodiscovery found or lost a daemon, or changed its state (P19): the list is read again. */
const DISCOVERY_EVENTS = eventMatcher([], ['discovery.']);
/** A code was traded for a device: the code on the screen is spent. */
const PAIRED_EVENTS = eventMatcher(['api.pair.completed']);

type RemoteMode = 'off' | 'vpn' | 'proxy';

/** `api.remote` of the effective configuration (`GET /v1/config`); `undefined` when it cannot be read. */
function useRemoteMode(client: ApiClient): RemoteMode | undefined {
  const [mode, setMode] = useState<RemoteMode | undefined>(undefined);
  useEffect(() => {
    let current = true;
    client.call(API_ROUTES.getConfig, {}).then(
      (answer) => {
        const value = flattenConfig(answer.config)['api.remote'];
        if (current && (value === 'off' || value === 'vpn' || value === 'proxy')) setMode(value);
      },
      () => {
        // Not shown: the button still tries, and the daemon's own answer says what is wrong.
      },
    );
    return () => {
      current = false;
    };
  }, [client]);
  return mode;
}

/** The reason of the last `api.remote.degraded` the stream brought (the daemon fell back to the loopback). */
function useDegradedReason(): ApiRemoteDegradedReason | undefined {
  const state = useStoreState(useDaemonStores()?.events);
  return useMemo(() => {
    const events = state?.events ?? [];
    for (let index = events.length - 1; index >= 0; index -= 1) {
      const event = events[index];
      if (event?.type !== 'api.remote.degraded') continue;
      const parsed = ApiRemoteDegradedPayloadSchema.safeParse(event.payload);
      return parsed.success ? parsed.data.reason : undefined;
    }
    return undefined;
  }, [state]);
}

const DEGRADED_KEYS: Readonly<Record<ApiRemoteDegradedReason, string>> = {
  no_interface: 'daemons.degraded.no_interface',
  bind_failed: 'daemons.degraded.bind_failed',
  tls_failed: 'daemons.degraded.tls_failed',
  no_public_url: 'daemons.degraded.no_public_url',
};

const CONNECTION_STATE: Readonly<Record<string, DaemonState>> = {
  open: 'connected',
  connecting: 'reconnecting',
  retrying: 'reconnecting',
  closed: 'disconnected',
};

/**
 * What the page keeps of an open code. It lives in the memory of this page only: never in the
 * layout, in `localStorage`, in a log or in an event. `pairedAtIssue` is the count of
 * `api.pair.completed` events when it was made, so a later one tells that the code was spent.
 */
interface OpenCode {
  readonly digits: string;
  readonly url: string;
  readonly mode: 'vpn' | 'proxy';
  readonly expiresAt: number;
  readonly pairedAtIssue: number;
}

type Ended = 'expired' | 'used' | undefined;

interface Line {
  readonly tone: 'ok' | 'warn';
  readonly text: string;
}

/**
 * The Daemons tab over the daemon (P18b of Phase 12): the daemon of this page with its fingerprint,
 * the pairing code of six digits with the time it has left, and the paired devices with the revoke
 * that asks first. [proposta] The page lists only the daemon that serves it and has no "connect" or
 * "pair" to another one: the session of the web is a cookie of this daemon's origin, the daemon
 * refuses another origin and the remote channels serve no page (N411), so a switch would need the
 * token of the other daemon in the browser. The other daemons come with the discovery (P19) and
 * the switch is made by the clients that keep tokens (TUI, `ot`).
 */
export function LiveDaemons(props: { readonly client: ApiClient }) {
  const { client } = props;
  const { t } = useTranslation();
  const agoText = useAgoText();
  const connection = useApiConnection();
  const remote = useRemoteMode(client);
  const degraded = useDegradedReason();
  const deviceSignal = useEventSignal(DEVICE_EVENTS);
  const pairedSignal = useEventSignal(PAIRED_EVENTS);
  const { state, reload } = useLoad(
    () => client.call(API_ROUTES.listDevices),
    [client, deviceSignal],
  );
  const discoverySignal = useEventSignal(DISCOVERY_EVENTS);
  // [proposta] Not shown as an error: with the discovery off, or on a daemon that has no such route,
  // the tab simply has no tailnet card.
  const { state: discovered } = useLoad(
    () => client.call(API_ROUTES.getDiscovery),
    [client, discoverySignal],
  );
  const issue = useCommand();
  const revoke = useCommand();
  const [code, setCode] = useState<OpenCode | undefined>(undefined);
  const [fingerprint, setFingerprint] = useState<string | null | undefined>(undefined);
  const [ended, setEnded] = useState<Ended>(undefined);
  const [notRunning, setNotRunning] = useState(false);
  const [asking, setAsking] = useState<string | undefined>(undefined);
  const [line, setLine] = useState<Line | undefined>(undefined);

  const left = useCountdown(code?.expiresAt);
  const spent = code !== undefined && pairedSignal !== code.pairedAtIssue;
  const expired = code !== undefined && left !== undefined && left <= 0;
  useEffect(() => {
    // A code that stopped working leaves the memory of the page, not only the screen.
    if (code === undefined || (!spent && !expired)) return;
    setCode(undefined);
    setEnded(spent ? 'used' : 'expired');
  }, [code, spent, expired]);
  const shown = code !== undefined && !spent && !expired ? code : undefined;

  const generate = () => {
    setEnded(undefined);
    setNotRunning(false);
    setLine(undefined);
    void issue.run(async () => {
      try {
        const answer = await client.call(API_ROUTES.createPairCode);
        setFingerprint(answer.fingerprint);
        setCode({
          digits: answer.code,
          url: answer.url,
          mode: answer.mode,
          expiresAt: Date.now() + answer.expiresInMs,
          pairedAtIssue: pairedSignal,
        });
      } catch (failure) {
        if (failure instanceof ApiRequestError && failure.code === 'not_found') {
          setCode(undefined);
          setNotRunning(true);
          return;
        }
        throw failure;
      }
    });
  };

  const confirmRevoke = (id: string, name: string) => {
    setLine(undefined);
    void revoke.run(async () => {
      await client.call(API_ROUTES.revokeDevice, { params: { id } });
      setAsking(undefined);
      setLine({ tone: 'ok', text: t('daemons.revoked', { name }) });
      reload();
    });
  };

  const address = new URL(client.url).host;
  const fingerprintText =
    fingerprint === undefined
      ? null
      : fingerprint === null
        ? t('daemons.fingerprintProxy')
        : colonFingerprint(fingerprint);
  const rows: FoundRow[] = [
    {
      id: 'self',
      name: t('daemons.localName'),
      address,
      origin: 'local',
      fingerprint: fingerprintText,
      state: CONNECTION_STATE[connection ?? 'open'] ?? 'connected',
    },
  ];

  const remoteKey = `api.remote: ${remote ?? ''}`;
  const found =
    discovered.status === 'ready' && discovered.data.mode === 'tailnet'
      ? discovered.data
      : undefined;
  const foundRows: FoundRow[] = (found?.daemons ?? []).map((daemon) => ({
    id: daemon.daemonId,
    name: daemon.host,
    address: `${daemon.address}:${String(daemon.port)}`,
    origin: 'tailnet',
    fingerprint: colonFingerprint(daemon.fingerprint),
    state: 'available',
  }));

  return (
    <>
      {remote === undefined ? null : (
        <div className={remote === 'off' ? 'note warn' : 'note info'}>
          {remote === 'off' ? t('daemons.remoteOff') : t('daemons.remoteOn')}{' '}
          <span className="mono">{remoteKey}</span>
        </div>
      )}
      {degraded === undefined ? null : (
        <div className="note warn" role="alert">
          {t(DEGRADED_KEYS[degraded])}
        </div>
      )}
      <FoundDaemonsCard
        title={t('daemons.thisTitle')}
        aside={t('daemons.thisAside')}
        rows={rows}
        action={() => <span className="faint">{t('daemons.thisDevice')}</span>}
      />
      {found?.state === 'unavailable' ? (
        <div className="note warn" role="status">
          {t('daemons.discoveryUnavailable', { reason: found.reason ?? 'unknown' })}
        </div>
      ) : null}
      {foundRows.length === 0 ? null : (
        <FoundDaemonsCard
          id="daemons.tailnet"
          title={t('daemons.tailnetTitle')}
          aside={t('daemons.foundCount', { n: foundRows.length })}
          rows={foundRows}
          action={() => <span className="faint">{t('daemons.tailnetNoPair')}</span>}
        />
      )}
      <div className="grid2">
        <Card
          id="daemons.pair"
          title={t('daemons.pairTitle')}
          aside={
            shown === undefined || left === undefined
              ? t('daemons.noCode')
              : t('daemons.expiresIn', { left: formatRemaining(left) })
          }
        >
          <p className="cmp">{t('daemons.pairHelp')}</p>
          {shown === undefined ? (
            <div className="faint" style={{ textAlign: 'center', padding: '16px 0' }}>
              {t('daemons.noCodeOpen')}
            </div>
          ) : (
            <>
              <CodeDigits text={formatCode(shown.digits)} />
              <div className="kv">
                <span>{t('daemons.address')}</span>
                <span className="mono">{shown.url}</span>
              </div>
              <div className="kv">
                <span>{t('daemons.fingerprintLabel')}</span>
                <span className="mono">
                  {fingerprint === null || fingerprint === undefined
                    ? t('daemons.fingerprintProxy')
                    : colonFingerprint(fingerprint)}
                </span>
              </div>
            </>
          )}
          {ended === undefined ? null : (
            <p className={`note ${ended === 'used' ? 'ok' : 'warn'}`} role="status">
              {ended === 'used' ? t('daemons.codeUsed') : t('daemons.codeExpired')}
            </p>
          )}
          {notRunning ? (
            <p className="note warn" role="alert">
              {t('daemons.notRunning')}
            </p>
          ) : null}
          <CommandError message={issue.error} />
          <div className="actions" style={{ justifyContent: 'center' }}>
            <button className="btn sm" disabled={issue.busy || remote === 'off'} onClick={generate}>
              {shown === undefined ? t('daemons.generate') : t('daemons.newCode')}
            </button>
          </div>
        </Card>
        <PaneState state={state} onRetry={reload}>
          {(list) => (
            <>
              <DevicesCard
                rows={list.devices.map((device) => ({
                  id: device.id,
                  name: device.name,
                  last: agoText(agoOf(device.lastSeenAt, Date.now())),
                }))}
                busy={revoke.busy}
                asking={asking}
                onRevoke={(row) => {
                  setLine(undefined);
                  setAsking(row.id);
                }}
                onCancel={() => {
                  setAsking(undefined);
                }}
                onConfirm={(row) => {
                  confirmRevoke(row.id, row.name);
                }}
              />
              {line === undefined ? null : (
                <p className={`note ${line.tone}`} role="status">
                  {line.text}
                </p>
              )}
              <CommandError message={revoke.error} />
            </>
          )}
        </PaneState>
      </div>
    </>
  );
}
