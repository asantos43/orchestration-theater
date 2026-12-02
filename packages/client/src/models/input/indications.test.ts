// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it, vi } from 'vitest';
import { draftsInText } from './attachments.js';
import {
  createIndicationRegistry,
  indicationDraft,
  indicationIdsIn,
  indicationMarker,
  indicationText,
} from './indications.js';

describe('indication registry', () => {
  it('gives ids I1, I2... that are not reused after a removal', () => {
    const registry = createIndicationRegistry(() => 5);
    const first = registry.add({ kind: 'code_snippet', label: 'a.ts:1-3', content: 'x' });
    const second = registry.add({ kind: 'web_element', label: 'button.pri', content: '<b/>' });
    expect([first.id, second.id]).toEqual(['I1', 'I2']);
    registry.remove('I1');
    const third = registry.add({ kind: 'terminal_snippet', label: 'ls', content: 'a' });
    expect(third.id).toBe('I3');
    expect(registry.list().map((item) => item.id)).toEqual(['I2', 'I3']);
    expect(registry.get('I2')?.at).toBe(5);
  });

  it('notifies on add, remove and clear, and not on a no-op', () => {
    const registry = createIndicationRegistry();
    const listener = vi.fn();
    const stop = registry.subscribe(listener);
    registry.add({ kind: 'code_snippet', label: 'a', content: 'x' });
    registry.add({ kind: 'code_snippet', label: 'b', content: 'y' });
    expect(listener).toHaveBeenCalledTimes(2);
    registry.remove('I9');
    registry.clear(['I9']);
    expect(listener).toHaveBeenCalledTimes(2);
    registry.clear(['I1']);
    expect(registry.list().map((item) => item.id)).toEqual(['I2']);
    registry.clear();
    expect(registry.list()).toEqual([]);
    stop();
    registry.add({ kind: 'code_snippet', label: 'c', content: 'z' });
    expect(listener).toHaveBeenCalledTimes(4);
  });

  it('turns an indication into a text attachment that the marker in the text selects', () => {
    const registry = createIndicationRegistry();
    const one = registry.add({
      kind: 'terminal_snippet',
      label: 'pnpm test',
      detail: 'terminal 2',
      tab: 'terminal',
      content: 'FAIL a.test.ts',
    });
    const two = registry.add({ kind: 'code_snippet', label: 'b.ts:4', content: 'let x' });
    const draft = indicationDraft(one);
    expect(draft.marker).toBe('[I1]');
    expect(draft.kind).toBe('text');
    expect(draft.body).toEqual({
      text: 'I1 [terminal_snippet] pnpm test (terminal 2)\n\nFAIL a.test.ts',
      name: 'I1-terminal_snippet.txt',
    });
    expect(indicationText(two)).toBe('I2 [code_snippet] b.ts:4\n\nlet x');
    const text = `look at ${indicationMarker(one)} please`;
    expect(draftsInText(text, [indicationDraft(one), indicationDraft(two)])).toHaveLength(1);
  });

  it('finds the ids named in a text once each, in order', () => {
    expect(indicationIdsIn('see [I2], [I10] and [I2]; not [A3] or [I]')).toEqual(['I2', 'I10']);
  });
});
