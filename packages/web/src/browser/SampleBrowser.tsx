// SPDX-License-Identifier: MPL-2.0
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge } from '../components/ui.js';
import { useIndicationRegistry } from '../components/chat/chat-context.js';
import { BrowserBar, IndicationsCard, type IndicationRow } from './parts.js';

interface SamplePage {
  readonly url: string;
  readonly titleKey: string;
  readonly blocks: readonly {
    readonly kind: 'p' | 'field' | 'button';
    readonly key: string;
    readonly primary?: boolean;
    /** The selector the sample "indicates" (the mockup's `data-sel`). */
    readonly selector?: string;
  }[];
}

/** The two pages of the mockup: the sign-in of an example shop, and the page it lands on. */
const SAMPLE_PAGES: readonly SamplePage[] = [
  {
    url: 'http://localhost:3000/login',
    titleKey: 'browser.sample.loginTitle',
    blocks: [
      { kind: 'p', key: 'browser.sample.loginText' },
      { kind: 'field', key: 'browser.sample.email', selector: 'input#email' },
      { kind: 'field', key: 'browser.sample.password', selector: 'input#senha' },
      {
        kind: 'button',
        key: 'browser.sample.signIn',
        primary: true,
        selector: 'button[type=submit]',
      },
      {
        kind: 'button',
        key: 'browser.sample.signInGoogle',
        selector: 'button[data-provider="google"]',
      },
    ],
  },
  {
    url: 'http://localhost:3000/auth/callback?provider=google',
    titleKey: 'browser.sample.doneTitle',
    blocks: [
      { kind: 'p', key: 'browser.sample.doneText' },
      { kind: 'button', key: 'browser.sample.toShop', primary: true, selector: 'a.btn-loja' },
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
  const registry = useIndicationRegistry();
  const [indicating, setIndicating] = useState(false);
  const [hover, setHover] = useState<string | undefined>(undefined);
  const [rows, setRows] = useState<readonly IndicationRow[]>([]);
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
        indicate={{
          on: indicating,
          disabled: false,
          onToggle: () => {
            setIndicating((on) => !on);
            setHover(undefined);
          },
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
        <div className={indicating ? 'br-view ind' : 'br-view'}>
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
                  const selector = block.selector ?? block.key;
                  const hl = indicating && hover === selector ? ' hl' : '';
                  const pick = (): void => {
                    setRows((before) =>
                      before.some((row) => row.selector === selector)
                        ? before
                        : [
                            ...before,
                            {
                              key: before.length + 1,
                              selector,
                              text,
                              where: page.url.replace(/^https?:\/\//, '').split('?')[0] ?? '',
                              tag: block.kind === 'field' ? 'input' : 'button',
                              comment: '',
                              sent: false,
                            },
                          ],
                    );
                    setIndicating(false);
                    setHover(undefined);
                  };
                  const common = {
                    'data-sel': selector,
                    onMouseEnter: () => {
                      if (indicating) setHover(selector);
                    },
                  };
                  if (block.kind === 'field') {
                    return (
                      <div
                        key={block.key}
                        className={`pg-fld${hl}`}
                        {...common}
                        onClick={indicating ? pick : undefined}
                      >
                        {text}
                      </div>
                    );
                  }
                  const google = block.key === 'browser.sample.signInGoogle';
                  return (
                    <div
                      key={block.key}
                      className={`${block.primary === true ? 'pg-btn pri' : 'pg-btn'}${hl}`}
                      {...common}
                      onClick={() => {
                        if (indicating) pick();
                        else if (google && holder === 'producer' && at === 0) setAt(1);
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
      <IndicationsCard
        rows={rows}
        onComment={(key, text) => {
          setRows((before) =>
            before.map((row) => (row.key === key ? { ...row, comment: text } : row)),
          );
        }}
        onSend={(key) => {
          const row = rows.find((candidate) => candidate.key === key);
          if (row === undefined || row.sent) return;
          registry.add({
            kind: 'web_element',
            label: row.selector,
            detail: row.where,
            tab: 'browser',
            content: `selector: ${row.selector}\ntext: ${row.text}${row.comment === '' ? '' : `\ncomment: ${row.comment}`}`,
          });
          setRows((before) =>
            before.map((candidate) =>
              candidate.key === key ? { ...candidate, sent: true } : candidate,
            ),
          );
        }}
        onRemove={(key) => {
          setRows((before) => before.filter((row) => row.key !== key));
        }}
      />
    </>
  );
}
