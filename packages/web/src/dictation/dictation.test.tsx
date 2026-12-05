// @vitest-environment happy-dom
// SPDX-License-Identifier: MPL-2.0
import type {
  ApiClient,
  DictationResult,
  DictationView,
  PcmRecorder,
  PcmSession,
} from '@otheater/client';
import { API_ROUTES, DICTATION_FAIL_REASONS } from '@otheater/protocol';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it } from 'vitest';
import { createWebI18n, type Locale } from '../i18n.js';
import { dictationSettingsFrom, DEFAULT_DICTATION_SETTINGS } from './config.js';
import { clock, DictationBar } from './DictationBar.js';
import { DICTATE_EVENT, useDictation } from './use-dictation.js';

/*
 * The dictation in the page (P14 of docs/32): the bar and the hook over a fake daemon and a fake
 * microphone. No audio, no network, no whisper.
 */

let mounted: { readonly root: Root; readonly container: HTMLElement } | undefined;

afterEach(() => {
  if (mounted !== undefined) {
    const { root, container } = mounted;
    act(() => {
      root.unmount();
    });
    container.remove();
    mounted = undefined;
  }
});

async function render(node: React.ReactNode, locale: Locale = 'en'): Promise<HTMLElement> {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const i18n = await createWebI18n(locale);
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>);
  });
  mounted = { root, container };
  return container;
}

function noop(): void {
  // The test does not look at this callback.
}

const VIEW: DictationView = {
  phase: 'recording',
  engine: 'local',
  elapsedMs: 7_400,
  partial: '',
  warning: undefined,
  failure: undefined,
};

function bar(
  view: DictationView,
  onStopMode: 'insert' | 'send' | 'discard' = 'insert',
  partial = true,
) {
  return (
    <DictationBar
      view={view}
      onStopMode={onStopMode}
      showPartial={partial}
      onStop={noop}
      onCancel={noop}
      onRetry={noop}
      onClose={noop}
    />
  );
}

describe('the "Gravando" bar (P14)', () => {
  it('shows nothing while idle', async () => {
    const container = await render(bar({ ...VIEW, phase: 'idle' }));
    expect(container.querySelector('.dict')).toBeNull();
  });

  it('shows the time and "listening" until something is heard, then the partial text', async () => {
    let container = await render(bar(VIEW));
    expect(container.querySelector('.tm')?.textContent).toBe('0:07');
    expect(container.querySelector('.part')?.textContent).toBe('listening…');
    expect(container.querySelector('.dict .btn.pri')?.textContent).toBe('Stop and insert');
    act(() => {
      mounted?.root.unmount();
    });
    mounted = undefined;
    container.remove();
    container = await render(bar({ ...VIEW, partial: 'run the tests' }));
    expect(container.querySelector('.part')?.textContent).toBe('run the tests');
  });

  it('hides the partial text with web.dictation.partial: hide', async () => {
    const container = await render(bar({ ...VIEW, partial: 'secret words' }, 'insert', false));
    expect(container.querySelector('.part')?.textContent).toBe('listening…');
  });

  it('names the stop button after web.dictation.on_stop', async () => {
    const send = await render(bar(VIEW, 'send'), 'pt-BR');
    expect(send.querySelector('.dict .btn.pri')?.textContent).toBe('Parar e enviar');
    expect(send.querySelector('.dict .btn.pri')?.getAttribute('title')).toBe(
      'web.dictation.on_stop: send',
    );
  });

  it('says in plain sight that the audio leaves the machine when auto fell back to the browser', async () => {
    const container = await render(
      bar({ ...VIEW, engine: 'browser', warning: { reason: 'binary_not_configured' } }),
    );
    const note = container.querySelector('.dict-note');
    expect(note?.getAttribute('role')).toBe('status');
    expect(note?.textContent).toContain('your audio leaves this machine');
    expect(note?.textContent).toContain('app.dictation.local.binary');
  });

  it('has no note when the audio stays here', async () => {
    const container = await render(bar(VIEW));
    expect(container.querySelector('.dict-note')).toBeNull();
  });

  it('shows the error state with the reason, a retry and a close', async () => {
    const container = await render(
      bar({ ...VIEW, phase: 'failed', engine: undefined, failure: 'permission_denied' }),
    );
    const failed = container.querySelector('.dict.fail');
    expect(failed?.getAttribute('role')).toBe('alert');
    expect(failed?.querySelector('b')?.textContent).toBe('Dictation unavailable');
    expect(failed?.querySelector('.part')?.textContent).toContain('blocked the microphone');
    expect([...(failed?.querySelectorAll('button') ?? [])].map((b) => b.textContent)).toEqual([
      'Try again',
      'Close',
    ]);
  });

  it('has a text, in both languages, for every reason a dictation can fail', async () => {
    for (const locale of ['en', 'pt-BR'] as const) {
      for (const reason of DICTATION_FAIL_REASONS) {
        const container = await render(
          bar({ ...VIEW, phase: 'failed', engine: undefined, failure: reason }),
          locale,
        );
        const text = container.querySelector('.part')?.textContent ?? '';
        expect(text, `${locale} ${reason}`).not.toBe('');
        expect(text, `${locale} ${reason}`).not.toContain('dictation.fail');
        act(() => {
          mounted?.root.unmount();
        });
        container.remove();
        mounted = undefined;
      }
    }
  });

  it('writes the clock as minutes and seconds', () => {
    expect(clock(0)).toBe('0:00');
    expect(clock(65_900)).toBe('1:05');
    expect(clock(-5)).toBe('0:00');
  });
});

