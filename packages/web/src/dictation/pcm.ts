// SPDX-License-Identifier: MPL-2.0

/** The rate the daemon's `local` engine takes (`DICTATION_AUDIO_FORMAT`: PCM s16le mono 16 kHz). */
export const TARGET_RATE = 16_000;

/**
 * Turns the blocks the microphone gives (Float32, the rate of the audio context) into PCM signed 16
 * bit little endian at 16 kHz. Each output sample is the mean of the input samples it spans (a box
 * filter, enough for speech), and what is left of a block carries to the next, so no block is
 * dropped or doubled. [proposta] A box filter instead of a worklet with a proper resampler: it keeps
 * the capture inside `script-src 'self'` with no extra file, and whisper.cpp is not sensitive to it.
 */
export class PcmResampler {
  readonly #ratio: number;
  #position = 0;
  #sum = 0;
  #count = 0;

  constructor(fromRate: number) {
    this.#ratio = Math.max(1, fromRate / TARGET_RATE);
  }

  push(input: Float32Array): Uint8Array {
    const out = new Int16Array(Math.ceil(input.length / this.#ratio) + 1);
    let written = 0;
    for (const sample of input) {
      this.#sum += sample;
      this.#count += 1;
      this.#position += 1;
      if (this.#position >= this.#ratio) {
        const mean = this.#sum / this.#count;
        const clamped = Math.max(-1, Math.min(1, mean));
        out[written] = Math.round(clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff);
        written += 1;
        this.#position -= this.#ratio;
        this.#sum = 0;
        this.#count = 0;
      }
    }
    // Little endian whatever the machine is: the bytes are written one by one.
    const bytes = new Uint8Array(written * 2);
    for (let index = 0; index < written; index += 1) {
      const value = out[index] ?? 0;
      bytes[index * 2] = value & 0xff;
      bytes[index * 2 + 1] = (value >> 8) & 0xff;
    }
    return bytes;
  }
}
