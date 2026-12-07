// SPDX-License-Identifier: MPL-2.0
import {
  isArray,
  isCall,
  isObject,
  isRef,
  JsParseError,
  matchBracket,
  parseLiteralAt,
  type JsObject,
  type JsValue,
} from './js-literal.js';
import { claudeCombo, PLATFORMS, splitAccelerator, type Platform } from './keys.js';

/**
 * Finds the shortcuts of the app in its JavaScript, by the shape of the code and never by the
 * names a minifier picked. There are three places:
 * - `menu`: the accelerators of the menu of the main process (`accelerator: "CmdOrCtrl+K"`);
 * - `defaults`: the table of the main process that gives each action its default accelerators
 *   (`action: ["Command+Shift+[", "Ctrl+Shift+["]`, the action ids are the registry's);
 * - `registry`: the registry of the shortcuts of the interface, an object whose entries have
 *   `shortcut: { bindings: [{ key, modifiers, platform }] }`;
 * - `commands`: the table of the commands of the interface, rows with `command` and `key`
 *   (`cmd+shift+i`).
 * Nothing is run: the code is read as text.
 */

export type ClaudeSource = 'menu' | 'defaults' | 'registry' | 'commands';
export type ClaudeSurface = 'web' | 'desktop';

export interface ClaudeBinding {
  readonly source: ClaudeSource;
  /** The name of the action: the key in the registry, the command, or the label of the menu item. */
  readonly id: string;
  readonly platform: Platform;
  /** Canonical, as `normalizeKeyCombo` writes it. */
  readonly combo: string;
  /** Where the binding is alive: the menu is the desktop's; the rest says it, or is in both. */
  readonly surfaces: readonly ClaudeSurface[];
  /** How the binding was found when it is not a plain one (a gate, a condition, an inference). */
  readonly notes: readonly string[];
}

export interface Extraction {
  readonly bindings: ClaudeBinding[];
  readonly warnings: string[];
}

export interface SourceText {
  readonly path: string;
  readonly text: string;
}

const BOTH: readonly ClaudeSurface[] = ['web', 'desktop'];
const DESKTOP: readonly ClaudeSurface[] = ['desktop'];

