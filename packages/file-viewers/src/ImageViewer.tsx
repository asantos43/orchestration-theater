// SPDX-License-Identifier: MPL-2.0
// Copied-From: folder-browser src/views/ImageView.tsx 6e239f43492ea5c8ab3e2a161f3e8407e056fb18
// Modified: no Tailwind, no i18n context, no workbench zoom store and no per-tab kept zoom; the first zoom and the
// words come from props, and Save As is an optional callback.
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  type WheelEvent,
} from 'react';
import { fill, type ViewerLabels } from './labels.js';
import { SaveButton, Separator, Toolbar, ZoomControls } from './Toolbar.js';
import { useSize } from './useSize.js';
import {
  IMAGE_LIMITS,
  anchoredScroll,
  formatBytes,
  resolveScale,
  stepZoom,
  wheelZoom,
  type ZoomMode,
} from './zoom.js';

/**
 * A picture, with a toolbar: zoom out and in, a box for fit and percentages, Save As. Control and the wheel zoom around
 * the pointer, `+` `-` `0` zoom from the keyboard, and a zoomed picture is dragged to move it.
 */
export function ImageViewer({
  bytes,
  mediaType,
  name,
  labels,
  zoom = 'auto',
  onSaveAs,
  leading,
}: {
  bytes: Uint8Array;
  mediaType: string;
  name: string;
  labels: ViewerLabels;
  /** The first zoom (`app.files.zoom`). */
  zoom?: ZoomMode;
  onSaveAs?: () => void;
  /** Buttons at the start of the toolbar (the SVG's switch to its source). */
  leading?: ReactNode;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [natural, setNatural] = useState<{ width: number; height: number } | 'broken' | null>(null);
  const [mode, setMode] = useState<ZoomMode>(zoom);
  const scroller = useRef<HTMLDivElement>(null);
  const room = useSize(scroller);
  const anchor = useRef<{ x: number; y: number; ratio: number } | null>(null);
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null);

  useEffect(() => {
    const made = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mediaType }));
    setUrl(made);
    setNatural(null);
    return () => {
      URL.revokeObjectURL(made);
    };
  }, [bytes, mediaType]);

  const dims = typeof natural === 'object' && natural !== null ? natural : null;
  const scale = resolveScale(mode, dims ?? { width: 0, height: 0 }, room, IMAGE_LIMITS, 16);

  // After a zoom around the pointer, the point that was under it is under it still.
  useLayoutEffect(() => {
    const a = anchor.current;
    const element = scroller.current;
    if (a === null || element === null) return;
    element.scrollLeft = anchoredScroll(element.scrollLeft, a.x, a.ratio);
    element.scrollTop = anchoredScroll(element.scrollTop, a.y, a.ratio);
    anchor.current = null;
  }, [scale]);

  const zoomTo = (next: number, at?: { x: number; y: number }): void => {
    const element = scroller.current;
    if (element !== null && next !== scale) {
      anchor.current = {
        x: at?.x ?? element.clientWidth / 2,
        y: at?.y ?? element.clientHeight / 2,
        ratio: next / scale,
      };
    }
    setMode(next);
  };
  const step = (direction: 1 | -1): void => {
    zoomTo(stepZoom(scale, direction, IMAGE_LIMITS));
  };

  const onWheel = (event: WheelEvent): void => {
    if (!event.ctrlKey && !event.metaKey) return;
    const box = event.currentTarget.getBoundingClientRect();
    zoomTo(wheelZoom(scale, event.deltaY, IMAGE_LIMITS), {
      x: event.clientX - box.left,
      y: event.clientY - box.top,
    });
  };
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === '+' || event.key === '=') step(1);
    else if (event.key === '-') step(-1);
    else if (event.key === '0') setMode(1);
    else return;
    event.preventDefault();
  };
  const onPointerDown = (event: PointerEvent): void => {
    const element = scroller.current;
    if (
      element === null ||
      event.button !== 0 ||
      (element.scrollWidth <= element.clientWidth && element.scrollHeight <= element.clientHeight)
    ) {
      return;
    }
    drag.current = {
      x: event.clientX,
      y: event.clientY,
      left: element.scrollLeft,
      top: element.scrollTop,
    };
    element.setPointerCapture(event.pointerId);
  };
  const onPointerMove = (event: PointerEvent): void => {
    const d = drag.current;
    const element = scroller.current;
    if (d === null || element === null) return;
    element.scrollLeft = d.left - (event.clientX - d.x);
    element.scrollTop = d.top - (event.clientY - d.y);
  };

  return (
    <div className="fv-view">
      <Toolbar label={name}>
        {leading}
        <ZoomControls
          mode={mode}
          scale={scale}
          labels={labels.zoom}
          limits={IMAGE_LIMITS}
          onMode={(next) => {
            if (typeof next === 'number') zoomTo(next);
            else setMode(next);
          }}
          onStep={step}
        />
        {onSaveAs === undefined ? null : (
          <>
            <Separator />
            <SaveButton label={labels.saveAs} onClick={onSaveAs} />
          </>
        )}
      </Toolbar>
      {/* The chequered ground shows what is transparent; `margin: auto` on the picture centres it and still lets a large one scroll. */}
      <div
        ref={scroller}
        tabIndex={0}
        aria-label={name}
        className="fv-pic-scroll"
        onWheel={onWheel}
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={() => {
          drag.current = null;
        }}
      >
        {natural === 'broken' ? (
          <p className="fv-note fv-center">{labels.image.broken}</p>
        ) : url === null ? null : (
          <img
            src={url}
            alt={name}
            draggable={false}
            className="fv-pic-img"
            onLoad={(event) => {
              setNatural({
                width: event.currentTarget.naturalWidth,
                height: event.currentTarget.naturalHeight,
              });
            }}
            onError={() => {
              setNatural('broken');
            }}
            // Until its size is known the picture is loaded out of sight: shown at its own size first, it would flash, large, before it is fitted.
            style={
              dims === null
                ? { position: 'absolute', width: 1, height: 1, opacity: 0 }
                : {
                    width: dims.width * scale,
                    height: dims.height * scale,
                    imageRendering: scale >= 3 ? 'pixelated' : 'auto',
                  }
            }
          />
        )}
      </div>
      {dims === null ? null : (
        <p className="fv-status">
          {fill(labels.image.info, {
            width: dims.width,
            height: dims.height,
            size: formatBytes(bytes.length),
          })}
        </p>
      )}
    </div>
  );
}
