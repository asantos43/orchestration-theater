// SPDX-License-Identifier: MPL-2.0
import { fillBar, fit, type QuotaForecastMode } from '@otheater/client';
import type { ApiQuotaWindow } from '@otheater/protocol';
import type { TokenName } from '../layout/palette.js';
import type { AttentionItem } from './attention.js';
import { seg, spread, type Line, type Say, type Seg } from './lines.js';

/**
 * The table of the quota of each account (variant `drawCotas` of the mockup, N403): the window of
 * 5 hours and the one of 7 days with the bar of what is left, when each resets, and a forecast.
 * The forecast follows `ui.tuiLayout.quotaForecast` (owner, 2026-12-01): `linear` (default) projects
 * the window's use so far at the same pace until 100%, `recent` projects the pace of the last hour
 * only (from the readings the screen keeps; with less than {@link RECENT_MIN} of readings it falls
 * back to the linear pace, the best it has), and `off` draws no forecast (no column, no warning).
 * It says `acaba HH:MM` when the account runs out before the reset, and `folga` when it does not.
 * Spending in money (an API key) and slots have no window in the protocol, so such an account
 * shows `sem janela`; they stay out of the table's forecast.
 */

/** One reading of a window: when it was taken and how much was used. */
export interface QuotaSample {
  readonly at: number;
  readonly usedPercent: number;
}

export interface QuotaAccount {
  /** `<client>/<profile>`. */
  readonly profile: string;
  /** The account an Actor is using now (`●`). */
  readonly inUse: boolean;
  readonly windows: readonly ApiQuotaWindow[];
  /** The readings the screen took of each window (by its name), oldest first; only `recent` uses them. */
  readonly history?: Readonly<Record<string, readonly QuotaSample[]>> | undefined;
}

export interface QuotaOptions {
  readonly now: number;
  readonly width: number;
  readonly say: Say;
  /** `HH:MM` of a stamp; the screen gives the local time, a test its own. */
  readonly clock: (timestamp: number) => string;
  /** `ui.tuiLayout.quotaForecast`; `linear` when absent. */
  readonly forecast?: QuotaForecastMode | undefined;
}

/** `HH:MM` in the local time of the terminal. */
export function localClock(timestamp: number): string {
  const date = new Date(timestamp);
  const two = (value: number): string => String(value).padStart(2, '0');
  return `${two(date.getHours())}:${two(date.getMinutes())}`;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** How long a window lasts, from its name (`5h`, `7d`, `30m`); `undefined` when the name says nothing. */
export function windowLength(name: string): number | undefined {
  const found = /(\d+)\s*(m|h|d)\b/i.exec(name);
  if (found === null) return undefined;
  const unit = { m: MINUTE, h: HOUR, d: DAY }[(found[2] ?? 'h').toLowerCase()];
  return unit === undefined ? undefined : Number(found[1]) * unit;
}

/** `1h40`, `15m`, `6d 23h`, `2h20`: the time until a reset. */
export function formatUntil(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / MINUTE));
  if (minutes < 60) return `${String(minutes)}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${String(hours)}h${String(minutes % 60).padStart(2, '0')}`;
  return `${String(Math.floor(hours / 24))}d ${String(hours % 24)}h`;
}

/** The window of 5 hours and the one of 7 days of an account (by the length the name says). */
export function pickWindows(windows: readonly ApiQuotaWindow[]): {
  readonly short: ApiQuotaWindow | undefined;
  readonly long: ApiQuotaWindow | undefined;
} {
  const sized = windows
    .map((window) => ({ window, length: windowLength(window.window) }))
    .filter(
      (entry): entry is { window: ApiQuotaWindow; length: number } => entry.length !== undefined,
    )
    .sort((a, b) => a.length - b.length);
  const short = sized.find((entry) => entry.length <= DAY)?.window;
  const long = sized.find((entry) => entry.length > DAY)?.window;
  return { short, long };
}

/** `recent` looks at this much of the past, and needs at least {@link RECENT_MIN} of it. */
export const RECENT_SPAN = HOUR;
export const RECENT_MIN = 5 * MINUTE;

