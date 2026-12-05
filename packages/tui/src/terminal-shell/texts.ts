// SPDX-License-Identifier: MPL-2.0
import type { TerminalInfo } from '@otheater/protocol';
import type { BangTexts } from './shell.js';

type Translate = (key: string, options?: Record<string, unknown>) => string;

const ROOT = 'layout.chat.bang';

/** The words of the screen of the shell (`layout.chat.bang.*` of the locale files). */
export function bangTexts(t: Translate): BangTexts {
  return {
    header: (info: TerminalInfo, input) =>
      t(`${ROOT}.header`, {
        place: t(`${ROOT}.place.${info.place}`),
        scenario: info.scenarioId,
        label: info.label,
        input: t(`${ROOT}.input.${input}`),
      }),
    resumed: () => t(`${ROOT}.resumed`),
    reconnecting: () => t(`${ROOT}.reconnecting`),
    reconnected: () => t(`${ROOT}.reconnected`),
    notSent: () => t(`${ROOT}.notSent`),
    exited: (exitCode, signal) =>
      signal === null
        ? t(`${ROOT}.exited`, { code: exitCode ?? '?' })
        : t(`${ROOT}.signaled`, { signal }),
    left: (closed) => t(closed ? `${ROOT}.leftClosed` : `${ROOT}.leftKept`),
  };
}
