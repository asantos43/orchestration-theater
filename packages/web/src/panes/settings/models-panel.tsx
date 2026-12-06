// SPDX-License-Identifier: MPL-2.0
import {
  choiceOf,
  effortOptionsOf,
  modelEffortToggled,
  effortStartModeOf,
  modelPickModeOf,
  readModels,
  registerModels,
  toggleModel,
  type ModelPick,
} from '@otheater/client';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import '../../styles/work.css';
import { Card } from '../../components/Card.js';
import { Badge } from '../../components/ui.js';
import { useTuiTranslate } from '../../tui-translate.js';
import { failureText, type PageTools } from './actions.js';
import type { SettingsData } from './use-settings.js';

/*
 * The list of models of an account (issue #619; the TUI has it since N324, part B2, and N330). It opens
 * after a login as `ui.settingsTab.modelsAfterLogin` says, and on demand with the button Models of an
 * account (the key M of the TUI). The checked models are written as Executors by the flow
 * `add_account`, the way the client does it for the TUI (`registerModels`). What is not about the
 * screen is in `@otheater/client` (`model-register.ts`), with its tests; the texts are the TUI's
 * (`settings.models.*`, `setup.models.*`), and only what the TUI has not (buttons, tags) is in `web`.
 * Each checked model has a chip per effort (N446, issue #629): it starts on the effort of the preset (else
 * the default of the catalog), and more than one chip on makes more than one Executor of the model.
 */

export interface ModelsFlow {
  /** The list that is open, if any. */
  readonly pick: ModelPick | undefined;
  /** Whether the daemon has the routes of the assistant: without them no list can open. */
  readonly available: boolean;
  /**
   * Reads the models of an account and opens the list. `asked` is the button Models: it says why no
   * list opened. `keepMessage` leaves a message already shown alone when the account is logged out.
   */
  readonly open: (
    profileId: string,
    options?: { asked?: boolean; keepMessage?: boolean },
  ) => Promise<void>;
  /** The same, once a login ended (`worked`: it did): called from an effect, never from a render. */
  readonly openAfterLogin: (profileId: string, worked: boolean) => void;
  readonly toggle: (modelId: string) => void;
  /** Selects or clears one effort of a checked model (N446): more than one makes more than one Executor. */
  readonly toggleEffort: (modelId: string, effort: string) => void;
  readonly save: () => void;
  readonly skip: () => void;
}

/** The state and the commands of the list of models of the Subscriptions page. */
export function useModelsFlow(tools: PageTools, data: Pick<SettingsData, 'config'>): ModelsFlow {
  const { t } = useTranslation();
  const tui = useTuiTranslate();
  const setup = tools.api.setup;
  const [pick, setPick] = useState<ModelPick | undefined>(undefined);
  const mode = modelPickModeOf(data.config.config);
  const effortStart = effortStartModeOf(data.config.config);
  const assistant = t('settings.models.assistant');

  const open: ModelsFlow['open'] = async (profileId, options = {}) => {
    if (setup === undefined) return;
    await tools.act(async () => {
      const read = await readModels(setup, profileId, mode, effortStart);
      switch (read.kind) {
        case 'failed':
          tools.say(
            tui('settings.models.failed', {
              profile: profileId,
              message: failureText(read.error, tui),
            }),
            'warn',
          );
          return;
        case 'logged_out':
          // A login that failed already said why: the warning would hide the reason.
          if (options.keepMessage !== true) {
            tools.say(tui('setup.models.loggedOut', { profile: profileId }), 'warn');
          }
          return;
        case 'pick':
          setPick(read.pick);
          return;
        case 'unavailable':
          tools.say(
            tui('settings.models.unavailable', { profile: profileId, reason: read.reason }),
            'warn',
          );
          return;
        case 'noCatalog':
        case 'allRegistered':
          // The button says why no list opened; after a login the silence stays.
          if (options.asked === true) {
            tools.say(
              tui(`settings.models.${read.kind}`, { profile: profileId, assistant }),
              'warn',
            );
          }
      }
    });
  };

  const save = () => {
    if (pick === undefined || setup === undefined) return;
    const choice = choiceOf(pick);
    const profile = choice.profileId;
    void tools.act(async () => {
      const result = await registerModels(setup, choice, () => {
        tools.say(tui('settings.models.saving', { profile }), 'ok');
      });
      switch (result.kind) {
        case 'none':
          setPick(undefined);
          tools.say(tui('settings.models.none', { profile }), 'warn');
          return;
        case 'busy':
          // [proposta] The list stays open, so the choice is not lost while the run is finished or
          // cancelled in the assistant (the TUI closes it).
          tools.say(tui('settings.models.busy', { profile, assistant }), 'warn');
          return;
        case 'failed':
          tools.say(
            tui('settings.models.writeFailed', {
              profile,
              message: failureText(result.error, tui),
            }),
            'err',
          );
          return;
        case 'registered':
          setPick(undefined);
          tools.say(
            tui('settings.models.registered', {
              profile,
              count: result.ids.length,
              ids: result.ids.join(', '),
            }),
            'ok',
          );
          tools.reload();
      }
    });
  };

  return {
    pick,
    available: setup !== undefined,
    open,
    openAfterLogin: (profileId, worked) => {
      void open(profileId, { keepMessage: !worked });
    },
    toggle: (modelId) => {
      setPick((current) => (current === undefined ? current : toggleModel(current, modelId)));
    },
    toggleEffort: (modelId, effort) => {
      setPick((current) =>
        current === undefined ? current : modelEffortToggled(current, modelId, effort),
      );
    },
    save,
    skip: () => {
      if (pick === undefined) return;
      tools.say(tui('settings.models.skipped', { profile: pick.profileId }), 'warn');
      setPick(undefined);
    },
  };
}

