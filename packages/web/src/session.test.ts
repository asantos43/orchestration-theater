// @vitest-environment happy-dom
// SPDX-License-Identifier: MPL-2.0
import { afterEach, describe, expect, it } from 'vitest';
import { removeCodeFromAddress, startSession, type ApiSession } from './session.js';
import { FakeDaemon, fakeScenario } from './test-support.js';

const ORIGIN = 'http://127.0.0.1:7777';
const CODE = 'c0de'.repeat(8);

const sessions: ApiSession[] = [];
afterEach(() => {
  for (const session of sessions.splice(0)) session.stores.close();
});

function page(search: string, hash = '') {
  const replaced: string[] = [];
  return {
    replaced,
    location: { origin: ORIGIN, pathname: '/', search, hash },
    history: {
      state: null,
      replaceState: (_state: unknown, _title: string, url?: string | URL | null) => {
        replaced.push(String(url));
      },
    },
  };
}

async function until(done: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + 3_000;
  while (!done()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await new Promise<void>((resolve) => setTimeout(resolve, 5));
  }
}

describe('removeCodeFromAddress', () => {
  it('takes out ?code= and keeps the other parameters and the hash', () => {
    const { location, history, replaced } = page(`?code=${CODE}&data=sample`, '#x');
    removeCodeFromAddress(location, history);
    expect(replaced).toEqual(['/?data=sample#x']);
  });

  it('leaves a clean path when the code was the only parameter', () => {
    const { location, history, replaced } = page(`?code=${CODE}`);
    removeCodeFromAddress(location, history);
    expect(replaced).toEqual(['/']);
  });

  it('does nothing when there is no code', () => {
    const { location, history, replaced } = page('?data=sample');
    removeCodeFromAddress(location, history);
    expect(replaced).toEqual([]);
  });
});

describe('startSession', () => {
  it('trades the code, takes it out of the address and starts the stores', async () => {
    const daemon = new FakeDaemon();
    daemon.hasSession = false;
    daemon.codes.add(CODE);
    daemon.scenarios = [fakeScenario('S1')];
    const { location, history, replaced } = page(`?code=${CODE}`);

    const started = await startSession({ location, history, fetch: daemon.fetch });

    expect(started.ok).toBe(true);
    if (!started.ok) return;
    sessions.push(started.session);
    expect(replaced).toEqual(['/']);
    const exchange = daemon.requests.find((request) => request.path === '/v1/web/session');
    expect(exchange?.method).toBe('POST');
    // Cookie mode: no Authorization, and the browser is asked to send the cookie.
    expect(exchange?.headers.has('authorization')).toBe(false);
    expect(exchange?.credentials).toBe('same-origin');
    expect(started.session.client.auth).toBe('cookie');
    await until(() => started.session.stores.scenarios.getState().loaded, 'the scenarios');
    expect(Object.keys(started.session.stores.scenarios.getState().byId)).toEqual(['S1']);
  });

  it('takes the code out of the address also when the daemon refuses it', async () => {
    const daemon = new FakeDaemon();
    daemon.hasSession = false;
    const { location, history, replaced } = page(`?code=${CODE}`);

    const started = await startSession({ location, history, fetch: daemon.fetch });

    expect(started).toEqual({ ok: false, failure: 'code_rejected' });
    expect(replaced).toEqual(['/']);
    expect(daemon.requests.map((request) => request.path)).toEqual(['/v1/web/session']);
  });

  it('starts with no code when the cookie is already there (a reload)', async () => {
    const daemon = new FakeDaemon();
    const { location, history, replaced } = page('');

    const started = await startSession({ location, history, fetch: daemon.fetch });

    expect(started.ok).toBe(true);
    if (started.ok) sessions.push(started.session);
    expect(replaced).toEqual([]);
    expect(daemon.requests.some((request) => request.path === '/v1/web/session')).toBe(false);
  });

  it('fails with no_session when there is no code and no cookie', async () => {
    const daemon = new FakeDaemon();
    daemon.hasSession = false;
    const { location, history } = page('');

    const started = await startSession({ location, history, fetch: daemon.fetch });

    expect(started).toEqual({ ok: false, failure: 'no_session' });
  });
});
