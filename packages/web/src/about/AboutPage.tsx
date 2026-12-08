// SPDX-License-Identifier: MPL-2.0
import { useCallback, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { readSurface } from '../surface.js';
import { aboutInfo } from './about-info.js';
import { readAboutBridge, type DesktopAboutBridge } from './desktop-bridge.js';
import { AboutScreen } from './AboutScreen.js';
import { AboutStage } from './AboutStage.js';
import { useCurtainPhase } from './use-curtain.js';

/*
 * The pages of the route `#/about` (Phase 13, P12): the screen alone, which the small window of
 * the app loads, and the splash of the first opening (`#/about/splash`). In a browser tab, with no
 * bridge of the app, "close" goes back to the app (`#/`), which the page reloads into.
 */

/** Asks the app to close the window, or goes back to the app when there is no app around. */
function closeWith(bridge: DesktopAboutBridge | undefined): void {
  if (bridge !== undefined) {
    try {
      bridge.close();
    } catch (error) {
      console.warn('about bridge failed', error);
    }
    return;
  }
  window.location.hash = '#/';
}

/** The About screen alone in a page (the window of the app, or a tab). */
export function AboutPage() {
  const bridge = useMemo(() => readAboutBridge(), []);
  const surface = bridge === undefined ? readSurface(window.location.search) : 'desktop';
  const close = useCallback(() => {
    closeWith(bridge);
  }, [bridge]);
  return (
    <div className="sob-page">
      <AboutScreen layout="page" surface={surface} onClose={close} />
    </div>
  );
}

/**
 * The splash of the first opening: the same curtain, alone, over the window that is still loading
 * the web. It closes with Esc or a click; the app also closes it when the main window finishes
 * loading [proposta]. It has no session (the page is not the main window's), so the daemon reads
 * as still connecting, with no version [N].
 */
export function AboutSplash() {
  const { t } = useTranslation();
  const bridge = useMemo(() => readAboutBridge(), []);
  const info = useMemo(aboutInfo, []);
  // No session: the mode of the key cannot be read, so the default (`auto`) applies.
  const phase = useCurtainPhase('auto');
  const close = useCallback(() => {
    closeWith(bridge);
  }, [bridge]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      close();
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
    };
  }, [close]);

  const classes = ['sob', 'sob-win', 'splash', 'page'];
  if (phase === 'play') classes.push('play');
  return (
    <div className="sob-page splash">
      <div
        className={classes.join(' ')}
        role="dialog"
        aria-label={t('about.splash.label')}
        onClick={close}
      >
        <AboutStage />
        <div className="sob-spl">
          <b>{t('about.splash.product', { version: info.version })}</b>
          {t('about.splash.daemon')}
        </div>
        <div className="sob-prog">
          <i />
        </div>
        <div className="sob-hl">{t('about.splash.hint')}</div>
      </div>
    </div>
  );
}
