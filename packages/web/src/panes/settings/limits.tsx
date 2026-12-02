// SPDX-License-Identifier: MPL-2.0
import { LIMIT_KEYS, limitFieldText, type LimitKey } from '@otheater/client';
import { useTranslation } from 'react-i18next';
import '../../styles/work.css';
import { Card } from '../../components/Card.js';
import { useTuiTranslate } from '../../tui-translate.js';

/** What a field of a limit says about the value it takes. */
function useHint() {
  const tui = useTuiTranslate();
  return (spec: LimitKey): string => {
    if (spec.kind === 'count') return tui('settings.hint.whole', { min: spec.min ?? 0 });
    if (spec.kind === 'duration') return tui('settings.hint.duration');
    return (spec.choices ?? []).join(' · ');
  };
}

/**
 * The Limits page over the daemon: one field per key of `limits` (the same keys the TUI tab
 * edits), a select for the choices and a text for a number or a duration (`15m`). What was typed
 * stays in `draft` until the Save of the bar checks it and writes it; `invalid` marks the fields
 * the last Save refused.
 */
export function LiveLimits(props: {
  readonly limits: Readonly<Record<string, unknown>>;
  readonly draft: Readonly<Record<string, string>>;
  readonly invalid: readonly string[];
  readonly onDraft: (draft: Readonly<Record<string, string>>) => void;
}) {
  const { t } = useTranslation();
  const hint = useHint();
  return (
    <Card id="settings.limits" title={t('settings.limits.title')}>
      <div className="form">
        {LIMIT_KEYS.map((spec) => {
          const value = props.draft[spec.key] ?? limitFieldText(spec, props.limits[spec.key]);
          const wrong = props.invalid.includes(spec.key);
          const set = (text: string) => {
            props.onDraft({ ...props.draft, [spec.key]: text });
          };
          return (
            <label key={spec.key}>
              <span className="mono">{spec.key}</span>
              {spec.kind === 'choice' ? (
                <select
                  value={value}
                  aria-invalid={wrong}
                  onChange={(event) => {
                    set(event.target.value);
                  }}
                >
                  <option value="">-</option>
                  {(spec.choices ?? []).map((choice) => (
                    <option key={choice} value={choice}>
                      {choice}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  inputMode={spec.kind === 'count' ? 'numeric' : 'text'}
                  value={value}
                  placeholder="-"
                  aria-invalid={wrong}
                  onChange={(event) => {
                    set(event.target.value);
                  }}
                />
              )}
              <small className={wrong ? 'err' : undefined}>{hint(spec)}</small>
            </label>
          );
        })}
      </div>
    </Card>
  );
}
