// SPDX-License-Identifier: MPL-2.0
import type { DictationService } from '../../dictation/service.js';
import { ApiFailure } from '../handlers.js';
import type { CommandRegistrar } from './command.js';
import type { CommandRouteDeps } from './deps.js';

/**
 * The dictation of the composer over REST (Phase 12, P14). [proposta] Four commands, all of them
 * POST: the audio chunks and the transcriptions are not repeatable, so they go through the
 * idempotency of the other commands. A daemon with no service answers 503 `unavailable`.
 */

function serviceOf(dictation: DictationService | undefined): DictationService {
  if (dictation === undefined) {
    throw new ApiFailure('unavailable', 'This daemon has no dictation');
  }
  return dictation;
}

export function registerDictationCommands(
  register: CommandRegistrar,
  deps: CommandRouteDeps,
): void {
  register('startDictation', async ({ body }) => await serviceOf(deps.dictation).start(body));
  register('sendDictationAudio', ({ params, body }) =>
    serviceOf(deps.dictation).sendAudio(params.id, body),
  );
  register(
    'transcribeDictation',
    async ({ params, body }) => await serviceOf(deps.dictation).transcribe(params.id, body.final),
  );
  register('finishDictation', ({ params, body }) => {
    serviceOf(deps.dictation).finish(params.id, body);
    return { ok: true as const };
  });
}
