// SPDX-License-Identifier: MPL-2.0
import type { UiAboutSettings } from '@otheater/client';
import { Box, useInput } from 'ink';
import { useEffect, useEffectEvent, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { TOKEN } from '../layout/theme.js';
import { Text } from '../layout/themed-text.js';
import { ArtView } from './art-view.js';
import { COMPACT_ART, WIDE_ART, compactArt, wideArt, type ArtLine } from './art.js';
import { resolveAboutPaint, type ColorEnvironment } from './color.js';
import { tuiVersion } from './info.js';

/**
 * The splash of the start (N404): the wide curtain in the middle of the screen, the version, the
 * state of the daemon and a bar that runs out, "some em N s · qualquer tecla continua". It takes the
 * whole screen and is not an overlay: it is shown instead of the screen while the daemon connects.
 */

export type SplashDaemon =
  | { readonly kind: 'connecting' }
  | { readonly kind: 'online'; readonly version: string }
  | { readonly kind: 'offline' };

export interface SplashProps {
  readonly columns: number;
  readonly rows: number;
  readonly about: Pick<UiAboutSettings, 'art' | 'color' | 'splashSeconds'>;
  readonly daemon: SplashDaemon;
  /** Called once, when the time is up or a key is pressed. */
  readonly onDone: () => void;
  /** What `ui.about.color: auto` reads; this process's by default. For tests. */
  readonly colorEnvironment?: ColorEnvironment | undefined;
}

/** The width of the bar of the time, as in the mockup. */
export const SPLASH_BAR = 30;
/** The rows the splash needs under the art: the line of the versions, a blank, the bar and the hint. */
const UNDER_ART = 1 + 2 + 1 + 1;
/** The rows of the text under the art: the versions, the blank, the bar and the hint. */
const TEXT_ROWS = 4;
const TICK_MS = 250;

/** Which art the splash draws: it takes the whole screen, so `auto` only needs the 80 columns. */
export function splashArt(
  mode: UiAboutSettings['art'],
  screen: { readonly columns: number; readonly rows: number },
): 'wide' | 'compact' | 'none' {
  const wanted =
    mode === 'full'
      ? 'wide'
      : mode === 'compact'
        ? 'compact'
        : screen.columns >= WIDE_ART.width
          ? 'wide'
          : 'compact';
  const height = wanted === 'wide' ? WIDE_ART.height : COMPACT_ART.height;
  return height + UNDER_ART <= screen.rows ? wanted : 'none';
}

/** The bar of the time: `filled` of `width` cells full. */
export function splashBar(filled: number, width: number): string {
  const full = Math.max(0, Math.min(width, Math.round(filled)));
  return '█'.repeat(full) + '░'.repeat(width - full);
}

export function Splash(props: SplashProps): ReactNode {
  const { t } = useTranslation();
  const total = props.about.splashSeconds * 1000;
  const [elapsed, setElapsed] = useState(0);
  const art = splashArt(props.about.art, props);
  const paint = resolveAboutPaint(
    props.about.color,
    props.colorEnvironment ?? { env: process.env },
  );
  const grid = useMemo(() => {
    const lines: ArtLine[] =
      art === 'wide'
        ? [
            { text: t('about.name'), k: 'bold' },
            { text: t('about.tagline'), k: 'dim' },
          ]
        : [{ text: t('about.name'), k: 'bold' }];
    return art === 'wide' ? wideArt(lines) : compactArt(lines);
  }, [art, t]);

  const done = elapsed >= total;
  const finish = useEffectEvent((): void => {
    props.onDone();
  });
  useEffect(() => {
    if (done) {
      finish();
      return undefined;
    }
    const timer = setTimeout(() => {
      setElapsed((now) => now + TICK_MS);
    }, TICK_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [elapsed, done]);
  useInput(() => {
    props.onDone();
  });

  const left = Math.max(1, Math.ceil((total - elapsed) / 1000));
  const state =
    props.daemon.kind === 'online'
      ? { text: t('about.connected'), color: TOKEN.ok }
      : props.daemon.kind === 'connecting'
        ? { text: t('about.connecting'), color: TOKEN.warn }
        : { text: t('about.offline'), color: TOKEN.error };
  const daemonVersion = props.daemon.kind === 'online' ? ` ${props.daemon.version}` : '';
  // The block is centered by hand: with `justifyContent="center"` an odd number of free rows is a
  // half row for Yoga, and Ink rounds two neighbours onto the same row (the bar lost to the hint).
  const artRows = art === 'none' ? 0 : grid.length + 1;
  const top = Math.max(0, Math.floor((props.rows - artRows - TEXT_ROWS) / 2));
  return (
    <Box
      flexDirection="column"
      width={props.columns}
      height={props.rows}
      alignItems="center"
      paddingTop={top}
    >
      {art !== 'none' && <ArtView grid={grid} paint={paint} />}
      <Box marginTop={art === 'none' ? 0 : 1}>
        <Text>{t('about.splash.product', { version: tuiVersion() })}</Text>
        <Text dimColor>{t('about.splash.daemon', { version: daemonVersion })}</Text>
        <Text color={state.color}>{`● ${state.text}`}</Text>
      </Box>
      <Box marginTop={1}>
        <Text color={TOKEN.accent}>{splashBar((elapsed / total) * SPLASH_BAR, SPLASH_BAR)}</Text>
      </Box>
      <Text dimColor>{t('about.splash.hint', { seconds: left })}</Text>
    </Box>
  );
}
