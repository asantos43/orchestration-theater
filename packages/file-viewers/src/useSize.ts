// SPDX-License-Identifier: MPL-2.0
// Copied-From: folder-browser src/views/useViewport.ts 6e239f43492ea5c8ab3e2a161f3e8407e056fb18
// Modified: only the size hook is kept; the per-tab kept state (`keepState`) is gone, because the host decides what is
// remembered between files, and the ResizeObserver is optional (a test environment may not have one).
import { useLayoutEffect, useState, type RefObject } from 'react';
import type { Size } from './zoom.js';

/** The size of the room an element has (its client box), kept up to date while it is mounted. */
export function useSize(ref: RefObject<HTMLElement | null>): Size {
  const [size, setSize] = useState<Size>({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const element = ref.current;
    if (element === null) return;
    const update = (): void => {
      const width = element.clientWidth;
      const height = element.clientHeight;
      setSize((previous) =>
        previous.width === width && previous.height === height ? previous : { width, height },
      );
    };
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [ref]);
  return size;
}
