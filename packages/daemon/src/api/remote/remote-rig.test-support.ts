// SPDX-License-Identifier: MPL-2.0
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { join } from 'node:path';
import type { DaemonId } from '@otheater/protocol';
import pino, { type Logger } from 'pino';
import { parseConfig } from '../../config.js';
import { dataPaths, type DataPaths } from '../../paths.js';
import { makeTempDataDir, RecordingSituations } from '../../test-helpers.js';
import { generateApiToken } from '../files.js';
import { ApiServer } from '../server.js';
import type { RemoteGateway } from './index.js';
import type { InterfaceLister } from './interfaces.js';
import { startRemoteGateway } from './start.js';

/**
 * What the end-to-end tests of the remote API (Phase 12, P18a) share: a real `ApiServer` on an
 * ephemeral loopback port with a real `RemoteGateway`, a fake network (no real VPN interface, no
 * external network), a clock the test moves, a logger that keeps what it is told (to check that no
 * code and no token is ever written), and a raw HTTP(S) call that lets a test send any `Host`.
 */

export const DAEMON_ID = '3f2b8a52-6a9a-4a0e-9c7e-7d3e0f6a1b11' as DaemonId;

/** A realistic date: the certificate has dates, and 1970 is not one a test should live in. */
export const START_AT = Date.parse('2026-12-02T12:00:00Z');

/** The code the tests pair with. */
export const FIXED_CODE = '424242';

/** One interface that looks like a VPN and listens on the loopback, so no real interface is needed. */
export const FAKE_VPN: InterfaceLister = () => [
  { name: 'tailscale0', addresses: [{ address: '127.0.0.1', family: 4 }] },
];

export interface Answer {
  readonly status: number;
  readonly headers: Record<string, string | string[] | undefined>;
  readonly text: string;
  readonly json: () => unknown;
}

export interface CallInit {
  readonly method?: string;
  readonly headers?: Record<string, string>;
  readonly body?: unknown;
}

/** A raw call. `https` is not checked (the certificate is the daemon's own and a test pins it by other means). */
export function rawCall(url: string, init: CallInit = {}): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const secure = target.protocol === 'https:';
    const payload = init.body === undefined ? undefined : JSON.stringify(init.body);
    const headers: Record<string, string> = { ...init.headers };
    if (payload !== undefined) {
      headers['content-type'] = 'application/json';
      headers['content-length'] = String(Buffer.byteLength(payload));
    }
    const options = {
      host: target.hostname,
      port: target.port,
      path: target.pathname + target.search,
      method: init.method ?? 'GET',
      headers,
      ...(secure ? { rejectUnauthorized: false } : {}),
    };
    const onResponse = (res: import('node:http').IncomingMessage): void => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve({
          status: res.statusCode ?? 0,
          headers: res.headers,
          text,
          json: () => JSON.parse(text) as unknown,
        });
      });
    };
    const req = secure ? httpsRequest(options, onResponse) : httpRequest(options, onResponse);
    req.on('error', reject);
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

export const bearer = (token: string): Record<string, string> => ({
  authorization: `Bearer ${token}`,
});

/** The reason of a refused pairing, from the body the daemon answered. */
export function reasonOf(answer: Answer): unknown {
  return (answer.json() as { error?: { details?: { reason?: unknown } } }).error?.details?.reason;
}

export interface RigOptions {
  /** The `config.yaml` text (only the `api` block matters). */
  readonly yaml: string;
  readonly interfaces?: InterfaceLister;
  /** The id of this daemon; a test with two daemons gives each its own. Default {@link DAEMON_ID}. */
  readonly daemonId?: DaemonId;
  /** Replaces some of the data paths (to make the certificate fail to be written). */
  readonly paths?: Partial<DataPaths>;
}

