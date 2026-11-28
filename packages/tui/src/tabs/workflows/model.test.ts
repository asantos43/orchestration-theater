// SPDX-License-Identifier: MPL-2.0
import { ApiRequestError } from '@otheater/client';
import type { ApiWorkflowVersion } from '@otheater/protocol';
import { describe, expect, it } from 'vitest';
import { createEditor } from '../../input/editor.js';
import {
  activeOf,
  checkYaml,
  cursorPosition,
  definitionYaml,
  editKey,
  elsewhereOf,
  issueText,
  issuesOfError,
  libraryChangeOf,
  markedLines,
  newWorkflowYaml,
  newline,
  nextIssue,
  OWN_CHANGE_MS,
  OwnChanges,
  requireApprovalOf,
  scrollLeft,
  scrollTop,
  sortVersions,
  typedChunk,
  versionRow,
  workflowIds,
  type EditorIssue,
} from './model.js';

const t = (key: string): string => key;

/** The item at the index, or a failure of the test (no non-null assertion in this repository). */
function at<T>(list: readonly T[] | undefined, index: number): T {
  const found = list?.[index];
  if (found === undefined) throw new Error(`no item at ${String(index)}`);
  return found;
}

const HASH = `sha256:${'a'.repeat(64)}`;

function entry(workflowId: string, version: string, seq: number, state = 'inactive') {
  return {
    workflowId,
    version,
    seq,
    hash: HASH,
    source: 'user',
    packageId: null,
    state,
    createdAt: 1,
    updatedAt: 1,
    activatedAt: null,
  } as unknown as ApiWorkflowVersion;
}

const OPTIONS = { indent: 2, page: 5 };

describe('the library', () => {
  it('puts the newest version of each workflow first, and the workflows in order', () => {
    const sorted = sortVersions([
      entry('b', '1.0.0', 1),
      entry('a', '1.2.0', 3),
      entry('a', '1.10.0', 4),
      entry('a', '0.9.0', 2),
    ]);
    expect(sorted.map((v) => `${v.workflowId} ${v.version}`)).toEqual([
      'a 1.10.0',
      'a 1.2.0',
      'a 0.9.0',
      'b 1.0.0',
    ]);
  });

  it('finds the active version, lists the workflows and writes the row of a version', () => {
    const list = [entry('a', '1.0.0', 1), entry('a', '1.1.0', 2, 'active'), entry('b', '1.0.0', 3)];
    expect(activeOf(list, 'a')?.version).toBe('1.1.0');
    expect(activeOf(list, 'b')).toBeUndefined();
    expect(workflowIds(list)).toEqual(['a', 'b']);
    expect(versionRow(entry('a', '1.1.0', 2, 'active'), t)).toBe(
      'a  1.1.0  workflows.state.active',
    );
    expect(versionRow(entry('a', '1.0.0', 1), t)).toBe('a  1.0.0');
  });
});

describe('a new definition', () => {
  it('is a text the validator accepts as it is', () => {
    const text = newWorkflowYaml([], t);
    expect(text.startsWith('# workflows.template.comment\n')).toBe(true);
    const checked = checkYaml(text);
    expect(checked.ok).toBe(true);
    expect(checked.workflow).toEqual({ id: 'my-workflow', version: '0.1.0' });
  });

  it('takes an id the library does not have', () => {
    expect(newWorkflowYaml(['my-workflow'], t)).toContain('id: my-workflow-2\n');
    expect(newWorkflowYaml(['my-workflow', 'my-workflow-2'], t)).toContain('id: my-workflow-3\n');
  });

  it('writes a saved definition back as a text that checks again', () => {
    const first = checkYaml(newWorkflowYaml([], t));
    expect(first.ok).toBe(true);
    const definition = {
      id: 'x',
      version: '1.0.0',
      engine: '>=1 <2',
      nodes: { read: { step: 'fetch_issue' } },
      edges: ['read -> done'],
    };
    const text = definitionYaml(definition);
    expect(checkYaml(text).workflow).toEqual({ id: 'x', version: '1.0.0' });
  });
});

