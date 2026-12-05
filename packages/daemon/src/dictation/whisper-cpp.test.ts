// SPDX-License-Identifier: MPL-2.0
import { readdir, readFile } from 'node:fs/promises';
import { AdapterUnavailable, Cancelled, InvalidInput } from '@otheater/core';
import { afterEach, describe, expect, it } from 'vitest';
import { makeTempDataDir } from '../test-helpers.js';
import {
  cleanWhisperOutput,
  DictationTimeout,
  WhisperCppDictation,
  whisperLanguage,
  type ExecFileFn,
  type WhisperCppSettings,
} from './whisper-cpp.js';

/**
 * The `local` engine (Phase 12, P14), with the child process faked: no whisper.cpp, no model and
 * no microphone run here. The temporary file is real, so the test can see that it is gone.
 */

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});

const SETTINGS: WhisperCppSettings = {
  binary: '/opt/whisper/whisper-cli',
  model: '/opt/whisper/ggml-base.bin',
  threads: 3,
  timeoutMs: 5_000,
};

interface Rig {
  readonly adapter: WhisperCppDictation;
  readonly tmp: string;
  readonly calls: { file: string; args: readonly string[]; wav: Buffer | undefined }[];
}

async function makeRig(
  exec: (call: { file: string; args: readonly string[] }) => string | Error,
  settings: Partial<WhisperCppSettings> = {},
  exists: (path: string) => boolean = () => true,
): Promise<Rig> {
  const tmp = await makeTempDataDir();
  cleanups.push(() => tmp.dispose());
  const calls: Rig['calls'] = [];
  const run: ExecFileFn = async (file, args) => {
    const wavPath = args[args.indexOf('-f') + 1];
    const wav = wavPath === undefined ? undefined : await readFile(wavPath);
    calls.push({ file, args, wav });
    const result = exec({ file, args });
    if (result instanceof Error) throw result;
    return { stdout: result, stderr: '' };
  };
  const adapter = new WhisperCppDictation({
    settings: () => ({ ...SETTINGS, ...settings }),
    tmpDir: tmp.dir,
    exec: run,
    exists: (path) => Promise.resolve(exists(path)),
  });
  return { adapter, tmp: tmp.dir, calls };
}

const pcm = (seconds: number): Uint8Array => new Uint8Array(seconds * 32_000);

describe('whisperLanguage (P14)', () => {
  it('takes the two letter code, or auto', () => {
    expect(whisperLanguage('pt-BR')).toBe('pt');
    expect(whisperLanguage('en_US')).toBe('en');
    expect(whisperLanguage('auto')).toBe('auto');
    expect(whisperLanguage('')).toBe('auto');
  });
});

describe('cleanWhisperOutput (P14)', () => {
  it('joins the lines and drops the marks of silence', () => {
    expect(cleanWhisperOutput(' Hello\n  there. [BLANK_AUDIO]\n')).toBe('Hello there.');
    expect(cleanWhisperOutput('[BLANK_AUDIO]\n')).toBe('');
  });
});

describe('WhisperCppDictation.check (P14)', () => {
  it('says why it cannot run, in order', async () => {
    const none = await makeRig(() => '', { binary: undefined });
    expect(await none.adapter.check()).toEqual({
      available: false,
      reason: 'binary_not_configured',
    });
    const noModel = await makeRig(() => '', { model: undefined });
    expect(await noModel.adapter.check()).toEqual({
      available: false,
      reason: 'model_not_configured',
    });
    const noBinary = await makeRig(
      () => '',
      {},
      (path) => path !== SETTINGS.binary,
    );
    expect(await noBinary.adapter.check()).toEqual({ available: false, reason: 'binary_missing' });
    const noFile = await makeRig(
      () => '',
      {},
      (path) => path !== SETTINGS.model,
    );
    expect(await noFile.adapter.check()).toEqual({ available: false, reason: 'model_missing' });
    const ok = await makeRig(() => '');
    expect(await ok.adapter.check()).toEqual({ available: true });
  });

  it('keeps the audio on the machine and takes PCM', async () => {
    const rig = await makeRig(() => '');
    expect(rig.adapter.capabilities()).toEqual({
      input: 'audio',
      partial: true,
      audioLeavesMachine: false,
    });
    expect(rig.adapter.engine).toBe('local');
  });
});

