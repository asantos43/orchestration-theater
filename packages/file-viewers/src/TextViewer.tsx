// SPDX-License-Identifier: MPL-2.0
// Copied-From: folder-browser src/views/TextView.tsx 6e239f43492ea5c8ab3e2a161f3e8407e056fb18
// Modified: a read-only text viewer over `CodeViewer`, with a wrap switch and Save As; the words come from `labels`.
import { useState, type ReactNode } from 'react';
import { CodeViewer } from './CodeViewer.js';
import type { Language } from './kind.js';
import type { ViewerLabels } from './labels.js';
import { SaveButton, Separator, Toolbar, ToolbarButton } from './Toolbar.js';

export function TextViewer({
  text,
  language,
  name,
  labels,
  wrap = false,
  onSaveAs,
  leading,
}: {
  text: string;
  language: Language;
  name: string;
  labels: ViewerLabels;
  /** Whether long lines wrap at first. */
  wrap?: boolean;
  onSaveAs?: () => void;
  /** Buttons at the start of the toolbar (the switch of a Markdown or an SVG file to its picture). */
  leading?: ReactNode;
}) {
  const [wrapped, setWrapped] = useState(wrap);
  return (
    <div className="fv-view">
      <Toolbar label={name}>
        {leading}
        <ToolbarButton
          text={labels.text.wrap}
          label={labels.text.wrapTitle}
          pressed={wrapped}
          onClick={() => {
            setWrapped(!wrapped);
          }}
        />
        {onSaveAs === undefined ? null : (
          <>
            <Separator />
            <SaveButton label={labels.saveAs} onClick={onSaveAs} />
          </>
        )}
        <span className="fv-meta">{language}</span>
      </Toolbar>
      <CodeViewer text={text} language={language} wrap={wrapped} label={name} />
    </div>
  );
}