describe('the check of the text', () => {
  it('points a problem of the definition at its line and column, with its path', () => {
    const text = newWorkflowYaml([], t).replace('read -> done', 'read -> nowhere');
    const checked = checkYaml(text);
    expect(checked.ok).toBe(false);
    expect(checked.stage).toBe('definition');
    expect(checked.errors).toBe(1);
    expect(checked.issues[0]).toMatchObject({
      severity: 'error',
      path: 'edges[0]',
      code: 'unknown_target',
      line: 9,
      column: 5,
    });
    expect(issueText(at(checked.issues, 0))).toBe(
      '9:5  edges[0]: no node nowhere (the ends are done, cancelled, failed)',
    );
  });

  it('points a problem of the YAML itself at its line, with no path', () => {
    const checked = checkYaml(newWorkflowYaml([], t).replace('nodes:', 'nodes: ['));
    expect(checked.stage).toBe('yaml');
    expect(checked.ok).toBe(false);
    expect(checked.issues.length).toBeGreaterThan(0);
    expect(checked.issues[0]).toMatchObject({ path: '', code: 'yaml', line: 7 });
    expect(issueText(at(checked.issues, 0))).toMatch(/^7:\d+ {2}\S/);
  });

  it('says what a text is only when it is valid', () => {
    expect(checkYaml('id: x').workflow).toBeUndefined();
    expect(checkYaml('').ok).toBe(false);
  });

  it('reads the approval rule of the configuration the way the validator takes it', () => {
    expect(requireApprovalOf(undefined)).toBeUndefined();
    expect(requireApprovalOf({})).toBeUndefined();
    expect(requireApprovalOf({ workflows: { security: { require_approval: 'none' } } })).toEqual(
      [],
    );
    expect(
      requireApprovalOf({
        workflows: { security: { require_approval: ['push', 'bogus', 'label'] } },
      }),
    ).toEqual(['push', 'label']);
    expect(requireApprovalOf({ workflows: { security: { require_approval: 7 } } })).toBeUndefined();
  });

  it('reads the issues of a refused save, and nothing from another error', () => {
    const refused = new ApiRequestError({
      status: 400,
      body: {
        code: 'invalid_input',
        message: 'the definition is not valid',
        details: {
          issues: [
            {
              path: 'nodes.read.step',
              code: 'unknown_step',
              message: 'no step type x',
              line: 7,
              column: 11,
            },
            { path: 'engine', code: 'engine', message: 'not this engine' },
            { nope: true },
          ],
        },
      },
    } as never);
    const issues = issuesOfError(refused);
    expect(issues).toEqual([
      {
        severity: 'error',
        path: 'nodes.read.step',
        code: 'unknown_step',
        message: 'no step type x',
        line: 7,
        column: 11,
      },
      {
        severity: 'error',
        path: 'engine',
        code: 'engine',
        message: 'not this engine',
        line: undefined,
        column: undefined,
      },
    ]);
    expect(issueText(at(issues, 1))).toBe('engine: not this engine');
    const conflict = new ApiRequestError({
      status: 409,
      body: { code: 'conflict', message: 'x' },
    } as never);
    expect(issuesOfError(conflict)).toBeUndefined();
    expect(issuesOfError(new Error('x'))).toBeUndefined();
    const empty = new ApiRequestError({
      status: 400,
      body: { code: 'invalid_input', message: 'x', details: { issues: [] } },
    } as never);
    expect(issuesOfError(empty)).toBeUndefined();
  });
});

describe('the issues in the text', () => {
  const issues: EditorIssue[] = [
    { severity: 'warning', path: 'a', code: 'w', message: 'w', line: 2, column: 1 },
    { severity: 'error', path: 'b', code: 'e', message: 'e', line: 2, column: 3 },
    { severity: 'error', path: 'c', code: 'e', message: 'e', line: 4, column: 2 },
    { severity: 'error', path: 'd', code: 'e', message: 'e' },
  ];
  const text = 'one\ntwo two\nthree\nfour';

  it('marks the lines with the worst severity of each, and skips an issue with no place', () => {
    const marks = markedLines(issues);
    expect([...marks.entries()]).toEqual([
      [2, 'error'],
      [4, 'error'],
    ]);
  });

  it('goes to the next issue after the cursor, and wraps around', () => {
    // From the start: the first place is line 2 column 1.
    expect(nextIssue(text, 0, issues)).toBe(4);
    // From line 2 column 1: the next is line 2 column 3.
    expect(nextIssue(text, 4, issues)).toBe(6);
    // After it: line 4 column 2.
    expect(nextIssue(text, 6, issues)).toBe(text.indexOf('four') + 1);
    // After the last one: back to the first.
    expect(nextIssue(text, text.length, issues)).toBe(4);
    expect(nextIssue(text, 0, [{ ...at(issues, 3) }])).toBeUndefined();
  });

  it('keeps the place inside the text when the issue is beyond it', () => {
    const at = nextIssue('ab\ncd', 0, [
      { severity: 'error', path: '', code: 'e', message: 'e', line: 9, column: 9 },
    ]);
    expect(at).toBe('ab\ncd'.length);
  });

  it('says where the cursor is, from 1', () => {
    expect(cursorPosition('ab\ncd', 0)).toEqual({ line: 1, column: 1 });
    expect(cursorPosition('ab\ncd', 2)).toEqual({ line: 1, column: 3 });
    expect(cursorPosition('ab\ncd', 4)).toEqual({ line: 2, column: 2 });
  });
});

