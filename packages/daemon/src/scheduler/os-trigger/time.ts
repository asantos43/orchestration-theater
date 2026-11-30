// SPDX-License-Identifier: MPL-2.0

const MINUTE_MS = 60_000;

/**
 * The minute a trigger rings: the moment rounded UP to the minute (the system schedulers have a
 * resolution of a minute, and a trigger that rang before the schedule is due would find nothing to
 * run). The same moment always gives the same text, so an unchanged trigger is not rewritten.
 */
export function ringMinute(at: number): number {
  return Math.ceil(at / MINUTE_MS) * MINUTE_MS;
}

const pad = (value: number, width = 2): string => String(value).padStart(width, '0');

/** `2026-11-30 12:00:00 UTC`: how `OnCalendar=` of systemd reads an absolute moment in UTC. */
export function utcCalendarText(at: number): string {
  const d = new Date(ringMinute(at));
  const date = `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  return `${date} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:00 UTC`;
}

/** `2026-11-30T12:00:00Z`: the `StartBoundary` of the Task Scheduler. */
export function utcIsoText(at: number): string {
  const d = new Date(ringMinute(at));
  const date = `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  return `${date}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:00Z`;
}

export interface ZonedMinute {
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
}

/** The month, day, hour and minute of a moment on the wall clock of a time zone (launchd reads local time). */
export function zonedMinute(at: number, timeZone: string): ZonedMinute {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
  }).formatToParts(new Date(ringMinute(at)));
  const pick = (type: string): number => Number(parts.find((p) => p.type === type)?.value);
  return { month: pick('month'), day: pick('day'), hour: pick('hour'), minute: pick('minute') };
}

/** The time zone of this machine (IANA name), for the launchd trigger. */
export function localTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}
