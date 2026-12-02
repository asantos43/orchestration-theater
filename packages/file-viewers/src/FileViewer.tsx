// SPDX-License-Identifier: MPL-2.0
// Copied-From: folder-browser src/views/FileView.tsx 6e239f43492ea5c8ab3e2a161f3e8407e056fb18
// Modified: the choice of viewer is made here from a `FileSource` (stat, then read) instead of from the bytes the
// Electron shell gave; only text and code, image, PDF and Markdown are shown; a file from outside the worktree goes
// to the isolated frame by the `external` setting; no `window.fb`, no Tailwind, no i18n context.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { resolveSettings, limitsOf, initialZoom, type ViewerSettings } from './config.js';
import { ImageViewer } from './ImageViewer.js';
import { canProbe, classify, looksLikeText, type Classification, type Language } from './kind.js';
import { fill, mergeLabels, type PartialLabels, type ViewerLabels } from './labels.js';
import { MarkdownViewer } from './MarkdownViewer.js';
import { PdfViewer, type PdfConfig } from './PdfViewer.js';
import { SandboxFrame } from './SandboxFrame.js';
import { baseName, type FileOrigin, type FileSource, type FileStat } from './source.js';
import { imageDataUrl, imageFrame, markdownFrame, textFrame, type FrameTheme } from './frame.js';
import { TextViewer } from './TextViewer.js';
import { SaveButton, Separator, Toolbar, ToolbarButton } from './Toolbar.js';
import { formatBytes } from './zoom.js';

/**
 * A situation the viewer meets that is worth more than a line in a log. The package has no log and no event bus: it
 * hands each one to `onNotice`, and the host turns it into a protocol event (the list is in docs/32, "Feito no P12a").
 */
export type ViewerNoticeCode =
  /** A file from outside the worktree is shown in the isolated frame. */
  | 'external-framed'
  /** A file from outside the worktree is not shown (`external: 'block'`). */
  | 'external-blocked'
  /** A PDF from outside the worktree is not drawn (the frame cannot draw it). */
  | 'external-pdf-blocked'
  /** A file is over the size limit. */
  | 'too-large'
  /** A file of a kind this package does not show (Office, media, font, archive, binary, unknown). */
  | 'unsupported'
  /** The source could not give the file. */
  | 'read-failed';

export interface ViewerNotice {
  code: ViewerNoticeCode;
  path: string;
  origin: FileOrigin;
  /** The reason for `unsupported` (`document`, `media`...), or the message of a `read-failed`. */
  detail?: string;
}

interface Loaded {
  status: 'ready';
  stat: FileStat;
  classification: Classification;
  /** The file's bytes, or null when the viewer will not show them (unsupported, blocked, or a PDF outside the worktree). */
  bytes: Uint8Array | null;
}
type State = { status: 'loading' } | { status: 'failed'; message: string } | Loaded;

export interface FileViewerProps {
  source: FileSource;
  /** The path to open, in the source's own terms. */
  path: string;
  /** The words, in the host's language: any subset of `ViewerLabels` (the English defaults fill the rest). */
  labels?: PartialLabels;
  /** The settings (`app.files.*`), any subset (the defaults fill the rest; see `settingsFromConfig`). */
  settings?: Partial<ViewerSettings>;
  /** What pdf.js needs from the host. Without it a PDF is not drawn (the message says so). */
  pdf?: PdfConfig;
  /** Save As: the host does the saving (a download, a dialog), the package only asks. Without it there is no button. */
  onSaveAs?: (path: string) => void;
  /** A web or mail link of a Markdown file was clicked. Without it a link does nothing. */
  onOpenLink?: (href: string) => void;
  /** See `ViewerNotice`. */
  onNotice?: (notice: ViewerNotice) => void;
}

const decode = (bytes: Uint8Array): string => new TextDecoder('utf-8').decode(bytes);

function Message({
  text,
  labels,
  onSaveAs,
  role = 'status',
}: {
  text: string;
  labels: ViewerLabels;
  onSaveAs?: () => void;
  role?: 'status' | 'alert';
}) {
  return (
    <div className="fv-view">
      <p className="fv-note" role={role}>
        {text}
      </p>
      {onSaveAs === undefined ? null : (
        <Toolbar>
          <SaveButton label={labels.saveAs} onClick={onSaveAs} />
        </Toolbar>
      )}
    </div>
  );
}

