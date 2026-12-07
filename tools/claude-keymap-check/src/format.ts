// SPDX-License-Identifier: MPL-2.0
import type { AppScan } from './app.js';
import type { Comparison, Difference, Found } from './compare.js';

/** What the tool reports: the app that was read and the comparison. */
export interface Report {
  readonly app: {
    readonly dir: string;
    readonly version: string | null;
    readonly runtime: string | null;
    readonly archives: number;
    readonly scripts: number;
  };
  readonly comparison: Comparison;
  /** Problems of the extraction itself (a pattern that did not match, a value not understood). */
  readonly warnings: readonly string[];
}

export function buildReport(dir: string, scan: AppScan, comparison: Comparison): Report {
  return {
    app: {
      dir,
      version: scan.version.app ?? null,
      runtime: scan.version.runtime ?? null,
      archives: scan.archives.length,
      scripts: scan.scripts,
    },
    comparison,
    warnings: [...scan.warnings, ...comparison.warnings],
  };
}

export function formatJson(report: Report): string {
  return `${JSON.stringify(report, null, 2)}\n`;
}

function list(values: readonly string[]): string {
  return values.length === 0 ? '-' : values.join(', ');
}

function foundText(found: readonly Found[]): string {
  if (found.length === 0) return '-';
  const byCombo = new Map<string, string[]>();
  for (const item of found) {
    const origins = byCombo.get(item.combo) ?? [];
    const origin = `${item.origin} ${item.surfaces.map((surface) => surface[0]).join('')}`;
    if (!origins.includes(origin)) origins.push(origin);
    byCombo.set(item.combo, origins);
  }
  return [...byCombo.entries()]
    .map(([combo, origins]) => `${combo} (${origins.join(' ')})`)
    .join(', ');
}

function differenceText(difference: Difference): string[] {
  const where = [difference.surface, difference.platform].filter((part) => part !== null).join(' ');
  const head =
    difference.kind === 'app'
      ? `${difference.claude} [the app disagrees with itself] ${where}`
      : `${difference.claude} [${difference.entry ?? '-'}] ${where}`;
  const lines = [head];
  if (difference.kind === 'otheater')
    lines.push(`    expected by OTheater: ${list(difference.expected)}`);
  lines.push(`    found in the app:     ${foundText(difference.found)}`);
  return lines;
}

export function formatText(report: Report): string {
  const { app, comparison } = report;
  const lines: string[] = [];
  lines.push(
    `App read: ${app.dir} (version ${app.version ?? 'unknown'}, runtime ${app.runtime ?? 'unknown'}; ${String(app.archives)} archives, ${String(app.scripts)} scripts)`,
  );
  if (comparison.surfacesWithoutKeys.length > 0)
    lines.push(
      `Surfaces with no "claude" keys in the registry (not compared): ${list(comparison.surfacesWithoutKeys)}`,
    );
  lines.push('', `Differences: ${String(comparison.differences.length)}`);
  for (const difference of comparison.differences) lines.push(...differenceText(difference));
  lines.push(
    '',
    `Actions of the app without an equivalent in OTheater: ${String(comparison.withoutEquivalent.length)}`,
  );
  for (const item of comparison.withoutEquivalent) {
    const combos = item.bindings.map((binding) => `${binding.platform} ${binding.combo}`);
    lines.push(`  ${item.origin}: ${combos.join(', ')}`);
  }
  if (comparison.notCompared.length > 0)
    lines.push(
      '',
      `Entries of OTheater with no action of the app to compare: ${list(comparison.notCompared)}`,
    );
  if (report.warnings.length > 0) {
    lines.push('', 'Warnings:');
    for (const warning of report.warnings) lines.push(`  ${warning}`);
  }
  return `${lines.join('\n')}\n`;
}
