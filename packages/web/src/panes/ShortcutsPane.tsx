// SPDX-License-Identifier: MPL-2.0
import { DEFAULT_UI_REGISTRY, deriveHelp, translateUiText } from '@otheater/client';
import { APP_KEYMAP_PRESETS, type AppKeymapPreset } from '@otheater/protocol';
import { Fragment, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { aboutInfo } from '../about/about-info.js';
import { useApiClient } from '../api-context.js';
import { Card } from '../components/Card.js';
import { HANDLED_ACTIONS } from '../keymap/handled-actions.js';
import { keyParts } from '../keymap/key-parts.js';
import { useKeymapUi } from '../keymap/KeymapProvider.js';
import { SAMPLE_SHORTCUTS } from '../sample.js';
import { useTuiTranslate } from '../tui-translate.js';
import '../styles/work.css';

/** The key names of the mockup's sentence, and the configuration key, which are not translated. */
const KEY_CTRL = 'Ctrl';
const KEY_CMD = 'Cmd';
const CONFIG_KEY = 'app.keymap.preset';

/**
 * The "Atalhos" tab of the mockup (`atalhos`, 9): the keymap in force as cards of tables, with the
 * choice of the preset (`app.keymap.preset`) on top. The groups and the lines are the client's
 * (`deriveHelp`), the same the terminal's help lists, so the two screens agree.
 */
export function ShortcutsPane() {
  const { t } = useTranslation();
  const tui = useTuiTranslate();
  const ui = useKeymapUi();
  // With no daemon (the `sample` data mode) the tab draws the mockup's example list; with one, the
  // keymap in force.
  const sample = useApiClient() === undefined;
  const [failure, setFailure] = useState<string | undefined>(undefined);
  const { keymap, errors, warnings } = ui.webKeymap;

  const groups = useMemo(
    () =>
      deriveHelp(DEFAULT_UI_REGISTRY, keymap)
        .map((group) => ({
          ...group,
          rows: group.rows.filter((row) => HANDLED_ACTIONS.has(row.id)),
        }))
        .filter((group) => group.rows.length > 0),
    [keymap],
  );

  const choose = (preset: AppKeymapPreset) => {
    if (preset === ui.settings.preset) return;
    setFailure(undefined);
    ui.setPreset(preset).catch(() => {
      setFailure(t('shortcuts.saveFailed'));
    });
  };

  return (
    <>
      <div className="rowbar">
        <span className="muted" style={{ fontSize: '12.5px' }}>
          {t('shortcuts.keymap')}
        </span>
        <div className="seg">
          {APP_KEYMAP_PRESETS.map((preset) => (
            <button
              key={preset}
              className={preset === ui.settings.preset ? 'on' : undefined}
              data-preset={preset}
              onClick={() => {
                choose(preset);
              }}
            >
              {preset}
            </button>
          ))}
        </div>
        <span className="mono faint" style={{ fontSize: '12px' }}>
          {CONFIG_KEY}
        </span>
      </div>
      <div id="k-out">
        {failure === undefined ? null : (
          <div className="note err" role="alert">
            <span>{failure}</span>
          </div>
        )}
        {errors.map((error, index) => (
          <div key={`e${String(index)}`} className="note err" role="alert">
            <span>{translateUiText(tui, error.text)}</span>
          </div>
        ))}
        {warnings.map((warning, index) => (
          <div
            key={`w${String(index)}`}
            className={warning.severity === 'warning' ? 'note warn' : 'note info'}
          >
            <span>{translateUiText(tui, warning.text)}</span>
          </div>
        ))}
        <p className="cmp">
          {t('shortcuts.cmpBefore')} <span className="kbd">{KEY_CTRL}</span>{' '}
          {t('shortcuts.cmpBecomes')} <span className="kbd">{KEY_CMD}</span>
          {t('shortcuts.cmpAfter')}
        </p>
        {sample
          ? SAMPLE_SHORTCUTS.map((group) => (
              <Card
                key={group.id}
                id={`shortcuts.${group.id}`}
                title={t(`sample.shortcuts.${group.id}.title`)}
              >
                <table>
                  <tbody>
                    {group.rows.map((row) => (
                      <tr key={row.id} data-action={`sample.${group.id}.${row.id}`}>
                        <td>{t(`sample.shortcuts.${group.id}.rows.${row.id}`)}</td>
                        <td className="right">
                          {row.keys.length === 0 ? (
                            <span className="faint">{t('shortcuts.noKey')}</span>
                          ) : (
                            <span className="keys">
                              {row.keys.map((key, index) => (
                                <span key={index} className="kbd">
                                  {key}
                                </span>
                              ))}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>
            ))
          : null}
        {sample
          ? null
          : groups.map((group) => (
              <Card key={group.id} id={`shortcuts.${group.id}`} title={tui(group.textKey)}>
                <table>
                  <tbody>
                    {group.rows.map((row) => (
                      <tr key={row.id} data-action={row.id}>
                        <td>{translateUiText(tui, row.text)}</td>
                        <td className="right">
                          {row.labels.length === 0 ? (
                            <span className="faint">{t('shortcuts.noKey')}</span>
                          ) : (
                            row.labels.map((label, at) => (
                              <Fragment key={label}>
                                {at === 0 ? null : (
                                  <span className="faint"> {t('shortcuts.or')} </span>
                                )}
                                <span className="keys">
                                  {keyParts(label).map((part, index) => (
                                    <span key={index} className="kbd">
                                      {part}
                                    </span>
                                  ))}
                                </span>
                              </Fragment>
                            ))
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>
            ))}
        <div className="sob-hf">
          <span>{t('about.help.version', { version: aboutInfo().version })}</span>
          <span className="faint">·</span>
          <button
            type="button"
            className="lnk"
            data-action="help.about"
            onClick={() => {
              ui.run('help.about');
            }}
          >
            {t('about.help.link')}
          </button>
        </div>
      </div>
    </>
  );
}
