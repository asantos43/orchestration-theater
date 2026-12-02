// SPDX-License-Identifier: MPL-2.0
import {
  jumpSection,
  paletteBlocks,
  paletteItemsOf,
  paletteLines,
  translateUiText,
  type ThemeMode,
  type UiCommandRow,
  type UiHelpGroup,
  type UiPaletteBlock,
  type UiPaletteItem,
  type UiPaletteSection,
  type UiTranslate,
  fit,
  fitRight,
} from '@otheater/client';
import { Select, TextInput } from '@inkjs/ui';
import { Box, useInput } from 'ink';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useTheme } from './theme-context.js';
import { Text } from './themed-text.js';
import { MouseModalScope } from '../mouse/index.js';
import { ScrollList, type ListLine } from './scroll-list.js';
import { useUiTranslate } from './use-ui-translate.js';
import { Hints, type Hint } from './shortcut-bar.js';
import { TOKEN } from './theme.js';

/**
 * The three overlays: the palette (every command, filtered as the person types), the help (the
 * shortcuts by group, from the keymap that is really in force) and the picker of the tab to open.
 * They are drawn over the body of the screen; the selectors and the text field are the ones of
 * `@inkjs/ui`, and the key that closes them is the keymap's (`overlay.close`).
 */

export interface OverlayFrame {
  /** Columns and rows of the whole screen. */
  readonly columns: number;
  readonly rows: number;
}

/** The rectangle an overlay takes, centred, inside the screen. */
export function overlayRect(
  screen: OverlayFrame,
  wanted: { readonly width: number; readonly height: number },
): { x: number; y: number; width: number; height: number } {
  const width = Math.max(10, Math.min(wanted.width, screen.columns - 2));
  const height = Math.max(5, Math.min(wanted.height, screen.rows - 2));
  return {
    x: Math.max(0, Math.floor((screen.columns - width) / 2)),
    y: Math.max(1, Math.floor((screen.rows - height) / 2)),
    width,
    height,
  };
}

export function OverlayBox(props: {
  readonly screen: OverlayFrame;
  readonly width: number;
  readonly height: number;
  readonly title: string;
  readonly children: ReactNode;
}): ReactNode {
  const palette = useTheme();
  const rect = overlayRect(props.screen, props);
  return (
    <Box
      position="absolute"
      marginLeft={rect.x}
      marginTop={rect.y}
      width={rect.width}
      height={rect.height}
      borderStyle="round"
      borderColor={palette.resolve(TOKEN.borderActive)}
      backgroundColor={palette.resolve(TOKEN.overlay)}
      flexDirection="column"
      paddingX={1}
    >
      <Text bold color={TOKEN.accent} wrap="truncate">
        {props.title}
      </Text>
      <MouseModalScope>{props.children}</MouseModalScope>
    </Box>
  );
}

/** A function that always calls the latest `fn`, so a component of `@inkjs/ui` is not given a new callback each render. */
function useLatest<Args extends unknown[]>(fn: (...args: Args) => void): (...args: Args) => void {
  const ref = useRef(fn);
  useEffect(() => {
    ref.current = fn;
  });
  return useMemo(
    () =>
      (...args: Args): void => {
        ref.current(...args);
      },
    [],
  );
}

/** A key as the chip of a hint line writes it: `Esc` is `esc` (the mockup's), the others stay as they are. */
export function chipOf(key: string): string {
  return key === 'Esc' ? 'esc' : key;
}

export interface PaletteProps {
  readonly screen: OverlayFrame;
  readonly rows: readonly UiCommandRow[];
  /** What is alive and is not in the registry (the scenarios and the agents), already translated. */
  readonly extra?: readonly UiPaletteItem[] | undefined;
  /** `ui.paletteLayout`: by sections (default) or one flat list. */
  readonly layout?: 'sections' | 'flat' | undefined;
  /** The key that closes it (`Esc`), for the hint line. */
  readonly closeKey: string;
  readonly onRun: (id: string) => void;
}

