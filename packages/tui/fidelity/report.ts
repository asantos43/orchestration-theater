// SPDX-License-Identifier: MPL-2.0
import type { TuiFidelityConfig } from './fidelity.config.js';
import type { Ratio, ScreenResult } from './compare.js';

/** A limit that a screen went over. */
export interface Violation {
  readonly screen: string;
  readonly metric: 'structure' | 'palette' | 'background' | 'color' | 'weight' | 'text';
  readonly value: number;
  readonly limit: number;
}

/** The limit of one metric of one screen: its baseline, if it has one, else the threshold. */
export function limitOf(config: TuiFidelityConfig, screen: string, metric: string): number {
  return config.baselines[`${screen}.${metric}`] ?? config.threshold;
}

/** The metrics that `threshold` judges, and `textMinimum` for the text. */
export function violations(
  results: readonly ScreenResult[],
  config: TuiFidelityConfig,
): Violation[] {
  const found: Violation[] = [];
  for (const result of results) {
    for (const metric of ['structure', 'palette', 'background', 'color', 'weight'] as const) {
      const value = result.metrics[metric].ratio;
      const limit = limitOf(config, result.id, metric);
      if (value > limit) {
        found.push({ screen: result.id, metric, value, limit });
      }
    }
    const same = 1 - result.metrics.text.ratio;
    if (same < config.textMinimum) {
      found.push({ screen: result.id, metric: 'text', value: same, limit: config.textMinimum });
    }
  }
  return found;
}

function percent(value: number): string {
  return `${(value * 100).toFixed(2)}%`;
}

function cell(metric: Ratio): string {
  return `${percent(metric.ratio)} (${String(metric.diff)}/${String(metric.total)})`;
}

/** The report in Markdown: the table of the screens, what went over, and the top differences of each. */
export function markdown(
  results: readonly ScreenResult[],
  skipped: readonly string[],
  config: TuiFidelityConfig,
): string {
  const over = violations(results, config);
  const lines: string[] = [];
  lines.push('# TUI and mockup: fidelity (P22a)');
  lines.push('');
  lines.push(
    `Mode \`${config.mode}\`, threshold ${percent(config.threshold)} of the cells (structure, palette, background, color and weight), text floor ${percent(config.textMinimum)} of equal cells. Grid 140x42.`,
  );
  const baselines = Object.entries(config.baselines);
  if (baselines.length > 0) {
    lines.push('');
    lines.push(
      `Baselines (a limit of its own, above the threshold): ${baselines.map(([key, value]) => `${key} ${percent(value)}`).join(', ')}.`,
    );
  }
  lines.push('');
  lines.push(
    '| Screen | Structure | Palette | Background | Color | Weight | Equal text | Visible cells (mockup / TUI) |',
  );
  lines.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const result of results) {
    const { metrics } = result;
    lines.push(
      `| ${result.id} | ${cell(metrics.structure)} | ${cell(metrics.palette)} | ${cell(metrics.background)} | ${cell(metrics.color)} | ${cell(metrics.weight)} | ${percent(1 - metrics.text.ratio)} | ${String(metrics.occupancy.mockup)} / ${String(metrics.occupancy.tui)} |`,
    );
  }
  lines.push('');
  if (skipped.length > 0) {
    lines.push(`Screens of the mockup with no fixture here (not compared): ${skipped.join(', ')}.`);
    lines.push('');
  }
  if (over.length === 0) lines.push('Nothing over the limits.');
  else {
    lines.push('Over the limits:');
    for (const item of over) {
      lines.push(
        `- ${item.screen}, ${item.metric}: ${percent(item.value)} (limit ${percent(item.limit)})`,
      );
    }
  }
  for (const result of results) {
    lines.push('');
    lines.push(`## ${result.id}: ${result.title}`);
    lines.push('');
    const top = result.mismatches.slice(0, 10);
    if (top.length > 0) {
      lines.push(
        'Most frequent differences of color, background and palette (what the mockup says, what the TUI wrote):',
      );
      lines.push('');
      for (const item of top) {
        lines.push(
          `- ${String(item.count)}x ${item.what} of \`${item.classes === '' ? '(no class)' : item.classes}\`: ${item.expected} -> ${item.got} (first at row ${String(item.row)}, column ${String(item.column)})`,
        );
      }
      lines.push('');
    }
    const structure = result.rows.filter((row) => row.structure).slice(0, config.reportRows);
    if (structure.length > 0) {
      lines.push('Rows with a different frame character (all of them are in the diff file):');
      lines.push('');
      lines.push('```text');
      for (const row of structure) lines.push(...rowLines(row));
      lines.push('```');
      lines.push('');
    }
  }
  return `${lines.join('\n')}\n`;
}

function rowLines(row: ScreenResult['rows'][number]): string[] {
  const label = String(row.row).padStart(2, '0');
  return [
    `row ${label}`,
    `  mockup |${row.mockup}|`,
    `  tui    |${row.tui}|`,
    `  marks  |${row.marks}|`,
  ];
}

/** The readable diff of one screen: every row whose text is not the one of the mockup, then the style differences. */
export function diffText(result: ScreenResult): string {
  const lines: string[] = [];
  lines.push(`== ${result.id}: ${result.title}`);
  lines.push(
    `structure ${cell(result.metrics.structure)}; palette ${cell(result.metrics.palette)}; background ${cell(result.metrics.background)}; color ${cell(result.metrics.color)}; weight ${cell(result.metrics.weight)}; equal text ${percent(1 - result.metrics.text.ratio)}`,
  );
  lines.push('');
  lines.push('-- rows with a different frame character');
  for (const row of result.rows.filter((item) => item.structure)) lines.push(...rowLines(row));
  lines.push('');
  lines.push('-- rows with a different text (the others are equal)');
  for (const row of result.rows.filter((item) => !item.structure)) lines.push(...rowLines(row));
  lines.push('');
  lines.push('-- differences of color, background and weight');
  for (const item of result.mismatches) {
    lines.push(
      `${String(item.count)}x ${item.what} of ${item.classes === '' ? '(no class)' : item.classes}: ${item.expected} -> ${item.got} (first at row ${String(item.row)}, column ${String(item.column)})`,
    );
  }
  return `${lines.join('\n')}\n`;
}

/** The JSON of the run, for the artifact and for a later comparison. */
export function json(
  results: readonly ScreenResult[],
  skipped: readonly string[],
  config: TuiFidelityConfig,
): string {
  return `${JSON.stringify(
    {
      config,
      skipped,
      screens: results.map((result) => ({
        id: result.id,
        title: result.title,
        metrics: result.metrics,
        rowsWithDifferentText: result.rows.length,
      })),
      violations: violations(results, config),
    },
    null,
    2,
  )}\n`;
}
