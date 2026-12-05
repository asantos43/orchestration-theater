// SPDX-License-Identifier: MPL-2.0
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SAMPLE_ATTEMPTS, SAMPLE_EDIT_LINES } from '../../sample.js';

/** The "Trajectories" tab in the `sample` data mode: the mockup's example attempts and steps. */
export function SampleTrajectories() {
  const { t } = useTranslation();
  const [attempt, setAttempt] = useState<string>(SAMPLE_ATTEMPTS[0]);
  return (
    <div className="traj">
      <div className="att">
        {SAMPLE_ATTEMPTS.map((id) => (
          <button
            key={id}
            className={attempt === id ? 'on' : undefined}
            onClick={() => {
              setAttempt(id);
            }}
          >
            <b>{t(`sample.trajectories.attempts.${id}.title`)}</b>
            <small>{t(`sample.trajectories.attempts.${id}.sub`)}</small>
          </button>
        ))}
        <button className="btn sm" style={{ textAlign: 'center' }}>
          {t('trajectories.export')}
        </button>
      </div>
      <div className="steps">
        <div
          className="card"
          style={{
            margin: 0,
            padding: '10px 12px',
            display: 'flex',
            gap: '16px',
            flexWrap: 'wrap',
            fontSize: '12.5px',
          }}
        >
          <b>{t('sample.trajectories.summary.title')}</b>
          <span className="muted">{t('sample.trajectories.summary.tokens')}</span>
          <span className="muted">{t('sample.trajectories.summary.tools')}</span>
        </div>
        <details className="step">
          <summary>
            <span className="k msg">{t('trajectories.kinds.context')}</span>
            {t('sample.trajectories.steps.context.title')}
            <span className="t">09:42:30</span>
          </summary>
          <pre>{t('sample.trajectories.steps.context.body')}</pre>
        </details>
        <details className="step">
          <summary>
            <span className="k tool">{t('trajectories.kinds.read')}</span>
            <span className="mono">{t('sample.trajectories.steps.read.target')}</span>
            <span className="t">09:42:41</span>
          </summary>
          <pre>{t('sample.trajectories.steps.read.body')}</pre>
        </details>
        <details className="step">
          <summary>
            <span className="k tool">{t('sample.trajectories.steps.mcp.kind')}</span>
            <span className="mono">{t('sample.trajectories.steps.mcp.target')}</span>
            <span className="t">09:42:44</span>
          </summary>
          <pre>{t('sample.trajectories.steps.mcp.body')}</pre>
        </details>
        <details className="step" open>
          <summary>
            <span className="k edit">{t('trajectories.kinds.edit')}</span>
            <span className="mono">{t('sample.trajectories.steps.edit.target')}</span>{' '}
            {t('sample.trajectories.steps.edit.delta')}
            <span className="t">09:43:02</span>
          </summary>
          <pre>
            {SAMPLE_EDIT_LINES.map((line, index) => (
              <span key={line} className="add">
                {index === 0 ? '' : '\n'}
                {line}
              </span>
            ))}
          </pre>
        </details>
        <details className="step">
          <summary>
            <span className="k fw">{t('trajectories.kinds.tool')}</span>
            <span className="mono">{t('sample.trajectories.steps.install.target')}</span>
            {t('sample.trajectories.steps.install.tail')}
            <span className="t">09:43:20</span>
          </summary>
          <pre>{t('sample.trajectories.steps.install.body')}</pre>
        </details>
        <details className="step" open>
          <summary>
            <span className="k fail">{t('trajectories.kinds.tool')}</span>
            <span className="mono">{t('sample.trajectories.steps.tests.target')}</span>{' '}
            {t('sample.trajectories.steps.tests.delta')}
            <span className="t">09:44:10</span>
          </summary>
          <pre>{t('sample.trajectories.steps.tests.body')}</pre>
        </details>
      </div>
    </div>
  );
}
