// SPDX-License-Identifier: MPL-2.0
import {
  DictationController,
  dictationApiOf,
  type ApiClient,
  type DictationResult,
  type DictationView,
  type PcmRecorder,
  type SpeechRecognizer,
} from '@otheater/client';
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { useDictationSettings } from './config.js';
import { createPcmRecorder } from './pcm-recorder.js';
import { createWebSpeechRecognizer } from './speech-recognizer.js';

/*
 * The dictation of the composer in the page (P14 of docs/32): the controller of the client over the
 * drivers of the browser. The key `chat.dictate` (Alt+Shift+D) reaches it as a `DICTATE_EVENT` on the
 * document, because the keymap lives above the chat and the controller below it.
 */

/** What the keymap raises on the document when the key of `chat.dictate` is pressed. */
export const DICTATE_EVENT = 'otheater:dictate';

export interface DictationDrivers {
  readonly speech?: SpeechRecognizer | undefined;
  readonly recorder?: PcmRecorder | undefined;
}

export interface UseDictationOptions {
  readonly client: ApiClient | undefined;
  readonly scenarioId: string | undefined;
  /** `pt-BR` or `en`: the language of the interface. */
  readonly language: string;
  /** Receives the text of a dictation that ended well (insert or send, see `on_stop`). */
  readonly onText: (result: DictationResult) => void;
  /** Drivers for a test; the page uses the real ones. */
  readonly drivers?: DictationDrivers;
}

export interface DictationControl {
  readonly view: DictationView;
  /** Starts, or stops and delivers when it is recording. */
  readonly toggle: () => void;
  readonly stop: () => void;
  readonly cancel: () => void;
  readonly dismiss: () => void;
  /** The mode of `web.dictation.on_stop` in force, for the label of the stop button. */
  readonly onStopMode: () => DictationResult['mode'];
  /** `web.dictation.partial` in force. */
  readonly showPartial: () => boolean;
}

export function useDictation(options: UseDictationOptions): DictationControl {
  const { client, scenarioId, language, onText } = options;
  const settings = useDictationSettings(client);
  const latest = useRef({ scenarioId, language, onText });
  latest.current = { scenarioId, language, onText };

  const controller = useMemo(
    () =>
      client === undefined
        ? undefined
        : new DictationController({
            api: dictationApiOf(client),
            speech: options.drivers?.speech ?? createWebSpeechRecognizer(),
            recorder: options.drivers?.recorder ?? createPcmRecorder(),
            language: () => latest.current.language,
            scenarioId: () => latest.current.scenarioId,
            settings: () => settings.current,
            deliver: (result) => {
              latest.current.onText(result);
            },
          }),
    // The drivers of a test are fixed for the life of the component.
    [client, settings],
  );

  const idle: DictationView = useMemo(
    () => ({
      phase: 'idle',
      engine: undefined,
      elapsedMs: 0,
      partial: '',
      warning: undefined,
      failure: undefined,
    }),
    [],
  );
  const subscribe = useCallback(
    (listener: () => void) => controller?.subscribe(listener) ?? (() => undefined),
    [controller],
  );
  const view = useSyncExternalStore(subscribe, () => controller?.view ?? idle);

  // Another scenario, or leaving the page, gives up the dictation in course: the text would land in the wrong box.
  useEffect(
    () => () => {
      void controller?.cancel();
    },
    [controller, scenarioId],
  );

  const toggle = useCallback(() => {
    if (controller === undefined) return;
    const { phase } = controller.view;
    if (phase === 'recording') void controller.stop();
    else if (phase === 'idle' || phase === 'failed') void controller.start();
  }, [controller]);

  // The key of the keymap.
  const toggleRef = useRef(toggle);
  toggleRef.current = toggle;
  useEffect(() => {
    const onDictate = () => {
      toggleRef.current();
    };
    document.addEventListener(DICTATE_EVENT, onDictate);
    return () => {
      document.removeEventListener(DICTATE_EVENT, onDictate);
    };
  }, []);

  return {
    view,
    toggle,
    stop: () => {
      void controller?.stop();
    },
    cancel: () => {
      void controller?.cancel();
    },
    dismiss: () => {
      controller?.dismiss();
    },
    onStopMode: () => settings.current.onStop,
    showPartial: () => settings.current.partial === 'show',
  };
}
