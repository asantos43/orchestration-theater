// SPDX-License-Identifier: MPL-2.0
import type { StartProfileLoginResult } from '@otheater/protocol';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { errorText } from '../components/chat/texts.js';
import { useLoginEnd, type LoginEnd } from '../panes/settings/actions.js';
import '../styles/setup.css';
import type { WizardApi } from './api.js';

/** Only an http or https address is made a link: the client printed it, and a page never trusts it more. */
export function safeLink(url: string): string | undefined {
  return /^https?:\/\//i.test(url) ? url : undefined;
}

export interface LoginBoxProps {
  readonly info: StartProfileLoginResult;
  readonly api: WizardApi['login'];
  /** The id of the last event of the stream when the login started: the end is the first one after it. */
  readonly since: number;
  /** `true` in the `sample` data mode: no stream says the login ended, so the box has a button that does. */
  readonly simulated: boolean;
  /** The login ended: it worked, or it failed (the reason is the daemon's). */
  readonly onEnd: (end: LoginEnd) => void;
  readonly onCancel: () => void;
}

/**
 * The official login of an account inside the assistant, in the three modes of the mockup (`.lgn`):
 * the command to run at the terminal (`terminal`), the address and the code to type there
 * (`device_code`) and the address with a box for the code the page shows (`browser`). The end comes
 * from the stream (`profile.login.completed` and `.failed`), as in the Settings tab.
 */
export function LoginBox(props: LoginBoxProps) {
  const { t } = useTranslation();
  const { info, api } = props;
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | undefined>(undefined);
  const [sent, setSent] = useState(false);
  const ended = useLoginEnd(info.profileId, props.since);
  const onEnd = useRef(props.onEnd);
  useEffect(() => {
    onEnd.current = props.onEnd;
  });

  useEffect(() => {
    if (ended !== undefined) onEnd.current(ended);
  }, [ended]);

  const cancel = () => {
    api.cancelLogin(info.profileId).then(
      () => {
        props.onCancel();
      },
      (failure: unknown) => {
        setError(errorText(failure));
      },
    );
  };
  const finish = () => {
    props.onEnd({ worked: true, reason: 'completed' });
  };
  const submit = () => {
    if (code.trim() === '') {
      setError(t('setup.login.codeEmpty'));
      return;
    }
    setError(undefined);
    api.submitLoginCode(info.profileId, code.trim()).then(
      () => {
        setSent(true);
        setCode('');
        if (props.simulated) finish();
      },
      (failure: unknown) => {
        setError(errorText(failure));
      },
    );
  };

  const cancelButton = (
    <button type="button" className="btn sm" onClick={cancel}>
      {t('work.cancel')}
    </button>
  );
  const simulate = props.simulated ? (
    <button
      type="button"
      className="btn sm"
      onClick={finish}
      title={t('setup.login.simulateTitle')}
    >
      {t('setup.login.simulate')}
    </button>
  ) : null;

  if (info.status === 'local') {
    return (
      <div
        className="lgn"
        role="group"
        aria-label={t('setup.login.title', { profile: info.profileId })}
      >
        {t('setup.login.terminal')}
        <br />
        <code>{info.command}</code>
        <div className="actions" style={{ marginTop: 8 }}>
          <button type="button" className="btn pri sm" onClick={finish}>
            {t('setup.login.terminalDone')}
          </button>
          {cancelButton}
        </div>
      </div>
    );
  }

  const link = info.url === null ? undefined : safeLink(info.url);
  const where =
    info.url === null ? (
      <span className="faint">{t('setup.login.noUrl')}</span>
    ) : link === undefined ? (
      <code>{info.url}</code>
    ) : (
      <a href={link} target="_blank" rel="noopener noreferrer">
        <code>{link}</code>
      </a>
    );

  if (!info.takesCode) {
    return (
      <div
        className="lgn"
        role="group"
        aria-label={t('setup.login.title', { profile: info.profileId })}
      >
        {t('setup.login.open')} {where} {t('setup.login.typeCode')}{' '}
        {info.code === null ? null : (
          <b className="mono" style={{ fontSize: 15, letterSpacing: '.08em' }}>
            {info.code}
          </b>
        )}
        <div className="faint" style={{ margin: '4px 0 8px' }} role="status">
          {t('setup.login.waiting')}
        </div>
        <div className="actions">
          {simulate}
          {cancelButton}
        </div>
        {error === undefined ? null : (
          <div className="note err" role="alert">
            <span>{error}</span>
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      className="lgn"
      role="group"
      aria-label={t('setup.login.title', { profile: info.profileId })}
    >
      {t('setup.login.step1')} {where}
      <br />
      {t('setup.login.step2')}
      <br />
      {t('setup.login.step3')}
      <div className="wiz-in" style={{ marginTop: 8 }}>
        <input
          className="in"
          value={code}
          placeholder={t('setup.login.codePlaceholder')}
          aria-label={t('setup.login.codeLabel')}
          autoComplete="off"
          onChange={(event) => {
            setCode(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              submit();
            }
          }}
        />
        <button type="button" className="btn pri sm" onClick={submit}>
          {t('setup.login.confirmCode')}
        </button>
        {cancelButton}
      </div>
      {sent ? (
        <div className="faint" style={{ marginTop: 6 }} role="status">
          {t('setup.login.waiting')}
        </div>
      ) : null}
      {error === undefined ? null : (
        <div className="note err" role="alert">
          <span>{error}</span>
        </div>
      )}
    </div>
  );
}
