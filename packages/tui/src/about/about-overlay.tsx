// SPDX-License-Identifier: MPL-2.0
import type { UiAboutSettings } from '@otheater/client';
import { Box, useInput } from 'ink';
import { useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { OverlayBox, overlayRect, type OverlayFrame } from '../layout/overlays.js';
import { TOKEN } from '../layout/theme.js';
import { Text } from '../layout/themed-text.js';
import {
  openCommand,
  openUrl,
  runOpenCommand,
  type OpenOutcome,
  type OpenPorts,
} from '../open-url.js';
import { ArtView } from './art-view.js';
import { compactArt, wideArt, type ArtLine } from './art.js';
import { resolveAboutPaint, type ColorEnvironment } from './color.js';
import { CREDITS, SHORT_CREDITS, aboutInfo } from './info.js';
import { aboutLayout } from './layout.js';

/**
 * The window "Sobre o OTheater" (N404): the curtain, then the version and build, the licence, the
 * credits and the links. Keys: `r` and `d` open the repository and the docs, `c` toggles the full
 * credits, and the key of `overlay.close` (Esc) closes it, which the shell takes care of.
 */

export interface AboutOverlayProps {
  readonly screen: OverlayFrame;
  readonly about: Pick<UiAboutSettings, 'art' | 'color'>;
  /** The version the daemon says it is; `undefined` while it is not known. */
  readonly daemonVersion: string | undefined;
  /** Where the daemon listens (`127.0.0.1:7420`). */
  readonly address: string;
  /** The key that closes the window, as the person reads it (`Esc`). */
  readonly closeKey: string;
  /** The key of the palette, as the person reads it, for the line "opens by". */
  readonly paletteKey: string;
  /** What the opening of a link uses; the system's by default. For tests. */
  readonly open?: Partial<OpenPorts> | undefined;
  /** What `ui.about.color: auto` reads; this process's by default. For tests. */
  readonly colorEnvironment?: ColorEnvironment | undefined;
}

/** The keys of the window (the footer shows them and `useInput` listens for them). */
const KEY_REPO = 'r';
const KEY_DOCS = 'd';
const KEY_CREDITS = 'c';
/** The part of the docs address that goes on its own row in the compact window. */
const DOCS_PATH = '/tree/main/docs';

const PAD = (text: string, width: number): string => text.padEnd(width).slice(0, width);

/** One row of the body: a dim label and a value. */
function Pair(props: {
  readonly label: string;
  readonly width: number;
  readonly value: string;
  readonly color?: string | undefined;
}): ReactNode {
  return (
    <Box>
      <Text dimColor>{PAD(props.label, props.width)}</Text>
      <Text {...(props.color === undefined ? {} : { color: props.color })} wrap="truncate">
        {props.value}
      </Text>
    </Box>
  );
}

export function AboutOverlay(props: AboutOverlayProps): ReactNode {
  const { t } = useTranslation();
  const info = useMemo(aboutInfo, []);
  const layout = aboutLayout(props.about.art, props.screen);
  const paint = resolveAboutPaint(
    props.about.color,
    props.colorEnvironment ?? { env: process.env },
  );
  const [credits, setCredits] = useState(false);
  const [note, setNote] = useState<{ text: string; warn: boolean } | undefined>(undefined);
  const grid = useMemo(() => {
    const lines: ArtLine[] =
      layout.art === 'wide'
        ? [
            { text: t('about.name'), k: 'bold' },
            { text: t('about.tagline'), k: 'dim' },
          ]
        : [{ text: t('about.name'), k: 'bold' }];
    return layout.art === 'wide' ? wideArt(lines) : compactArt(lines);
  }, [layout.art, t]);

  const platform = process.platform;
  const ports: OpenPorts = {
    run: runOpenCommand,
    environment: { platform, env: process.env },
    ...props.open,
  };
  const opener = openCommand('https://example.invalid', ports.environment.platform).command;
  const say = (outcome: OpenOutcome): void => {
    setNote(
      outcome.ok
        ? { text: t('about.open.ok', { command: outcome.command }), warn: false }
        : {
            text: t(`about.open.failed.${outcome.reason}`, { command: outcome.command ?? '' }),
            warn: true,
          },
    );
  };
  useInput((input) => {
    if (input === KEY_REPO) void openUrl(info.repoUrl, ports).then(say);
    else if (input === KEY_DOCS) void openUrl(info.docsUrl, ports).then(say);
    else if (input === KEY_CREDITS) setCredits((now) => !now);
  });

  // The window less its border (2), title (1), and the lines of the openings and of the keys (4).
  const bodyHeight = Math.max(1, overlayRect(props.screen, layout).height - 7);
  const label = layout.longBody ? 14 : 11;
  const wide = layout.longBody;
  const unknown = '—';
  return (
    <OverlayBox
      screen={props.screen}
      width={layout.width}
      height={layout.height}
      title={t('about.title')}
    >
      <Box flexDirection="column" height={bodyHeight} overflow="hidden">
        {layout.art !== 'none' && (
          <Box flexDirection="column" marginTop={1} marginBottom={1}>
            <ArtView grid={grid} paint={paint} />
          </Box>
        )}
        {layout.art === 'none' && <Box height={1} />}
        <Box flexDirection="column" marginLeft={2} width={layout.bodyWidth}>
          {credits ? (
            <>
              <Text color={TOKEN.accent}>{t('about.creditsTitle')}</Text>
              {CREDITS.map((credit) => (
                <Pair
                  key={credit.name}
                  label={credit.name}
                  width={Math.min(24, label + 8)}
                  value={`${credit.version} · ${credit.license}`}
                />
              ))}
              <Box marginTop={1}>
                <Text dimColor wrap="truncate">
                  {t('about.creditsNote')}
                </Text>
              </Box>
            </>
          ) : (
            <>
              <Text color={TOKEN.accent}>{t('about.section.build')}</Text>
              <Pair label="OTheater" width={label} value={info.version} />
              <Pair label={t('about.label.commit')} width={label} value={info.commit ?? unknown} />
              <Pair label={t('about.label.build')} width={label} value={info.build ?? unknown} />
              <Box>
                <Text dimColor>{PAD(t('about.label.daemon'), label)}</Text>
                <Text wrap="truncate">{`${props.daemonVersion ?? unknown} · ${props.address} `}</Text>
                <Text color={TOKEN.ok}>{`● ${t('about.connected')}`}</Text>
              </Box>
              <Box height={1} />
              <Text color={TOKEN.accent}>{t('about.section.license')}</Text>
              <Pair
                label={t('about.label.project')}
                width={label}
                value={t('about.licenseLine', { license: info.license })}
              />
              <Box height={1} />
              <Text color={TOKEN.accent}>{t('about.section.credits')}</Text>
              <Text wrap="truncate">
                {CREDITS.slice(0, SHORT_CREDITS)
                  .map((credit) => (wide ? `${credit.name} ${credit.version}` : credit.name))
                  .join(' · ')}
              </Text>
              <Text dimColor wrap="truncate">
                {t('about.creditsMore')}
              </Text>
              <Box height={1} />
              <Text color={TOKEN.accent}>{t('about.section.links', { command: opener })}</Text>
              {wide ? (
                <>
                  <Pair
                    label={t('about.label.repo')}
                    width={label}
                    value={info.repoUrl}
                    color={TOKEN.sys}
                  />
                  <Pair
                    label={t('about.label.docs')}
                    width={label}
                    value={info.docsUrl}
                    color={TOKEN.sys}
                  />
                </>
              ) : (
                <>
                  <Text dimColor>{t('about.label.repo')}</Text>
                  <Text color={TOKEN.sys} wrap="truncate">
                    {info.repoUrl.replace('https://', '')}
                  </Text>
                  <Text dimColor>{t('about.label.docs')}</Text>
                  <Text color={TOKEN.sys} wrap="truncate">
                    {info.docsUrl.replace('https://', '').replace(DOCS_PATH, '')}
                  </Text>
                  <Text color={TOKEN.sys}>{DOCS_PATH}</Text>
                </>
              )}
            </>
          )}
        </Box>
      </Box>
      <Box marginLeft={2} marginTop={1}>
        {note === undefined ? (
          <Text dimColor wrap="truncate">
            {t(wide ? 'about.opens' : 'about.opensShort', { key: props.paletteKey })}
          </Text>
        ) : (
          <Text color={note.warn ? TOKEN.warn : TOKEN.ok} wrap="truncate">
            {note.text}
          </Text>
        )}
      </Box>
      <Box marginTop={1}>
        <Text wrap="truncate">
          <Text color={TOKEN.key}>{props.closeKey}</Text>
          <Text dimColor>{` ${t('about.foot.close')} `}</Text>
          <Text color={TOKEN.key}>{KEY_REPO}</Text>
          <Text dimColor>{` ${t(wide ? 'about.foot.repo' : 'about.foot.repoShort')} `}</Text>
          <Text color={TOKEN.key}>{KEY_DOCS}</Text>
          <Text dimColor>{` ${t(wide ? 'about.foot.docs' : 'about.foot.docsShort')} `}</Text>
          <Text color={TOKEN.key}>{KEY_CREDITS}</Text>
          <Text dimColor>
            {` ${t(credits ? 'about.foot.back' : wide ? 'about.foot.credits' : 'about.foot.creditsShort')}`}
          </Text>
        </Text>
      </Box>
    </OverlayBox>
  );
}
