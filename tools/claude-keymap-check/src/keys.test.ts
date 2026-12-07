// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { claudeCombo, splitAccelerator } from './keys.js';

describe('claude key names', () => {
  it('turns cmd into Cmd on macOS and Ctrl elsewhere, in the canonical order', () => {
    expect(claudeCombo(['cmd', 'shift'], 'k', 'mac')).toBe('Shift+Cmd+K');
    expect(claudeCombo(['cmd', 'shift'], 'k', 'non-mac')).toBe('Ctrl+Shift+K');
  });

  it('keeps ctrl literal on both platforms', () => {
    expect(claudeCombo(['ctrl'], 'tab', 'mac')).toBe('Ctrl+Tab');
    expect(claudeCombo(['ctrl'], 'tab', 'non-mac')).toBe('Ctrl+Tab');
  });

  it('names the arrows and the plus', () => {
    expect(claudeCombo(['alt'], 'ArrowLeft', 'non-mac')).toBe('Alt+Left');
    expect(claudeCombo(['cmd'], '+', 'non-mac')).toBe('Ctrl+Plus');
  });

  it('gives nothing for a modifier it does not know', () => {
    expect(claudeCombo(['hyper'], 'k', 'mac')).toBeUndefined();
  });

  it('splits an accelerator, with the plus as the key', () => {
    expect(splitAccelerator('CmdOrCtrl+Shift+K')).toEqual({
      modifiers: ['CmdOrCtrl', 'Shift'],
      key: 'K',
    });
    expect(splitAccelerator('CmdOrCtrl++')).toEqual({ modifiers: ['CmdOrCtrl'], key: '+' });
    expect(splitAccelerator('F6')).toEqual({ modifiers: [], key: 'F6' });
  });
});
