// SPDX-License-Identifier: MPL-2.0
import { parseKeyCombo, type UiKeyLabelStyle } from '@otheater/protocol';
import type { UiContext } from './keys.js';
import type { ResolvedKeymap } from './keymap.js';
import {
  UI_PALETTE_SECTIONS,
  type UiEntry,
  type UiPaletteSection,
  type UiRegistry,
} from './registry.js';
import { translateUiText, type UiText, type UiTranslate } from './text.js';

/**
 * What the registry and the keymap give the screens (architecture 5.13): the palette, the help
 * (F1) and the bar of shortcuts. All pure and all fed by the effective keymap, so what they show
 * is the keys that are really active. The functions return catalog keys (`UiText`); the interface
 * translates them.
 */

const ARROWS: Readonly<Record<string, string>> = { Up: '↑', Down: '↓', Left: '←', Right: '→' };

/**
 * A combination as the person reads it on this platform: the arrows as arrows, and on macOS the Alt
 * as Option (`Alt+S` is `Option+S`). With `caret` (`ui.keymap.labels`, the mockup's way) a plain
 * Ctrl combination is `^B` and `^←`; one with Alt, Shift or Cmd stays as `plain` writes it.
 */
export function formatKeyLabel(
  combo: string,
  platform: 'mac' | 'other',
  style: UiKeyLabelStyle = 'plain',
): string {
  const parsed = parseKeyCombo(combo);
  if (parsed === undefined) return combo;
  const key = ARROWS[parsed.key] ?? (parsed.key === '+' ? 'Plus' : parsed.key);
  if (style === 'caret' && parsed.ctrl && !parsed.alt && !parsed.shift && !parsed.cmd)
    return `^${key.length === 1 ? key.toUpperCase() : key}`;
  const parts: string[] = [];
  if (parsed.ctrl) parts.push('Ctrl');
  if (parsed.alt) parts.push(platform === 'mac' ? 'Option' : 'Alt');
  if (parsed.shift) parts.push('Shift');
  if (parsed.cmd) parts.push('Cmd');
  parts.push(key);
  return parts.join('+');
}

/** One command, as the palette and the help list it. */
export interface UiCommandRow {
  readonly id: string;
  readonly kind: UiEntry['kind'];
  readonly text: UiText;
  readonly groupId: string;
  readonly groupTextKey: string;
  readonly context: UiContext;
  /** The section of the palette it is listed in. */
  readonly section: UiPaletteSection;
  /** Canonical combinations, the preferred first; empty when the command has no shortcut. */
  readonly keys: readonly string[];
  /** The same, as the person reads them. */
  readonly labels: readonly string[];
  /** The palette lists it. */
  readonly palette: boolean;
}

function rowsOf(registry: UiRegistry, keymap: ResolvedKeymap): UiCommandRow[] {
  const groupIndex = new Map(registry.groups.map((group, index) => [group.id, index]));
  const groupText = new Map(registry.groups.map((group) => [group.id, group.textKey]));
  const rows = registry.entries
    .filter((entry) => entry.surfaces.includes(keymap.surface))
    .map((entry, order) => {
      const keys = keymap.bindings.get(entry.id) ?? [];
      return {
        order,
        row: {
          id: entry.id,
          kind: entry.kind,
          text: entry.text,
          groupId: entry.group,
          groupTextKey: groupText.get(entry.group) ?? entry.group,
          context: entry.context,
          section: entry.section,
          keys,
          labels: keys.map((combo) => formatKeyLabel(combo, keymap.platform, keymap.labelStyle)),
          palette: entry.palette,
        } satisfies UiCommandRow,
      };
    });
  rows.sort(
    (a, b) =>
      (groupIndex.get(a.row.groupId) ?? 0) - (groupIndex.get(b.row.groupId) ?? 0) ||
      a.order - b.order,
  );
  return rows.map((item) => item.row);
}

/** The commands of the palette: one per entry the palette lists, by group and then by declaration. */
export function derivePalette(registry: UiRegistry, keymap: ResolvedKeymap): UiCommandRow[] {
  return rowsOf(registry, keymap).filter((row) => row.palette);
}

export interface UiHelpGroup {
  readonly id: string;
  readonly textKey: string;
  readonly rows: readonly UiCommandRow[];
}

/**
 * The screen of F1: every entry, by group, with the keys that are active. An entry with no key
 * (`keys: []`) is there too, as "palette only".
 */
export function deriveHelp(registry: UiRegistry, keymap: ResolvedKeymap): UiHelpGroup[] {
  const rows = rowsOf(registry, keymap);
  return registry.groups
    .map((group) => ({
      id: group.id,
      textKey: group.textKey,
      rows: rows.filter((row) => row.groupId === group.id),
    }))
    .filter((group) => group.rows.length > 0);
}

export interface UiBarItem {
  readonly id: string;
  /** The short label, from `bar.textKey` of the entry. */
  readonly text: UiText;
  /** The first key, as the person reads it. */
  readonly label: string;
}

/**
 * The bar of shortcuts of the footer: the entries that ask for a place in it and have a key, by the
 * order they ask for, with the first active key of each. `contexts` are the ones alive now
 * (`global`, and `decision` while a decision has the focus).
 */
