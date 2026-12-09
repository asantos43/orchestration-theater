// SPDX-License-Identifier: MPL-2.0
import { useEffect, type RefObject } from 'react';

/**
 * The focus of a setup dialog (#680): when it opens, the focus goes to its first field (or to the
 * dialog itself, which then needs `tabIndex={-1}`), so Esc and the keys the dialog handles reach it
 * with no click first; when it closes, the focus goes back to where it was.
 */
export function useDialogFocus(dialog: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const before = document.activeElement;
    const root = dialog.current;
    const field = root?.querySelector<HTMLElement>(
      'input:not([disabled]), textarea:not([disabled])',
    );
    (field ?? root)?.focus();
    return () => {
      if (before instanceof HTMLElement && before.isConnected) before.focus();
    };
  }, [dialog]);
}
