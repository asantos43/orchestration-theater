// SPDX-License-Identifier: MPL-2.0
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge } from '../components/ui.js';
import { useIndicationRegistry } from '../components/chat/chat-context.js';
import { BrowserBar, FoldCard, IndicationsCard, type IndicationRow } from './parts.js';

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
      {
        kind: 'button',
        key: 'browser.sample.signInGithub',
        selector: 'button[data-provider="github"]',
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

/** The element the mockup has already indicated, and the one its "indicate" mode lights first. */
const GOOGLE_SELECTOR = 'button[data-provider="google"]';

/** The sample's extension: paired, with two tabs of the scenario's group (the mockup's `MOCK`). */
const SAMPLE_EXTENSION_TABS = 2;

/** The card "Extensao do navegador" of the mockup: pair state, browser, version and the group. */
function SampleExtensionCard() {
  const { t } = useTranslation();
  const [paired, setPaired] = useState(true);
  return (
    <FoldCard
      title={t('browser.sample.ext.title')}
      aside={
        <Badge tone={paired ? 'ok' : 'warn'}>
          {paired ? t('browser.sample.ext.paired') : t('browser.sample.ext.stopped')}
        </Badge>
      }
    >
      <div className="kv">
        <span className="muted">{t('browser.sample.ext.browser')}</span>
        <span>{t('browser.sample.ext.browserValue')}</span>
      </div>
      <div className="kv">
        <span className="muted">{t('browser.sample.ext.extension')}</span>
        <span>{t('browser.sample.ext.version')}</span>
      </div>
      <div className="kv">
        <span className="muted">{t('browser.sample.ext.group')}</span>
        <span>
          {t('browser.sample.ext.groupValue', { count: paired ? SAMPLE_EXTENSION_TABS : 0 })}
        </span>
      </div>
      <div className="actions" style={{ marginTop: '12px' }}>
        {paired ? (
          <button
            className="btn danger sm"
            data-act="ext-stop"
            onClick={() => {
              setPaired(false);
            }}
          >
            {t('browser.sample.ext.stop')}
          </button>
        ) : (
          <button
            className="btn sm"
            data-act="ext-pair"
            onClick={() => {
              setPaired(true);
            }}
          >
            {t('browser.sample.ext.pair')}
          </button>
        )}
      </div>
      <p className="cmp" style={{ margin: '10px 0 0' }}>
        {paired ? t('browser.sample.ext.pairedNote') : t('browser.sample.ext.stoppedNote')}
      </p>
    </FoldCard>
  );
}

/**
 * The "Browser" tab in the `sample` data mode: the "2. Navegador" screen of the mockup, with its
 * example shop. The control switches in place; as in the mockup, a click on "sign in with Google"
 * while you hold the page goes to the second page. Nothing goes to a daemon.
 */
export function SampleBrowser() {
  const { t } = useTranslation();
  const [holder, setHolder] = useState<'agent' | 'producer'>('agent');
  // The pages visited (indexes of `SAMPLE_PAGES`) and where the person is among them.
  const [history, setHistory] = useState<readonly number[]>([0]);
  const [at, setAt] = useState(0);
  const shown = history[at] ?? 0;
  const registry = useIndicationRegistry();
  const [indicating, setIndicating] = useState(false);
  const [hover, setHover] = useState<string | undefined>(undefined);
  // As in the mockup, one element is already in the queue when the screen opens.
  const [rows, setRows] = useState<readonly IndicationRow[]>(() => [
    {
      key: 1,
      selector: GOOGLE_SELECTOR,
      text: t('browser.sample.signInGoogle'),
      where: 'localhost:3000/login',
      tag: 'button',
      comment: '',
      sent: false,
    },
  ]);
  const page = SAMPLE_PAGES[shown] ?? SAMPLE_PAGES[0];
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
          <button
            className="ib"
            data-act="br-back"
            title={t('browser.back')}
            disabled={at === 0}
            onClick={() => {
              setAt((now) => Math.max(0, now - 1));
            }}
          >
            {'\u2190'}
          </button>
          <button
            className="ib"
            data-act="br-fwd"
            title={t('browser.forward')}
            disabled={at >= history.length - 1}
            onClick={() => {
              setAt((now) => Math.min(history.length - 1, now + 1));
            }}
          >
            {'\u2192'}
          </button>
          <button
            className="ib"
            data-act="br-reload"
            title={t('browser.reload')}
            onClick={() => {
              setHover(undefined);
            }}
          >
            {'\u27f3'}
          </button>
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
                  const lit = hover ?? (shown === 0 ? GOOGLE_SELECTOR : undefined);
                  const hl = indicating && lit === selector ? ' hl' : '';
                  const pick = (): void => {
                    setRows((before) =>
                      before.some((row) => row.selector === selector)
                        ? before
                        : [
                            ...before,
                            {
                              key: Math.max(0, ...before.map((row) => row.key)) + 1,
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
                        else if (
                          google &&
                          holder === 'producer' &&
                          shown === 0 &&
                          at === history.length - 1
                        ) {
                          setHistory((before) => [...before.slice(0, at + 1), 1]);
                          setAt(at + 1);
                        }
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
      <SampleExtensionCard />
    </>
  );
}
