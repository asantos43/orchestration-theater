// SPDX-License-Identifier: MPL-2.0
import {
  approvalOf,
  bundlesApiOf,
  bundlesDetailRows,
  changeRows,
  installedKey,
  originText,
  pluginsOf,
  previewRows,
  safeText,
  type ApiClient,
} from '@otheater/client';
import type { ApiInstalledBundle, InstallBundleResult } from '@otheater/protocol';
import { useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import '../../styles/work.css';
import { Card } from '../../components/Card.js';
import { useTuiTranslate } from '../../tui-translate.js';
import { CommandError, PaneState } from '../shared/pane-state.js';
import { eventMatcher, useEventSignal } from '../shared/use-events.js';
import { useCommand, useLoad } from '../shared/use-load.js';
import { BundlesTable, TextRows, type BundleRowView } from './bundles-table.js';

/** Install, update, remove, turn on and off, and what the plugins of a bundle do. */
const BUNDLE_EVENTS = eventMatcher([], ['bundle.']);

type Mode =
  | { readonly kind: 'idle' }
  | { readonly kind: 'origin'; readonly origin: string }
  | {
      readonly kind: 'preview';
      readonly origin: string;
      readonly result: InstallBundleResult;
      readonly installed: ApiInstalledBundle | undefined;
      readonly confirmed: boolean;
    }
  | { readonly kind: 'ask'; readonly action: 'remove' | 'turnOff'; readonly id: string }
  | { readonly kind: 'detail'; readonly id: string };

const IDLE: Mode = { kind: 'idle' };

/** The "Conteúdo" column: how many of each thing the bundle brought, as the mockup writes it. */
function contentOf(bundle: ApiInstalledBundle): string {
  const parts = Object.entries(bundle.sections)
    .filter(([, refs]) => refs.length > 0)
    .map(([name, refs]) => `${String(refs.length)} ${safeText(name)}`);
  return parts.join(' · ');
}

interface Line {
  readonly tone: 'ok' | 'warn';
  readonly text: string;
}

/**
 * The Bundles tab over the daemon: the installed bundles, with the install flow of the TUI (read
 * the origin, show the whole preview, approve, install by the hash that was shown), update, turn
 * the whole bundle on and off, remove (both ask first) and the detail of one bundle. [proposta]
 * The plugins of a bundle per project stay in the Plugins tab and in the TUI, because the web has
 * no selected project; the "Escopo" column says `global`, which is what these commands touch.
 */
export function LiveBundles(props: { readonly client: ApiClient }) {
  const { t } = useTranslation();
  const tui = useTuiTranslate();
  const api = useMemo(() => bundlesApiOf(props.client), [props.client]);
  const signal = useEventSignal(BUNDLE_EVENTS);
  const { state, reload } = useLoad(() => api.list(), [api, signal]);
  const command = useCommand();
  const [mode, setMode] = useState<Mode>(IDLE);
  const [line, setLine] = useState<Line | undefined>(undefined);

  const run = (job: () => Promise<Line | undefined>, after?: () => void) => {
    setLine(undefined);
    void command.run(async () => {
      const result = await job();
      if (result !== undefined) setLine(result);
      after?.();
      reload();
    });
  };

  return (
    <PaneState state={state} onRetry={reload}>
      {(bundles) => {
        const find = (id: string) => bundles.find((bundle) => bundle.id === id);
        const rows: BundleRowView[] = bundles.map((bundle) => ({
          id: bundle.id,
          version: bundle.version,
          signature: bundle.signature,
          scope: t('bundles.scopeGlobal'),
          content: contentOf(bundle),
          on: bundle.enabled,
        }));

        const showPreview = (origin: string, installed: ApiInstalledBundle | undefined) => {
          setLine(undefined);
          void command.run(async () => {
            const result = await api.preview(origin);
            setMode({ kind: 'preview', origin, result, installed, confirmed: false });
          });
        };
        const approve = (current: Extract<Mode, { kind: 'preview' }>) => {
          run(
            async () => {
              const done = await api.install(current.origin, current.result.preview.hash);
              return {
                tone: 'ok',
                text: tui(installedKey(done), {
                  id: safeText(done.preview.bundleId),
                  version: safeText(done.preview.version),
                  previous: safeText(
                    current.installed?.version ?? done.preview.previousVersion ?? '',
                  ),
                }),
              };
            },
            () => {
              setMode(IDLE);
            },
          );
        };

        const act = (action: 'toggle' | 'update' | 'remove' | 'details', row: BundleRowView) => {
          const bundle = find(row.id);
          if (bundle === undefined) return;
          setLine(undefined);
          if (action === 'details') {
            setMode(
              mode.kind === 'detail' && mode.id === bundle.id
                ? IDLE
                : { kind: 'detail', id: bundle.id },
            );
          } else if (action === 'update') {
            showPreview(originText(bundle.origin), bundle);
          } else if (action === 'remove') {
            setMode({ kind: 'ask', action: 'remove', id: bundle.id });
          } else if (bundle.enabled) {
            setMode({ kind: 'ask', action: 'turnOff', id: bundle.id });
          } else {
            run(async () => {
              await api.turnOn(bundle.id);
              return {
                tone: 'ok',
                text: tui('bundles.result.turnedOn', { id: safeText(bundle.id) }),
              };
            });
          }
        };

        const confirmAsk = (current: Extract<Mode, { kind: 'ask' }>) => {
          run(
            async () => {
              if (current.action === 'remove') {
                await api.remove(current.id);
                return {
                  tone: 'ok',
                  text: tui('bundles.result.removed', { id: safeText(current.id) }),
                };
              }
              await api.turnOff(current.id);
              return {
                tone: 'ok',
                text: tui('bundles.result.turnedOff', { id: safeText(current.id) }),
              };
            },
            () => {
              setMode(IDLE);
            },
          );
        };

        let panel: ReactNode = null;
        if (mode.kind === 'origin') {
          panel = (
            <Card
              id="bundles.install"
              title={t('bundles.installTitle')}
              aside={t('bundles.installAside')}
            >
              <div className="rowbar" style={{ margin: 0 }}>
                <input
                  className="in"
                  style={{ flex: 1, minWidth: '240px' }}
                  placeholder={t('bundles.originPlaceholder')}
                  aria-label={t('bundles.installAside')}
                  value={mode.origin}
                  onChange={(event) => {
                    setMode({ kind: 'origin', origin: event.target.value });
                  }}
                />
                <button
                  className="btn sm"
                  onClick={() => {
                    setMode(IDLE);
                  }}
                >
                  {t('work.cancel')}
                </button>
                <button
                  className="btn pri sm"
                  disabled={command.busy || mode.origin.trim() === ''}
                  onClick={() => {
                    showPreview(mode.origin.trim(), undefined);
                  }}
                >
                  {t('bundles.read')}
                </button>
              </div>
            </Card>
          );
        } else if (mode.kind === 'preview') {
          const how = approvalOf(mode.result.preview);
          const preview = mode.result.preview;
          panel = (
            <Card
              id="bundles.preview"
              title={
                mode.installed === undefined
                  ? tui('bundles.approve.install', {
                      id: safeText(preview.bundleId),
                      version: safeText(preview.version),
                    })
                  : tui('bundles.approve.update', {
                      id: safeText(mode.installed.id),
                      from: safeText(mode.installed.version),
                      to: safeText(preview.version),
                    })
              }
            >
              {mode.installed === undefined ? null : (
                <TextRows rows={changeRows(mode.installed, preview, tui)} />
              )}
              <TextRows rows={previewRows(preview, tui)} />
              {how === 'yes' ? (
                <label style={{ display: 'block', marginTop: '10px' }}>
                  <input
                    type="checkbox"
                    checked={mode.confirmed}
                    onChange={(event) => {
                      setMode({ ...mode, confirmed: event.target.checked });
                    }}
                  />{' '}
                  {t('bundles.confirmRead')}
                </label>
              ) : null}
              <div className="actions end" style={{ marginTop: '10px' }}>
                <button
                  className="btn sm"
                  onClick={() => {
                    setMode(IDLE);
                  }}
                >
                  {t('work.cancel')}
                </button>
                {how === 'refused' ? null : (
                  <button
                    className="btn pri sm"
                    disabled={command.busy || (how === 'yes' && !mode.confirmed)}
                    onClick={() => {
                      approve(mode);
                    }}
                  >
                    {t('bundles.approve')}
                  </button>
                )}
              </div>
            </Card>
          );
        } else if (mode.kind === 'detail') {
          const bundle = find(mode.id);
          if (bundle !== undefined) {
            panel = (
              <Card
                id="bundles.detail"
                title={t('bundles.detailTitle', { id: safeText(bundle.id) })}
                aside={bundle.version}
              >
                <TextRows
                  rows={bundlesDetailRows(
                    bundle,
                    pluginsOf(bundle).length === 0 ? 'none' : 'off',
                    undefined,
                    undefined,
                    tui,
                  )}
                />
              </Card>
            );
          }
        } else if (mode.kind === 'ask') {
          panel = (
            <div className="note warn" role="alert">
              <span>
                {t(mode.action === 'remove' ? 'bundles.askRemove' : 'bundles.askTurnOff', {
                  id: safeText(mode.id),
                })}
              </span>
              <span className="sp"></span>
              <button
                className="btn sm"
                onClick={() => {
                  setMode(IDLE);
                }}
              >
                {t('work.cancel')}
              </button>
              <button
                className="btn pri sm"
                disabled={command.busy}
                onClick={() => {
                  confirmAsk(mode);
                }}
              >
                {t('work.yes')}
              </button>
            </div>
          );
        }

        return (
          <BundlesTable
            rows={rows}
            busy={command.busy}
            withDetails
            onInstall={() => {
              setLine(undefined);
              setMode({ kind: 'origin', origin: '' });
            }}
            onAction={act}
            panel={
              <>
                {panel}
                {line === undefined ? null : (
                  <p className={`note ${line.tone}`} role="status">
                    {line.text}
                  </p>
                )}
                <CommandError message={command.error} />
              </>
            }
          />
        );
      }}
    </PaneState>
  );
}