describe('the editing keys', () => {
  it('takes a plain key as text, and a paste whole, with its lines', () => {
    const start = createEditor('');
    expect(editKey(start, 'A', 'a', OPTIONS)?.text).toBe('a');
    expect(editKey(start, 'Space', ' ', OPTIONS)?.text).toBe(' ');
    const pasted = editKey(start, undefined, '\x1b[200~a: 1\r\nb: 2\x1b[201~', OPTIONS);
    expect(pasted?.text).toBe('a: 1\nb: 2');
    expect(typedChunk('a\tb', 2)).toBe('a  b');
  });

  it('does not take a control key as text', () => {
    expect(typedChunk('\x01', 2)).toBeUndefined();
    expect(typedChunk('\x1b[Z', 2)).toBeUndefined();
    expect(typedChunk('', 2)).toBeUndefined();
    expect(editKey(createEditor('x'), 'Ctrl+Q', '\x11', OPTIONS)).toBeUndefined();
    expect(editKey(createEditor('x'), 'F7', '\x1b[18~', OPTIONS)).toBeUndefined();
  });

  it('keeps the indentation on Enter and goes one level deeper after a colon', () => {
    const at = (text: string) => createEditor(text);
    expect(newline(at('a:'), 2).text).toBe('a:\n  ');
    expect(newline(at('  a: 1'), 2).text).toBe('  a: 1\n  ');
    expect(newline(at('  a:'), 4).text).toBe('  a:\n      ');
    expect(editKey(at('x'), 'Enter', '\r', OPTIONS)?.text).toBe('x\n');
  });

  it('Tab goes to the next stop and Shift+Tab takes a level off the line', () => {
    expect(editKey(createEditor('a'), 'Tab', '\t', OPTIONS)?.text).toBe('a ');
    expect(editKey(createEditor(' '), 'Tab', '\t', OPTIONS)?.text).toBe('  ');
    const out = editKey(createEditor('    a: 1'), 'Shift+Tab', '\x1b[Z', OPTIONS);
    expect(out?.text).toBe('  a: 1');
    expect(out?.cursor).toBe('  a: 1'.length);
    const same = createEditor('a');
    expect(editKey(same, 'Shift+Tab', '\x1b[Z', OPTIONS)).toBe(same);
  });

  it('moves, deletes and cuts like the other text boxes', () => {
    const base = { text: 'one two\nthree', cursor: 7, killed: '' };
    expect(editKey(base, 'Home', '', OPTIONS)?.cursor).toBe(0);
    expect(editKey({ ...base, cursor: 0 }, 'End', '', OPTIONS)?.cursor).toBe(7);
    expect(editKey(base, 'Down', '', OPTIONS)?.cursor).toBeGreaterThan(7);
    expect(editKey(base, 'Left', '', OPTIONS)?.cursor).toBe(6);
    expect(editKey(base, 'Ctrl+Home', '', OPTIONS)?.cursor).toBe(0);
    expect(editKey(base, 'Ctrl+End', '', OPTIONS)?.cursor).toBe(base.text.length);
    expect(editKey(base, 'Backspace', '', OPTIONS)?.text).toBe('one tw\nthree');
    expect(editKey({ ...base, cursor: 3 }, 'Delete', '', OPTIONS)?.text).toBe('onetwo\nthree');
    const cut = editKey({ ...base, cursor: 3 }, 'Ctrl+K', '', OPTIONS);
    expect(cut?.text).toBe('one\nthree');
    expect(editKey(cut ?? base, 'Ctrl+Y', '', OPTIONS)?.text).toBe('one two\nthree');
    expect(editKey({ ...base, cursor: 7 }, 'Ctrl+W', '', OPTIONS)?.text).toBe('one \nthree');
  });

  it('pages by the rows of the text area', () => {
    const text = Array.from({ length: 30 }, (_, n) => `l${String(n)}`).join('\n');
    const down = editKey({ text, cursor: 0, killed: '' }, 'PageDown', '', { indent: 2, page: 5 });
    expect(cursorPosition(text, down?.cursor ?? 0).line).toBe(6);
    const up = editKey(down ?? createEditor(''), 'PageUp', '', { indent: 2, page: 5 });
    expect(up?.cursor).toBe(0);
  });
});

