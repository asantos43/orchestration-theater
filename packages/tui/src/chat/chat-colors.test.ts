// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { chatColor, chatColors } from './chat-colors.js';
import { TOKEN } from '../layout/theme.js';
import type { ListLine } from '../layout/scroll-list.js';

/** The colours of the chat under `ui.chat.colors` (issue #570, N422). */

const lines: readonly ListLine[] = [
  {
    text: 'you  hi',
    background: TOKEN.youBackground,
    spans: [
      { text: 'you', color: TOKEN.accent, bold: true, background: TOKEN.youBackground },
      { text: '  hi', dim: true, color: TOKEN.dim, background: TOKEN.youBackground },
    ],
  },
  { text: '$ ls', color: TOKEN.hint, background: TOKEN.codeBackground, dim: true },
];

describe('chatColor', () => {
  it('keeps the colour in auto, drops it in mono and strengthens a weak one in high-contrast', () => {
    expect(chatColor('auto', TOKEN.dim)).toBe(TOKEN.dim);
    expect(chatColor('mono', TOKEN.ok)).toBeUndefined();
    expect(chatColor('high-contrast', TOKEN.dim)).toBe(TOKEN.strong);
    expect(chatColor('high-contrast', TOKEN.youBackground)).toBe(TOKEN.selected);
    expect(chatColor('high-contrast', TOKEN.ok)).toBe(TOKEN.ok);
    expect(chatColor('high-contrast', undefined)).toBeUndefined();
  });
});

describe('chatColors', () => {
  it('returns the rows as they are in auto', () => {
    expect(chatColors(lines, 'auto')).toBe(lines);
  });

  it('takes out every colour and background in mono and keeps bold and dim', () => {
    const [first, second] = chatColors(lines, 'mono');
    expect(first).toEqual({
      text: 'you  hi',
      spans: [
        { text: 'you', bold: true },
        { text: '  hi', dim: true },
      ],
    });
    expect(second).toEqual({ text: '$ ls', dim: true });
  });

  it('drops the faded text and draws the stronger colours in high-contrast', () => {
    const [first, second] = chatColors(lines, 'high-contrast');
    expect(first?.background).toBe(TOKEN.selected);
    expect(first?.spans?.[1]).toEqual({
      text: '  hi',
      dim: false,
      color: TOKEN.strong,
      background: TOKEN.selected,
    });
    expect(second).toEqual({
      text: '$ ls',
      dim: false,
      color: TOKEN.strong,
      background: TOKEN.keyBackground,
    });
  });
});
