// SPDX-License-Identifier: MPL-2.0
import { useTranslation } from 'react-i18next';

/*
 * The stage of the About screen (Phase 13, P12): the stage curtain in HTML and CSS (the art of the
 * TUI, N404, redrawn), with the sign OTHEATER lit behind it. The two halves of the curtain slide
 * to the sides when the screen has the class `play` (see `styles/about.css`); with no `play` the
 * curtain is already open. The sign is an SVG of pixels, built from the same 6 x 8 letters the TUI
 * draws, joined by two empty pixels.
 */

const FONT: Readonly<Record<string, readonly string[]>> = {
  O: ['.####.', '##..##', '##..##', '##..##', '##..##', '##..##', '##..##', '.####.'],
  T: ['######', '######', '..##..', '..##..', '..##..', '..##..', '..##..', '..##..'],
  H: ['##..##', '##..##', '##..##', '######', '######', '##..##', '##..##', '##..##'],
  E: ['######', '##....', '##....', '#####.', '##....', '##....', '##....', '######'],
  A: ['.####.', '##..##', '##..##', '######', '##..##', '##..##', '##..##', '##..##'],
  R: ['#####.', '##..##', '##..##', '#####.', '####..', '##.##.', '##..##', '##..##'],
};

/** The word of the sign, as the page and the TUI both write it. */
export const SIGN_WORD = 'OTHEATER';

/** The runs of lit pixels of the sign: one rectangle per run, row by row. Pure, for the test. */
export function signRuns(word: string = SIGN_WORD): { x: number; y: number; width: number }[] {
  const runs: { x: number; y: number; width: number }[] = [];
  for (let y = 0; y < 8; y += 1) {
    const row = Array.from(word)
      .map((letter) => FONT[letter]?.[y] ?? '......')
      .join('..');
    for (const match of row.matchAll(/#+/g)) {
      runs.push({ x: match.index, y, width: match[0].length });
    }
  }
  return runs;
}

const RUNS = signRuns();
/** The viewBox width: 8 letters of 6 pixels and 7 gaps of 2. */
const SIGN_WIDTH = 62;

function Sign() {
  return (
    <svg
      className="sob-sign"
      viewBox={`0 0 ${String(SIGN_WIDTH)} 8`}
      role="img"
      aria-label={SIGN_WORD}
      shapeRendering="crispEdges"
    >
      <defs>
        <linearGradient
          id="sob-gr"
          gradientUnits="userSpaceOnUse"
          x1="0"
          y1="0"
          x2={SIGN_WIDTH}
          y2="0"
        >
          <stop offset="0" style={{ stopColor: 'var(--sob-gold)' }} />
          <stop offset=".55" style={{ stopColor: 'var(--sob-rose)' }} />
          <stop offset="1" style={{ stopColor: 'var(--sob-lilac)' }} />
        </linearGradient>
      </defs>
      <g className="sh" transform="translate(.28 .34)">
        {RUNS.map((run) => (
          <rect
            key={`${String(run.x)}-${String(run.y)}`}
            x={run.x}
            y={run.y}
            width={run.width}
            height="1"
          />
        ))}
      </g>
      <g fill="url(#sob-gr)">
        {RUNS.map((run) => (
          <rect
            key={`${String(run.x)}-${String(run.y)}`}
            x={run.x}
            y={run.y}
            width={run.width}
            height="1"
          />
        ))}
      </g>
    </svg>
  );
}

export function AboutStage() {
  const { t } = useTranslation();
  return (
    <div className="sob-stage" role="group" aria-label={t('about.stageLabel')}>
      <div className="sob-light" />
      <Sign />
      <div className="sob-nm">{t('about.name')}</div>
      <div className="sob-tg">{t('about.tagline')}</div>
      <div className="sob-cur l" />
      <div className="sob-cur r" />
      <div className="sob-val" />
      <div className="sob-floor" />
    </div>
  );
}
