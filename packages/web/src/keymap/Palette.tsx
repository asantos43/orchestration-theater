// SPDX-License-Identifier: MPL-2.0
import { paletteBlocks, paletteLines, type UiPaletteItem } from '@otheater/client';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { keyParts } from './key-parts.js';

/*
 * The command palette of the mockup (`#ovl > .pal`, `docs/framework-ideas/mockup/app.html`, 9b): an
 * overlay with a search box, the list (the group in small capitals, the title, the keys at the right)
 * and the line of hints. The commands and the search are the client's (`derivePalette`,
 * `paletteBlocks`), the ones the terminal lists; this component only draws and moves.
 */

/** One line of the palette: the command or the scenario, with the word of its group. */
export interface PaletteEntry extends UiPaletteItem {
  /** The small word before the title (`Abrir`, `Layout`), already translated. */
  readonly group: string;
}

/** What the palette lists: every command and scenario, or only the scenarios (the search of `navigation.search`). */
export type PaletteMode = 'commands' | 'scenarios';

export interface PaletteProps {
  readonly open: boolean;
  readonly mode: PaletteMode;
  readonly entries: readonly PaletteEntry[];
  /** Runs the chosen line (the palette is already closed). */
  readonly onRun: (entry: PaletteEntry) => void;
  readonly onClose: () => void;
}

export function Palette(props: PaletteProps) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const { open, entries } = props;

  // The mockup clears the search and goes to the first line each time it opens.
  useEffect(() => {
    if (!open) return;
    setQuery('');
    setSelected(0);
    input.current?.focus();
  }, [open, props.mode]);

  const lines = useMemo(
    () => (open ? (paletteLines(paletteBlocks(entries, query, 'flat')) as PaletteEntry[]) : []),
    [open, entries, query],
  );
  const current = Math.min(selected, Math.max(0, lines.length - 1));

  useEffect(() => {
    const row = list.current?.querySelector('.pal-i.on');
    if (row instanceof HTMLElement && typeof row.scrollIntoView === 'function') {
      row.scrollIntoView({ block: 'nearest' });
    }
  }, [current, lines]);

  const run = (index: number) => {
    const entry = lines[index];
    if (entry === undefined) return;
    props.onClose();
    props.onRun(entry);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setSelected(Math.min(lines.length - 1, current + 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setSelected(Math.max(0, current - 1));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      run(current);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      props.onClose();
    }
  };

  const rowAt = (event: MouseEvent<HTMLDivElement>): number | undefined => {
    const row = (event.target as Element).closest('[data-pal]');
    return row instanceof HTMLElement ? Number(row.dataset.pal) : undefined;
  };

  return (
    <div
      className={open ? 'ovl on' : 'ovl'}
      id="ovl"
      onClick={(event) => {
        if (event.target === event.currentTarget) props.onClose();
      }}
    >
      <div className="pal" role="dialog" aria-label={t('palette.title')}>
        <input
          id="pal-q"
          ref={input}
          value={query}
          placeholder={t(
            props.mode === 'scenarios' ? 'palette.placeholderScenarios' : 'palette.placeholder',
          )}
          aria-label={t('palette.searchLabel')}
          autoComplete="off"
          onChange={(event) => {
            setQuery(event.target.value);
            setSelected(0);
          }}
          onKeyDown={onKeyDown}
        />
        <div
          className="pal-l"
          id="pal-l"
          ref={list}
          role="listbox"
          onClick={(event) => {
            const index = rowAt(event);
            if (index !== undefined) run(index);
          }}
          onMouseMove={(event) => {
            const index = rowAt(event);
            if (index !== undefined && index !== current) setSelected(index);
          }}
        >
          {!open ? null : lines.length === 0 ? (
            <div className="pal-e">{t('palette.empty')}</div>
          ) : (
            lines.map((entry, index) => (
              <div
                key={entry.id}
                className={index === current ? 'pal-i on' : 'pal-i'}
                data-pal={index}
                data-id={entry.id}
                role="option"
                aria-selected={index === current}
              >
                <small>{entry.group}</small>
                <span>{entry.title}</span>
                {entry.right === '' ? null : (
                  <span className="keys" style={{ marginLeft: 'auto' }}>
                    {keyParts(entry.right).map((part, at) => (
                      <span key={at} className="kbd">
                        {part}
                      </span>
                    ))}
                  </span>
                )}
              </div>
            ))
          )}
        </div>
        <div className="pal-f">
          <span>{t('palette.hintMove')}</span>
          <span>{t('palette.hintRun')}</span>
          <span>{t('palette.hintClose')}</span>
        </div>
      </div>
    </div>
  );
}
