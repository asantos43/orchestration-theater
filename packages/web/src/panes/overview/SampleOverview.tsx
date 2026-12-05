// SPDX-License-Identifier: MPL-2.0
import { Fragment } from 'react';
import { useTranslation } from 'react-i18next';
import { Card } from '../../components/Card.js';
import { Badge } from '../../components/ui.js';
import {
  SAMPLE_ACTORS,
  SAMPLE_DAG_NODES,
  SAMPLE_DAG_PATHS,
  SAMPLE_EVENTS,
  SAMPLE_PIPELINE,
} from '../../sample.js';
import { SampleQuotaBody } from './QuotaCard.js';

/** The Overview in the `sample` data mode: the example bodies of the mockup's cards, as drawn there. */
export function SampleOverview() {
  const { t } = useTranslation();
  return (
    <>
      <Card
        id="overview.pipeline"
        title={t('overview.pipeline.title')}
        aside={t('sample.overview.pipeline.aside')}
      >
        <div className="pipe">
          {SAMPLE_PIPELINE.map((stage, index) => (
            <Fragment key={stage.id}>
              <div className={stage.state === '' ? 'st' : `st ${stage.state}`}>
                <div className="c">{stage.mark}</div>
                <span>{t(`sample.overview.pipeline.stages.${stage.id}.label`)}</span>
                <small>{t(`sample.overview.pipeline.stages.${stage.id}.small`)}</small>
              </div>
              {index < SAMPLE_PIPELINE.length - 1 ? (
                <div className={stage.state === 'done' ? 'link done' : 'link'}></div>
              ) : null}
            </Fragment>
          ))}
        </div>
      </Card>

      <div className="grid2">
        <Card
          id="overview.dag"
          className="dag"
          title={t('overview.dag.title')}
          aside={t('sample.overview.dag.aside')}
        >
          <svg viewBox="0 0 520 230" role="img" aria-label={t('overview.dag.label')}>
            {SAMPLE_DAG_PATHS.map((d) => (
              <path key={d} d={d} />
            ))}
            {SAMPLE_DAG_NODES.map((node) => (
              <g key={node.id} className={`node n-${node.state}`}>
                <rect x={node.x} y={node.y} width={node.width} height={node.height} />
                <text x={node.x + 12} y={node.y + node.titleDy}>
                  {t(`sample.overview.dag.nodes.${node.id}.title`)}
                </text>
                <text className="s" x={node.x + 12} y={node.y + node.subDy}>
                  {t(`sample.overview.dag.nodes.${node.id}.sub`)}
                </text>
              </g>
            ))}
          </svg>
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
          </div>
        </Card>

        <Card
          id="overview.events"
          title={t('overview.events.title')}
          aside={t('overview.events.live')}
        >
          {SAMPLE_EVENTS.map((event) => (
            <div key={event.id} className="ev">
              <time>{event.time}</time>
              <div>
                <code>{event.code}</code>{' '}
                {event.id === 'e1' ? (
                  <>
                    {t('sample.overview.events.e1.before')}{' '}
                    <span className="mono">{t('sample.overview.events.e1.tool')}</span>{' '}
                    {t('sample.overview.events.e1.after')}
                  </>
                ) : (
                  t(`sample.overview.events.${event.id}`)
                )}
              </div>
            </div>
          ))}
        </Card>
      </div>

      <Card
        id="overview.actors"
        title={t('overview.actors.title')}
        aside={t('sample.overview.actors.aside')}
        bodyClassName="tw"
      >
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
            {SAMPLE_ACTORS.map((actor) => (
              <tr key={actor.id}>
                <td>
                  <b>{t(`sample.overview.actors.${actor.id}.id`)}</b>{' '}
                  {t(`sample.overview.actors.${actor.id}.name`)}
                </td>
                <td>{t(`sample.overview.actors.${actor.id}.executor`)}</td>
                <td>{t(`sample.overview.actors.${actor.id}.profile`)}</td>
                <td>
                  <span className="bar">
                    <i className="a" style={{ width: String(actor.progress) + '%' }}></i>
                  </span>
                  {t(`sample.overview.actors.${actor.id}.time`)}
                </td>
                <td className="mono faint">{actor.worktree}</td>
                <td>
                  <Badge tone={actor.state}>{t(`sample.overview.actors.${actor.id}.state`)}</Badge>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      <Card
        id="overview.quotas"
        title={t('overview.quotas.title')}
        aside={t('sample.overview.quotas.aside')}
      >
        <SampleQuotaBody />
      </Card>
    </>
  );
}