/** One row of the list as drawn: the title of a section, an empty line between sections, or a command. */
export type PaletteRow =
  | { readonly kind: 'header'; readonly section: UiPaletteSection }
  | { readonly kind: 'gap' }
  | { readonly kind: 'item'; readonly item: UiPaletteItem };

/** The rows of the blocks (a section title before its lines, an empty line between sections). */
export function paletteRows(blocks: readonly UiPaletteBlock[]): PaletteRow[] {
  const rows: PaletteRow[] = [];
  for (const block of blocks) {
    if (block.section !== undefined) {
      if (rows.length > 0) rows.push({ kind: 'gap' });
      rows.push({ kind: 'header', section: block.section });
    }
    for (const item of block.items) rows.push({ kind: 'item', item });
  }
  return rows;
}

/**
 * The first row of the window of `height` rows that keeps the cursor in view, moving as little as
 * possible from `previous`; a cursor on the first line of a section brings its title along.
 */
export function paletteWindow(
  rows: readonly PaletteRow[],
  cursorRow: number,
  height: number,
  previous: number,
): number {
  let start = Math.max(0, Math.min(previous, Math.max(0, rows.length - height)));
  if (cursorRow < start) start = cursorRow;
  if (cursorRow >= start + height) start = cursorRow - height + 1;
  if (start === cursorRow && rows[cursorRow - 1]?.kind === 'header') start = cursorRow - 1;
  return Math.max(0, start);
}

export function PaletteOverlay(props: PaletteProps): ReactNode {
  const { t } = useTranslation();
  const ut = useUiTranslate();
  const layout = props.layout ?? 'sections';
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState<string | undefined>(undefined);
  const items = useMemo(
    () => [...paletteItemsOf(props.rows, ut), ...(props.extra ?? [])],
    [props.rows, props.extra, ut],
  );
  const blocks = useMemo(() => paletteBlocks(items, query, layout), [items, query, layout]);
  const lines = useMemo(() => paletteLines(blocks), [blocks]);
  const rows = useMemo(() => paletteRows(blocks), [blocks]);
  const found = lines.findIndex((line) => line.id === cursor);
  const index = found < 0 ? 0 : found;
  const current = lines[index];
  const visible = Math.max(3, Math.min(16, props.screen.rows - 10));
  const windowStart = useRef(0);
  const cursorRow = rows.findIndex((row) => row.kind === 'item' && row.item.id === current?.id);
  windowStart.current = paletteWindow(rows, Math.max(0, cursorRow), visible, windowStart.current);
  const shown = rows.slice(windowStart.current, windowStart.current + visible);
  const rect = overlayRect(props.screen, { width: 76, height: visible + 6 });
  const inner = rect.width - 4;
  const rightWidth = 8;
  const titleWidth = Math.max(4, inner - 2 - rightWidth - 1);

  useInput((_input, key) => {
    if (key.upArrow || key.downArrow) {
      if (lines.length === 0) return;
      const next = (index + (key.upArrow ? -1 : 1) + lines.length) % lines.length;
      setCursor(lines[next]?.id);
    } else if (key.tab && layout === 'sections') {
      setCursor(jumpSection(blocks, current?.id, key.shift ? -1 : 1));
    } else if (key.return && current !== undefined) {
      props.onRun(current.id);
    }
  });

  const hints: Hint[] = [
    { id: 'open', label: 'enter', text: t('layout.palette.hints.open') },
    ...(layout === 'sections'
      ? [{ id: 'section', label: 'tab', text: t('layout.palette.hints.section') }]
      : []),
    { id: 'move', label: '↑↓', text: t('layout.palette.hints.move') },
    { id: 'close', label: chipOf(props.closeKey), text: t('layout.palette.hints.close') },
  ];
  return (
    <OverlayBox
      screen={props.screen}
      width={76}
      height={visible + 6}
      title={t('layout.palette.title')}
    >
      <Box>
        <Text color={TOKEN.accent}>{'› '}</Text>
        <TextInput
          placeholder={t('layout.palette.placeholder')}
          onChange={(value) => {
            setQuery(value);
            setCursor(undefined);
          }}
        />
      </Box>
      <Box flexDirection="column" height={visible} marginTop={1}>
        {rows.length === 0 ? (
          <Text dimColor>{t('layout.palette.empty')}</Text>
        ) : (
          shown.map((row, at) => {
            if (row.kind === 'gap')
              return <Text key={`gap${String(windowStart.current + at)}`}> </Text>;
            if (row.kind === 'header')
              return (
                <Text key={`header-${row.section}`} dimColor wrap="truncate">
                  {`  ${t(`layout.palette.sections.${row.section}`)}`}
                </Text>
              );
            const on = row.item.id === current?.id;
            return (
              <Text key={row.item.id} selection={on} wrap="truncate">
                <Text {...(on ? { color: TOKEN.accent } : {})}>{on ? '▸ ' : '  '}</Text>
                {fit(row.item.title, titleWidth)}
                <Text {...(on ? { color: TOKEN.accent } : {})} dimColor={!on}>
                  {` ${fitRight(row.item.right, rightWidth)}`}
                </Text>
              </Text>
            );
          })
        )}
      </Box>
      <Hints width={inner} hints={hints} bare />
    </OverlayBox>
  );
}

