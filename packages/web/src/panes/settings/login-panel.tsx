// SPDX-License-Identifier: MPL-2.0
import type { StartProfileLoginResult } from '@otheater/protocol';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import '../../styles/work.css';
import { useTuiTranslate } from '../../tui-translate.js';
import { CommandError } from '../shared/pane-state.js';
import type { PageTools } from './actions.js';

/** Only an http or https address is made a link: the client printed it, and a page never trusts it more. */
function safeLink(url: string): string | undefined {
  return /^https?:\/\//i.test(url) ? url : undefined;
}

/**
 * The sign-in of a subscription account, as the TUI shows it: the address to open and the code to
 * type there (or to paste here when the client takes it), and how it ended. The end comes from the
 * stream (`profile.login.completed` and `.failed`), so the panel closes itself. A client that signs
 * in at the terminal (OpenCode) only gets the command to run there.
 */
export function LoginPanel(props: {
  readonly info: StartProfileLoginResult;
  readonly tools: PageTools;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation();
  const tui = useTuiTranslate();
  const { info, tools } = props;
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);

  const cancel = () => {
    tools.api.cancelLogin(info.profileId).then(
      () => {
        props.onClose();
      },
      (failure: unknown) => {
        setError(failure instanceof Error ? failure.message : String(failure));
      },
    );
  };
  const submit = () => {
    if (code.trim() === '') return;
    setError(undefined);
    tools.api.submitLoginCode(info.profileId, code.trim()).then(
      () => {
        setSent(true);
        setCode('');
      },
      (failure: unknown) => {
        setError(failure instanceof Error ? failure.message : String(failure));
      },
    );
  };

  if (info.status === 'local') {
    return (
      <div className="note info" role="status">
        <b>{tui('settings.login.title', { profile: info.profileId })}</b>
        <span>{tui('settings.login.terminal', { command: info.command })}</span>
        <span className="sp"></span>
        <button className="btn sm" onClick={props.onClose}>
          {t('work.close')}
        </button>
      </div>
    );
  }
  const link = info.url === null ? undefined : safeLink(info.url);
  return (
    <div className="note info" role="status">
      <b>{tui('settings.login.title', { profile: info.profileId })}</b>
      <span>{tui(`settings.login.mode.${info.mode}`)}</span>
      {info.url === null ? (
        <span>{tui('settings.login.noUrl')}</span>
      ) : link === undefined ? (
        <code>{info.url}</code>
      ) : (
        <a href={link} target="_blank" rel="noopener noreferrer">
          {link}
        </a>
      )}
      {info.code === null ? null : <code>{tui('settings.login.code', { code: info.code })}</code>}
      {info.takesCode ? (
        <>
          <input
            className="in"
            type="text"
            aria-label={t('settings.subscriptions.loginCode')}
            placeholder={t('settings.subscriptions.loginCode')}
            value={code}
            autoComplete="off"
            onChange={(event) => {
              setCode(event.target.value);
            }}
          />
          <button className="btn pri sm" onClick={submit} disabled={code.trim() === ''}>
            {t('work.send')}
          </button>
        </>
      ) : null}
      {sent ? <span className="faint">{tui('settings.login.waiting')}</span> : null}
      <span className="sp"></span>
      <button className="btn sm" onClick={cancel}>
        {t('work.cancel')}
      </button>
      <CommandError message={error} />
    </div>
  );
}
