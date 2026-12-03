// SPDX-License-Identifier: MPL-2.0
import type { DiffFile, UnifiedDiffLine } from '@otheater/client';
import { SAMPLE_CHANGE_FILES, type SampleChangeFile } from '../../sample.js';
import { DiffViewer } from './DiffViewer.js';

/**
 * The "Changes" tab in the `sample` data mode: the "3. Mudanças" screen of the mockup, with its three
 * example files (one hunk each, the numbers of the lines worked out as the mockup does). The view
 * starts unified, as the mockup does; nothing goes to a daemon, and a comment still reaches the
 * tray of the chat.
 */

/** The example file as the client reads a real one: lines with their numbers, and one hunk. */
function fileOf(sample: SampleChangeFile): DiffFile {
  let oldNo = sample.start[0];
  let newNo = sample.start[1];
  const lines = sample.lines.map(([sign, text]): UnifiedDiffLine => {
    if (sign === '+') return { kind: 'add', text, newNo: newNo++ };
    if (sign === '-') return { kind: 'del', text, oldNo: oldNo++ };
    return { kind: 'ctx', text, oldNo: oldNo++, newNo: newNo++ };
  });
  const oldCount = lines.filter((line) => line.kind !== 'add').length;
  const newCount = lines.filter((line) => line.kind !== 'del').length;
  return {
    path: sample.path,
    oldPath: undefined,
    status: sample.isNew ? 'added' : 'modified',
    binary: false,
    // The figures of the whole file, as the mockup shows them; the hunk is a summary of it.
    added: sample.added,
    removed: sample.removed,
    hunks: [
      {
        header: `@@ -${String(sample.start[0])},${String(oldCount)} +${String(sample.start[1])},${String(newCount)} @@`,
        oldStart: sample.start[0],
        oldCount,
        newStart: sample.start[1],
        newCount,
        lines,
      },
    ],
  };
}

const SAMPLE_FILES: readonly DiffFile[] = SAMPLE_CHANGE_FILES.map(fileOf);

export function SampleChanges() {
  return <DiffViewer files={SAMPLE_FILES} defaultView="unified" summary />;
}
