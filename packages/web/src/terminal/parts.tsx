// SPDX-License-Identifier: MPL-2.0
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge } from '../components/ui.js';
import type { AppTerminalMode } from './model.js';

/** A tab of the session bar: `name ●` while its process runs. */
export interface TermTab {
  readonly id: string;
  readonly name: string;
  readonly running: boolean;
}

export interface TermToolbarProps {
  readonly tabs: readonly TermTab[];
  readonly current: string | undefined;
  readonly onTab: (id: string) => void;
  readonly onNew: () => void;
  readonly onClose: () => void;
  /** The mode on the switch; `off` lights none of the two. */
  readonly mode: AppTerminalMode;
  /** With no handler the switch only shows the key (`.seg.ro`): the mode is the daemon's. */
  readonly onMode?: ((mode: 'sandbox' | 'host') => void) | undefined;
  readonly canIndicate: boolean;
  readonly onIndicate: () => void;
  readonly onStop: () => void;
  readonly onClear: () => void;
  /** The buttons that act on a session (`app.terminal: off`, no connection). */
  readonly disabled?: boolean | undefined;
}

/** `.rowbar` of the "1. Terminal" screen of the mockup: the sessions, then the actions at the right. */
export function TermToolbar(props: TermToolbarProps) {
  const { t } = useTranslation();
  const modes = ['sandbox', 'host'] as const;
  return (
    <div className="rowbar">
      <div className="subnav" id="term-tabs">
        {props.tabs.map((tab) => (
          <button
            key={tab.id}
            className={tab.id === props.current ? 'on' : undefined}
            onClick={() => {
              props.onTab(tab.id);
            }}
          >
            {tab.running ? `${tab.name} ●` : tab.name}
          </button>
        ))}
      </div>
      <button className="btn sm" disabled={props.disabled} onClick={props.onNew}>
        {t('terminal.newSession')}
      </button>
      <button
        className="btn ghost sm"
        id="term-close"
        hidden={props.tabs.length < 2}
        onClick={props.onClose}
      >
        {t('terminal.closeSession')}
      </button>
      <span className="sp"></span>
      <div className={props.onMode === undefined ? 'seg ro' : 'seg'}>
        {modes.map((mode) => (
          <button
            key={mode}
            className={mode === props.mode ? 'on' : undefined}
            onClick={() => {
              props.onMode?.(mode);
            }}
          >
            {t(`terminal.modes.${mode}`)}
          </button>
        ))}
      </div>
      <button
        className="btn sm"
        id="term-ind"
        disabled={!props.canIndicate}
        title={t('terminal.indicateTitle')}
        onClick={props.onIndicate}
      >
        {t('terminal.indicate')}
      </button>
      <button className="btn sm danger" disabled={props.disabled} onClick={props.onStop}>
        {t('terminal.stop')}
      </button>
      <button className="btn sm" onClick={props.onClear}>
        {t('terminal.clear')}
      </button>
    </div>
  );
}

/** `.note#term-state` and `p.cmp#term-det`: where the shell runs, what the session is doing. */
export function TermState(props: {
  readonly cwd: string;
  readonly mode: AppTerminalMode;
  readonly status?: ReactNode;
}) {
  const { t } = useTranslation();
  const tone = props.mode === 'sandbox' ? 'ok' : 'warn';
  return (
    <>
      <div className={`note ${tone}`} id="term-state">
        <span className="mono">{props.cwd}</span>
        <span>·</span>
        <span>{t(`terminal.place.${props.mode}`)}</span>
        <span className="sp"></span>
        {props.status}
        <Badge>{t('terminal.appKey', { mode: props.mode })}</Badge>
      </div>
      <p className="cmp" id="term-det">
        {t(`terminal.detail.${props.mode}`)}
      </p>
    </>
  );
}

/** The prompt of a command line, as in the mockup: `user@scenario:worktree$ `. */
export function TermPrompt(props: { readonly prompt: string; readonly where: string }) {
  return (
    <>
      <span className="tp">{props.prompt}</span>
      <span className="tm">:{props.where}$</span>{' '}
    </>
  );
}
