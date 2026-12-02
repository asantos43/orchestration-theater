// SPDX-License-Identifier: MPL-2.0
// Copied-From: folder-browser src/views/CodeView.tsx 6e239f43492ea5c8ab3e2a161f3e8407e056fb18
// Modified: only the read-only part is kept (the editor, history, find and the Format button are gone); the colours are
// `tok-*` classes of styles.css; no `window.fb`, no i18n context, no per-tab state.
import { syntaxHighlighting } from '@codemirror/language';
import { EditorState, type Extension } from '@codemirror/state';
import { EditorView, lineNumbers } from '@codemirror/view';
import { useEffect, useRef } from 'react';
import { classHighlighter, languageExtension } from './highlight.js';
import type { Language } from './kind.js';

/**
 * A text or source file, read-only, with numbered lines and the colours of its language. It is selectable and
 * copyable, and it never changes the text.
 */
export function CodeViewer({
  text,
  language,
  wrap = false,
  label,
}: {
  text: string;
  language: Language;
  /** Long lines wrap instead of scrolling sideways. */
  wrap?: boolean;
  /** The accessible name of the text area (the file's name). */
  label: string;
}) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const parent = host.current;
    if (parent === null) return;
    const extensions: Extension[] = [
      lineNumbers(),
      EditorState.readOnly.of(true),
      EditorView.contentAttributes.of({ 'aria-readonly': 'true', 'aria-label': label }),
      syntaxHighlighting(classHighlighter),
      languageExtension(language),
    ];
    if (wrap) extensions.push(EditorView.lineWrapping);
    const view = new EditorView({ parent, state: EditorState.create({ doc: text, extensions }) });
    return () => {
      view.destroy();
    };
  }, [text, language, wrap, label]);
  return <div ref={host} className="fv-code-host" />;
}