describe('WhisperCppDictation.transcribe (P14)', () => {
  it('runs whisper-cli over a WAV and returns the text, then removes the file', async () => {
    const rig = await makeRig(() => ' Olá, mundo.\n');
    const result = await rig.adapter.transcribe({
      audio: pcm(2),
      language: 'pt-BR',
      final: true,
    });
    expect(result.text).toBe('Olá, mundo.');
    expect(rig.calls).toHaveLength(1);
    const call = rig.calls[0];
    expect(call?.file).toBe(SETTINGS.binary);
    expect(call?.args).toEqual(
      expect.arrayContaining(['-m', SETTINGS.model, '-l', 'pt', '-nt', '-np', '-t', '3']),
    );
    expect(call?.wav?.toString('ascii', 0, 4)).toBe('RIFF');
    expect(call?.wav?.byteLength).toBe(44 + 64_000);
    expect(await readdir(rig.tmp)).toEqual([]);
  });

  it('pads audio under one second, so whisper.cpp hears something', async () => {
    const rig = await makeRig(() => 'ok');
    await rig.adapter.transcribe({ audio: pcm(0.1), language: 'en', final: false });
    expect(rig.calls[0]?.wav?.byteLength).toBe(44 + 40_000);
  });

  it('removes the file when the process fails', async () => {
    const rig = await makeRig(() => new Error('boom'));
    await expect(
      rig.adapter.transcribe({ audio: pcm(1), language: 'en', final: true }),
    ).rejects.toBeInstanceOf(AdapterUnavailable);
    expect(await readdir(rig.tmp)).toEqual([]);
  });

  it('maps a killed process to the timeout and a missing binary to unavailable', async () => {
    const killed = await makeRig(() => Object.assign(new Error('x'), { killed: true }));
    await expect(
      killed.adapter.transcribe({ audio: pcm(1), language: 'en', final: true }),
    ).rejects.toBeInstanceOf(DictationTimeout);
    const gone = await makeRig(() => Object.assign(new Error('x'), { code: 'ENOENT' }));
    const error = await gone.adapter
      .transcribe({ audio: pcm(1), language: 'en', final: true })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AdapterUnavailable);
    expect(error).not.toBeInstanceOf(DictationTimeout);
  });

  it('refuses half a sample, an aborted signal and an engine that is not usable', async () => {
    const rig = await makeRig(() => 'x');
    await expect(
      rig.adapter.transcribe({ audio: new Uint8Array(3), language: 'en', final: true }),
    ).rejects.toBeInstanceOf(InvalidInput);
    const controller = new AbortController();
    controller.abort();
    await expect(
      rig.adapter.transcribe({
        audio: pcm(1),
        language: 'en',
        final: true,
        signal: controller.signal,
      }),
    ).rejects.toBeInstanceOf(Cancelled);
    const off = await makeRig(() => 'x', { binary: undefined });
    await expect(
      off.adapter.transcribe({ audio: pcm(1), language: 'en', final: true }),
    ).rejects.toBeInstanceOf(AdapterUnavailable);
    expect(rig.calls).toHaveLength(0);
  });

  it('does not put the text or the audio in the error', async () => {
    const rig = await makeRig(() =>
      Object.assign(new Error('secret words'), { stdout: 'secret words', stderr: 'secret' }),
    );
    const error = (await rig.adapter
      .transcribe({ audio: pcm(1), language: 'en', final: true })
      .catch((e: unknown) => e)) as Error;
    expect(error.message).not.toContain('secret');
  });
});
