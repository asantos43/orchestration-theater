// SPDX-License-Identifier: MPL-2.0
import { needsInitOf } from '@otheater/client';
import type { OpenScenarioResult, WebSetupGitInitMode } from '@otheater/protocol';
import { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { errorText } from '../components/chat/texts.js';
import { newIdempotencyKey } from '../components/chat/use-director.js';
import type { WizardApi } from './api.js';
import { projectBody, type ProjectDraft } from './project.js';

export interface CreateProject {
  readonly busy: boolean;
  /** What went wrong with the last try, already in the language of the person. */
  readonly failure: string | undefined;
  /** Opens the project of the draft; `undefined` when it failed (the reason is in `failure`). */
  readonly create: (draft: ProjectDraft) => Promise<OpenScenarioResult | undefined>;
  readonly clear: () => void;
}

/**
 * Opens the project of a draft (`POST /v1/scenarios`). The `Idempotency-Key` is the same while the
 * body is the same, so pressing again after a lost answer repeats nothing; another body, another key.
 * `needs_init` (the daemon asks what to do with a folder with no git) gets its own words.
 */
export function useCreateProject(api: WizardApi, mode: WebSetupGitInitMode): CreateProject {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | undefined>(undefined);
  const key = useRef<{ readonly signature: string; readonly value: string } | undefined>(undefined);

  const create = useCallback(
    async (draft: ProjectDraft): Promise<OpenScenarioResult | undefined> => {
      const body = projectBody(draft, mode);
      if (body === undefined) return undefined;
      const signature = JSON.stringify(body);
      if (key.current?.signature !== signature) {
        key.current = { signature, value: newIdempotencyKey() };
      }
      setBusy(true);
      setFailure(undefined);
      try {
        return await api.createProject(body, key.current.value);
      } catch (error: unknown) {
        setFailure(
          needsInitOf(error) === undefined ? errorText(error) : t('setup.project.needsInit'),
        );
        return undefined;
      } finally {
        setBusy(false);
      }
    },
    [api, mode, t],
  );
  const clear = useCallback(() => {
    setFailure(undefined);
  }, []);
  return { busy, failure, create, clear };
}