describe('the settings of the dictation (P14)', () => {
  it('reads web.dictation.partial and web.dictation.on_stop, and falls back to the defaults', () => {
    expect(DEFAULT_DICTATION_SETTINGS).toEqual({ partial: 'show', onStop: 'insert' });
    expect(
      dictationSettingsFrom({ 'web.dictation.partial': 'hide', 'web.dictation.on_stop': 'send' }),
    ).toEqual({ partial: 'hide', onStop: 'send' });
    expect(
      dictationSettingsFrom({ 'web.dictation.partial': 'sometimes', 'web.dictation.on_stop': 3 }),
    ).toEqual(DEFAULT_DICTATION_SETTINGS);
  });
});

// ---- The hook over a fake daemon ---------------------------------------------------------------

const START_LOCAL = {
  id: 'd1',
  engine: 'local',
  requested: 'auto',
  language: 'auto',
  audioLeavesMachine: false,
  fallback: null,
  failure: null,
  partialIntervalMs: null,
  maxDurationMs: 120_000,
  audio: { format: 'pcm_s16le_16000_mono', sampleRate: 16_000, chunkMaxBytes: 262_144 },
};

/** An `ApiClient` that answers the routes of the dictation (and the config) and keeps what it was asked. */
function fakeClient(config: Record<string, unknown> = {}) {
  const calls: { readonly id: string; readonly body: unknown }[] = [];
  const client = {
    call: (route: { readonly id: string }, options: { readonly body?: unknown } = {}) => {
      calls.push({ id: route.id, body: options.body });
      switch (route) {
        case API_ROUTES.getConfig:
          return Promise.resolve({ config });
        case API_ROUTES.startDictation:
          return Promise.resolve(START_LOCAL);
        case API_ROUTES.sendDictationAudio:
          return Promise.resolve({ audioMs: 100 });
        case API_ROUTES.transcribeDictation:
          return Promise.resolve({ text: ' olá mundo ', audioMs: 100, elapsedMs: 5, final: true });
        case API_ROUTES.finishDictation:
          return Promise.resolve({ ok: true });
        default:
          return Promise.reject(new Error(`unexpected route ${route.id}`));
      }
    },
  } as unknown as ApiClient;
  return { client, calls };
}

function fakeRecorder() {
  const state = { onPcm: noop as (pcm: Uint8Array) => void, stopped: false };
  const recorder: PcmRecorder = {
    available: () => true,
    start: (onPcm) => {
      state.onPcm = onPcm;
      const session: PcmSession = {
        stop: () => {
          state.stopped = true;
          return Promise.resolve();
        },
        abort: noop,
      };
      return Promise.resolve(session);
    },
  };
  return { recorder, state };
}

