// SPDX-License-Identifier: MPL-2.0
// Copied-From: folder-browser src/views/PdfView.tsx 6e239f43492ea5c8ab3e2a161f3e8407e056fb18
// Modified: the worker and the data directories of pdf.js come from the host (`PdfConfig`) instead of a Vite `?url`
// import and `location.origin`; the password cache follows the `pdfPasswords` setting; no Tailwind, no i18n context,
// no workbench zoom or find stores, no per-tab kept zoom.
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
  type WheelEvent,
} from 'react';
import type { PdfPasswordMode } from './config.js';
import { fill, type ViewerLabels } from './labels.js';
import {
  forgetPdfPassword,
  getPdfPassword,
  pdfPasswordKey,
  rememberPdfPassword,
} from './pdfPasswords.js';
import { SaveButton, Separator, Toolbar, ToolbarButton, ZoomControls } from './Toolbar.js';
import { useSize } from './useSize.js';
import { PDF_LIMITS, resolveScale, stepZoom, wheelZoom, type Size, type ZoomMode } from './zoom.js';

type Pdfjs = typeof import('pdfjs-dist');

/**
 * What the host gives pdf.js. The package does not bundle the worker: the host's build makes it a file and gives its
 * address (with Vite, `import workerSrc from 'pdfjs-dist/build/pdf.worker.min.mjs?url'`).
 */
export interface PdfConfig {
  /** The address of pdf.js's worker (`pdf.worker.min.mjs`). */
  workerSrc: string;
  /**
   * The address, ending in `/`, of the directory with pdf.js's `cmaps/`, `standard_fonts/`, `iccs/` and `wasm/`
   * (copied from `pdfjs-dist`). Without it some PDFs (old fonts, CJK) draw wrong.
   */
  assetsBase?: string;
}

const GAP = 8;
/** A page is drawn at the screen's pixel density, but never in more pixels than this (a zoomed page would take a gigabyte). */
const MAX_PIXELS = 48_000_000;
/** Pages this far (in pixels) from the window are not kept drawn. */
const KEEP_NEAR = 1200;

let library: Promise<Pdfjs> | undefined;
/** pdf.js, loaded the first time a PDF is shown (it is most of a megabyte). */
function loadPdfjs(workerSrc: string): Promise<Pdfjs> {
  library ??= import('pdfjs-dist').catch((error: unknown) => {
    library = undefined;
    throw error;
  });
  return library.then((pdfjs) => {
    pdfjs.GlobalWorkerOptions.workerSrc = workerSrc;
    return pdfjs;
  });
}

/** `password`: the document asks for one (`wrong`: the one given was not it; `busy`: it is being tried) and goes on when `submit` is given one. */
type Load =
  | { state: 'loading' }
  | { state: 'ready'; doc: PDFDocumentProxy; pdfjs: Pdfjs }
  | { state: 'password'; wrong: boolean; busy: boolean; submit: (password: string) => void }
  | { state: 'broken' };

/** What pdf.js says when it asks for a password (`PasswordResponses`): 1 the file needs one, 2 the one given is not right. */
const INCORRECT_PASSWORD = 2;
const NEED_PASSWORD = 1;

/** The box that asks for the password of a PDF: it is outside the scroll area, whose keys (`+`, `-`, `0`) zoom the PDF and must not take a password's characters. */
function PasswordForm({
  labels,
  wrong,
  busy,
  onSubmit,
}: {
  labels: ViewerLabels['pdf'];
  wrong: boolean;
  busy: boolean;
  onSubmit: (password: string) => void;
}) {
  const [password, setPassword] = useState('');
  const field = useRef<HTMLInputElement>(null);
  // A wrong password is asked for again: the field is emptied and has the focus.
  useEffect(() => {
    if (!busy) {
      setPassword('');
      field.current?.focus();
    }
  }, [busy, wrong]);
  return (
    <form
      className="fv-password"
      onSubmit={(event) => {
        event.preventDefault();
        if (password !== '' && !busy) onSubmit(password);
      }}
    >
      <p>{labels.passwordNeeded}</p>
      <div className="fv-password-row">
        <input
          ref={field}
          type="password"
          autoComplete="off"
          aria-label={labels.password}
          aria-invalid={wrong}
          disabled={busy}
          value={password}
          onChange={(event) => {
            setPassword(event.target.value);
          }}
        />
        <button type="submit" className="fv-btn" disabled={busy || password === ''}>
          {labels.passwordOpen}
        </button>
      </div>
      {wrong && !busy ? <p role="alert">{labels.passwordWrong}</p> : null}
    </form>
  );
}

