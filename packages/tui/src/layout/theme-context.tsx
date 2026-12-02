// SPDX-License-Identifier: MPL-2.0
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import type { FocusBorderMode, ThemeMode } from '@otheater/client';
import { paletteOf, TERMINAL_PALETTE, type Palette } from './palette.js';

/**
 * The palette the screen draws with (`ui.theme`). Without a provider (a test of one component)
 * it is the one of the terminal, which is what the components drew before there was a theme.
 */
const ThemeContext = createContext<Palette>(TERMINAL_PALETTE);

/**
 * The theme in force and the one being previewed (N403, `drawTema` of the mockup): the theme picker
 * shows the row under the cursor at once with `preview`, `commit` makes a theme the one in force
 * (and ends the preview) and `preview(undefined)` goes back to the one in force.
 */
export interface ThemeControl {
  /** The theme in force (what `ui.theme` says, or what the person last confirmed). */
  readonly mode: ThemeMode;
  /** The theme on the screen now: the preview, or `mode` when there is none. */
  readonly shown: ThemeMode;
  readonly preview: (mode: ThemeMode | undefined) => void;
  readonly commit: (mode: ThemeMode) => void;
}

const NO_CONTROL: ThemeControl = {
  mode: 'terminal',
  shown: 'terminal',
  preview: () => undefined,
  commit: () => undefined,
};
const ThemeControlContext = createContext<ThemeControl>(NO_CONTROL);

/** The border of the area with the focus (`ui.focusBorder`); a component without a provider keeps the rounded one it always had. */
const FocusBorderContext = createContext<FocusBorderMode>('round');

export function ThemeProvider(props: {
  readonly mode: ThemeMode;
  /** `ui.focusBorder`; `round` when missing. */
  readonly focusBorder?: FocusBorderMode | undefined;
  /** Where `auto` reads the terminal's background from; the process environment when missing. */
  readonly env?: Readonly<Record<string, string | undefined>> | undefined;
  readonly children: ReactNode;
}): ReactNode {
  const [committed, setCommitted] = useState<ThemeMode>(props.mode);
  const [previewed, setPreviewed] = useState<ThemeMode | undefined>(undefined);
  // `ui.theme` changed under the screen (a new settings): the new value is the one in force.
  useEffect(() => {
    setCommitted(props.mode);
  }, [props.mode]);
  const preview = useCallback((mode: ThemeMode | undefined): void => {
    setPreviewed(mode);
  }, []);
  const commit = useCallback((mode: ThemeMode): void => {
    setCommitted(mode);
    setPreviewed(undefined);
  }, []);
  const shown = previewed ?? committed;
  const palette = useMemo(() => paletteOf(shown, props.env), [shown, props.env]);
  const control = useMemo(
    (): ThemeControl => ({ mode: committed, shown, preview, commit }),
    [committed, shown, preview, commit],
  );
  return (
    <ThemeContext.Provider value={palette}>
      <ThemeControlContext.Provider value={control}>
        <FocusBorderContext.Provider value={props.focusBorder ?? 'round'}>
          {props.children}
        </FocusBorderContext.Provider>
      </ThemeControlContext.Provider>
    </ThemeContext.Provider>
  );
}

/** The palette of the screen. */
export function useTheme(): Palette {
  return useContext(ThemeContext);
}

/** The theme in force and the preview of the theme picker. */
export function useThemeControl(): ThemeControl {
  return useContext(ThemeControlContext);
}

/** `ui.focusBorder`: `thick` draws the border of the area with the focus as the mockup does. */
export function useFocusBorder(): FocusBorderMode {
  return useContext(FocusBorderContext);
}
