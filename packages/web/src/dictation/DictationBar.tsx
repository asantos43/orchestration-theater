// SPDX-License-Identifier: MPL-2.0
import type { DictationView } from '@otheater/client';
import type { WebDictationOnStopMode } from '@otheater/protocol';
import { useTranslation } from 'react-i18next';

/*
 * The bar of the dictation (the mockup's `.dict`): "Gravando" with the time and the partial text while
 * it records, the same bar with the reason when it fails. When `auto` went to the browser, a visible
 * line says the audio leaves the machine (owner, 2026-12-04); the daemon records `dictation.fallback`.
 */

export interface DictationBarProps {
  readonly view: DictationView;
  /** `web.dictation.on_stop`: it names the stop button. */
  readonly onStopMode: WebDictationOnStopMode;
  /** `web.dictation.partial: show`. */
  readonly showPartial: boolean;
  readonly onStop: () => void;
  readonly onCancel: () => void;
  readonly onRetry: () => void;
  readonly onClose: () => void;
}

const STOP_LABEL: Readonly<Record<WebDictationOnStopMode, string>> = {
  insert: 'dictation.stopInsert',
  send: 'dictation.stopSend',
  discard: 'dictation.stopDiscard',
};
const STOP_TITLE: Readonly<Record<WebDictationOnStopMode, string>> = {
  insert: 'dictation.stopInsertTitle',
  send: 'dictation.stopSendTitle',
  discard: 'dictation.stopDiscardTitle',
};

/** `0:07`, `1:05`: the time recorded. */
export function clock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const seconds = total % 60;
  return `${String(Math.floor(total / 60))}:${seconds < 10 ? '0' : ''}${String(seconds)}`;
}

export function DictationBar(props: DictationBarProps) {
  const { t } = useTranslation();
  const { view } = props;
  if (view.phase === 'idle') return null;

  if (view.phase === 'failed') {
    const reason = view.failure ?? 'unknown';
    return (
      <div className="dict fail" role="alert">
        <b>{t('dictation.unavailable')}</b>
        <span className="part">{t(`dictation.fail.${reason}`)}</span>
        <button type="button" className="btn sm" onClick={props.onRetry}>
          {t('dictation.retry')}
        </button>
        <button type="button" className="btn ghost sm" onClick={props.onClose}>
          {t('dictation.close')}
        </button>
      </div>
    );
  }

  const recording = view.phase === 'recording';
  const partial = props.showPartial && view.partial !== '' ? view.partial : undefined;
  return (
    <div className="dict" role="status" aria-live="polite">
      <span className="rec" />
      <b>{t(view.phase === 'starting' ? 'dictation.starting' : 'dictation.recording')}</b>
      <span className="tm">{clock(view.elapsedMs)}</span>
      <span className="part" title={t('dictation.partialTitle')}>
        {view.phase === 'finishing'
          ? t('dictation.transcribing')
          : (partial ?? t('dictation.listening'))}
      </span>
      {recording ? (
        <button
          type="button"
          className="btn pri sm"
          title={t(STOP_TITLE[props.onStopMode])}
          onClick={props.onStop}
        >
          {t(STOP_LABEL[props.onStopMode])}
        </button>
      ) : null}
      {view.phase === 'finishing' ? null : (
        <button type="button" className="btn sm" onClick={props.onCancel}>
          {t('dictation.cancel')}
        </button>
      )}
      {view.warning === undefined ? null : (
        <span className="dict-note" role="status">
          {t('dictation.warning.lead', { why: t(`dictation.warning.why.${view.warning.reason}`) })}
        </span>
      )}
    </div>
  );
}