export interface Booted {
  readonly api: ApiServer;
  /** `undefined` when the remote side did not come up (`off`, or degraded). */
  readonly remote: RemoteGateway | undefined;
  /** What the loopback listener answers on (`http://127.0.0.1:<port>`). */
  readonly local: string;
  /**
   * What the dedicated listener of the reverse proxy answers on (`http://127.0.0.1:<port>`, Phase 12,
   * P21a); `undefined` unless `api.remote: proxy` with `api.proxy.listener: dedicated` came up.
   */
  readonly proxy: string | undefined;
}

export class RemoteRig {
  readonly dir: string;
  readonly paths: DataPaths;
  readonly token = generateApiToken();
  readonly situations = new RecordingSituations();
  /** Everything the daemon logged, one JSON line per entry. */
  readonly logLines: string[] = [];
  readonly logger: Logger;
  clock = START_AT;
  readonly #dispose: () => Promise<void>;
  readonly #servers: ApiServer[] = [];

  private constructor(dir: string, dispose: () => Promise<void>) {
    this.dir = dir;
    this.paths = dataPaths(dir);
    this.#dispose = dispose;
    this.logger = pino(
      { level: 'trace' },
      {
        write: (line: string) => {
          this.logLines.push(line);
        },
      },
    );
  }

  static async create(): Promise<RemoteRig> {
    const tmp = await makeTempDataDir();
    return new RemoteRig(tmp.dir, tmp.dispose);
  }

  /** Starts the remote gateway from the config and an `ApiServer` with it. */
  async boot(options: RigOptions): Promise<Booted> {
    const config = parseConfig(options.yaml);
    const paths: DataPaths = { ...this.paths, ...options.paths };
    const daemonId = options.daemonId ?? DAEMON_ID;
    const remote = await startRemoteGateway(
      config,
      {
        paths,
        daemonId,
        logger: this.logger,
        situations: this.situations,
        now: () => this.clock,
      },
      {
        interfaces: options.interfaces ?? FAKE_VPN,
        random: () => Number(FIXED_CODE),
      },
    );
    const api = await ApiServer.start({
      port: 'auto',
      token: this.token,
      tokenMode: 'persistent',
      tokenFile: join(this.dir, 'api-token'),
      discoveryFile: join(this.dir, 'api.json'),
      daemonId,
      maxBodyBytes: 4096,
      rejectionWindowMs: config.api.rejection_events.every,
      now: () => this.clock,
      logger: this.logger,
      situations: this.situations,
      ...(remote === undefined ? {} : { remote }),
    });
    this.#servers.push(api);
    // A route the tests call: the real handler needs a whole daemon, so this one only says it was reached.
    api.handlers.register(
      'getStatus',
      () =>
        new Response(JSON.stringify({ reached: true }), {
          headers: { 'content-type': 'application/json' },
        }),
    );
    const proxyPort = remote?.proxyPort;
    return {
      api,
      remote,
      local: api.url,
      proxy: proxyPort === undefined ? undefined : `http://127.0.0.1:${String(proxyPort)}`,
    };
  }

  /** Stops one server now (a restart), and does not stop it again at the end. */
  async stop(api: ApiServer): Promise<void> {
    const index = this.#servers.indexOf(api);
    if (index >= 0) this.#servers.splice(index, 1);
    await api.stop();
  }

  /** Asks the loopback for a pairing code with the owner token. */
  async issueCode(
    local: string,
  ): Promise<{ code: string; url: string; fingerprint: string | null }> {
    const answer = await rawCall(`${local}/v1/pair/codes`, {
      method: 'POST',
      headers: bearer(this.token),
    });
    if (answer.status !== 200) throw new Error(`no pairing code: ${String(answer.status)}`);
    return answer.json() as { code: string; url: string; fingerprint: string | null };
  }

  /** Everything the daemon said, in events and logs, as one text: where a code or a token must not be. */
  everythingSaid(): string {
    return JSON.stringify(this.situations.recorded) + this.logLines.join('');
  }

  async dispose(): Promise<void> {
    for (const server of this.#servers.splice(0)) await server.stop();
    await this.#dispose();
  }
}