/** Draws one page when it is near the window, and lets go of it when it is far: a long PDF stays light. */
function PdfPage({
  pdfjs,
  doc,
  number,
  size,
  scale,
  root,
  label,
}: {
  pdfjs: Pdfjs;
  doc: PDFDocumentProxy;
  number: number;
  size: Size;
  scale: number;
  root: RefObject<HTMLElement | null>;
  label: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const text = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);

  useEffect(() => {
    if (box.current === null || typeof IntersectionObserver === 'undefined') {
      setNear(true);
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        setNear(entry?.isIntersecting ?? false);
      },
      { root: root.current, rootMargin: `${String(KEEP_NEAR)}px 0px` },
    );
    observer.observe(box.current);
    return () => {
      observer.disconnect();
    };
  }, [root]);

  useEffect(() => {
    const target = canvas.current;
    const layer = text.current;
    if (target === null || layer === null) return;
    if (!near) {
      target.width = 0;
      target.height = 0;
      layer.replaceChildren();
      return;
    }
    const run = { cancelled: false };
    const cancelled = (): boolean => run.cancelled;
    let task: RenderTask | undefined;
    let textLayer: InstanceType<Pdfjs['TextLayer']> | undefined;
    void (async () => {
      const page = await doc.getPage(number);
      if (cancelled()) return;
      const viewport = page.getViewport({ scale });
      const out = Math.min(
        window.devicePixelRatio || 1,
        Math.sqrt(MAX_PIXELS / Math.max(1, viewport.width * viewport.height)),
      );
      target.width = Math.floor(viewport.width * out);
      target.height = Math.floor(viewport.height * out);
      target.style.width = `${String(Math.floor(viewport.width))}px`;
      target.style.height = `${String(Math.floor(viewport.height))}px`;
      task = page.render({
        canvas: target,
        viewport,
        ...(out === 1 ? {} : { transform: [out, 0, 0, out, 0, 0] }),
      });
      await task.promise;
      if (cancelled()) return;
      layer.replaceChildren();
      textLayer = new pdfjs.TextLayer({
        textContentSource: page.streamTextContent(),
        container: layer,
        viewport,
      });
      await textLayer.render();
    })().catch(() => {
      // a render that was cancelled (the page moved or the zoom changed) is not a failure
    });
    return () => {
      run.cancelled = true;
      task?.cancel();
      textLayer?.cancel();
    };
  }, [near, scale, doc, number, pdfjs]);

  return (
    <div
      ref={box}
      data-page={number}
      role="img"
      aria-label={label}
      className="fv-pdf-page"
      style={{
        width: Math.floor(size.width * scale),
        height: Math.floor(size.height * scale),
        marginBottom: GAP,
      }}
    >
      <canvas ref={canvas} className="fv-pdf-canvas" />
      <div ref={text} className="textLayer" />
    </div>
  );
}

/**
 * A PDF drawn by pdf.js in the page itself: no plug-in, no script of the PDF runs, and nothing is fetched. A toolbar
 * has zoom (out, in, a box with fit and percentages), the page (previous, next, go to) and Save As.
 */
