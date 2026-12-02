// SPDX-License-Identifier: MPL-2.0
import type { CSSProperties, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import '../../styles/work.css';
import type { Loaded } from './use-load.js';

/**
 * What a panel shows while it reads the daemon, in the style of the mockup's notes: a quiet line
 * while loading, and the daemon's own message with a retry button when the reading failed. With
 * data (`ready`) it draws `children(data)`. [proposta] `idle` (the `sample` mode never gets here)
 * draws nothing.
 */
export function PaneState<T>(props: {
  readonly state: Loaded<T>;
  readonly onRetry: () => void;
  readonly children: (data: T) => ReactNode;
}) {
  const { t } = useTranslation();
  const { state } = props;
  if (state.status === 'ready') return <>{props.children(state.data)}</>;
  if (state.status === 'loading') {
    return (
      <p className="pane-state" role="status">
        {t('work.loading')}
      </p>
    );
  }
  if (state.status === 'error') {
    return (
      <div className="pane-state err" role="alert">
        <span>{t('work.failed', { message: state.message })}</span>{' '}
        <button className="btn sm" onClick={props.onRetry}>
          {t('work.retry')}
        </button>
      </div>
    );
  }
  return null;
}

/** The message of a failed command, in the same style (nothing when there is none). */
export function CommandError(props: { readonly message: string | undefined }) {
  if (props.message === undefined) return null;
  return (
    <p className="note err" role="alert">
      {props.message}
    </p>
  );
}

/** A switch the panel controls (the one of `ui.tsx` keeps its own state, which a live page cannot). */
export function LiveSwitch(props: {
  readonly on: boolean;
  readonly label: string;
  readonly disabled?: boolean;
  readonly style?: CSSProperties | undefined;
  readonly onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      style={props.style}
      className={props.on ? 'switch on' : 'switch'}
      role="switch"
      aria-checked={props.on}
      aria-label={props.label}
      disabled={props.disabled === true}
      onClick={() => {
        props.onChange(!props.on);
      }}
    />
  );
}
