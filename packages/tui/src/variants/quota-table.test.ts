// SPDX-License-Identifier: MPL-2.0
import { cellWidth } from '@otheater/client';
import type { ApiQuotaWindow } from '@otheater/protocol';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  bandTone,
  exhaustionAt,
  forecastOf,
  formatUntil,
  pickWindows,
  quotaTableLines,
  quotaWarnings,
  windowLength,
  type QuotaAccount,
} from './quota-table.js';
import type { Say } from './lines.js';
import { clockSp, DAY, HOUR, MINUTE, NOW, ptSay, texts } from './variants.test-support.js';

let say: Say;
beforeAll(async () => {
  say = await ptSay();
});

function window(name: string, used: number, resetsIn: number | null): ApiQuotaWindow {
  return {
    window: name,
    usedPercent: used,
    resetsAt: resetsIn === null ? null : NOW + resetsIn,
    observedAt: NOW,
    source: 'test',
    fresh: true,
  };
}

const ACCOUNT_EMPRESA: QuotaAccount = {
  profile: 'cc/empresa',
  inUse: true,
  windows: [window('5h', 62, HOUR + 40 * MINUTE), window('7d', 31, 3 * DAY + 11 * HOUR)],
};
const ACCOUNT_PESSOAL: QuotaAccount = {
  profile: 'cc/pessoal',
  inUse: false,
  windows: [window('5h', 97, 15 * MINUTE), window('7d', 20, 3 * DAY)],
};
const ACCOUNT_CONTA_1: QuotaAccount = {
  profile: 'cx/conta-1',
  inUse: false,
  windows: [window('5h', 34, 2 * HOUR + 20 * MINUTE), window('7d', 22, 3 * DAY + 11 * HOUR)],
};
const ACCOUNT_MEIO: QuotaAccount = {
  profile: 'cx/pessoal',
  inUse: false,
  windows: [window('5h', 85, HOUR), window('7d', 29, 2 * DAY + 9 * HOUR)],
};
const ACCOUNT_SEM_JANELA: QuotaAccount = { profile: 'oc/minimax-api', inUse: false, windows: [] };

const accounts: QuotaAccount[] = [
  ACCOUNT_EMPRESA,
  ACCOUNT_PESSOAL,
  ACCOUNT_CONTA_1,
  ACCOUNT_MEIO,
  ACCOUNT_SEM_JANELA,
];

describe('the table of quota by account (drawCotas of the mockup, N403)', () => {
  it('draws the header, a row per account and the legend, as the mockup places them', () => {
    const lines = texts(
      quotaTableLines(accounts, false, { now: NOW, width: 83, say, clock: clockSp }),
    ).map((line) => line.trimEnd());
    expect(lines).toEqual([
      '▾ Cota por conta',
      '  Conta          5h restante   reinicia  7d restante   reinicia  previsão',
      '● cc/empresa     ███░░░░░  38% em 1h40   ━━━━━━──  69% em 3d 11h folga',
      '  cc/pessoal     ░░░░░░░░   3% em 15m    ━━━━━━──  80% em 3d 0h  acaba 09:58 !!',
      '  cx/conta-1     █████░░░  66% em 2h20   ━━━━━━──  78% em 3d 11h folga',
      '  cx/pessoal     █░░░░░░░  15% em 1h00   ━━━━━━──  71% em 2d 9h  acaba 10:32 !',
      '  oc/minimax-api sem janela',
      '',
      '● em uso   faixa pelo usado:  abaixo de 80%   80% a 95%   acima de 95%',
    ]);
  });

  it('folded, it is only the title line, with the closed marker', () => {
    const lines = texts(
      quotaTableLines(accounts, true, { now: NOW, width: 83, say, clock: clockSp }),
    );
    expect(lines.map((line) => line.trimEnd())).toEqual(['▸ Cota por conta']);
  });

  it('the rows are never wider than the room they are given', () => {
    const lines = quotaTableLines(accounts, false, { now: NOW, width: 83, say, clock: clockSp });
    for (const line of texts(lines)) expect(cellWidth(line)).toBeLessThanOrEqual(83);
  });

  it('the 5h window is the shortest of a day or less and the 7d the one above it', () => {
    const picked = pickWindows([window('7d', 1, null), window('5h', 2, null)]);
    expect(picked.short?.window).toBe('5h');
    expect(picked.long?.window).toBe('7d');
    expect(pickWindows([window('weekly', 1, null)])).toEqual({ short: undefined, long: undefined });
  });

  it('reads the length of a window from its name', () => {
    expect(windowLength('5h')).toBe(5 * HOUR);
    expect(windowLength('7d')).toBe(7 * DAY);
    expect(windowLength('30m')).toBe(30 * MINUTE);
    expect(windowLength('weekly')).toBeUndefined();
  });

  it('writes the time until a reset as the mockup does', () => {
    expect(formatUntil(15 * MINUTE)).toBe('15m');
    expect(formatUntil(HOUR + 40 * MINUTE)).toBe('1h40');
    expect(formatUntil(6 * DAY + 23 * HOUR)).toBe('6d 23h');
    expect(formatUntil(-5)).toBe('0m');
  });

  it('colours the bar by what is used: under 80%, 80% to 95%, above 95%', () => {
    expect(bandTone(79)).toBe('ok');
    expect(bandTone(80)).toBe('warn');
    expect(bandTone(95)).toBe('warn');
    expect(bandTone(96)).toBe('error');
  });
});

describe('the forecast (linear, [proposta])', () => {
  it('projects the use so far at the same pace until 100%', () => {
    // 50% used with 2h30 gone of 5h: runs out when the window would end.
    expect(exhaustionAt(window('5h', 50, 150 * MINUTE), NOW)).toBe(NOW + 150 * MINUTE);
    // Nothing used, no reset, or the window not started: nothing can be told.
    expect(exhaustionAt(window('5h', 0, HOUR), NOW)).toBeUndefined();
    expect(exhaustionAt(window('5h', 40, null), NOW)).toBeUndefined();
    expect(exhaustionAt(window('5h', 40, 6 * HOUR), NOW)).toBeUndefined();
  });

  it('says slack when no window runs out before it resets', () => {
    const empresa = ACCOUNT_EMPRESA;
    expect(forecastOf(empresa, NOW)).toEqual({ kind: 'ok', urgency: 0 });
  });

  it('says it runs out, with `!!` when it is 15 minutes away or less and `!` otherwise', () => {
    const pessoal = ACCOUNT_PESSOAL;
    const meio = ACCOUNT_MEIO;
    expect(forecastOf(pessoal, NOW)).toMatchObject({ kind: 'runs_out', urgency: 2 });
    expect(forecastOf(meio, NOW)).toMatchObject({ kind: 'runs_out', urgency: 1 });
  });

  it('has no forecast for an account without a window (a key of the API, slots)', () => {
    expect(forecastOf(ACCOUNT_SEM_JANELA, NOW)).toEqual({ kind: undefined, urgency: 0 });
  });
});

describe('the warnings the forecast puts in the attention queue', () => {
  it('has one warning per account that runs out before its reset, with the hours', () => {
    expect(quotaWarnings(accounts, { now: NOW, say, clock: clockSp })).toEqual([
      {
        id: 'quota:cc/pessoal',
        level: 'warning',
        title: 'cc/pessoal acaba às 09:58',
        detail: 'antes do reinício 10:05',
      },
      {
        id: 'quota:cx/pessoal',
        level: 'warning',
        title: 'cx/pessoal acaba às 10:32',
        detail: 'antes do reinício 10:50',
      },
    ]);
  });
});
