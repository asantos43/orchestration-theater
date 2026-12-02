// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { keyEventToCombo, type KeyEventLike } from './key-event.js';

function event(init: Partial<KeyEventLike> & { key: string }): KeyEventLike {
  return {
    code: '',
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    metaKey: false,
    ...init,
  };
}

describe('keyEventToCombo', () => {
  it('reads Ctrl and a letter in upper case', () => {
    expect(keyEventToCombo(event({ key: 'k', code: 'KeyK', ctrlKey: true }))).toBe('Ctrl+K');
  });

  it('reads Cmd as Cmd', () => {
    expect(keyEventToCombo(event({ key: 'k', code: 'KeyK', metaKey: true }))).toBe('Cmd+K');
  });

  it('reads a symbol from the physical key when Shift changes the character', () => {
    expect(
      keyEventToCombo(event({ key: '}', code: 'BracketRight', ctrlKey: true, shiftKey: true })),
    ).toBe('Ctrl+Shift+]');
    expect(
      keyEventToCombo(event({ key: '>', code: 'Period', ctrlKey: true, shiftKey: true })),
    ).toBe('Ctrl+Shift+.');
  });

  it('reads the letter of the physical key when Option types another character (macOS)', () => {
    expect(keyEventToCombo(event({ key: '˚', code: 'KeyK', altKey: true }))).toBe('Alt+K');
  });

  it('reads a digit and the symbols of the punctuation keys', () => {
    expect(keyEventToCombo(event({ key: '3', code: 'Digit3', ctrlKey: true }))).toBe('Ctrl+3');
    expect(keyEventToCombo(event({ key: ',', code: 'Comma', ctrlKey: true }))).toBe('Ctrl+,');
    expect(keyEventToCombo(event({ key: '\\', code: 'Backslash', ctrlKey: true }))).toBe('Ctrl+\\');
    expect(keyEventToCombo(event({ key: '/', code: 'Slash', ctrlKey: true }))).toBe('Ctrl+/');
  });

  it('names the arrows, Escape and the function keys', () => {
    expect(keyEventToCombo(event({ key: 'ArrowLeft', altKey: true }))).toBe('Alt+Left');
    expect(keyEventToCombo(event({ key: 'Escape' }))).toBe('Esc');
    expect(keyEventToCombo(event({ key: 'F6', shiftKey: true }))).toBe('Shift+F6');
    expect(keyEventToCombo(event({ key: 'Backspace', ctrlKey: true, shiftKey: true }))).toBe(
      'Ctrl+Shift+Backspace',
    );
  });

  it('ignores a modifier alone', () => {
    expect(keyEventToCombo(event({ key: 'Control', ctrlKey: true }))).toBeUndefined();
    expect(keyEventToCombo(event({ key: 'Shift', shiftKey: true }))).toBeUndefined();
  });
});
