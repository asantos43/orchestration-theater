// SPDX-License-Identifier: MPL-2.0
import { useTranslation } from 'react-i18next';
import type { SessionFailure } from '../session.js';

/**
 * [proposta] What the page shows when it has no session (P2b of docs/32): the code in the address
 * was refused, or the page was opened with no code and no cookie. The way out is the same, to run
 * `ot web` again, so the screen is short and has no button.
 */
export function SessionError(props: { readonly failure: SessionFailure }) {
  const { t } = useTranslation();
  return (
    <main className="session-error" role="alert">
      <h1>{t('session.title')}</h1>
      <p>{t(props.failure === 'code_rejected' ? 'session.codeRejected' : 'session.noSession')}</p>
      <p className="muted">{t('session.body')}</p>
    </main>
  );
}