describe('the scroll', () => {
  it('moves the window the least that keeps the cursor line in it', () => {
    expect(scrollTop(0, 3, 10, 50)).toBe(0);
    expect(scrollTop(0, 10, 10, 50)).toBe(1);
    expect(scrollTop(20, 5, 10, 50)).toBe(5);
    expect(scrollTop(40, 49, 10, 50)).toBe(40);
    expect(scrollTop(45, 49, 10, 50)).toBe(40);
    expect(scrollTop(0, 0, 10, 4)).toBe(0);
  });

  it('shows the column of the cursor on a long line', () => {
    expect(scrollLeft(5, 20)).toBe(0);
    expect(scrollLeft(19, 20)).toBe(0);
    expect(scrollLeft(20, 20)).toBe(1);
    expect(scrollLeft(100, 20)).toBe(81);
  });
});

describe('the library changed (P10e)', () => {
  const payload = { workflowId: 'triage', version: '1.0.0', change: 'activated', source: 'user' };

  it('reads the payload of workflow.library.changed, and refuses what is not one', () => {
    expect(libraryChangeOf(payload)).toEqual({
      workflowId: 'triage',
      version: '1.0.0',
      change: 'activated',
    });
    expect(libraryChangeOf({ ...payload, change: 'replaced' })).toMatchObject({
      change: 'replaced',
    });
    expect(libraryChangeOf(null)).toBeUndefined();
    expect(libraryChangeOf('triage')).toBeUndefined();
    expect(libraryChangeOf({ ...payload, change: 'saved' })).toBeUndefined();
    expect(libraryChangeOf({ ...payload, workflowId: '' })).toBeUndefined();
    expect(libraryChangeOf({ ...payload, version: 1 })).toBeUndefined();
  });

  it('knows the changes of the tab itself for a while, per version', () => {
    let now = 1_000;
    const own = new OwnChanges(() => now);
    expect(own.has('triage', '1.0.0')).toBe(false);
    own.mark('triage', '1.0.0');
    expect(own.has('triage', '1.0.0')).toBe(true);
    expect(own.has('triage', '1.1.0')).toBe(false);
    expect(own.has('review', '1.0.0')).toBe(false);
    now += OWN_CHANGE_MS - 1;
    expect(own.has('triage', '1.0.0')).toBe(true);
    now += 2;
    expect(own.has('triage', '1.0.0')).toBe(false);
  });

  it('says a change concerns the editor when the workflow is the one under edit', () => {
    const change = { workflowId: 'triage', version: '1.1.0', change: 'installed' } as const;
    expect(elsewhereOf(change, { id: 'triage', version: '1.0.0' }, undefined)).toEqual({
      ...change,
      originRemoved: false,
    });
    expect(elsewhereOf(change, { id: 'review', version: '1.0.0' }, 'triage')).toBeUndefined();
    // A new text that was never saved: the id the text names now.
    expect(elsewhereOf(change, undefined, 'triage')?.workflowId).toBe('triage');
    expect(elsewhereOf(change, undefined, 'other')).toBeUndefined();
    expect(elsewhereOf(change, undefined, undefined)).toBeUndefined();
  });

  it('marks the removal of the very version that was opened', () => {
    const removed = { workflowId: 'triage', version: '1.0.0', change: 'removed' } as const;
    expect(elsewhereOf(removed, { id: 'triage', version: '1.0.0' }, undefined)?.originRemoved).toBe(
      true,
    );
    expect(elsewhereOf(removed, { id: 'triage', version: '1.1.0' }, undefined)?.originRemoved).toBe(
      false,
    );
    expect(elsewhereOf(removed, undefined, 'triage')?.originRemoved).toBe(false);
  });
});
