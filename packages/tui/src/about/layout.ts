// SPDX-License-Identifier: MPL-2.0
import type { AboutArtMode } from '@otheater/client';
import { COMPACT_ART, WIDE_ART } from './art.js';

/** Which art the window draws: the wide curtain, the compact one, or none (the screen has no room). */
export type AboutArtChoice = 'wide' | 'compact' | 'none';

/**
 * The columns from which `auto` takes the wide curtain. The mockup says "80 columns or more", but
 * its window is 92 wide inside a terminal of 140; the wide art is 80 cells and the window has a
 * border and a padding of 2 cells on each side, so `auto` needs 86 columns for it to fit [proposta].
 */
export const WIDE_MIN_COLUMNS = 86;

/** The width of the window with the wide art (the mockup's) and with the compact one. */
export const WIDE_WINDOW = 92;
export const COMPACT_WINDOW = 60;

/** The body (version, licence, credits, links) is 16 rows with the long lines and 19 with the short ones. */
export const BODY_ROWS_WIDE = 16;
export const BODY_ROWS_COMPACT = 19;
/** From this inner width on the body uses the long lines (credits with versions, the links on one row). */
export const LONG_BODY_FROM = 70;

export interface AboutScreen {
  readonly columns: number;
  readonly rows: number;
}

export interface AboutLayout {
  readonly art: AboutArtChoice;
  /** The width the window asks for (the overlay clamps it to the screen). */
  readonly width: number;
  /** The height the window asks for. */
  readonly height: number;
  /** The width of the body, with the margin of the window taken off. */
  readonly bodyWidth: number;
  readonly longBody: boolean;
}

/** Border (2), title, blank, blank before the line of the openings, that line, blank, footer. */
const CHROME_ROWS = 2 + 1 + 1 + 1 + 1 + 1 + 1;

/** The window for a mode and a screen: the art from `ui.about.art`, dropped when the rows do not allow it. */
export function aboutLayout(mode: AboutArtMode, screen: AboutScreen): AboutLayout {
  const wanted =
    mode === 'full'
      ? 'wide'
      : mode === 'compact'
        ? 'compact'
        : screen.columns >= WIDE_MIN_COLUMNS
          ? 'wide'
          : 'compact';
  const windowWidth = Math.min(
    wanted === 'wide' ? WIDE_WINDOW : COMPACT_WINDOW,
    screen.columns - 2,
  );
  const bodyWidth = Math.max(10, windowWidth - 8);
  const longBody = bodyWidth >= LONG_BODY_FROM;
  const bodyRows = longBody ? BODY_ROWS_WIDE : BODY_ROWS_COMPACT;
  const artRows = wanted === 'wide' ? WIDE_ART.height : COMPACT_ART.height;
  const withArt = CHROME_ROWS + artRows + 1 + bodyRows;
  const art = withArt <= screen.rows - 2 ? wanted : 'none';
  return {
    art,
    width: windowWidth,
    height: art === 'none' ? CHROME_ROWS + bodyRows : withArt,
    bodyWidth,
    longBody,
  };
}
