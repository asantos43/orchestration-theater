// SPDX-License-Identifier: MPL-2.0

/*
 * The connection point of the Files tab with the chat (P12c of docs/32): the text the person selects
 * in a file (Ctrl+Shift+L) leaves the tab as an indication, and whoever owns the chat takes it. P7
 * owns the registry of the generic indications (`I<n>`, the tray above the text box; architecture
 * 5.20); until it exists there is no sink, and `emitFileIndication` says so, so the pane can tell
 * the person. [proposta] When P7 registers `code_snippet` for files, it registers a sink here (or
 * replaces this module) and nothing in the pane changes.
 */

export interface FileIndication {
  readonly scenarioId: string;
  /** The path in the worktree. */
  readonly path: string;
  /** The text the person selected, as it is in the file. */
  readonly text: string;
}

export type IndicationSink = (indication: FileIndication) => void;

let sink: IndicationSink | undefined;

/** The chat takes the indications of the Files tab. Returns the way to stop; one sink at a time (the last wins). */
export function registerIndicationSink(next: IndicationSink): () => void {
  sink = next;
  return () => {
    if (sink === next) sink = undefined;
  };
}

/** Hands an indication to the chat. `false` when nobody takes it (the chat of P7 is not there). */
export function emitFileIndication(indication: FileIndication): boolean {
  if (sink === undefined) return false;
  sink(indication);
  return true;
}