export interface HelpProps {
  readonly screen: OverlayFrame;
  readonly groups: readonly UiHelpGroup[];
  readonly offset: number;
  readonly onOffset: (offset: number) => void;
  readonly hint: string;
}

/** The lines of the help: a header per group, then one line per command with its keys. */
export function helpLines(
  groups: readonly UiHelpGroup[],
  t: UiTranslate,
  width: number,
): ListLine[] {
  const lines: ListLine[] = [];
  const keysWidth = Math.min(28, Math.floor(width / 2));
  for (const group of groups) {
    if (lines.length > 0) lines.push({ text: '' });
    lines.push({ text: t(group.textKey), bold: true, color: TOKEN.accent });
    for (const row of group.rows) {
      const keys = row.labels.length === 0 ? t('layout.help.paletteOnly') : row.labels.join(' / ');
      lines.push({
        text: `  ${fit(keys, keysWidth)} ${translateUiText(t, row.text)}`,
        dim: row.labels.length === 0,
      });
    }
  }
  return lines;
}

export function HelpOverlay(props: HelpProps): ReactNode {
  const { t } = useTranslation();
  const ut = useUiTranslate();
  const height = Math.max(8, props.screen.rows - 6);
  const width = Math.min(84, props.screen.columns - 4);
  const rect = overlayRect(props.screen, { width, height });
  const inner = rect.width - 4;
  const body = rect.height - 4;
  const all = useMemo(() => helpLines(props.groups, ut, inner), [props.groups, ut, inner]);
  const lines = useMemo(
    () =>
      (index: number): readonly ListLine[] => {
        const line = all[index];
        return line === undefined ? [{ text: '' }] : [line];
      },
    [all],
  );
  return (
    <OverlayBox screen={props.screen} width={width} height={height} title={t('layout.help.title')}>
      <ScrollList
        count={all.length}
        width={inner}
        height={body}
        offset={props.offset}
        anchor="top"
        lines={lines}
        onOffset={props.onOffset}
      />
      <Text dimColor wrap="truncate">
        {props.hint}
      </Text>
    </OverlayBox>
  );
}

export interface TabPickerProps {
  readonly screen: OverlayFrame;
  /** The tabs that can be opened: id and name. */
  readonly choices: readonly { readonly id: string; readonly label: string }[];
  readonly hint: string;
  readonly onPick: (id: string) => void;
}

export function TabPickerOverlay(props: TabPickerProps): ReactNode {
  const { t } = useTranslation();
  const options = useMemo(
    () => props.choices.map((choice) => ({ label: choice.label, value: choice.id })),
    [props.choices],
  );
  const visible = Math.max(1, Math.min(options.length, 10));
  const pick = useLatest(props.onPick);
  return (
    <OverlayBox
      screen={props.screen}
      width={44}
      height={Math.max(visible, 1) + 4}
      title={t('layout.picker.title')}
    >
      {options.length === 0 ? (
        <Text dimColor>{t('layout.picker.allOpen')}</Text>
      ) : (
        <Select options={options} visibleOptionCount={visible} onChange={pick} />
      )}
      <Text dimColor wrap="truncate">
        {props.hint}
      </Text>
    </OverlayBox>
  );
}

