// SPDX-License-Identifier: MPL-2.0
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge, type BadgeTone } from '../components/ui.js';
import type { WebSurface } from '../surface.js';
import { aboutInfo, creditsFor, shortCredits } from './about-info.js';
import { AboutStage } from './AboutStage.js';
import { useCurtainPhase } from './use-curtain.js';
import { useDaemonInfo, type DaemonLink } from './use-daemon-info.js';

/*
 * The screen "Sobre o OTheater" (Phase 13, P12), one for the web and for the app: the stage curtain,
 * then the version and the build, the daemon, the licence, the credits and the links. [proposta]
 * It opens as an overlay inside the web app (`layout: overlay`: the palette and the link in the
 * footer of the Help), and alone in the small window of the app (`layout: page`, the route
 * `#/about`). Esc closes it, or goes back from the list of credits to the screen.
 */

/** The label of the key that closes the screen (the same in every language). */
const KEY_ESC = 'Esc';

export interface AboutScreenProps {
  readonly layout: 'overlay' | 'page';
  /** `desktop` in the window of the app: the credits then include the shell. */
  readonly surface: WebSurface;
  readonly onClose: () => void;
}

const LINK_TONE: Readonly<Record<DaemonLink, BadgeTone>> = {
  connected: 'ok',
  connecting: 'warn',
  offline: 'err',
};

