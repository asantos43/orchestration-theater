// SPDX-License-Identifier: MPL-2.0
import { createTuiI18n, loadTuiCatalogs } from '../locale.js';
import { lineText, type Line, type Say } from './lines.js';

/**
 * What the tests of the layout variants share: the pt-BR catalog of the TUI as a `Say`, a fixed
 * moment (01/12/2026 09:50 at UTC-3) and its clock, so the text compares with the mockup.
 */

/** The `Say` of the real catalog (the keys the models ask for must exist in it). */
export async function ptSay(): Promise<Say> {
  const i18n = await createTuiI18n('pt-BR', loadTuiCatalogs());
  return (key, params) => (params === undefined ? i18n.t(key) : i18n.t(key, params));
}

export async function enSay(): Promise<Say> {
  const i18n = await createTuiI18n('en', loadTuiCatalogs());
  return (key, params) => (params === undefined ? i18n.t(key) : i18n.t(key, params));
}

/** 01/12/2026 09:50 at UTC-3. */
export const NOW = Date.UTC(2026, 11, 1, 12, 50, 0);

/** `HH:MM` at UTC-3, whatever the zone of the machine. */
export function clockSp(timestamp: number): string {
  const date = new Date(timestamp - 3 * 3_600_000);
  const two = (value: number): string => String(value).padStart(2, '0');
  return `${two(date.getUTCHours())}:${two(date.getUTCMinutes())}`;
}

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export function texts(lines: readonly Line[]): string[] {
  return lines.map(lineText);
}