function Probe(props: {
  readonly client: ApiClient;
  readonly recorder: PcmRecorder;
  readonly texts: DictationResult[];
}) {
  const dictation = useDictation({
    client: props.client,
    scenarioId: 'S1',
    language: 'pt-BR',
    onText: (result) => props.texts.push(result),
    drivers: { recorder: props.recorder, speech: undefined },
  });
  return (
    <div>
      <b id="phase">{dictation.view.phase}</b>
      <DictationBar
        view={dictation.view}
        onStopMode={dictation.onStopMode()}
        showPartial={dictation.showPartial()}
        onStop={dictation.stop}
        onCancel={dictation.cancel}
        onRetry={dictation.toggle}
        onClose={dictation.dismiss}
      />
    </div>
  );
}

async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

describe('the hook of the composer (P14)', () => {
  it('starts on the key of chat.dictate, and the second press stops it and delivers the text', async () => {
    const { client, calls } = fakeClient({ web: { dictation: { on_stop: 'insert' } } });
    const { recorder, state } = fakeRecorder();
    const texts: DictationResult[] = [];
    const container = await render(<Probe client={client} recorder={recorder} texts={texts} />);
    await flush();
    expect(container.querySelector('#phase')?.textContent).toBe('idle');

    act(() => {
      document.dispatchEvent(new CustomEvent(DICTATE_EVENT));
    });
    await flush();
    expect(container.querySelector('#phase')?.textContent).toBe('recording');
    expect(container.querySelector('.dict')).not.toBeNull();
    expect(calls.find((call) => call.id === 'startDictation')?.body).toEqual({
      language: 'pt-BR',
      scenarioId: 'S1',
    });

    // A block of audio reaches the daemon as base64, never as text.
    act(() => {
      state.onPcm(new Uint8Array([1, 0, 2, 0]));
    });
    await flush();
    expect(calls.find((call) => call.id === 'sendDictationAudio')?.body).toEqual({
      pcm: 'AQACAA==',
      seq: 0,
    });

    act(() => {
      document.dispatchEvent(new CustomEvent(DICTATE_EVENT));
    });
    await flush();
    expect(state.stopped).toBe(true);
    expect(texts).toEqual([{ text: 'olá mundo', mode: 'insert' }]);
    expect(container.querySelector('#phase')?.textContent).toBe('idle');
    const finish = calls.find((call) => call.id === 'finishDictation')?.body;
    expect(finish).toMatchObject({ outcome: 'inserted', chars: 9 });
    expect(JSON.stringify(finish)).not.toContain('olá');
  });

  it('gives up with the Cancel button and delivers nothing', async () => {
    const { client, calls } = fakeClient();
    const { recorder } = fakeRecorder();
    const texts: DictationResult[] = [];
    const container = await render(<Probe client={client} recorder={recorder} texts={texts} />);
    await flush();
    act(() => {
      document.dispatchEvent(new CustomEvent(DICTATE_EVENT));
    });
    await flush();
    const cancel = [...container.querySelectorAll('.dict button')].find(
      (button) => button.textContent === 'Cancel',
    );
    act(() => {
      cancel?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await flush();
    expect(texts).toEqual([]);
    expect(container.querySelector('#phase')?.textContent).toBe('idle');
    expect(calls.find((call) => call.id === 'finishDictation')?.body).toMatchObject({
      outcome: 'cancelled',
    });
  });

  it('shows the error state when the microphone is not available', async () => {
    const { client } = fakeClient();
    const recorder: PcmRecorder = {
      available: () => false,
      start: () => Promise.reject(new Error('no')),
    };
    const container = await render(<Probe client={client} recorder={recorder} texts={[]} />);
    await flush();
    act(() => {
      document.dispatchEvent(new CustomEvent(DICTATE_EVENT));
    });
    await flush();
    expect(container.querySelector('#phase')?.textContent).toBe('failed');
    expect(container.querySelector('.dict.fail')).not.toBeNull();
  });
});
