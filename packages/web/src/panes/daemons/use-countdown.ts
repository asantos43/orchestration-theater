// SPDX-License-Identifier: MPL-2.0
import { useEffect, useState } from 'react';

/**
 * The milliseconds left until `expiresAt` (a `Date.now()` value), or `undefined` when there is
 * nothing to count. It ticks every second for the display and also fires at the moment of the
 * expiry, so the code leaves the screen as soon as it stops working. [proposta] The clock is the
 * browser's, started when the daemon's answer arrived: the daemon sends the time to live, not a date.
 */
export function useCountdown(expiresAt: number | undefined): number | undefined {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (expiresAt === undefined) return undefined;
    setNow(Date.now());
    const tick = setInterval(() => {
      setNow(Date.now());
    }, 1000);
    const end = setTimeout(
      () => {
        setNow(Date.now());
      },
      Math.max(0, expiresAt - Date.now()) + 5,
    );
    return () => {
      clearInterval(tick);
      clearTimeout(end);
    };
  }, [expiresAt]);
  return expiresAt === undefined ? undefined : Math.max(0, expiresAt - now);
}