export interface ThemeOverlayProps {
  readonly screen: OverlayFrame;
  /** The modes of `ui.theme`, in the order of the list. */
  readonly modes: readonly ThemeMode[];
  /** The theme in force: the cursor starts on it. */
  readonly current: ThemeMode;
  /** `ui.themePreview`: the row under the cursor is shown on the screen at once. */
  readonly preview: boolean;
  /** Shows a theme as a preview; `undefined` goes back to the one in force. Also called when the overlay goes away. */
  readonly onPreview: (mode: ThemeMode | undefined) => void;
  /** Enter: this theme is the one in force. */
  readonly onPick: (mode: ThemeMode) => void;
  /** The key that closes it (`Esc`), for the hint line. */
  readonly closeKey: string;
}

/**
 * The theme picker (N403, `drawTema` of the mockup): the four modes of `ui.theme` as a radio list.
 * With `ui.themePreview: live` the row under the cursor is on the screen at once (the overlay
 * itself is drawn with it), Enter keeps it and Esc, which only closes the overlay, takes the screen
 * back to the theme in force: the preview ends when the overlay goes away.
 */
export function ThemeOverlay(props: ThemeOverlayProps): ReactNode {
  const { t } = useTranslation();
  const start = Math.max(0, props.modes.indexOf(props.current));
  const [index, setIndex] = useState(start);
  const mode = props.modes[index];
  const previewIt = useLatest(props.onPreview);
  useEffect(() => {
    if (props.preview && mode !== undefined) previewIt(mode);
  }, [mode, props.preview, previewIt]);
  useEffect(
    () => () => {
      previewIt(undefined);
    },
    [previewIt],
  );
  useInput((_input, key) => {
    if (key.upArrow || key.downArrow) {
      const count = props.modes.length;
      if (count > 0) setIndex((now) => (now + (key.upArrow ? -1 : 1) + count) % count);
    } else if (key.return && mode !== undefined) {
      props.onPick(mode);
    }
  });
  const width = Math.min(90, props.screen.columns - 4);
  const inner = width - 4;
  const hints: Hint[] = [
    { id: 'move', label: '↑↓', text: t('layout.theme.footer.move') },
    { id: 'pick', label: 'enter', text: t('layout.theme.footer.pick') },
    { id: 'back', label: chipOf(props.closeKey), text: t('layout.theme.footer.back') },
  ];
  return (
    <OverlayBox screen={props.screen} width={width} height={14} title={t('layout.theme.title')}>
      <Text dimColor wrap="truncate">
        {t('layout.theme.config', { mode: props.current, modes: props.modes.join(' | ') })}
      </Text>
      <Box flexDirection="column" marginTop={1}>
        {props.modes.map((candidate, at) => {
          const on = at === index;
          return (
            <Text key={candidate} wrap="truncate">
              <Text {...(on ? { color: TOKEN.accent } : {})} dimColor={!on}>
                {on ? '(●) ' : '( ) '}
              </Text>
              <Text bold={on}>{fit(t(`layout.theme.option.${candidate}.name`), 12)}</Text>
              <Text dimColor>{t(`layout.theme.option.${candidate}.detail`)}</Text>
            </Text>
          );
        })}
      </Box>
      <Box marginTop={1}>
        <Text dimColor wrap="truncate">
          {t(props.preview ? 'layout.theme.live' : 'layout.theme.liveOff')}
        </Text>
      </Box>
      <Text dimColor wrap="truncate">
        {t('layout.theme.border')}
      </Text>
      <Box flexGrow={1} />
      <Hints width={inner} hints={hints} bare />
    </OverlayBox>
  );
}
