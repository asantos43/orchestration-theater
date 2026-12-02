// SPDX-License-Identifier: MPL-2.0

/**
 * A key label as the boxes of the mockup (`.kbd`, one for each key): `Ctrl+Shift+K` is `Ctrl`,
 * `Shift`, `K`. The plus key is written `+`, so a label that ends in a plus keeps it as the last box.
 */
export function keyParts(label: string): string[] {
  if (label === '') return [];
  if (label === '+') return ['+'];
  if (label.endsWith('++')) return [...label.slice(0, -2).split('+'), '+'];
  return label.split('+');
}
