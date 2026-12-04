// SPDX-License-Identifier: MPL-2.0
import { cutToolDiffs, type NormalizedUpdate, type ToolDiff } from '@otheater/core';
import { maskSecrets } from './continuation-package.js';
import type { ToolDiffSettings } from './settings.js';

function masked(diff: ToolDiff): ToolDiff {
  // Masked as one text: a secret that spans lines (a private key) is caught whole.
  const lines = maskSecrets(diff.lines.join('\n')).split('\n');
  return { ...diff, lines: diff.lines.length === 0 ? [] : lines };
}

/**
 * The update as the log keeps it (#570 part 4, N423) [proposta]: the `diffs` of a tool call masked
 * like the output of a terminal and, under `events.tool_diff: truncated`, cut to
 * `events.tool_diff_max_lines`; under `off` they are left out. Any other update is returned as is.
 */
export function toolDiffForLog(
  update: NormalizedUpdate,
  settings: ToolDiffSettings,
): NormalizedUpdate {
  if (update.kind !== 'tool_call' && update.kind !== 'tool_call_update') return update;
  const { diffs } = update;
  if (diffs === undefined) return update;
  if (settings.mode === 'off') {
    const rest = { ...update };
    delete rest.diffs;
    return rest;
  }
  const kept = diffs.map(masked);
  return {
    ...update,
    diffs: settings.mode === 'truncated' ? cutToolDiffs(kept, settings.maxLines) : kept,
  };
}
