// SPDX-License-Identifier: MPL-2.0
// @otheater/file-viewers: the viewers of text and code, pictures, PDFs and Markdown (copied from the Folder Browser,
// MPL-2.0; see NOTICE.md), over a `FileSource` instead of `window.fb`. The host imports `@otheater/file-viewers/styles.css` too.
export {
  FileViewer,
  type FileViewerProps,
  type ViewerNotice,
  type ViewerNoticeCode,
} from './FileViewer.js';
export { CodeViewer } from './CodeViewer.js';
export { ImageViewer } from './ImageViewer.js';
export { MarkdownViewer } from './MarkdownViewer.js';
export { PdfViewer, type PdfConfig } from './PdfViewer.js';
export { SandboxFrame } from './SandboxFrame.js';
export { TextViewer } from './TextViewer.js';
export {
  baseName,
  memorySource,
  type EntryKind,
  type FileEntry,
  type FileOrigin,
  type FileSource,
  type FileStat,
} from './source.js';
export {
  DEFAULT_LIMITS,
  LIMIT_PRESETS,
  canProbe,
  classify,
  effectiveType,
  extensionKey,
  languageOf,
  looksLikeText,
  type Classification,
  type Language,
  type Limits,
  type UnsupportedReason,
} from './kind.js';
export {
  DEFAULT_SETTINGS,
  FILE_VIEWER_KEYS,
  initialZoom,
  limitsOf,
  resolveSettings,
  settingsFromConfig,
  type ConfigKeyDef,
  type ExternalMode,
  type LimitMode,
  type MarkdownMode,
  type PdfPasswordMode,
  type ResolvedConfig,
  type ViewerSettings,
  type WrapMode,
  type ZoomPreset,
} from './config.js';
export {
  DEFAULT_LABELS,
  fill,
  mergeLabels,
  type PartialLabels,
  type ViewerLabels,
} from './labels.js';
export {
  FALLBACK_THEME,
  FRAME_CSP,
  frameDocument,
  imageDataUrl,
  imageFrame,
  markdownFrame,
  readTheme,
  textFrame,
  type FrameTheme,
} from './frame.js';
export { isSafeLink, renderMarkdown, type CodeHighlight } from './markdown.js';
export { highlightToHtml } from './highlight.js';
export {
  clearPdfPasswords,
  forgetPdfPassword,
  getPdfPassword,
  pdfPasswordKey,
  rememberPdfPassword,
} from './pdfPasswords.js';
export {
  IMAGE_LIMITS,
  PDF_LIMITS,
  clampZoom,
  formatBytes,
  formatPercent,
  parsePercent,
  resolveScale,
  stepZoom,
  wheelZoom,
  type ZoomMode,
} from './zoom.js';
