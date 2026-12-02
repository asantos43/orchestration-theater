// SPDX-License-Identifier: MPL-2.0

/*
 * How the panes of P8 write a time. Pure: the caller passes the clock and the language.
 */

const two = (value: number): string => String(value).padStart(2, '0');

/** `14:03:07`, in the local time of the browser (the clock of an event or a step). */
export function formatClock(timestamp: number): string {
  const date = new Date(timestamp);
  return `${two(date.getHours())}:${two(date.getMinutes())}:${two(date.getSeconds())}`;
}

/**
 * The reset of a quota window as the mockup writes it: `11:30` when it falls on the day of `now`,
 * else the short weekday and the time (`ter 09:00`). The weekday comes from the language.
 */
export function formatReset(resetsAt: number, now: number, language: string): string {
  const date = new Date(resetsAt);
  const time = `${two(date.getHours())}:${two(date.getMinutes())}`;
  const today = new Date(now);
  if (
    date.getFullYear() === today.getFullYear() &&
    date.getMonth() === today.getMonth() &&
    date.getDate() === today.getDate()
  ) {
    return time;
  }
  let weekday: string;
  try {
    weekday = new Intl.DateTimeFormat(language, { weekday: 'short' })
      .format(date)
      .replace(/\.$/, '');
  } catch {
    // A language tag the browser does not know: the English names.
    weekday = new Intl.DateTimeFormat('en', { weekday: 'short' }).format(date);
  }
  return `${weekday} ${time}`;
}
