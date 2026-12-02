// SPDX-License-Identifier: MPL-2.0
import { useTranslation } from 'react-i18next';
import { Card } from '../../components/Card.js';
import { Badge, Switch } from '../../components/ui.js';
import { SAMPLE_PLUGINS } from '../../sample.js';

/** The "Plugins" tab of the mockup over the example data (the `sample` data mode). */
export function SamplePlugins() {
  const { t } = useTranslation();
  return (
    <>
      <div className="cfg-head">
        <b>{t('plugins.installed', { total: SAMPLE_PLUGINS.length })}</b>
        <span className="sp"></span>
        <button className="btn pri sm">{t('plugins.install')}</button>
      </div>
      <div className="plugins">
        {SAMPLE_PLUGINS.map((plugin) => (
          <Card
            key={plugin.id}
            id={`plugins.${plugin.id}`}
            title={plugin.id}
            aside={plugin.version}
          >
            <p>
              {t(`sample.plugins.${plugin.id}.desc`)}{' '}
              {plugin.secret === undefined ? null : (
                <>
                  <span className="mono">{plugin.secret}</span>{' '}
                  {t(`sample.plugins.${plugin.id}.descAfter`)}{' '}
                </>
              )}
              <Switch
                initial={plugin.on}
                label={plugin.on ? t('plugins.active') : t('plugins.inactive')}
              />
            </p>
            <div className="tools-l">
              {plugin.tools.map((tool) => (
                <div key={tool.name}>
                  <code>{tool.name}</code>
                  <span className="faint">
                    {t(`sample.plugins.${plugin.id}.tools.${tool.name}.who`)}
                  </span>
                  <Badge tone={tool.kind}>
                    {t(`sample.plugins.${plugin.id}.tools.${tool.name}.badge`)}
                  </Badge>
                </div>
              ))}
            </div>
          </Card>
        ))}
      </div>
    </>
  );
}