/** What a frame shows: a text, a Markdown file or a picture, as a document built from the page's theme. */
function FramedFile({
  title,
  text,
  language,
  markdown,
  image,
  wrap,
}: {
  title: string;
  text?: string;
  language?: Language;
  markdown?: boolean;
  image?: { bytes: Uint8Array; mediaType: string; name: string };
  wrap: boolean;
}) {
  const build = useCallback(
    (theme: FrameTheme): string => {
      if (image !== undefined) {
        return imageFrame(imageDataUrl(image.bytes, image.mediaType), image.name, theme);
      }
      if (markdown === true) return markdownFrame(text ?? '', theme);
      return textFrame(text ?? '', language ?? 'plain', theme, { wrap });
    },
    [image, markdown, text, language, wrap],
  );
  return <SandboxFrame title={title} build={build} />;
}

/**
 * The viewer of a file: it asks the source for its type and size, picks text, image, PDF or Markdown by them, reads the
 * bytes and shows them. A file that is too big, or of a kind this package does not show, gets a message and Save As. A
 * file from outside the worktree (`source.origin === 'external'`) is shown in an isolated frame, not in the page
 * (`settings.external`).
 */
export function FileViewer({
  source,
  path,
  labels: given,
  settings: partial,
  pdf,
  onSaveAs,
  onOpenLink,
  onNotice,
}: FileViewerProps) {
  const labels = useMemo(() => mergeLabels(given), [given]);
  const settings = useMemo(() => resolveSettings(partial), [partial]);
  const limits = useMemo(() => limitsOf(settings), [settings]);
  const [state, setState] = useState<State>({ status: 'loading' });
  const name = baseName(path);
  const origin = source.origin;
  const external = origin === 'external';
  const save =
    onSaveAs === undefined
      ? undefined
      : () => {
          onSaveAs(path);
        };

  useEffect(() => {
    const run = { alive: true };
    const live = (): boolean => run.alive;
    const notice = (code: ViewerNoticeCode, detail?: string): void => {
      onNotice?.({ code, path, origin, ...(detail === undefined ? {} : { detail }) });
    };
    setState({ status: 'loading' });
    void (async () => {
      const stat = await source.stat(path);
      if (!live()) return;
      if (stat.kind !== 'file') throw new Error(`not a file: ${path}`);
      let classification = classify(stat.mediaType, name, stat.size, limits);
      // The kinds that are never shown, and the ones a frame cannot show, are not even read.
      const blocked = external && settings.external === 'block';
      const framedPdf = external && settings.external === 'frame' && classification.kind === 'pdf';
      const probe = canProbe(stat.mediaType, name, stat.size, limits);
      const wanted =
        !blocked &&
        !framedPdf &&
        (classification.kind === 'text' ||
          classification.kind === 'image' ||
          classification.kind === 'pdf' ||
          probe);
      let bytes: Uint8Array | null = null;
      if (wanted) {
        bytes = await source.read(path);
        if (!live()) return;
        if (probe && classification.kind === 'unsupported') {
          classification = looksLikeText(bytes)
            ? { kind: 'text', mediaType: 'text/plain', language: 'plain' }
            : { kind: 'unsupported', mediaType: classification.mediaType, reason: 'binary' };
          if (classification.kind === 'unsupported') bytes = null;
        }
      }
      if (blocked) notice('external-blocked');
      else if (framedPdf) notice('external-pdf-blocked');
      else if (external && settings.external === 'frame' && classification.kind !== 'unsupported') {
        notice('external-framed');
      }
      if (classification.kind === 'unsupported') {
        notice(
          classification.reason === 'too-large' ? 'too-large' : 'unsupported',
          classification.reason,
        );
      }
      setState({ status: 'ready', stat, classification, bytes });
    })().catch((error: unknown) => {
      if (!live()) return;
      const message = error instanceof Error ? error.message : String(error);
      notice('read-failed', message);
      setState({ status: 'failed', message });
    });
    return () => {
      run.alive = false;
    };
    // `onNotice` is read when a notice happens, not a reason to read the file again.
  }, [source, path, limits, settings.external]);

  if (state.status === 'loading') return <Message text={labels.loading} labels={labels} />;
  if (state.status === 'failed') {
    return <Message text={labels.readFailed} labels={labels} role="alert" />;
  }

  const { classification, bytes, stat } = state;
  if (classification.kind === 'unsupported') {
    const text =
      classification.reason === 'too-large'
        ? fill(labels.unsupported.tooLarge, { size: formatBytes(stat.size) })
        : labels.unsupported[classification.reason];
    return (
      <Message text={text} labels={labels} {...(save === undefined ? {} : { onSaveAs: save })} />
    );
  }
  if (external && settings.external === 'block') {
    return (
      <Message
        text={labels.external.blocked}
        labels={labels}
        {...(save === undefined ? {} : { onSaveAs: save })}
      />
    );
  }
  if (external && settings.external === 'frame') {
    if (classification.kind === 'pdf' || bytes === null) {
      return (
        <Message
          text={labels.external.pdfBlocked}
          labels={labels}
          {...(save === undefined ? {} : { onSaveAs: save })}
        />
      );
    }
    const wrap = settings.wrap === 'on';
    return (
      <div className="fv-view">
        <p className="fv-note fv-banner" role="note">
          {labels.external.framed}
        </p>
        {classification.kind === 'image' ? (
          <FramedFile
            title={labels.external.frameTitle}
            wrap={wrap}
            image={{ bytes, mediaType: classification.mediaType, name }}
          />
        ) : classification.language === 'markdown' && settings.markdown === 'formatted' ? (
          <FramedFile
            title={labels.external.frameTitle}
            wrap={wrap}
            text={decode(bytes)}
            markdown
          />
        ) : (
          <FramedFile
            title={labels.external.frameTitle}
            wrap={wrap}
            text={decode(bytes)}
            language={classification.language}
          />
        )}
        {save === undefined ? null : (
          <Toolbar>
            <SaveButton label={labels.saveAs} onClick={save} />
          </Toolbar>
        )}
      </div>
    );
  }

  // A file of the worktree (or `external: 'inline'`): the viewers draw it in the page.
  const common = save === undefined ? {} : { onSaveAs: save };
  if (bytes === null) return <Message text={labels.readFailed} labels={labels} role="alert" />;
  if (classification.kind === 'pdf') {
    return (
      <PdfViewer
        id={path}
        bytes={bytes}
        name={name}
        labels={labels}
        pdf={pdf}
        passwords={settings.pdfPasswords}
        zoom={initialZoom(settings.zoom)}
        {...common}
      />
    );
  }
  if (classification.kind === 'image') {
    return (
      <SvgOrImage
        bytes={bytes}
        mediaType={classification.mediaType}
        svg={classification.svg}
        name={name}
        labels={labels}
        zoom={settings.zoom}
        wrap={settings.wrap === 'on'}
        {...common}
      />
    );
  }
  if (classification.language === 'markdown') {
    return (
      <MarkdownViewer
        text={decode(bytes)}
        name={name}
        labels={labels}
        view={settings.markdown}
        wrap={settings.wrap === 'on'}
        {...(onOpenLink === undefined ? {} : { onOpenLink })}
        {...common}
      />
    );
  }
  return (
    <TextViewer
      text={decode(bytes)}
      language={classification.language}
      name={name}
      labels={labels}
      wrap={settings.wrap === 'on'}
      {...common}
    />
  );
}

