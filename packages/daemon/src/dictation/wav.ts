// SPDX-License-Identifier: MPL-2.0
import { DICTATION_SAMPLE_RATE } from '@otheater/core';

/** The size of the header of a WAV file with one PCM `fmt ` chunk and one `data` chunk. */
export const WAV_HEADER_BYTES = 44;

/**
 * Wraps PCM s16le mono 16 kHz in a WAV header (the format whisper.cpp reads without ffmpeg).
 * [proposta] The daemon builds the file itself, so the machine needs neither ffmpeg nor sox: the
 * web sends PCM, and the only conversion in the whole path is the 44-byte header.
 */
export function pcmToWav(pcm: Uint8Array, sampleRate = DICTATION_SAMPLE_RATE): Buffer {
  const header = Buffer.alloc(WAV_HEADER_BYTES);
  const byteRate = sampleRate * 2;
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + pcm.byteLength, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16); // size of the fmt chunk
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(2, 32); // block align
  header.writeUInt16LE(16, 34); // bits per sample
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(pcm.byteLength, 40);
  return Buffer.concat([header, pcm]);
}