/** `<a>` that opens outside the page (the app sends it to the system browser). */
function External(props: {
  readonly href: string;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  return (
    <a className={props.className} href={props.href} target="_blank" rel="noopener noreferrer">
      {props.children}
    </a>
  );
}

export function AboutScreen(props: AboutScreenProps) {
  const { t } = useTranslation();
  const { layout, surface, onClose } = props;
  const info = useMemo(aboutInfo, []);
  const daemon = useDaemonInfo();
  const phase = useCurtainPhase();
  const [credits, setCredits] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const unknown = t('about.unknown');

  // Esc goes back from the credits, then closes. It runs first (capture) so that no key of the app
  // answers behind the screen.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      if (credits) setCredits(false);
      else onClose();
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
    };
  }, [credits, onClose]);

  // The focus goes to the screen while it is open and comes back to where it was.
  useEffect(() => {
    const before = document.activeElement;
    root.current?.focus();
    return () => {
      if (before instanceof HTMLElement) before.focus();
    };
  }, []);

  const classes = ['sob', 'sob-win', layout];
  if (phase === 'play') classes.push('play');
  if (phase === 'wait') classes.push('wait');

  const daemonText =
    daemon.link === 'offline' ? unknown : `${daemon.version ?? unknown} · ${daemon.address}`;
  const rows = creditsFor(surface);

  return (
    <div
      ref={root}
      className={classes.join(' ')}
      role="dialog"
      aria-modal="true"
      aria-label={t('about.title')}
      tabIndex={-1}
    >
      <button
        type="button"
        className="sob-x"
        aria-label={t('about.closeLabel')}
        title={t('about.closeTitle')}
        onClick={onClose}
      >
        ×
      </button>
      <div className="sob-scroll">
        <div hidden={credits}>
          <AboutStage />
          <div className="sob-more">
            <div className="sob-sec">
              <h3>{t('about.section.build')}</h3>
              <div className="sob-kv">
                <span>{t('brand.name')}</span>
                <span>
                  {info.version} <span className="faint">· {t(`about.surface.${surface}`)}</span>
                </span>
                <span>{t('about.label.commit')}</span>
                <span>{info.commit ?? unknown}</span>
                <span>{t('about.label.build')}</span>
                <span>{info.build ?? unknown}</span>
                <span>{t('about.label.daemon')}</span>
                <span data-testid="about-daemon">
                  {daemonText}{' '}
                  <Badge tone={LINK_TONE[daemon.link]}>{t(`about.daemon.${daemon.link}`)}</Badge>
                </span>
              </div>
              {daemon.link === 'offline' && (
                <p className="sob-hint">
                  {t('about.daemon.hintOffline', { address: daemon.address })}
                </p>
              )}
              {daemon.link === 'connecting' && (
                <p className="sob-hint">
                  {daemon.daemonState === undefined
                    ? t('about.daemon.hintConnecting')
                    : t('about.daemon.hintState', {
                        state: t(`about.daemon.state.${daemon.daemonState}`),
                      })}
                </p>
              )}
            </div>
            <div className="sob-sec">
              <h3>{t('about.section.license')}</h3>
              <div className="sob-kv">
                <span>{t('about.label.project')}</span>
                <span>{t('about.licenseLine', { license: info.license })}</span>
              </div>
            </div>
            <div className="sob-sec">
              <h3>{t('about.section.credits')}</h3>
              <div className="sob-cr">
                {shortCredits(surface).map((credit) => (
                  <span key={credit.pkg}>{`${credit.short ?? credit.pkg} ${credit.version}`}</span>
                ))}
              </div>
              <p className="sob-hint">
                <button
                  type="button"
                  className="btn ghost sm"
                  style={{ paddingLeft: 0 }}
                  onClick={() => {
                    setCredits(true);
                  }}
                >
                  {t('about.creditsAll')}
                </button>
                <span className="faint"> · </span>
                <External href={info.noticesUrl} className="sob-lnk">
                  {t('about.noticesLink')}
                </External>
              </p>
            </div>
            <div className="sob-sec sob-ln">
              <h3>{t('about.section.links')}</h3>
              <div className="sob-kv">
                <span>{t('about.label.repo')}</span>
                <span>
                  <External href={info.repoUrl}>{info.repoUrl}</External>
                </span>
                <span>{t('about.label.docs')}</span>
                <span>
                  <External href={info.docsUrl}>{info.docsUrl}</External>
                </span>
              </div>
            </div>
            <p className="sob-opens">{t(`about.opens.${surface}`)}</p>
          </div>
        </div>
        {credits && (
          <div className="sob-more" style={{ paddingTop: 16 }}>
            <div className="sob-sec">
              <h3>{t('about.creditsTitle')}</h3>
              <p className="sob-hint" style={{ marginTop: 0, marginBottom: 8 }}>
                {t('about.creditsNote')} {surface === 'desktop' && t('about.creditsNoteShell')}{' '}
                {t('about.creditsNoteIndirect')}{' '}
                <External href={info.noticesUrl} className="sob-lnk">
                  THIRD_PARTY_NOTICES
                </External>
              </p>
              <table className="sob-tbl">
                <thead>
                  <tr>
                    <th>{t('about.table.package')}</th>
                    <th>{t('about.table.version')}</th>
                    <th>{t('about.table.license')}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((credit) => (
                    <tr key={credit.pkg}>
                      <td className="mono" style={{ fontSize: 12 }}>
                        {credit.pkg}
                      </td>
                      <td>{credit.version}</td>
                      <td>{credit.license}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
      <div className="sob-foot">
        {credits ? (
          <button
            type="button"
            className="btn sm"
            onClick={() => {
              setCredits(false);
            }}
          >
            {t('about.foot.back')} <span className="kbd">{KEY_ESC}</span>
          </button>
        ) : (
          <>
            <External href={info.repoUrl} className="btn sm">
              {t('about.foot.repo')}
            </External>
            <External href={info.docsUrl} className="btn sm">
              {t('about.foot.docs')}
            </External>
            <button
              type="button"
              className="btn sm"
              onClick={() => {
                setCredits(true);
              }}
            >
              {t('about.foot.credits')}
            </button>
          </>
        )}
        <span className="sp" />
        <button type="button" className="btn pri sm" onClick={onClose}>
          {t('about.foot.close')} <span className="kbd">{KEY_ESC}</span>
        </button>
      </div>
    </div>
  );
}
