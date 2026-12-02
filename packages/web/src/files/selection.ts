// SPDX-License-Identifier: MPL-2.0

/**
 * The text the person has selected in the page, as it is in the file: from the area of the editor
 * when it has the focus, otherwise from the selection of the document (which is where the viewers
 * draw the text). Empty when nothing is selected.
 */
export function selectedText(doc: Document = document): string {
  const active = doc.activeElement;
  if (active instanceof HTMLTextAreaElement || active instanceof HTMLInputElement) {
    const { selectionStart, selectionEnd, value } = active;
    if (selectionStart !== null && selectionEnd !== null && selectionEnd > selectionStart) {
      return value.slice(selectionStart, selectionEnd);
    }
    return '';
  }
  return doc.getSelection()?.toString() ?? '';
}

/** Ctrl+Shift+L (Cmd+Shift+L on a Mac): the shortcut that sends the selection to the chat. */
export function isIndicateShortcut(event: {
  readonly key: string;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
  readonly altKey: boolean;
}): boolean {
  return (
    event.shiftKey &&
    !event.altKey &&
    (event.ctrlKey || event.metaKey) &&
    event.key.toLowerCase() === 'l'
  );
}
