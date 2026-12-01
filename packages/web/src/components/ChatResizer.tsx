// SPDX-License-Identifier: MPL-2.0
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { useTranslation } from 'react-i18next';

export interface ChatResizerProps {
  /** The width the chat has right now, in pixels (measured when a drag starts). */
  readonly measureChat: () => number;
  /** The width during a drag, not saved; `undefined` when the drag ends. */
  readonly onPreview: (width: number | undefined) => void;
  /** The width the drag ended at: this is the one that is saved. */
  readonly onCommit: (width: number) => void;
  /** Double click: back to the default width. */
  readonly onReset: () => void;
}

/** The handle between the chat and the work panel (`.resizer`): drag to resize, double click to restore. */
export function ChatResizer(props: ChatResizerProps) {
  const { t } = useTranslation();
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ readonly startX: number; readonly startWidth: number } | undefined>(
    undefined,
  );

  useEffect(() => {
    if (!dragging) return undefined;
    document.body.classList.add('dragging');
    return () => {
      document.body.classList.remove('dragging');
    };
  }, [dragging]);

  const widthAt = (clientX: number): number | undefined => {
    const current = drag.current;
    return current === undefined ? undefined : current.startWidth + clientX - current.startX;
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { startX: event.clientX, startWidth: props.measureChat() };
    setDragging(true);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const width = widthAt(event.clientX);
    if (width !== undefined) props.onPreview(width);
  };
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const width = widthAt(event.clientX);
    if (width === undefined) return;
    event.currentTarget.releasePointerCapture(event.pointerId);
    drag.current = undefined;
    setDragging(false);
    props.onPreview(undefined);
    props.onCommit(width);
  };

  return (
    <div
      className={dragging ? 'resizer drag' : 'resizer'}
      id="resizer"
      title={t('chat.resizer')}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onDoubleClick={props.onReset}
    ></div>
  );
}