function str(value: JsValue): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function strings(value: JsValue): string[] | undefined {
  if (!isArray(value)) return undefined;
  const out: string[] = [];
  for (const item of value.items) {
    const text = str(item);
    if (text === undefined) return undefined;
    out.push(text);
  }
  return out;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function pushBinding(
  out: ClaudeBinding[],
  base: Omit<ClaudeBinding, 'platform' | 'combo'>,
  platforms: readonly Platform[],
  modifiers: readonly string[],
  key: string,
): boolean {
  let ok = false;
  for (const platform of platforms) {
    const combo = claudeCombo(modifiers, key, platform);
    if (combo === undefined) continue;
    if (
      !out.some(
        (b) =>
          b.source === base.source &&
          b.id === base.id &&
          b.platform === platform &&
          b.combo === combo,
      )
    ) {
      out.push({ ...base, platform, combo });
    }
    ok = true;
  }
  return ok;
}

// --- menu -------------------------------------------------------------------------------------

const ACCELERATOR_PROP = /accelerator:"((?:[^"\\]|\\.)+)"/g;
const LABEL = /(?:defaultMessage|label):"([^"]*)"/g;
const SHORT_NAME = /^[a-z][a-z0-9 &/'-]{1,24}$/;

/** The name of a menu item: lower case, without the ellipsis. */
export function menuLabel(label: string): string {
  return label
    .replace(/\\u2026|…|\.\.\./g, '')
    .trim()
    .toLowerCase();
}

function labelBefore(text: string, index: number): string | undefined {
  const from = Math.max(0, index - 500);
  const window = text.slice(from, index);
  // An accelerator between the label and this one means the label is the other item's.
  const lastAccelerator = window.lastIndexOf('accelerator:"');
  let found: string | undefined;
  for (const match of window.matchAll(LABEL)) {
    if (match.index >= lastAccelerator || lastAccelerator < 0) found = match[1];
  }
  // Only a short plain name counts as an action name; longer text is a sentence of the interface
  // and says nothing about the item.
  return found !== undefined && SHORT_NAME.test(menuLabel(found)) ? found : undefined;
}

export function extractMenu(text: string): Extraction {
  const bindings: ClaudeBinding[] = [];
  const warnings: string[] = [];
  if (!text.includes('accelerator')) return { bindings, warnings };
  const found: { index: number; accelerator: string }[] = [];
  for (const match of text.matchAll(ACCELERATOR_PROP)) {
    found.push({ index: match.index, accelerator: (match[1] ?? '').replace(/\\\\/g, '\\') });
  }
  for (const { index, accelerator } of found) {
    const split = splitAccelerator(accelerator);
    const label = labelBefore(text, index);
    const id = label === undefined ? `accelerator ${accelerator}` : menuLabel(label);
    const notes = label === undefined ? ['no label found'] : [];
    if (
      split === undefined ||
      !pushBinding(
        bindings,
        { source: 'menu', id, surfaces: DESKTOP, notes },
        PLATFORMS,
        split.modifiers,
        split.key,
      )
    ) {
      // A key the keymap has no name for (the numpad, for one) is not a difference to report.
      if (split !== undefined && /^num/i.test(split.key)) continue;
      warnings.push(`menu: accelerator not understood: ${accelerator}`);
    }
  }
  return { bindings, warnings };
}

// --- defaults ---------------------------------------------------------------------------------

const ACCELERATOR_LIST = /([A-Za-z_$][\w$]*):\[("(?:[^"\\]|\\.)*"(?:,"(?:[^"\\]|\\.)*")*)\]/g;
const MODIFIER_WORD =
  /^(?:CmdOrCtrl|CommandOrControl|Command|Cmd|Control|Ctrl|Alt|Option|Shift|Super|Meta)$/i;
/** Spellings that name the macOS key itself (and not "Cmd on macOS, Ctrl elsewhere"). */
const MAC_SPELLING = /^(?:Command|Cmd|Control|Super|Meta)$/;

function isAccelerator(text: string): boolean {
  const split = splitAccelerator(text);
  if (split === undefined) return false;
  if (split.modifiers.length === 0) return /^F\d{1,2}$/.test(split.key);
  return split.modifiers.every((modifier) => MODIFIER_WORD.test(modifier));
}

export function extractDefaults(text: string): Extraction {
  const bindings: ClaudeBinding[] = [];
  const warnings: string[] = [];
  if (!text.includes('Command+') && !text.includes('CmdOrCtrl+')) return { bindings, warnings };
  for (const match of text.matchAll(ACCELERATOR_LIST)) {
    const id = match[1] ?? '';
    let list: JsValue;
    try {
      list = parseLiteralAt(`[${match[2] ?? ''}]`, 0);
    } catch (error) {
      if (error instanceof JsParseError) continue;
      throw error;
    }
    const accelerators = strings(list);
    if (!accelerators?.every(isAccelerator)) continue;
    // Two spellings where the first names the macOS keys (`Command`, `Control`) are the macOS
    // accelerator and the one of the other platforms; anything else holds on both.
    const first = accelerators[0] === undefined ? undefined : splitAccelerator(accelerators[0]);
    const pair =
      accelerators.length === 2 && first?.modifiers.some((m) => MAC_SPELLING.test(m)) === true;
    accelerators.forEach((accelerator, index) => {
      const split = splitAccelerator(accelerator);
      if (split === undefined) return;
      const platforms: readonly Platform[] = pair ? [index === 0 ? 'mac' : 'non-mac'] : PLATFORMS;
      const notes = pair ? ['pair read as macOS, then the other platforms'] : [];
      if (
        !pushBinding(
          bindings,
          { source: 'defaults', id, surfaces: DESKTOP, notes },
          platforms,
          split.modifiers,
          split.key,
        )
      ) {
        warnings.push(`defaults: accelerator of ${id} not understood: ${accelerator}`);
      }
    });
  }
  return { bindings, warnings };
}

