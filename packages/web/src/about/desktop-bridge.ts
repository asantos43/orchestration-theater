// SPDX-License-Identifier: MPL-2.0

/*
 * The bridge between the About screen (`#/about`, Phase 13, P12) and the window of the app that
 * carries it. The app puts it in `window.otheaterDesktop.about`; in a plain browser there is none,
 * and the screen closes by itself. It is declared here, in the web, and not imported from the
 * desktop package: the page does not depend on the app.
 */

export interface DesktopAboutBridge {
  /** Esc, the close button, or a click on the splash: the app closes the window that carries the screen. */
  close(): void;
}

/**
 * The bridge of the app, or `undefined` in a browser (and when the app's object is not the shape
 * above: a page must not call what is not there).
 */
export function readAboutBridge(
  target: object | undefined = typeof window === 'undefined' ? undefined : window,
): DesktopAboutBridge | undefined {
  const desktop = (target as { otheaterDesktop?: unknown } | undefined)?.otheaterDesktop;
  if (typeof desktop !== 'object' || desktop === null) return undefined;
  const bridge = (desktop as { about?: unknown }).about;
  if (typeof bridge !== 'object' || bridge === null) return undefined;
  if (typeof (bridge as Record<string, unknown>).close !== 'function') return undefined;
  return bridge as DesktopAboutBridge;
}
