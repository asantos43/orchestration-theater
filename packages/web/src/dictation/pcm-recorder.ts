// SPDX-License-Identifier: MPL-2.0
import { DictationCaptureError, type PcmRecorder, type PcmSession } from '@otheater/client';
import { PcmResampler } from './pcm.js';

/*
 * The microphone as PCM for the `local` engine (P14 of docs/32): `getUserMedia`, a `ScriptProcessorNode`
 * (deprecated, but it needs no extra file, and the CSP of the page allows only `'self'` scripts and
 * workers, no `blob:`; an AudioWorklet is the [proposta] for when the bundle ships one) and the
 * resampler to 16 kHz. Nothing is kept: every block goes to `onPcm` and is forgotten.
 */

/* eslint-disable @typescript-eslint/no-deprecated -- the ScriptProcessorNode is the choice documented above */

const BLOCK = 4096;

interface AudioWindow {
  readonly AudioContext?: typeof AudioContext;
  readonly webkitAudioContext?: typeof AudioContext;
  readonly navigator: { readonly mediaDevices?: MediaDevices };
}

function reasonOf(error: unknown): DictationCaptureError {
  const name = error instanceof Error ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return new DictationCaptureError('permission_denied');
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return new DictationCaptureError('no_microphone');
  }
  return new DictationCaptureError('unknown');
}

export function createPcmRecorder(win: AudioWindow = window): PcmRecorder {
  const Context = win.AudioContext ?? win.webkitAudioContext;
  const devices = win.navigator.mediaDevices;
  return {
    available: () => Context !== undefined && typeof devices?.getUserMedia === 'function',
    async start(onPcm): Promise<PcmSession> {
      if (Context === undefined || devices === undefined) {
        throw new DictationCaptureError('not_supported');
      }
      let stream: MediaStream;
      try {
        stream = await devices.getUserMedia({
          audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
        });
      } catch (error) {
        throw reasonOf(error);
      }
      const context = new Context();
      const source = context.createMediaStreamSource(stream);
      const processor = context.createScriptProcessor(BLOCK, 1, 1);
      // The processor only runs while it is connected to the destination; a gain of 0 keeps it silent.
      const mute = context.createGain();
      mute.gain.value = 0;
      const resampler = new PcmResampler(context.sampleRate);
      let open = true;
      processor.onaudioprocess = (event) => {
        if (!open) return;
        const pcm = resampler.push(event.inputBuffer.getChannelData(0));
        if (pcm.length > 0) onPcm(pcm);
      };
      source.connect(processor);
      processor.connect(mute);
      mute.connect(context.destination);
      const release = async (): Promise<void> => {
        open = false;
        processor.onaudioprocess = null;
        source.disconnect();
        processor.disconnect();
        mute.disconnect();
        for (const track of stream.getTracks()) track.stop();
        await context.close().catch(() => undefined);
      };
      return {
        stop: release,
        abort: () => {
          void release();
        },
      };
    },
  };
}
