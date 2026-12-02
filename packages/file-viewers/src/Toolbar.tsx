// SPDX-License-Identifier: MPL-2.0
// Copied-From: folder-browser src/views/Toolbar.tsx 6e239f43492ea5c8ab3e2a161f3e8407e056fb18
// Modified: no icon font, no Tailwind and no i18n context: the buttons carry text, the words come from `labels`, and
// the zoom box is a plain `select`. The look is in styles.css.
import type { ReactNode } from 'react';
import type { ViewerLabels } from './labels.js';
import { PRESETS, formatPercent, type ZoomLimits, type ZoomMode } from './zoom.js';

export function Toolbar({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <div role="toolbar" aria-label={label} className="fv-toolbar">
      {children}
    </div>
  );
}

export function Separator() {
  return <span role="separator" aria-orientation="vertical" className="fv-sep" />;
}

export function ToolbarButton({
  text,
  label,
  onClick,
  disabled = false,
  pressed,
}: {
  /** What the button shows. */
  text: string;
  /** What it does (the tooltip and the accessible name). */
  label: string;
  onClick: () => void;
  disabled?: boolean;
  /** Present for a toggle: whether it is on. */
  pressed?: boolean;
}) {
  return (
    <button
      type="button"
      className="fv-btn"
      title={label}
      aria-label={label}
      {...(pressed === undefined ? {} : { 'aria-pressed': pressed })}
      disabled={disabled}
      onClick={onClick}
    >
      {text}
    </button>
  );
}

export function SaveButton({ label, onClick }: { label: string; onClick: () => void }) {
  return <ToolbarButton text={label} label={label} onClick={onClick} />;
}

const FIT_MODES = ['auto', 'fit-width', 'fit-page'] as const;

/** Zoom out, a box with the fit modes and the percentages, zoom in. `fit-page` is offered only when `fitPage` is. */
export function ZoomControls({
  mode,
  scale,
  labels,
  limits,
  fitPage = false,
  onMode,
  onStep,
}: {
  mode: ZoomMode;
  /** The scale the mode means now. */
  scale: number;
  labels: ViewerLabels['zoom'];
  limits: ZoomLimits;
  fitPage?: boolean;
  onMode: (mode: ZoomMode) => void;
  onStep: (direction: 1 | -1) => void;
}) {
  const fitLabels: Record<(typeof FIT_MODES)[number], string> = {
    auto: labels.auto,
    'fit-width': labels.fitWidth,
    'fit-page': labels.fitPage,
  };
  const presets = PRESETS.filter((p) => p >= limits.min && p <= limits.max);
  const value = typeof mode === 'number' ? String(mode) : mode;
  const custom = typeof mode === 'number' && !presets.includes(mode);
  return (
    <>
      <ToolbarButton
        text="−"
        label={labels.out}
        onClick={() => {
          onStep(-1);
        }}
        disabled={scale <= limits.min}
      />
      <select
        aria-label={labels.box}
        className="fv-zoom"
        value={value}
        onChange={(event) => {
          const next = event.target.value;
          if (next === 'auto' || next === 'fit-width' || next === 'fit-page') onMode(next);
          else onMode(Number(next));
        }}
      >
        {FIT_MODES.filter((m) => m !== 'fit-page' || fitPage).map((m) => (
          <option key={m} value={m}>
            {m === mode ? `${fitLabels[m]} (${formatPercent(scale)})` : fitLabels[m]}
          </option>
        ))}
        {custom ? <option value={String(mode)}>{formatPercent(mode)}</option> : null}
        {presets.map((p) => (
          <option key={p} value={String(p)}>
            {p === 1 ? `${formatPercent(p)} (${labels.actual})` : formatPercent(p)}
          </option>
        ))}
      </select>
      <ToolbarButton
        text="+"
        label={labels.in}
        onClick={() => {
          onStep(1);
        }}
        disabled={scale >= limits.max}
      />
    </>
  );
}
