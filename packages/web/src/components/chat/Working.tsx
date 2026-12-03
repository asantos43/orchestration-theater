// SPDX-License-Identifier: MPL-2.0
import type { ChatWorkingMode } from '@otheater/client';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

/** What the Director is doing: in a turn, or waiting to open (the session pool, an Executor). */
export type WorkingPhase = 'turn' | 'waiting';

/** Seconds since `active` became true; 0 while it is false. Ticks once a second, only while active. */
function useWorkingSeconds(active: boolean): number {
  const [since, setSince] = useState<number | undefined>(undefined);
  const [now, setNow] = useState(0);
  useEffect(() => {
    if (!active) {
      setSince(undefined);
      return undefined;
    }
    const start = Date.now();
    setSince(start);
    setNow(start);
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => {
      clearInterval(timer);
    };
  }, [active]);
  return since === undefined ? 0 : Math.floor(Math.max(0, now - since) / 1000);
}

export interface WorkingProps {
  /** `undefined`: the Director is idle, and nothing is drawn. */
  readonly phase: WorkingPhase | undefined;
  readonly mode: ChatWorkingMode;
}

/**
 * The live line above the composer while the Director works (issue #564): a ring that turns (in
 * `spinner`), what the Director is doing and the seconds since it began. `ui.chat.working: off`
 * draws nothing; the header still says "in a turn".
 */
export function Working(props: WorkingProps) {
  const { t } = useTranslation();
  const on = props.phase !== undefined && props.mode !== 'off';
  const seconds = useWorkingSeconds(on);
  if (!on) return null;
  return (
    <div className="chat-working" role="status" aria-live="polite" data-phase={props.phase}>
      {props.mode === 'spinner' ? <span className="spin" aria-hidden="true" /> : null}
      <span>{t(props.phase === 'waiting' ? 'chat.working.waiting' : 'chat.working.turn')}</span>
      <time>{t('chat.working.seconds', { seconds })}</time>
    </div>
  );
}