/** A picture; an SVG is a picture first, and offers a switch to the text it is written in. */
function SvgOrImage({
  bytes,
  mediaType,
  svg,
  name,
  labels,
  zoom,
  wrap,
  onSaveAs,
}: {
  bytes: Uint8Array;
  mediaType: string;
  svg: boolean;
  name: string;
  labels: ViewerLabels;
  zoom: ViewerSettings['zoom'];
  wrap: boolean;
  onSaveAs?: () => void;
}) {
  const [asSource, setAsSource] = useState(false);
  const toggle = svg ? (
    <>
      <ToolbarButton
        text={labels.image.showImage}
        label={labels.image.showImage}
        pressed={!asSource}
        onClick={() => {
          setAsSource(false);
        }}
      />
      <ToolbarButton
        text={labels.image.showSource}
        label={labels.image.showSource}
        pressed={asSource}
        onClick={() => {
          setAsSource(true);
        }}
      />
      <Separator />
    </>
  ) : undefined;
  if (svg && asSource) {
    return (
      <TextViewer
        text={decode(bytes)}
        language="xml"
        name={name}
        labels={labels}
        wrap={wrap}
        leading={toggle}
        {...(onSaveAs === undefined ? {} : { onSaveAs })}
      />
    );
  }
  return (
    <ImageViewer
      bytes={bytes}
      mediaType={mediaType}
      name={name}
      labels={labels}
      zoom={initialZoom(zoom)}
      {...(toggle === undefined ? {} : { leading: toggle })}
      {...(onSaveAs === undefined ? {} : { onSaveAs })}
    />
  );
}
