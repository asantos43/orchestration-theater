// SPDX-License-Identifier: MPL-2.0
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge } from '../components/ui.js';
import { BrowserBar } from './parts.js';

interface SamplePage {
  readonly url: string;
  readonly titleKey: string;
  readonly blocks: readonly {
    readonly kind: 'p' | 'field' | 'button';
    readonly key: string;
    readonly primary?: boolean;
  }[];
}

/** The two pages of the mockup: the sign-in of an example shop, and the page it lands on. */
const SAMPLE_PAGES: readonly SamplePage[] = [
  {
    url: 'http://localhost:3000/login',
    titleKey: 'browser.sample.loginTitle',
    blocks: [
      { kind: 'p', key: 'browser.sample.loginText' },
      { kind: 'field', key: 'browser.sample.email' },
      { kind: 'field', key: 'browser.sample.password' },
      { kind: 'button', key: 'browser.sample.signIn', primary: true },
      { kind: 'button', key: 'browser.sample.signInGoogle' },
    ],
  },
  {
    url: 'http://localhost:3000/auth/callback?provider=google',
    titleKey: 'browser.sample.doneTitle',
    blocks: [
      { kind: 'p', key: 'browser.sample.doneText' },
      { kind: 'button', key: 'browser.sample.toShop', primary: true },
    ],
  },
];

/**
 * The "Browser" tab in the `sample` data mode: the "2. Navegador" screen of the mockup, with its
 * example shop. The control switches in place; as in the mockup, a click on "sign in with Google"
 * while you hold the page goes to the second page. Nothing goes to a daemon.
 */
export function SampleBrowser() {
  const { t } = useTranslation();
  const [holder, setHolder] = useState<'agent' | 'producer'>('agent');
  const [at, setAt] = useState(0);
  const page = SAMPLE_PAGES[at] ?? SAMPLE_PAGES[0];
  if (page === undefined) return null;
  return (
    <>
      <BrowserBar
        holder={holder}
        canTake={holder === 'agent'}
        canGive={holder === 'producer'}
        view={false}
        onTake={() => {
          setHolder('producer');
        }}
        onRelease={() => {
          setHolder('agent');
        }}
      />
      <div className="br">
        <div className="br-bar">
          <input
            className="in br-url"
            readOnly
            aria-label={t('browser.address')}
            value={page.url}
          />
        </div>
        <div className="br-view">
          <div className="pg">
            <div className="pg-nav">
              <b>{t('browser.sample.shop')}</b>
              <span>{t('browser.sample.products')}</span>
              <span>{t('browser.sample.cart')}</span>
              <span>{t('browser.sample.help')}</span>
            </div>
            <div className="pg-body">
              <div className="pg-card">
                <h5>{t(page.titleKey)}</h5>
                {page.blocks.map((block) => {
                  const text = t(block.key);
                  if (block.kind === 'p') return <p key={block.key}>{text}</p>;
                  if (block.kind === 'field') {
                    return (
                      <div key={block.key} className="pg-fld">
                        {text}
                      </div>
                    );
                  }
                  const google = block.key === 'browser.sample.signInGoogle';
                  return (
                    <div
                      key={block.key}
                      className={block.primary === true ? 'pg-btn pri' : 'pg-btn'}
                      onClick={() => {
                        if (google && holder === 'producer' && at === 0) setAt(1);
                      }}
                    >
                      {text}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
          <span className="br-cap">
            <Badge tone="run">
              {holder === 'agent'
                ? t('browser.live', { width: 1280, height: 720 })
                : t('browser.youControl')}
            </Badge>
          </span>
        </div>
      </div>
    </>
  );
}