export function PdfViewer({
  id,
  bytes,
  name,
  labels,
  pdf,
  passwords = 'session',
  zoom = 'auto',
  onSaveAs,
}: {
  /** The file's id (its path): the key of the remembered password. */
  id: string;
  bytes: Uint8Array;
  name: string;
  labels: ViewerLabels;
  pdf: PdfConfig | undefined;
  passwords?: PdfPasswordMode;
  zoom?: ZoomMode;
  onSaveAs?: () => void;
}) {
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [sizes, setSizes] = useState<Size[]>([]);
  const [mode, setMode] = useState<ZoomMode>(zoom);
  const [current, setCurrent] = useState(1);
  const [typed, setTyped] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const room = useSize(scroller);
  const keep = useRef<number | null>(null);
  /** The password that was last submitted (auto from the cache or typed): remembered when the document opens. */
  const submittedPassword = useRef<string | null>(null);
  /** True while the last submission was the cached password we sent on pdf.js's behalf: a `wrong` for it makes us drop the cache, not the user's typing. */
  const autoSubmitted = useRef(false);
  const remember = passwords === 'session';

  // Load the document, and then the size of every page in the background (the first page is enough to start).
  useEffect(() => {
    if (pdf === undefined) return;
    const run = { alive: true };
    const live = (): boolean => run.alive;
    let task: { destroy: () => Promise<void> } | undefined;
    const key = pdfPasswordKey(id, bytes);
    setLoad({ state: 'loading' });
    setSizes([]);
    void (async () => {
      const pdfjs = await loadPdfjs(pdf.workerSrc);
      const base = pdf.assetsBase;
      const loading = pdfjs.getDocument({
        data: bytes.slice(),
        ...(base === undefined
          ? {}
          : {
              cMapUrl: `${base}cmaps/`,
              cMapPacked: true,
              standardFontDataUrl: `${base}standard_fonts/`,
              iccUrl: `${base}iccs/`,
              wasmUrl: `${base}wasm/`,
            }),
        // Nothing of the PDF runs or is fetched: no scripts (pdf.js runs them only when given a scripting object), no forms.
        enableXfa: false,
        useSystemFonts: false,
        disableAutoFetch: true,
      });
      task = loading;
      // A PDF with a password: the person is asked for it, and the document goes on with what they give (a wrong one asks again). A right one is remembered for the current version of the file while the page is open (setting `pdf_passwords: session`).
      loading.onPassword = (submit: (password: string) => void, reason: number) => {
        if (!live()) return;
        // First attempt with a cached password: send it on pdf.js's behalf without showing the form.
        if (reason === NEED_PASSWORD && remember) {
          const remembered = getPdfPassword(key);
          if (remembered !== undefined) {
            autoSubmitted.current = true;
            submittedPassword.current = remembered;
            submit(remembered);
            return;
          }
        }
        // pdf.js rejected the cached password we had sent: drop it (so the next mount asks the user again) and show the form.
        const cachedRejected = reason === INCORRECT_PASSWORD && autoSubmitted.current;
        if (cachedRejected) forgetPdfPassword(key);
        autoSubmitted.current = false;
        // A rejected cached password is not the person's mistake: the form comes up without the "wrong password" notice.
        const again = reason === INCORRECT_PASSWORD && !cachedRejected;
        const ask = (password: string): void => {
          submittedPassword.current = password;
          autoSubmitted.current = false;
          setLoad({ state: 'password', wrong: again, busy: true, submit: ask });
          submit(password);
        };
        setLoad({ state: 'password', wrong: again, busy: false, submit: ask });
      };
      const doc = await loading.promise;
      if (!live()) return;
      // The password that opened the document (cached and right, or typed and right) is remembered for the rest of the session.
      const opened = submittedPassword.current;
      submittedPassword.current = null;
      if (opened !== null && opened !== '' && remember) rememberPdfPassword(key, opened);
      const first = await doc.getPage(1);
      const view = first.getViewport({ scale: 1 });
      setLoad({ state: 'ready', doc, pdfjs });
      const all: Size[] = [{ width: view.width, height: view.height }];
      setSizes(all);
      for (let n = 2; n <= doc.numPages && live(); n++) {
        const v = (await doc.getPage(n)).getViewport({ scale: 1 });
        all.push({ width: v.width, height: v.height });
        if (n % 25 === 0 || n === doc.numPages) setSizes([...all]);
      }
    })().catch(() => {
      if (live()) setLoad({ state: 'broken' });
    });
    return () => {
      run.alive = false;
      submittedPassword.current = null;
      autoSubmitted.current = false;
      void task?.destroy().catch(() => {
        // a document that is already gone has nothing to destroy
      });
    };
  }, [id, bytes, pdf, remember]);

  const pages = load.state === 'ready' ? load.doc.numPages : 0;
  const sizeOf = (n: number): Size => sizes[n - 1] ?? sizes[0] ?? { width: 612, height: 792 };
  const widest = sizes.reduce((w, s) => Math.max(w, s.width), sizes[0]?.width ?? 612);
  const scale = resolveScale(
    mode,
    mode === 'fit-page' ? sizeOf(current) : { width: widest, height: sizeOf(current).height },
    room,
    PDF_LIMITS,
    16,
  );

  // The page being read stays where it is when the zoom changes.
  useLayoutEffect(() => {
    const element = scroller.current;
    if (element !== null && keep.current !== null) {
      element.scrollTop = keep.current * element.scrollHeight;
    }
    keep.current = null;
  }, [scale]);
  const setZoom = (next: ZoomMode): void => {
    const element = scroller.current;
    if (element !== null && element.scrollHeight > 0) {
      keep.current = element.scrollTop / element.scrollHeight;
    }
    setMode(next);
  };
  const step = (direction: 1 | -1): void => {
    setZoom(stepZoom(scale, direction, PDF_LIMITS));
  };

  const goTo = useCallback((n: number) => {
    const element = scroller.current;
    const page = element?.querySelector<HTMLElement>(`[data-page="${String(n)}"]`);
    if (element !== null && page !== null && page !== undefined) {
      element.scrollTo({ top: page.offsetTop - GAP });
    }
  }, []);

  // The current page is the one across the top third of the window.
  const pending = useRef(0);
  const onScroll = (): void => {
    cancelAnimationFrame(pending.current);
    pending.current = requestAnimationFrame(() => {
      const element = scroller.current;
      if (element === null) return;
      const line = element.scrollTop + element.clientHeight / 3;
      const all = [...element.querySelectorAll<HTMLElement>('[data-page]')];
      const hit = all.find((p) => p.offsetTop + p.offsetHeight >= line) ?? all.at(-1);
      if (hit !== undefined) setCurrent(Number(hit.dataset.page));
    });
  };
  useEffect(
    () => () => {
      cancelAnimationFrame(pending.current);
    },
    [],
  );

  const onWheel = (event: WheelEvent): void => {
    if (event.ctrlKey || event.metaKey) setZoom(wheelZoom(scale, event.deltaY, PDF_LIMITS));
  };
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === '+' || event.key === '=') step(1);
    else if (event.key === '-') step(-1);
    else if (event.key === '0') setZoom(1);
    else return;
    event.preventDefault();
  };
  const commitPage = (): void => {
    const n = Math.min(pages, Math.max(1, Math.round(Number(typed))));
    if (typed !== null && Number.isFinite(n) && typed.trim() !== '') goTo(n);
    setTyped(null);
  };

  if (pdf === undefined) {
    return (
      <div className="fv-view">
        <p className="fv-note">{labels.pdf.notConfigured}</p>
      </div>
    );
  }

  return (
    <div className="fv-view">
      <Toolbar label={name}>
        <ZoomControls
          mode={mode}
          scale={scale}
          labels={labels.zoom}
          limits={PDF_LIMITS}
          fitPage
          onMode={setZoom}
          onStep={step}
        />
        <Separator />
        <ToolbarButton
          text="↑"
          label={labels.pdf.previous}
          onClick={() => {
            goTo(Math.max(1, current - 1));
          }}
          disabled={pages === 0 || current <= 1}
        />
        <input
          aria-label={labels.pdf.page}
          inputMode="numeric"
          className="fv-page-box"
          disabled={pages === 0}
          value={typed ?? (pages > 0 ? String(current) : '')}
          onChange={(event) => {
            setTyped(event.target.value);
          }}
          onFocus={(event) => {
            event.target.select();
          }}
          onBlur={() => {
            setTyped(null);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') commitPage();
            if (event.key === 'Escape') setTyped(null);
          }}
        />
        <span className="fv-meta-inline">{fill(labels.pdf.of, { total: pages })}</span>
        <ToolbarButton
          text="↓"
          label={labels.pdf.next}
          onClick={() => {
            goTo(Math.min(pages, current + 1));
          }}
          disabled={pages === 0 || current >= pages}
        />
        {onSaveAs === undefined ? null : (
          <>
            <Separator />
            <SaveButton label={labels.saveAs} onClick={onSaveAs} />
          </>
        )}
      </Toolbar>
      {load.state === 'password' ? (
        <PasswordForm
          labels={labels.pdf}
          wrong={load.wrong}
          busy={load.busy}
          onSubmit={load.submit}
        />
      ) : null}
      <div
        ref={scroller}
        tabIndex={0}
        aria-label={name}
        className="fv-pdf-scroll"
        onScroll={onScroll}
        onWheel={onWheel}
        onKeyDown={onKeyDown}
      >
        {load.state === 'loading' ? <p className="fv-note">{labels.pdf.loading}</p> : null}
        {load.state === 'broken' ? <p className="fv-note">{labels.pdf.broken}</p> : null}
        {load.state === 'ready'
          ? Array.from({ length: pages }, (_, i) => (
              <PdfPage
                key={i}
                pdfjs={load.pdfjs}
                doc={load.doc}
                number={i + 1}
                size={sizeOf(i + 1)}
                scale={scale}
                root={scroller}
                label={fill(labels.pdf.pageLabel, { n: i + 1 })}
              />
            ))
          : null}
      </div>
    </div>
  );
}
