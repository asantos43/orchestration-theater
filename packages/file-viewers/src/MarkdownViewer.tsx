// SPDX-License-Identifier: MPL-2.0
// Copied-From: folder-browser src/views/MarkdownView.tsx 6e239f43492ea5c8ab3e2a161f3e8407e056fb18
// Modified: a link is handed to the host's `onOpenLink` instead of `window.fb.openExternal`; the formatted/source
// choice is the component's own state (first value from the `app.files.markdown` setting); no Tailwind, no i18n
// context, no settings store.
import { useMemo, useState, type MouseEvent } from 'react';
import type { MarkdownMode } from './config.js';
import type { ViewerLabels } from './labels.js';
import { isSafeLink, renderMarkdown } from './markdown.js';
import { SaveButton, Separator, Toolbar, ToolbarButton } from './Toolbar.js';
import { TextViewer } from './TextViewer.js';

/** A Markdown file as a page (headings, lists, tables, code), or as the text it is written in. */
export function MarkdownViewer({
  text,
  name,
  labels,
  view = 'formatted',
  wrap = false,
  onOpenLink,
  onSaveAs,
}: {
  text: string;
  name: string;
  labels: ViewerLabels;
  /** How it opens (`app.files.markdown`). */
  view?: MarkdownMode;
  /** Long lines wrap in the source view at first (`app.files.wrap`). */
  wrap?: boolean;
  /** A web or mail link was clicked. Without it a link does nothing: the package never opens an address itself. */
  onOpenLink?: (href: string) => void;
  onSaveAs?: () => void;
}) {
  const [shown, setShown] = useState<MarkdownMode>(view);
  const [wide, setWide] = useState(false);
  const html = useMemo(() => renderMarkdown(text), [text]);
  const toggle = (
    <>
      <ToolbarButton
        text={labels.markdown.formatted}
        label={labels.markdown.formattedTitle}
        pressed={shown === 'formatted'}
        onClick={() => {
          setShown('formatted');
        }}
      />
      <ToolbarButton
        text={labels.markdown.source}
        label={labels.markdown.sourceTitle}
        pressed={shown === 'source'}
        onClick={() => {
          setShown('source');
        }}
      />
      <Separator />
    </>
  );
  if (shown === 'source') {
    return (
      <TextViewer
        text={text}
        language="markdown"
        name={name}
        labels={labels}
        wrap={wrap}
        leading={toggle}
        {...(onSaveAs === undefined ? {} : { onSaveAs })}
      />
    );
  }
  const onClick = (event: MouseEvent): void => {
    const link = event.target instanceof Element ? event.target.closest('a') : null;
    if (link === null) return;
    event.preventDefault();
    const href = link.getAttribute('href');
    if (href !== null && isSafeLink(href)) onOpenLink?.(href);
  };
  return (
    <div className="fv-view">
      <Toolbar label={name}>
        {toggle}
        <ToolbarButton
          text={labels.markdown.wide}
          label={labels.markdown.wideTitle}
          pressed={wide}
          onClick={() => {
            setWide(!wide);
          }}
        />
        {onSaveAs === undefined ? null : (
          <>
            <Separator />
            <SaveButton label={labels.saveAs} onClick={onSaveAs} />
          </>
        )}
      </Toolbar>
      <div className="fv-md-scroll">
        {/* The HTML is made by marked, with raw HTML turned into text, and its links and pictures are narrowed in `markdown.ts`. */}
        <article
          className={wide ? 'fv-doc fv-wide' : 'fv-doc'}
          aria-label={labels.markdown.formatted}
          onClick={onClick}
          dangerouslySetInnerHTML={{ __html: html }}
        />
      </div>
    </div>
  );
}
