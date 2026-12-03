// SPDX-License-Identifier: MPL-2.0
import { useInput } from 'ink';
import { cleanup, render } from 'ink-testing-library';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_UI_SETTINGS } from '@otheater/client';
import { useChalkLevel } from '../color.test-support.js';
import { plain } from '../ink.test-support.js';
import { MouseLayer } from '../mouse/provider.js';
import { sgrReport } from '../mouse/sgr.js';
import { linkAt, ScrollList, type ListLine } from './scroll-list.js';

afterEach(cleanup);

describe('ScrollList', () => {
  it('asks for the lines of only the items the window touches, out of 5,000', () => {
    const lines = vi.fn((index: number): readonly ListLine[] => [
      { text: `row ${String(index)}a` },
      { text: `row ${String(index)}b` },
    ]);
    const view = render(
      <ScrollList count={5000} width={20} height={10} offset={0} lines={lines} />,
    );
    const frame = plain(view.lastFrame() ?? '');
    expect(frame.split('\n')).toHaveLength(10);
    expect(frame).toContain('row 4999b');
    expect(frame).not.toContain('row 4990');
    expect(lines.mock.calls.length).toBeLessThanOrEqual(10);
    view.unmount();
  });

  it('shows the marks of more above and below, and the top when scrolled to it', () => {
    const lines = (index: number): readonly ListLine[] => [{ text: `item ${String(index)}` }];
    const view = render(<ScrollList count={100} width={20} height={5} offset={10} lines={lines} />);
    const rows = plain(view.lastFrame() ?? '').split('\n');
    expect(rows).toHaveLength(5);
    expect(rows[0]?.endsWith('▲')).toBe(true);
    expect(rows[4]?.endsWith('▼')).toBe(true);
    view.unmount();
  });
});

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 30));

/** What the app always has: something that reads the keyboard, so Ink listens to the input. */
function Keys(): null {
  useInput(() => undefined);
  return null;
}

describe('the links of a list (#570)', () => {
  const row: ListLine = {
    text: 'see docs (https://x.test/d)',
    spans: [
      { text: 'see ' },
      { text: 'docs', underline: true, url: 'https://x.test/d' },
      { text: ' (', dim: true },
      { text: 'https://x.test/d', dim: true, url: 'https://x.test/d' },
      { text: ')', dim: true },
    ],
  };

  it('finds the address of the piece under a cell', () => {
    const spans = row.spans ?? [];
    expect(linkAt(spans, 0)).toBeUndefined();
    expect(linkAt(spans, 4)).toBe('https://x.test/d');
    expect(linkAt(spans, 7)).toBe('https://x.test/d');
    expect(linkAt(spans, 8)).toBeUndefined();
    expect(linkAt(spans, 12)).toBe('https://x.test/d');
    expect(linkAt(spans, 40)).toBeUndefined();
  });

  it('hands the address of a clicked link to onLink, and nothing for a click on plain text', async () => {
    const opened: string[] = [];
    const view = render(
      <MouseLayer
        mode="full"
        copy="off"
        tuning={DEFAULT_UI_SETTINGS.tuiMouse}
        terminal={{ write: () => undefined }}
      >
        <Keys />
        <ScrollList
          count={1}
          width={40}
          height={2}
          offset={0}
          anchor="top"
          lines={() => [row]}
          onLink={(url) => opened.push(url)}
        />
      </MouseLayer>,
    );
    const click = async (col: number): Promise<void> => {
      view.stdin.write(sgrReport({ action: 'press', button: 'left', col, row: 0 }));
      await settle();
      view.stdin.write(sgrReport({ action: 'release', button: 'left', col, row: 0 }));
      await settle();
    };
    await settle();
    await click(1);
    await click(5);
    await click(15);
    expect(opened).toEqual(['https://x.test/d', 'https://x.test/d']);
  });

  it('draws a row with a background to its last cell, and a link as an OSC 8 hyperlink', async () => {
    const restore = await useChalkLevel(3);
    const lines = (): readonly ListLine[] => [{ text: 'hi', background: '#182233' }, row];
    const view = render(
      <ScrollList
        count={1}
        width={20}
        height={3}
        offset={0}
        anchor="top"
        lines={lines}
        hyperlinks
      />,
    );
    const frame = view.lastFrame() ?? '';
    expect(frame).toContain('\x1b]8;id=');
    expect(frame).toContain(';https://x.test/d\x1b\\docs');
    restore();
    expect(frame.split('\n')[0]).toContain('\x1b[48;2;');
    expect(plain(frame).split('\n')[0]).toBe(`hi${' '.repeat(18)}`);
  });
});
