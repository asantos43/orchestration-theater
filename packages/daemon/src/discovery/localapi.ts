// SPDX-License-Identifier: MPL-2.0
import http from 'node:http';
import type { DiscoveryUnavailableReason } from '@otheater/protocol';
import { z } from 'zod';

/**
 * The adapter of the LocalAPI of Tailscale (Phase 12, P19; docs/32, N381; the spike of P6 is
 * `spikes/tailscale-discovery`). It reads `status` and `whois` over the Unix socket of `tailscaled`
 * (a named pipe on Windows), the same interface `tailscale status --json` uses: no API key, no cloud of
 * Tailscale, no login, no `sudo`. Only `GET`; it never changes anything in the tailnet.
 *
 * Facts it relies on (spike, 2026-12-01): `Peer` is a map (key to node), `Tags` is absent on a node
 * with no tag, the `Host` header must be `local-tailscaled.sock` with no `Origin`, and `whois` of an
 * address outside the tailnet is a 404 whose body is not JSON. [proposta] The paths of the socket per
 * system below come from the source of Tailscale (read on 2026-12-01 [S]); only Linux was run [V].
 *
 * Privacy: `LoginName` and the other fields of a user profile are personal data. The schemas below do
 * not name them, so they never leave this file: the only thing kept about a user is its numeric id.
 */

/** The `Host` the LocalAPI accepts. */
export const LOCALAPI_HOST = 'local-tailscaled.sock';

/** The biggest answer read, so a socket that is not Tailscale cannot fill the memory. */
const MAX_BODY_BYTES = 8 * 1024 * 1024;

/**
 * The socket of the LocalAPI by system (`discovery.socket: auto`). [proposta] Linux: the default of
 * `tailscaled` [V]. macOS: the open-source `tailscaled` [S]; the app of the store exposes the LocalAPI
 * another way (local port with a password) that this adapter does not speak [N]. Windows: the pipe
 * (a named pipe through `node:http` was not tried [N]).
 */
export function defaultLocalApiSocket(platform: NodeJS.Platform = process.platform): string {
  if (platform === 'darwin') return '/var/run/tailscaled.socket';
  if (platform === 'win32')
    return '\\\\.\\pipe\\ProtectedPrefix\\Administrators\\Tailscale\\tailscaled';
  return '/var/run/tailscale/tailscaled.sock';
}

/** A failure to read the local Tailscale; `reason` is what `discovery.unavailable` tells. */
export class LocalApiError extends Error {
  readonly reason: DiscoveryUnavailableReason;
  constructor(reason: DiscoveryUnavailableReason, message: string) {
    super(message);
    this.name = 'LocalApiError';
    this.reason = reason;
  }
}

/** What the discovery keeps of a node. No login name, no profile. */
export interface TailnetNode {
  readonly hostName: string;
  readonly dnsName: string;
  /** The tailnet addresses, IPv4 first. */
  readonly addresses: readonly string[];
  readonly userId: number | undefined;
  readonly online: boolean;
  readonly tags: readonly string[];
}

export interface TailnetStatus {
  /** `Running` is the only state in which the network is up. */
  readonly backendState: string;
  readonly self: TailnetNode;
  readonly peers: readonly TailnetNode[];
}

export interface WhoIs {
  readonly userId: number | undefined;
  readonly tags: readonly string[];
}

/** What the discovery needs from the LocalAPI: a test hands in a fake of this. */
export interface LocalApiReader {
  status(): Promise<TailnetStatus>;
  whois(address: string): Promise<WhoIs | undefined>;
}

const NodeSchema = z.looseObject({
  HostName: z.string().default(''),
  DNSName: z.string().default(''),
  TailscaleIPs: z.array(z.string()).nullish(),
  UserID: z.number().nullish(),
  Online: z.boolean().nullish(),
  Tags: z.array(z.string()).nullish(),
});

const StatusSchema = z.looseObject({
  BackendState: z.string(),
  Self: NodeSchema,
  Peer: z.record(z.string(), NodeSchema).nullish(),
});

const WhoIsSchema = z.looseObject({
  Node: z.looseObject({
    User: z.number().nullish(),
    Tags: z.array(z.string()).nullish(),
  }),
});

function isIpv4(address: string): boolean {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(address);
}

