// SPDX-License-Identifier: MPL-2.0
import {
  AdapterUnavailable,
  DICTATION_PORT_VERSION,
  type AdapterImplements,
  type DictationAvailability,
  type DictationCapabilities,
  type DictationPort,
  type DictationResult,
} from '@otheater/core';

/**
 * The `browser` engine: the Web Speech API of the browser that shows the app. The recognition runs
 * in `packages/web`; the daemon only knows the engine exists, so it can tell the client to use it
 * and record the events. It never hears audio: `transcribe` rejects. In Chrome the audio goes to a
 * Google service [S: secondary source, not confirmed locally; the owner's decision of 2026-12-04
 * takes it as so], which is why `audioLeavesMachine` is `true` and the client shows a warning.
 * [proposta]
 */
export class BrowserDictation implements DictationPort {
  readonly id = 'web-speech';
  readonly engine = 'browser' as const;
  readonly implements: AdapterImplements = {
    port: 'Dictation',
    range: `^${DICTATION_PORT_VERSION}`,
  };

  capabilities(): DictationCapabilities {
    return { input: 'client', partial: true, audioLeavesMachine: true };
  }

  /** The daemon cannot know whether this browser has the API: the client finds out and says so. */
  check(): Promise<DictationAvailability> {
    return Promise.resolve({ available: true });
  }

  transcribe(): Promise<DictationResult> {
    return Promise.reject(
      new AdapterUnavailable('the browser engine recognises the speech in the browser'),
    );
  }
}
