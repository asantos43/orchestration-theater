// SPDX-License-Identifier: MPL-2.0

/*
 * The bridge between the quick chat screen (`#/quick`, Phase 13, P6c) and the window of the app that
 * carries it. The app puts it in `window.otheaterDesktop.quickChat`; in a plain browser there is
 * none, and the screen works alone. It is declared here, in the web, and not imported from the
 * desktop package: the page does not depend on the app. The text of the message never goes through
 * it (the app only learns where the message went, for the event and for the notice).
 */

export interface DesktopQuickChatBridge {
  /** Depois do envio que deu certo: o app grava o evento, esconde a janela e mostra o aviso "Enviado para <label>". */
  sent(info: {
    mode: 'new_chat' | 'last_scenario' | 'ask';
    target: 'new_chat' | 'scenario';
    scenarioId?: string;
    label: string;
  }): void;
  /** Esc: o app esconde a janela; a página continua viva, então o rascunho fica na memória (item 3). */
  close(): void;
  /** Se a caixa tem texto, para o app saber se está ocioso (atualização no modo idle). Chame a cada mudança de vazio para não vazio e vice-versa. */
  draft(hasText: boolean): void;
  /** A altura que a tela precisa, em px; o app limita a 200..360. */
  setHeight(px: number): void;
}

const METHODS = ['sent', 'close', 'draft', 'setHeight'] as const;

/**
 * The bridge of the app, or `undefined` in a browser (and when the app's object is not the shape
 * above: a page must not call what is not there).
 */
export function readQuickChatBridge(
  target: object | undefined = typeof window === 'undefined' ? undefined : window,
): DesktopQuickChatBridge | undefined {
  const desktop = (target as { otheaterDesktop?: unknown } | undefined)?.otheaterDesktop;
  if (typeof desktop !== 'object' || desktop === null) return undefined;
  const bridge = (desktop as { quickChat?: unknown }).quickChat;
  if (typeof bridge !== 'object' || bridge === null) return undefined;
  const record = bridge as Record<string, unknown>;
  if (!METHODS.every((method) => typeof record[method] === 'function')) return undefined;
  return bridge as DesktopQuickChatBridge;
}

/**
 * Calls the bridge without letting its failure reach the screen: a message that was sent stays
 * sent even if the app could not hide its window.
 */
export function callBridge(call: () => void): void {
  try {
    call();
  } catch (error) {
    console.warn('quick chat bridge failed', error);
  }
}
