// SPDX-License-Identifier: MPL-2.0
import {
  diffKey,
  latestPlayId,
  parseDiffFiles,
  type ApiClient,
  type DaemonStores,
  type DemandDiffState,
} from '@otheater/client';
import { API_ROUTES } from '@otheater/protocol';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useStoreState } from '../../api-context.js';
import { useSelectedScenario } from '../../selected-scenario.js';
import { PaneState } from '../shared/pane-state.js';
import { useLoad, type Loaded } from '../shared/use-load.js';
import { DiffViewer } from './DiffViewer.js';
import { useDefaultDiffView } from './use-diff-view.js';

/*
 * The Changes tab with the daemon's data (P11 of docs/32): the diff of the integration branch of the
 * latest play of the selected scenario, or the diff of one of its demands (the latest attempt
 * against the branch of the play). [proposta] The integration is the first source, since it is the
 * whole of what the play changed; the demand diffs come through the stores, as in the Trajectories.
 */

/** What both routes answer about a diff (`ApiIntegrationDiff` and `ApiDemandDiff` share it). */
interface DiffAnswer {
  readonly available: boolean;
  readonly unavailable: string | null;
  readonly diff: string;
  readonly truncated: boolean;
}

/** The diff of a demand the stores hold, as what a panel shows while it reads. */
function demandState(held: DemandDiffState | undefined): Loaded<DiffAnswer> {
  if (held?.value !== undefined) return { status: 'ready', data: held.value };
  if (held?.load === 'failed') return { status: 'error', message: held.error ?? '' };
  return { status: 'loading' };
}

function PlayChanges(props: {
  readonly client: ApiClient;
  readonly stores: DaemonStores;
  readonly playId: string;
}) {
  const { t } = useTranslation();
  const { client, stores, playId } = props;
  const defaultView = useDefaultDiffView(client);
  // `null` is the integration branch; otherwise the id of a demand.
  const [demandId, setDemandId] = useState<string | null>(null);

  // A play the hub did not follow (a finished one) is asked for once.
  const parts = useStoreState(stores.demands)?.byPlay[playId];
  const known = parts !== undefined;
  useEffect(() => {
    if (!known) stores.trackPlay(playId);
  }, [stores, playId, known]);
  const demands = parts?.demands ?? [];

  const integration = useLoad(
    demandId === null
      ? () => client.call(API_ROUTES.getIntegrationDiff, { params: { playId } })
      : undefined,
    [client, playId, demandId],
  );
  const diffs = useStoreState(stores.trajectories)?.diffs;
  const held = demandId === null ? undefined : diffs?.[diffKey(playId, demandId)];
  const asked = held !== undefined;
  useEffect(() => {
    if (demandId !== null && !asked) void stores.loadDemandDiff(playId, demandId);
  }, [stores, playId, demandId, asked]);

  const shown: Loaded<DiffAnswer> = demandId === null ? integration.state : demandState(held);
  const refresh = (): void => {
    if (demandId === null) integration.reload();
    else void stores.loadDemandDiff(playId, demandId);
  };

  const text = shown.status === 'ready' && shown.data.available ? shown.data.diff : undefined;
  const files = useMemo(() => (text === undefined ? [] : parseDiffFiles(text)), [text]);

  return (
    <>
      <div className="rowbar">
        <select
          className="in"
          aria-label={t('changes.source')}
          value={demandId ?? ''}
          onChange={(event) => {
            setDemandId(event.target.value === '' ? null : event.target.value);
          }}
        >
          <option value="">{t('changes.integration')}</option>
          {demands.map((demand) => (
            <option key={demand.id} value={demand.id}>
              {`${demand.id} · ${demand.title}`}
            </option>
          ))}
        </select>
        <button className="btn sm" onClick={refresh}>
          {t('changes.refresh')}
        </button>
      </div>
      <PaneState state={shown} onRetry={refresh}>
        {(data) => {
          if (!data.available) {
            return (
              <p className="pane-note">
                {t(`changes.unavailable.${data.unavailable ?? 'no_vcs'}`)}
              </p>
            );
          }
          if (files.length === 0) return <p className="pane-note">{t('changes.empty')}</p>;
          return (
            <>
              {data.truncated ? <p className="note">{t('changes.truncated')}</p> : null}
              <DiffViewer files={files} defaultView={defaultView} />
            </>
          );
        }}
      </PaneState>
    </>
  );
}

export function ApiChanges(props: { readonly client: ApiClient; readonly stores: DaemonStores }) {
  const { t } = useTranslation();
  const { selected } = useSelectedScenario();
  const plays = useStoreState(props.stores.plays)?.byId;
  const playId = plays === undefined ? undefined : latestPlayId(plays, selected);
  if (playId === undefined) {
    return (
      <p className="pane-note">
        {t(selected === undefined ? 'changes.noScenario' : 'changes.noPlay')}
      </p>
    );
  }
  // One viewer per play: the source and the comments start over when the scenario's play changes.
  return <PlayChanges key={playId} client={props.client} stores={props.stores} playId={playId} />;
}
