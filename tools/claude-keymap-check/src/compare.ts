// SPDX-License-Identifier: MPL-2.0
import { bindingsFor, UI_SURFACES, type UiRegistry, type UiSurface } from '@otheater/client';
import type { ClaudeBinding } from './extract.js';
import type { Platform } from './keys.js';
import { PLATFORMS } from './keys.js';
import { ACTION_ROWS, matchesId, type ActionRow } from './mapping.js';

/**
 * The comparison of what the app has with the `claude` preset of the registry of OTheater. Only the
 * differences come out, plus what the app has and OTheater does not.
 */

export const PRESET = 'claude';

/** How a combination was found: `source:id`, and where the app has it alive. */
export interface Found {
  readonly combo: string;
  readonly origin: string;
  readonly surfaces: readonly string[];
}

export interface Difference {
  /** `otheater`: the combinations of the entry and the ones of the app differ. `app`: two places of the app disagree. */
  readonly kind: 'otheater' | 'app';
  readonly claude: string;
  readonly entry: string | null;
  readonly surface: UiSurface | null;
  readonly platform: Platform;
  /** What OTheater has for the action (empty for a divergence inside the app). */
  readonly expected: readonly string[];
  /** What the app has, with where each combination comes from. */
  readonly found: readonly Found[];
  /** In OTheater and not in the app. */
  readonly missingInApp: readonly string[];
  /** In the app and not in OTheater. */
  readonly extraInApp: readonly string[];
}

export interface Unmatched {
  readonly origin: string;
  readonly bindings: readonly { readonly platform: Platform; readonly combo: string }[];
}

export interface Comparison {
  readonly differences: Difference[];
  /** The actions of the app no row of the mapping claims. */
  readonly withoutEquivalent: Unmatched[];
  /** The entries of the registry with `claude` keys no row of the mapping reaches. */
  readonly notCompared: string[];
  /** The surfaces that have no `claude` keys in the registry (so nothing was compared there). */
  readonly surfacesWithoutKeys: UiSurface[];
  readonly warnings: string[];
}

const key = (binding: ClaudeBinding): string => `${binding.source}:${binding.id}`;

function unique<T>(values: readonly T[]): T[] {
  return [...new Set(values)];
}

function foundFor(
  bindings: readonly ClaudeBinding[],
  row: ActionRow,
  platform: Platform,
  surface: UiSurface | null,
): Found[] {
  const out: Found[] = [];
  for (const binding of bindings) {
    if (binding.platform !== platform || !matchesId(row.ids, key(binding))) continue;
    // The web of OTheater runs in the desktop shell too, so it is compared with the whole app;
    // the desktop surface only with what is alive in the desktop app.
    if (surface === 'desktop' && !binding.surfaces.includes('desktop')) continue;
    out.push({ combo: binding.combo, origin: key(binding), surfaces: binding.surfaces });
  }
  return out;
}

export function compare(
  bindings: readonly ClaudeBinding[],
  registry: UiRegistry,
  rows: readonly ActionRow[] = ACTION_ROWS,
): Comparison {
  const differences: Difference[] = [];
  const warnings: string[] = [];
  const entries = new Map(registry.entries.map((entry) => [entry.id, entry]));
  const surfaces = UI_SURFACES.filter((surface) => surface !== 'tui');
  const surfacesWithKeys = new Set<UiSurface>();
  for (const entry of registry.entries) {
    for (const surface of surfaces)
      if (entry.keys[surface]?.[PRESET] !== undefined) surfacesWithKeys.add(surface);
  }
  const claimed = new Set<string>();
  const reached = new Set<string>();

  for (const row of rows) {
    for (const binding of bindings) if (matchesId(row.ids, key(binding))) claimed.add(key(binding));
    if (row.entry === null) {
      // No entry: the places of the app that name the action must agree with each other.
      for (const platform of PLATFORMS) {
        const found = foundFor(bindings, row, platform, null);
        const origins = unique(found.map((item) => item.origin));
        const sets = origins.map(
          (origin) =>
            new Set(found.filter((item) => item.origin === origin).map((item) => item.combo)),
        );
        // Two places that name the action and share no combination at all.
        const disjoint = sets.some((a, i) =>
          sets.slice(i + 1).some((b) => ![...a].some((combo) => b.has(combo))),
        );
        if (disjoint) {
          differences.push({
            kind: 'app',
            claude: row.claude,
            entry: null,
            surface: null,
            platform,
            expected: [],
            found,
            missingInApp: [],
            extraInApp: [],
          });
        }
      }
      continue;
    }
    const entry = entries.get(row.entry);
    if (entry === undefined) {
      warnings.push(`The registry has no entry ${row.entry} (action: ${row.claude}).`);
      continue;
    }
    for (const surface of surfaces) {
      const keys = entry.keys[surface]?.[PRESET];
      if (keys === undefined) continue;
      reached.add(entry.id);
      for (const platform of PLATFORMS) {
        const expected = bindingsFor(keys, platform === 'mac' ? 'mac' : 'other');
        const found = foundFor(bindings, row, platform, surface);
        const foundCombos = unique(found.map((item) => item.combo));
        const missingInApp = expected.filter((combo) => !foundCombos.includes(combo));
        const extraInApp = foundCombos.filter((combo) => !expected.includes(combo));
        if (missingInApp.length === 0 && extraInApp.length === 0) continue;
        differences.push({
          kind: 'otheater',
          claude: row.claude,
          entry: entry.id,
          surface,
          platform,
          expected,
          found,
          missingInApp,
          extraInApp,
        });
      }
    }
  }

  const byOrigin = new Map<string, { platform: Platform; combo: string }[]>();
  for (const binding of bindings) {
    if (claimed.has(key(binding))) continue;
    const list = byOrigin.get(key(binding)) ?? [];
    list.push({ platform: binding.platform, combo: binding.combo });
    byOrigin.set(key(binding), list);
  }
  const withoutEquivalent = [...byOrigin.entries()]
    .map(([origin, list]) => ({ origin, bindings: list }))
    .sort((a, b) => a.origin.localeCompare(b.origin));

  const notCompared = registry.entries
    .filter(
      (entry) =>
        !reached.has(entry.id) && surfaces.some((s) => entry.keys[s]?.[PRESET] !== undefined),
    )
    .map((entry) => entry.id);
  const surfacesWithoutKeys = surfaces.filter((surface) => !surfacesWithKeys.has(surface));
  return { differences, withoutEquivalent, notCompared, surfacesWithoutKeys, warnings };
}