export function deriveShortcutBar(
  registry: UiRegistry,
  keymap: ResolvedKeymap,
  contexts: readonly UiContext[] = ['global'],
): UiBarItem[] {
  const items: { order: number; item: UiBarItem }[] = [];
  for (const entry of registry.entries) {
    if (entry.bar === undefined || !entry.surfaces.includes(keymap.surface)) continue;
    if (!contexts.includes(entry.context)) continue;
    const first = keymap.bindings.get(entry.id)?.[0];
    if (first === undefined) continue;
    items.push({
      order: entry.bar.order,
      item: {
        id: entry.id,
        text: { key: entry.bar.textKey },
        label: formatKeyLabel(first, keymap.platform, keymap.labelStyle),
      },
    });
  }
  return items.sort((a, b) => a.order - b.order).map(({ item }) => item);
}

function normalizeSearch(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

function searchWords(query: string): string[] {
  return normalizeSearch(query)
    .split(/\s+/)
    .filter((word) => word !== '');
}

/** How well a title and an id answer the words of a search: lower is better, `undefined` is no match. */
function matchScore(title: string, id: string, words: readonly string[]): number | undefined {
  const plainTitle = normalizeSearch(title);
  const plainId = normalizeSearch(id);
  let score = 0;
  for (const word of words) {
    const inTitle = plainTitle.indexOf(word);
    if (inTitle >= 0) score += inTitle;
    else if (plainId.includes(word)) score += 1000;
    else return undefined;
  }
  return score;
}

/**
 * The commands that answer a search typed in the palette: every word of the search must be in the
 * title (translated) or in the id, without regard to case or accents. The best match (the word at
 * the start of the title) comes first, and ties keep the order of the palette.
 */
export function filterPalette(
  rows: readonly UiCommandRow[],
  query: string,
  t: UiTranslate,
): UiCommandRow[] {
  const words = searchWords(query);
  if (words.length === 0) return [...rows];
  const scored: { row: UiCommandRow; score: number; order: number }[] = [];
  rows.forEach((row, order) => {
    const score = matchScore(translateUiText(t, row.text), row.id, words);
    if (score !== undefined) scored.push({ row, score, order });
  });
  return scored.sort((a, b) => a.score - b.score || a.order - b.order).map(({ row }) => row);
}

// ---- The palette by sections (N403, `drawPaleta` of the mockup) ------------------------------

/** One line of the palette: the title and the label at the right (the key, or the state of an agent). */
export interface UiPaletteItem {
  readonly id: string;
  readonly section: UiPaletteSection;
  /** Already translated. */
  readonly title: string;
  /** At the right of the line: the first key, or what the interface says (`espera`, `roda`); may be empty. */
  readonly right: string;
}

/** A section of the palette with its lines; `section` is `undefined` for the flat list (`ui.paletteLayout: flat`). */
export interface UiPaletteBlock {
  readonly section: UiPaletteSection | undefined;
  readonly items: readonly UiPaletteItem[];
}

/** The lines of the palette from the commands of the registry (the title translated, the first key at the right). */
export function paletteItemsOf(rows: readonly UiCommandRow[], t: UiTranslate): UiPaletteItem[] {
  return rows.map((row) => ({
    id: row.id,
    section: row.section,
    title: translateUiText(t, row.text),
    right: row.labels[0] ?? '',
  }));
}

/**
 * The blocks of the palette for what was typed: the lines that answer the search, by section in
 * the order of {@link UI_PALETTE_SECTIONS} (a section with no line is left out), each section
 * keeping the order of its lines or, with a search, the best match first. `flat` makes one block
 * with no section. The order of the sections is the mockup's: screens, commands, scenarios, agents.
 */
export function paletteBlocks(
  items: readonly UiPaletteItem[],
  query: string,
  layout: 'sections' | 'flat' = 'sections',
): UiPaletteBlock[] {
  const words = searchWords(query);
  const scored: { item: UiPaletteItem; score: number; order: number }[] = [];
  items.forEach((item, order) => {
    const score = words.length === 0 ? 0 : matchScore(item.title, item.id, words);
    if (score !== undefined) scored.push({ item, score, order });
  });
  scored.sort((a, b) => a.score - b.score || a.order - b.order);
  const found = scored.map(({ item }) => item);
  if (layout === 'flat') return found.length === 0 ? [] : [{ section: undefined, items: found }];
  return UI_PALETTE_SECTIONS.map((section) => ({
    section,
    items: found.filter((item) => item.section === section),
  })).filter((block) => block.items.length > 0);
}

/** The lines of the blocks, in the order they are drawn and walked. */
export function paletteLines(blocks: readonly UiPaletteBlock[]): UiPaletteItem[] {
  return blocks.flatMap((block) => block.items);
}

/**
 * Tab in the palette: the first line of the next section (`step` 1) or of the previous (`step` -1),
 * going round. With one block (or none) the line stays where it is.
 */
export function jumpSection(
  blocks: readonly UiPaletteBlock[],
  currentId: string | undefined,
  step: 1 | -1,
): string | undefined {
  const first = blocks[0]?.items[0]?.id;
  if (blocks.length === 0) return undefined;
  const at = blocks.findIndex((block) => block.items.some((item) => item.id === currentId));
  if (at < 0) return first;
  const next = blocks[(at + step + blocks.length) % blocks.length];
  return next?.items[0]?.id ?? currentId;
}