function nodeOf(raw: z.infer<typeof NodeSchema>): TailnetNode {
  const addresses = [...(raw.TailscaleIPs ?? [])];
  addresses.sort((a, b) => Number(isIpv4(b)) - Number(isIpv4(a)));
  return {
    hostName: raw.HostName,
    dnsName: raw.DNSName,
    addresses,
    userId: raw.UserID ?? undefined,
    online: raw.Online === true,
    tags: raw.Tags ?? [],
  };
}

/** The `Peer` map of a status as a list; `Peer` may be missing or `null` on a tailnet of one node. */
export function parseStatus(body: unknown): TailnetStatus {
  const parsed = StatusSchema.safeParse(body);
  if (!parsed.success) {
    throw new LocalApiError(
      'bad_response',
      'The status of the local Tailscale has an unknown shape',
    );
  }
  return {
    backendState: parsed.data.BackendState,
    self: nodeOf(parsed.data.Self),
    peers: Object.values(parsed.data.Peer ?? {}).map(nodeOf),
  };
}

function reasonOfSystemError(error: NodeJS.ErrnoException): DiscoveryUnavailableReason {
  switch (error.code) {
    case 'ENOENT':
    case 'ENOTDIR':
    case 'ENOTSOCK':
      return 'no_socket';
    case 'ECONNREFUSED':
    case 'EACCES':
    case 'EPERM':
      return 'refused';
    default:
      return 'bad_response';
  }
}

export interface LocalApiOptions {
  readonly socketPath: string;
  readonly timeoutMs: number;
}

export class LocalApi implements LocalApiReader {
  readonly #options: LocalApiOptions;

  constructor(options: LocalApiOptions) {
    this.#options = options;
  }

  async status(): Promise<TailnetStatus> {
    const answer = await this.#get('/localapi/v0/status');
    if (answer.status !== 200) {
      throw new LocalApiError(
        'bad_response',
        `The LocalAPI answered ${String(answer.status)} to status`,
      );
    }
    return parseStatus(answer.json());
  }

  /**
   * Who an address belongs to (`ip:port`, the port is required by the LocalAPI). `undefined` for an
   * address outside the tailnet: the LocalAPI answers 404 with a body that is not JSON.
   */
  async whois(address: string): Promise<WhoIs | undefined> {
    const answer = await this.#get(`/localapi/v0/whois?addr=${encodeURIComponent(address)}`);
    if (answer.status === 404) return undefined;
    if (answer.status !== 200) {
      throw new LocalApiError(
        'bad_response',
        `The LocalAPI answered ${String(answer.status)} to whois`,
      );
    }
    const parsed = WhoIsSchema.safeParse(answer.json());
    if (!parsed.success) {
      throw new LocalApiError(
        'bad_response',
        'The whois of the local Tailscale has an unknown shape',
      );
    }
    return { userId: parsed.data.Node.User ?? undefined, tags: parsed.data.Node.Tags ?? [] };
  }

  #get(path: string): Promise<{ status: number; json: () => unknown }> {
    const { socketPath, timeoutMs } = this.#options;
    return new Promise((resolve, reject) => {
      const request = http.request(
        { socketPath, path, method: 'GET', headers: { host: LOCALAPI_HOST }, timeout: timeoutMs },
        (response) => {
          const chunks: Buffer[] = [];
          let size = 0;
          response.on('data', (chunk: Buffer) => {
            size += chunk.length;
            if (size > MAX_BODY_BYTES) {
              request.destroy(
                new LocalApiError('bad_response', 'The LocalAPI answer is too large'),
              );
              return;
            }
            chunks.push(chunk);
          });
          response.on('end', () => {
            const text = Buffer.concat(chunks).toString('utf8');
            resolve({
              status: response.statusCode ?? 0,
              json: () => {
                try {
                  return JSON.parse(text) as unknown;
                } catch {
                  throw new LocalApiError('bad_response', 'The LocalAPI answer is not JSON');
                }
              },
            });
          });
          response.on('error', (error) => {
            reject(new LocalApiError('bad_response', error.message));
          });
        },
      );
      request.on('timeout', () => {
        request.destroy(new LocalApiError('timeout', 'The LocalAPI did not answer in time'));
      });
      request.on('error', (error: NodeJS.ErrnoException) => {
        reject(
          error instanceof LocalApiError
            ? error
            : new LocalApiError(reasonOfSystemError(error), error.code ?? 'The LocalAPI failed'),
        );
      });
      request.end();
    });
  }
}
