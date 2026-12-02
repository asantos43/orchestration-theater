// SPDX-License-Identifier: MPL-2.0

/*
 * The connection point of the Files tab with the chat (P12c of docs/32): the text the person selects
 * in a file (Ctrl+Shift+L) leaves the tab as an indication, and whoever owns the chat takes it. The
 * live chat of P7 registers the sink (`useFileIndicationSink` in `components/chat/chat-context.tsx`)
 * and turns each one into a `code_snippet` of the tray (`I<n>`, architecture 5.20). With no live chat
 * (the sample mode, or before the session opens) there is no sink, and `emitFileIndication` says so,
 * so the pane can tell the person.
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