/** When the window runs out at its pace so far, `undefined` when it cannot be told (no reset, no use). */
export function exhaustionAt(window: ApiQuotaWindow, now: number): number | undefined {
  const length = windowLength(window.window);
  if (length === undefined || window.resetsAt === null || window.usedPercent <= 0) return undefined;
  const start = window.resetsAt - length;
  const elapsed = now - start;
  if (elapsed <= 0) return undefined;
  return start + (elapsed * 100) / window.usedPercent;
}

/**
 * When the window runs out at the pace of the last hour. The pace comes from the oldest reading of
 * the last hour that is still in this window (a drop in the use is a reset: the readings before it
 * are left out). `Infinity` when the use did not grow (it never runs out at that pace). Without
 * {@link RECENT_MIN} of readings it is the linear pace.
 */
export function recentExhaustionAt(
  window: ApiQuotaWindow,
  samples: readonly QuotaSample[],
  now: number,
): number | undefined {
  const length = windowLength(window.window);
  if (length === undefined || window.resetsAt === null) return undefined;
  const start = window.resetsAt - length;
  const mine = [...samples, { at: now, usedPercent: window.usedPercent }]
    .filter((sample) => sample.at >= Math.max(now - RECENT_SPAN, start) && sample.at <= now)
    .sort((a, b) => a.at - b.at);
  let from = 0;
  for (let index = 1; index < mine.length; index += 1) {
    if ((mine[index]?.usedPercent ?? 0) < (mine[index - 1]?.usedPercent ?? 0)) from = index;
  }
  const first = mine[from];
  if (first === undefined || now - first.at < RECENT_MIN) return exhaustionAt(window, now);
  const pace = (window.usedPercent - first.usedPercent) / (now - first.at);
  if (pace <= 0) return Infinity;
  return now + (100 - window.usedPercent) / pace;
}

export interface Forecast {
  /** `undefined`: nothing to say (no window, or no pace). */
  readonly kind: 'ok' | 'runs_out' | undefined;
  /** When the account runs out, if it does before the window resets. */
  readonly at?: number | undefined;
  /** The reset that comes first of the windows that run out. */
  readonly resetsAt?: number | undefined;
  /** `1` or `2`: how urgent (`!`, `!!`). */
  readonly urgency: 0 | 1 | 2;
}

/** Within this time of running out the forecast is `!!` (one `!` otherwise). */
export const URGENT_WITHIN = 15 * MINUTE;

export function forecastOf(
  account: QuotaAccount,
  now: number,
  mode: QuotaForecastMode = 'linear',
): Forecast {
  if (mode === 'off') return { kind: undefined, urgency: 0 };
  const { short, long } = pickWindows(account.windows);
  let worst: { at: number; resetsAt: number } | undefined;
  let known = false;
  for (const window of [short, long]) {
    if (window === undefined) continue;
    const at =
      mode === 'recent'
        ? recentExhaustionAt(window, account.history?.[window.window] ?? [], now)
        : exhaustionAt(window, now);
    if (at === undefined || window.resetsAt === null) continue;
    known = true;
    if (at < window.resetsAt && (worst === undefined || at < worst.at)) {
      worst = { at, resetsAt: window.resetsAt };
    }
  }
  if (worst === undefined) return { kind: known ? 'ok' : undefined, urgency: 0 };
  return {
    kind: 'runs_out',
    at: worst.at,
    resetsAt: worst.resetsAt,
    urgency: worst.at - now <= URGENT_WITHIN ? 2 : 1,
  };
}

/** The tone of a bar by what is used: under 80%, from 80% to 95%, above 95%. */
export function bandTone(usedPercent: number): TokenName {
  if (usedPercent > 95) return 'error';
  if (usedPercent >= 80) return 'warn';
  return 'ok';
}

function windowCells(
  window: ApiQuotaWindow | undefined,
  now: number,
  fill: readonly [string, string],
  untilCells: number,
): Seg[] {
  if (window === undefined)
    return [seg(fit('—', 8 + 2 + 3 + 4 + untilCells), undefined, { dim: true })];
  const left = Math.max(0, Math.min(100, Math.round(100 - window.usedPercent)));
  const until = window.resetsAt === null ? '—' : formatUntil(window.resetsAt - now);
  return [
    seg(fillBar(8, left, fill[0], fill[1]), bandTone(window.usedPercent)),
    seg(`  ${String(left).padStart(2)}% em ${fit(until, untilCells)}`),
  ];
}

