// SPDX-License-Identifier: MPL-2.0
import { PermissionDenied } from '@otheater/core';

export const STOPPED_MESSAGE =
  "The Producer stopped the agent in the browser extension. The browser is the Producer's again until the Producer resumes it.";

/**
 * The Producer pressed "Parar" (or the shortcut) on the browser extension: the agent has no hold of
 * the tabs until the Producer gives them back. It is a `PermissionDenied`, so a tool refuses with it
 * and a retry is futile; the browser tools tell it apart (`extension_stopped`) from a refusal by the
 * rules of the scenario.
 */
export class ExtensionStopped extends PermissionDenied {
  constructor(message = STOPPED_MESSAGE, options?: ErrorOptions) {
    super(message, options);
    this.name = 'ExtensionStopped';
  }
}

/**
 * The extension answered a command with a failure of the page's browser (a CDP error). `detail` is
 * data from a browser the page controls: it is cleaned of control characters and cut, but never
 * trusted. The session turns it into the error of the port that fits the call.
 */
export class ExtensionCommandError extends Error {
  readonly detail: string;

  constructor(detail: string) {
    super(`The browser refused the command: ${detail}`);
    this.name = 'ExtensionCommandError';
    this.detail = detail;
  }
}

/** Cleans a text that came from the extension: no control characters, at most `max` characters. */
export function cleanText(text: string, max = 200): string {
  return (
    text
      // eslint-disable-next-line no-control-regex -- the point is to drop them
      .replace(/[\u0000-\u001f\u007f]+/g, ' ')
      .trim()
      .slice(0, max)
  );
}
