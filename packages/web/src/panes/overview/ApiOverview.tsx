// SPDX-License-Identifier: MPL-2.0
import {
  formatRemaining,
  type ActorRow,
  type DaemonStores,
  type DemandRow,
  type PipelineView,
} from '@otheater/client';
import { Fragment } from 'react';
import { useTranslation } from 'react-i18next';
import { Card } from '../../components/Card.js';
import { Badge } from '../../components/ui.js';
import { useSelectedScenario } from '../../selected-scenario.js';
import { formatClock } from '../format.js';
import { useQuotaShow } from '../shared/use-quota-show.js';
import { DemandGraph } from './DemandGraph.js';
import { ApiQuotaBody } from './QuotaCard.js';
import { useNow, useOverviewData } from './use-overview.js';

/*
 * The Overview with the daemon's data (P8 of docs/32): the pipeline, the graph of the demands, the
 * recent events (live, the stream feeds the stores), the Actors at work and the quota of each
 * account. It reads the stores and nothing else; see `useOverviewData`.
 */

function PipelineBody(props: { readonly pipeline: PipelineView }) {
  const { t } = useTranslation();
  const { pipeline } = props;
  return (
    <div className="pipe">
      {pipeline.steps.map((step, index) => (
        <Fragment key={step.state}>
          <div
            className={step.mark === 'done' ? 'st done' : step.mark === 'current' ? 'st cur' : 'st'}
          >
            <div className="c">{step.mark === 'done' ? '✓' : String(index + 1)}</div>
            <span>{t(`overview.state.${step.state}`)}</span>
            {step.mark === 'current' && pipeline.paused ? (
              <small>{t('overview.pipeline.paused')}</small>
            ) : null}
          </div>
          {index < pipeline.steps.length - 1 ? (
            <div className={step.mark === 'done' ? 'link done' : 'link'}></div>
          ) : null}
        </Fragment>
      ))}
    </div>
  );
}

function ActorsTable(props: {
  readonly actors: readonly ActorRow[];
  readonly demands: readonly DemandRow[];
}) {
  const { t } = useTranslation();
  const title = (id: string | undefined) => props.demands.find((demand) => demand.id === id)?.title;
  return (
    <table>
      <thead>
        <tr>
          <th>{t('overview.actors.demand')}</th>
          <th>{t('overview.actors.executor')}</th>
          <th>{t('overview.actors.profile')}</th>
          <th>{t('overview.actors.time')}</th>
          <th>{t('overview.actors.worktree')}</th>
          <th>{t('overview.actors.state')}</th>
        </tr>
      </thead>
      <tbody>
        {props.actors.map((actor) => {
          const name = title(actor.demandId);
          return (
            <tr key={actor.key}>
              <td>
                {actor.demandId === undefined ? (
                  '—'
                ) : (
                  <>
                    <b>{actor.demandId}</b>
                    {name === undefined ? '' : ` ${name}`}
                  </>
                )}
              </td>
              <td>{actor.model}</td>
              <td>{`${actor.client}/${actor.profile}`}</td>
              <td>
                {actor.paused !== undefined
                  ? t('overview.actors.paused')
                  : actor.remainingMs === undefined
                    ? '—'
                    : actor.remainingMs < 0
                      ? t('overview.actors.over', { time: formatRemaining(-actor.remainingMs) })
                      : t('overview.actors.left', { time: formatRemaining(actor.remainingMs) })}
              </td>
              <td className="mono faint">—</td>
              <td>
                <Badge tone={actor.paused === undefined ? 'run' : 'warn'}>
                  {t(
                    actor.paused === undefined
                      ? 'overview.actors.working'
                      : 'overview.actors.pausedState',
                  )}
                </Badge>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function ApiOverview(props: { readonly stores: DaemonStores }) {
  const { t } = useTranslation();
  const { selected } = useSelectedScenario();
  const now = useNow(true);
  const quotaShow = useQuotaShow();
  const data = useOverviewData(props.stores, selected, now);
  const { play } = data;

  const note =
    selected === undefined
      ? t('overview.none.scenario')
      : play === undefined
        ? t('overview.none.play')
        : undefined;

  return (
    <>
      <Card
        id="overview.pipeline"
        title={t('overview.pipeline.title')}
        aside={play === undefined ? undefined : t('overview.pipeline.need', { need: play.need })}
      >
        {note !== undefined || data.pipeline === undefined ? (
          <p className="pane-note">{note}</p>
        ) : (
          <PipelineBody pipeline={data.pipeline} />
        )}
      </Card>

      {play === undefined ? null : (
        <>
          <div className="grid2">
            <Card id="overview.dag" className="dag" title={t('overview.dag.title')}>
              {data.demands.length === 0 ? (
                <p className="pane-note">
                  {data.demandsKnown ? t('overview.dag.empty') : t('overview.dag.loading')}
                </p>
              ) : (
                <>
                  <DemandGraph rows={data.demands} />
                  <div className="legend">
                    <span>
                      <i style={{ background: 'var(--ok)' }}></i>
                      {t('overview.dag.done')}
                    </span>
                    <span>
                      <i style={{ background: 'var(--accent)' }}></i>
                      {t('overview.dag.running')}
                    </span>
                    <span>
                      <i style={{ background: 'var(--line-2)' }}></i>
                      {t('overview.dag.waiting')}
                    </span>
                    <span>
                      <i style={{ background: 'var(--err)' }}></i>
                      {t('overview.dag.failed')}
                    </span>
                  </div>
                </>
              )}
            </Card>

            <Card
              id="overview.events"
              title={t('overview.events.title')}
              aside={t('overview.events.live')}
            >
              {data.events.length === 0 ? (
                <p className="pane-note">{t('overview.events.empty')}</p>
              ) : (
                data.events.map((event) => (
                  <div key={event.id} className="ev">
                    <time>{formatClock(event.timestamp)}</time>
                    <div>
                      <code>{event.type}</code> {event.detail ?? ''}
                    </div>
                  </div>
                ))
              )}
            </Card>
          </div>

          <Card id="overview.actors" title={t('overview.actors.title')} bodyClassName="tw">
            {data.actors.length === 0 ? (
              <p className="pane-note">{t('overview.actors.empty')}</p>
            ) : (
              <ActorsTable actors={data.actors} demands={data.demands} />
            )}
          </Card>
        </>
      )}

      <Card id="overview.quotas" title={t('overview.quotas.title')}>
        <ApiQuotaBody quotas={data.quotas} show={quotaShow} now={now} />
      </Card>
    </>
  );
}
