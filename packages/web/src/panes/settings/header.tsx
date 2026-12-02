// SPDX-License-Identifier: MPL-2.0
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useShell } from '../../context.js';
import { SETTINGS_SUBS } from '../../defaults.js';

/**
 * The bar of the Settings tab (`.cfg-head` of the mockup): the page switch at the left, the scope
 * and the Save button at the right. The `sample` mode and the `api` mode draw the same bar and
 * only differ in the two controls they hand in.
 */
export function SettingsHeader(props: { readonly scope: ReactNode; readonly save: ReactNode }) {
  const { t } = useTranslation();
  const shell = useShell();
  return (
    <div className="cfg-head">
      <div className="subnav" id="subnav">
        {SETTINGS_SUBS.map((sub) => (
          <button
            key={sub}
            className={shell.settingsSub === sub ? 'on' : undefined}
            data-sub={sub}
            onClick={() => {
              shell.setSettingsSub(sub);
            }}
          >
            {t(`settings.subs.${sub}`)}
          </button>
        ))}
      </div>
      <span className="sp"></span>
      {props.scope}
      {props.save}
    </div>
  );
}
