// SPDX-License-Identifier: MPL-2.0

/**
 * The edition of the distribution, as the TUI knows it (Phase 11c, P12; D5/N343). The daemon package
 * reads the `edition.yaml`; the TUI never imports it, so the launcher hands over only what the
 * screen needs, as JSON in this variable: the name (a text, or a text per language), the short mark
 * and the colours of the brand. Read tolerantly: anything that does not fit is dropped, and without
 * an edition the TUI draws the stock OTheater.
 */
export const EDITION_ENV = 'OT_TUI_EDITION';

export interface TuiEditionColors {
  readonly primary?: string | undefined;
  readonly accent?: string | undefined;
}

export interface TuiEdition {
  readonly id: string;
  /** A text, or a text per language (`en`, `pt-BR`). */
  readonly name: string | Readonly<Record<string, string>>;
  /** The mark in the header, in place of `ot`. */
  readonly shortName: string;
  readonly colors: TuiEditionColors;
}

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
const MAX_TEXT = 60;
const MAX_SHORT = 12;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function cleanText(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  return text !== '' && text.length <= max && !CONTROL.test(text) ? text : undefined;
}

function cleanColor(value: unknown): string | undefined {
  return typeof value === 'string' && HEX_COLOR.test(value) ? value : undefined;
}

function cleanName(value: unknown): TuiEdition['name'] | undefined {
  const single = cleanText(value, MAX_TEXT);
  if (single !== undefined) return single;
  if (!isObject(value)) return undefined;
  const entries = Object.entries(value).flatMap(([language, text]) => {
    const clean = cleanText(text, MAX_TEXT);
    return clean === undefined ? [] : [[language, clean] as const];
  });
  return entries.length === 0 ? undefined : Object.fromEntries(entries);
}

/** The edition the launcher handed over, or `undefined` when there is none or it does not fit. */
export function parseEdition(raw: unknown): TuiEdition | undefined {
  if (!isObject(raw)) return undefined;
  const id = cleanText(raw.id, 64);
  const name = cleanName(raw.name);
  const shortName = cleanText(raw.shortName, MAX_SHORT);
  if (id === undefined || name === undefined || shortName === undefined) return undefined;
  const colors = isObject(raw.colors) ? raw.colors : {};
  return {
    id,
    name,
    shortName,
    colors: { primary: cleanColor(colors.primary), accent: cleanColor(colors.accent) },
  };
}

/** `EDITION_ENV` as it is in the environment. */
export function parseEditionEnv(raw: string | undefined): TuiEdition | undefined {
  if (raw === undefined || raw === '') return undefined;
  try {
    return parseEdition(JSON.parse(raw) as unknown);
  } catch {
    return undefined;
  }
}

/** The name in `language`: that language, else English, else the first one written. */
export function editionNameIn(edition: TuiEdition, language: string): string {
  const { name } = edition;
  if (typeof name === 'string') return name;
  return name[language] ?? name.en ?? Object.values(name)[0] ?? edition.shortName;
}