/** `Conta  5h restante  reinicia  7d restante  reinicia  previsão`, as the mockup places them. */
export function quotaHeaderLine(say: Say, mode: QuotaForecastMode = 'linear'): Line {
  const tail = mode === 'off' ? '' : say('variants.quota.forecast');
  return [
    seg(
      `  ${fit(say('variants.quota.account'), 15)}${fit(say('variants.quota.short'), 14)}${fit(say('variants.quota.resets'), 10)}${fit(say('variants.quota.long'), 14)}${fit(say('variants.quota.resets'), 10)}${tail}`.trimEnd(),
      undefined,
      { dim: true },
    ),
  ];
}

/** One account: marker, name, the two windows and the forecast. */
export function quotaRowLine(account: QuotaAccount, options: QuotaOptions): Line {
  const { now, say } = options;
  const name = fit(account.profile, 15);
  const marker: Seg[] = [seg(account.inUse ? '● ' : '  ', account.inUse ? 'ok' : undefined)];
  const { short, long } = pickWindows(account.windows);
  if (short === undefined && long === undefined) {
    return [...marker, seg(name), seg(say('variants.quota.noWindow'), undefined, { dim: true })];
  }
  const mode = options.forecast ?? 'linear';
  const forecast = forecastOf(account, now, mode);
  const tail: Seg =
    forecast.kind === 'runs_out' && forecast.at !== undefined
      ? seg(
          `${say('variants.quota.runsOut', { time: options.clock(forecast.at) })} ${'!'.repeat(forecast.urgency)}`,
          forecast.urgency === 2 ? 'error' : 'warn',
        )
      : forecast.kind === 'ok'
        ? seg(say('variants.quota.slack'), 'ok')
        : seg('—', undefined, { dim: true });
  return [
    ...marker,
    seg(name),
    ...windowCells(short, now, ['█', '░'], 7),
    ...windowCells(long, now, ['━', '─'], 7),
    ...(mode === 'off' ? [] : [tail]),
  ];
}

/** The legend under the table. */
export function quotaLegendLine(say: Say): Line {
  return [
    seg('● ', 'ok'),
    seg(`${say('variants.quota.inUse')}   ${say('variants.quota.bands')}  `, undefined, {
      dim: true,
    }),
    seg(say('variants.quota.bandLow'), 'ok'),
    seg('   '),
    seg(say('variants.quota.bandMid'), 'warn'),
    seg('   '),
    seg(say('variants.quota.bandHigh'), 'error'),
  ];
}

/** The whole section: the title, the header, a row per account and the legend. */
export function quotaTableLines(
  accounts: readonly QuotaAccount[],
  folded: boolean,
  options: QuotaOptions,
): Line[] {
  const { say, width } = options;
  const title = spread(
    [
      seg(folded ? '▸ ' : '▾ ', 'info'),
      seg(say('variants.quota.title'), undefined, { bold: true }),
    ],
    [],
    width,
  );
  if (folded) return [title];
  return [
    title,
    quotaHeaderLine(say, options.forecast),
    ...accounts.map((account) => quotaRowLine(account, options)),
    [],
    quotaLegendLine(say),
  ];
}

/** An account that runs out before its window resets is a warning in the attention queue. */
export function quotaWarnings(
  accounts: readonly QuotaAccount[],
  options: Pick<QuotaOptions, 'now' | 'say' | 'clock' | 'forecast'>,
): AttentionItem[] {
  const items: AttentionItem[] = [];
  for (const account of accounts) {
    const forecast = forecastOf(account, options.now, options.forecast ?? 'linear');
    if (
      forecast.kind !== 'runs_out' ||
      forecast.at === undefined ||
      forecast.resetsAt === undefined
    ) {
      continue;
    }
    items.push({
      id: `quota:${account.profile}`,
      level: 'warning',
      title: options.say('variants.quota.warnTitle', {
        profile: account.profile,
        time: options.clock(forecast.at),
      }),
      detail: options.say('variants.quota.warnDetail', { time: options.clock(forecast.resetsAt) }),
    });
  }
  return items;
}
