// @vitest-environment happy-dom
// SPDX-License-Identifier: MPL-2.0
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { describe, expect, it } from 'vitest';
import { SessionError } from './components/SessionError.js';
import { createWebI18n, type Locale } from './i18n.js';
import type { SessionFailure } from './session.js';

async function shown(locale: Locale, failure: SessionFailure): Promise<string> {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const i18n = await createWebI18n(locale);
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(
      <I18nextProvider i18n={i18n}>
        <SessionError failure={failure} />
      </I18nextProvider>,
    );
  });
  const text = container.textContent;
  act(() => {
    root.unmount();
  });
  container.remove();
  return text;
}

describe('the screen with no session', () => {
  it('asks to run ot web again, in English and in Portuguese', async () => {
    const en = await shown('en', 'code_rejected');
    expect(en).toContain('already used or has expired');
    expect(en).toContain('Run `ot web` again');
    const pt = await shown('pt-BR', 'code_rejected');
    expect(pt).toContain('já foi usado ou expirou');
    expect(pt).toContain('Rode `ot web` de novo');
  });

  it('tells a missing session from a refused code', async () => {
    expect(await shown('en', 'no_session')).toContain('without a code');
    expect(await shown('en', 'code_rejected')).not.toContain('without a code');
  });
});
