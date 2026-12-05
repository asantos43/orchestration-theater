// SPDX-License-Identifier: MPL-2.0

/**
 * The frames of the link between the extension and the daemon (Phase 12, P17 part a). [proposta]
 * They are declared again here, by hand, because the extension imports nothing from the rest of the
 * repository (it is bundled for a browser, and zod and the protocol package would only weigh it
 * down). `frames.test.ts` checks them against the schemas of `@otheater/protocol`, which are the
 * contract; when they diverge, this file changes.
 */

export const LINK_VERSION = 1;

export const STOP_SOURCES = ['button', 'shortcut'] as const;
export type StopSource = (typeof STOP_SOURCES)[number];

export type TabsMode = 'group' | 'any';

/** What the daemon sends. */
export type ServerFrame =
  | { readonly type: 'ready'; readonly stopped: boolean; readonly maxFrameChars?: number }
  | {
      readonly type: 'ensure_tab';
      readonly id: number;
      readonly scenarioId: string;
      readonly tabs: TabsMode;
      readonly guard: boolean;
    }
  | {
      readonly type: 'cdp';
      readonly id: number;
      readonly scenarioId: string;
      readonly method: string;
      readonly params: Record<string, unknown>;
    }
  | { readonly type: 'tab_info'; readonly id: number; readonly scenarioId: string }
  | { readonly type: 'close_tab'; readonly id: number; readonly scenarioId: string };

export type FailureCode = 'no_tab' | 'stopped' | 'detached' | 'cdp_error' | 'tab_lost' | 'denied';

/** What the extension sends. */
export type ClientFrame =
  | {
      readonly type: 'hello';
      readonly version: number;
      readonly browser: string;
      readonly extensionVersion: string;
      readonly stopped: boolean;
    }
  | { readonly type: 'result'; readonly id: number; readonly result: unknown }
  | {
      readonly type: 'part';
      readonly id: number;
      readonly index: number;
      readonly count: number;
      readonly data: string;
    }
  | {
      readonly type: 'failure';
      readonly id: number;
      readonly code: FailureCode;
      readonly message: string;
    }
  | {
      readonly type: 'event';
      readonly scenarioId: string;
      readonly method: string;
      readonly params: Record<string, unknown>;
    }
  | { readonly type: 'stop'; readonly source: StopSource }
  | { readonly type: 'resume' }
  | { readonly type: 'touch'; readonly scenarioId: string }
  | { readonly type: 'detached'; readonly scenarioId: string; readonly reason: string }
  | { readonly type: 'tab_closed'; readonly scenarioId: string };

const METHOD = /^[A-Z][A-Za-z]+\.[a-z][A-Za-z]+$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isId(value: unknown): value is number {
  return (
    typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 2_147_483_647
  );
}

/** The frame limit the daemon may send in `ready`: the same bounds as `browser.extension.max_frame`. */
function isFrameLimit(value: unknown): value is number {
  return (
    typeof value === 'number' && Number.isInteger(value) && value >= 1024 && value <= 1_000_000
  );
}

function isScenario(value: unknown): value is string {
  return typeof value === 'string' && value.length >= 1 && value.length <= 256;
}

/**
 * Reads one frame of the daemon. `undefined` is "this is not a frame I know": the caller ignores it
 * (the daemon is the trusted side, but a frame the extension does not understand does nothing).
 */
export function parseServerFrame(text: string): ServerFrame | undefined {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isRecord(json)) return undefined;
  switch (json.type) {
    case 'ready':
      if (typeof json.stopped !== 'boolean') return undefined;
      return isFrameLimit(json.maxFrameChars)
        ? { type: 'ready', stopped: json.stopped, maxFrameChars: json.maxFrameChars }
        : { type: 'ready', stopped: json.stopped };
    case 'ensure_tab': {
      const { id, scenarioId, tabs, guard } = json;
      if (!isId(id) || !isScenario(scenarioId) || typeof guard !== 'boolean') return undefined;
      if (tabs !== 'group' && tabs !== 'any') return undefined;
      return { type: 'ensure_tab', id, scenarioId, tabs, guard };
    }
    case 'cdp': {
      const { id, scenarioId, method, params } = json;
      if (!isId(id) || !isScenario(scenarioId) || !isRecord(params)) return undefined;
      if (typeof method !== 'string' || !METHOD.test(method)) return undefined;
      return { type: 'cdp', id, scenarioId, method, params };
    }
    case 'tab_info':
    case 'close_tab': {
      const { id, scenarioId } = json;
      if (!isId(id) || !isScenario(scenarioId)) return undefined;
      return { type: json.type, id, scenarioId };
    }
    default:
      return undefined;
  }
}

/** Cuts a text from a page's browser to what the contract takes. */
export function clip(text: string, max: number): string {
  return text.length <= max ? text : text.slice(0, max);
}
