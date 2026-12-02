// SPDX-License-Identifier: MPL-2.0
import { Box } from 'ink';
import type { ReactNode } from 'react';
import { Text } from '../layout/themed-text.js';
import type { ArtCell, ArtGrid } from './art.js';
import { styleOf, type AboutPaint } from './color.js';

/** A row of the art as runs: consecutive cells of one class are one piece of text. */
export function artRuns(row: readonly ArtCell[]): { text: string; k: ArtCell['k'] }[] {
  const runs: { text: string; k: ArtCell['k'] }[] = [];
  for (const cell of row) {
    const last = runs[runs.length - 1];
    if (last?.k === cell.k) last.text += cell.c;
    else runs.push({ text: cell.c, k: cell.k });
  }
  return runs;
}

/** The art of the curtain, painted under `paint` (`ui.about.color`). */
export function ArtView(props: { readonly grid: ArtGrid; readonly paint: AboutPaint }): ReactNode {
  const width = props.grid[0]?.length ?? 0;
  return (
    <Box flexDirection="column" width={width} flexShrink={0}>
      {props.grid.map((row, y) => (
        <Text key={y} wrap="truncate">
          {artRuns(row).map((run, index) => {
            const style = styleOf(run.k, props.paint);
            return (
              <Text
                key={index}
                {...(style.color === undefined ? {} : { color: style.color })}
                bold={style.bold === true}
                dimColor={style.dim === true}
              >
                {run.text}
              </Text>
            );
          })}
        </Text>
      ))}
    </Box>
  );
}