// --- registry ---------------------------------------------------------------------------------

interface RawBinding {
  readonly key: string;
  readonly modifiers: string[];
  readonly platform: string | undefined;
  readonly app: string | undefined;
  readonly inferred: boolean;
}

const REGISTRY_ENTRY = /([A-Za-z_$][\w$]*):\{description:/g;
const MAX_REF_DEPTH = 3;

function definitionOf(text: string, name: string): JsValue | undefined {
  if (name.includes('.')) return undefined;
  const pattern = new RegExp(`(?<![\\w$.])${escapeRegExp(name)}=(?=[\\[{])`, 'g');
  for (const match of text.matchAll(pattern)) {
    try {
      return parseLiteralAt(text, match.index + match[0].length);
    } catch (error) {
      if (!(error instanceof JsParseError)) throw error;
    }
  }
  return undefined;
}

/** `helper("id")`: a function that turns `{ key, shift }` from a map into the two bindings. */
function bindingsFromHelper(text: string, id: string): RawBinding[] | undefined {
  const pattern = new RegExp(`(?<![\\w$])${escapeRegExp(id)}:\\{key:`, 'g');
  for (const match of text.matchAll(pattern)) {
    let spec: JsValue;
    try {
      spec = parseLiteralAt(text, match.index + match[0].length - 5);
    } catch {
      continue;
    }
    if (!isObject(spec)) continue;
    const key = str(spec.props.get('key') ?? undefined);
    if (key === undefined) continue;
    const modifiers = ['cmd'];
    if (spec.props.get('shift') === true) modifiers.push('shift');
    if (spec.props.get('alt') === true) modifiers.push('alt');
    return [
      { key, modifiers, platform: 'mac', app: undefined, inferred: true },
      {
        key,
        modifiers: modifiers.map((m) => (m === 'cmd' ? 'ctrl' : m)),
        platform: 'non-mac',
        app: undefined,
        inferred: true,
      },
    ];
  }
  return undefined;
}

function rawBinding(object: JsObject): RawBinding | undefined {
  const key = str(object.props.get('key') ?? undefined);
  const modifiers = strings(object.props.get('modifiers') ?? undefined);
  if (key === undefined || modifiers === undefined) return undefined;
  return {
    key,
    modifiers,
    platform: str(object.props.get('platform') ?? undefined),
    app: str(object.props.get('app') ?? undefined),
    inferred: false,
  };
}

function resolveBindings(text: string, value: JsValue, depth = 0): RawBinding[] | undefined {
  if (depth > MAX_REF_DEPTH) return undefined;
  if (isArray(value)) {
    const out: RawBinding[] = [];
    for (const item of value.items) {
      if (isObject(item)) {
        const raw = rawBinding(item);
        if (raw === undefined) return undefined;
        out.push(raw);
      } else if (typeof item === 'object' && item !== null && item.kind === 'spread') {
        const inner = resolveBindings(text, item.value, depth + 1);
        if (inner === undefined) return undefined;
        out.push(...inner);
      } else return undefined;
    }
    return out;
  }
  if (isRef(value)) {
    const target = definitionOf(text, value.name);
    return target === undefined ? undefined : resolveBindings(text, target, depth + 1);
  }
  if (isCall(value) && value.args.length === 1 && typeof value.args[0] === 'string') {
    return bindingsFromHelper(text, value.args[0]);
  }
  return undefined;
}

export function extractRegistry(text: string): Extraction {
  const bindings: ClaudeBinding[] = [];
  const warnings: string[] = [];
  if (!text.includes('shortcut:{bindings:')) return { bindings, warnings };
  for (const match of text.matchAll(REGISTRY_ENTRY)) {
    const id = match[1] ?? '';
    const open = match.index + id.length + 1;
    const close = matchBracket(text, open);
    if (close < 0) continue;
    const body = text.slice(open, close + 1);
    if (!body.includes('shortcut:')) continue;
    let entry: JsValue;
    try {
      entry = parseLiteralAt(body, 0);
    } catch (error) {
      if (error instanceof JsParseError) {
        warnings.push(`registry: entry ${id} not read: ${error.message}`);
        continue;
      }
      throw error;
    }
    if (!isObject(entry)) continue;
    const shortcut = entry.props.get('shortcut');
    if (shortcut === undefined || !isObject(shortcut)) continue;
    const list = shortcut.props.get('bindings');
    const raws = list === undefined ? undefined : resolveBindings(text, list);
    if (raws === undefined) {
      warnings.push(`registry: bindings of ${id} could not be resolved`);
      continue;
    }
    for (const raw of raws) {
      const platforms: readonly Platform[] =
        raw.platform === 'mac' ? ['mac'] : raw.platform === 'non-mac' ? ['non-mac'] : PLATFORMS;
      const surfaces =
        raw.app === 'web' ? ['web' as const] : raw.app === 'desktop' ? ['desktop' as const] : BOTH;
      const notes = raw.inferred ? ['bindings built by a helper (inferred)'] : [];
      if (
        !pushBinding(
          bindings,
          { source: 'registry', id, surfaces, notes },
          platforms,
          raw.modifiers,
          raw.key,
        )
      ) {
        warnings.push(`registry: key of ${id} not understood: ${raw.key}`);
      }
    }
  }
  return { bindings, warnings };
}

// --- commands ---------------------------------------------------------------------------------

const COMMAND_ROW = /\{command:"([A-Za-z][\w]*)",key:"/g;

export function extractCommands(text: string): Extraction {
  const bindings: ClaudeBinding[] = [];
  const warnings: string[] = [];
  if (!text.includes('{command:"')) return { bindings, warnings };
  for (const match of text.matchAll(COMMAND_ROW)) {
    const id = match[1] ?? '';
    const close = matchBracket(text, match.index);
    if (close < 0) continue;
    let row: JsValue;
    try {
      row = parseLiteralAt(text.slice(match.index, close + 1), 0);
    } catch (error) {
      if (error instanceof JsParseError) continue;
      throw error;
    }
    if (!isObject(row)) continue;
    const key = str(row.props.get('key') ?? undefined);
    const split = key === undefined ? undefined : splitAccelerator(key);
    if (split === undefined) continue;
    const mac = row.props.get('mac');
    const platforms: readonly Platform[] =
      mac === true ? ['mac'] : mac === false ? ['non-mac'] : PLATFORMS;
    const when = str(row.props.get('when') ?? undefined);
    const gate = str(row.props.get('gate') ?? undefined);
    const notes: string[] = [];
    let surfaces = BOTH;
    if (when === 'isClaudeApp') surfaces = DESKTOP;
    else if (when === '!isClaudeApp') surfaces = ['web'];
    else if (when !== undefined) notes.push(`when ${when}`);
    if (gate !== undefined) notes.push(`gate ${gate}`);
    if (
      !pushBinding(
        bindings,
        { source: 'commands', id, surfaces, notes },
        platforms,
        split.modifiers,
        split.key,
      )
    ) {
      warnings.push(`commands: key of ${id} not understood: ${String(key)}`);
    }
  }
  return { bindings, warnings };
}

// --- all --------------------------------------------------------------------------------------

/** Reads the three places in every file and joins what they find. */
export function extractAll(files: Iterable<SourceText>): Extraction {
  const bindings: ClaudeBinding[] = [];
  const warnings: string[] = [];
  for (const { path, text } of files) {
    for (const extract of [extractMenu, extractDefaults, extractRegistry, extractCommands]) {
      const result = extract(text);
      for (const binding of result.bindings) {
        if (
          !bindings.some(
            (b) =>
              b.source === binding.source &&
              b.id === binding.id &&
              b.platform === binding.platform &&
              b.combo === binding.combo &&
              b.surfaces.join() === binding.surfaces.join(),
          )
        ) {
          bindings.push(binding);
        }
      }
      warnings.push(...result.warnings.map((w) => `${path}: ${w}`));
    }
  }
  return { bindings, warnings };
}