/** The list of models of one account: a box per model, the registered ones off. */
export function ModelsPanel(props: {
  readonly pick: ModelPick;
  readonly busy: boolean;
  readonly onToggle: (modelId: string) => void;
  readonly onEffort: (modelId: string, effort: string) => void;
  readonly onSave: () => void;
  readonly onSkip: () => void;
}) {
  const { t } = useTranslation();
  const tui = useTuiTranslate();
  const { pick } = props;
  return (
    <Card id="settings.models" title={tui('setup.models.title', { profile: pick.profileId })}>
      <div className="modelpick" role="group">
        {pick.models.map((model) => {
          const registered = model.registered.length > 0;
          const name = model.name !== null && model.name !== model.id ? ` (${model.name})` : '';
          const checked = !registered && pick.checked.includes(model.id);
          const options = effortOptionsOf(model);
          const selected = pick.efforts[model.id] ?? [];
          return (
            <div key={model.id} className="mp-row">
              <label className={registered ? 'off' : undefined}>
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={registered || props.busy}
                  onChange={() => {
                    props.onToggle(model.id);
                  }}
                />
                <b>{model.id}</b>
                {name === '' ? null : <span className="faint">{name}</span>}
                {model.preset.length > 0 ? (
                  <Badge tone="info">{tui('setup.models.inPreset')}</Badge>
                ) : null}
                {model.floating === null ? null : (
                  <span title={tui(`setup.models.floating.${model.floating}`)}>
                    <Badge tone="warn">{t('settings.models.floating')}</Badge>
                  </span>
                )}
                {registered ? <Badge tone="ok">{tui('setup.models.registered')}</Badge> : null}
              </label>
              {checked ? (
                <span
                  className="mp-efforts"
                  role="group"
                  aria-label={t('settings.models.effortLabel', { model: model.id })}
                >
                  {options.map((effort) => (
                    <button
                      key={effort}
                      type="button"
                      className={`btn sm${selected.includes(effort) ? ' pri' : ''}`}
                      aria-pressed={selected.includes(effort)}
                      disabled={props.busy}
                      onClick={() => {
                        props.onEffort(model.id, effort);
                      }}
                    >
                      {t(`efforts.${effort}`, { defaultValue: effort })}
                    </button>
                  ))}
                </span>
              ) : null}
            </div>
          );
        })}
      </div>
      <div className="actions end">
        <button className="btn sm" disabled={props.busy} onClick={props.onSkip}>
          {t('settings.models.skip')}
        </button>
        <button className="btn pri sm" disabled={props.busy} onClick={props.onSave}>
          {t('settings.models.save')}
        </button>
      </div>
    </Card>
  );
}
