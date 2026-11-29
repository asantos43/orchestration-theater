// SPDX-License-Identifier: MPL-2.0
import { isAbsolute, relative, resolve } from 'node:path';
import {
  Client,
  StreamableHTTPClientTransport,
  type CallToolResult,
  type Transport,
} from '@modelcontextprotocol/client';
import { getDefaultEnvironment, StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import type { PluginManifest } from '@otheater/core';
import { z } from 'zod';
import type { Logger } from '../logger.js';

/** The `server` block of a plugin manifest: how the daemon reaches its MCP server (N232). */
export type PluginServerSpec = PluginManifest['server'];

/** One tool as the server of the plugin exposes it in `tools/list`. */
export interface PluginServerTool {
  readonly name: string;
  readonly description?: string | undefined;
  /** The JSON Schema of the arguments, as the server gave it; the server is who validates them. */
  readonly inputSchema: Record<string, unknown>;
}

/** What it takes to reach the server of one plugin in one project. */
export interface PluginConnectSpec {
  readonly server: PluginServerSpec;
  /** The folder the plugin was installed in: where `stdio` runs, unless `cwd` says otherwise. */
  readonly dir: string;
  /**
   * The whole environment of the process, and nothing else: the SDK would add the `HOME`, `PATH`,
   * `SHELL`, `USER`... of the daemon, so the connector masks the ones this record does not set.
   * Unused by `http`, where the process is not the daemon's to start.
   */
  readonly env: Readonly<Record<string, string>>;
  /** Wait for the process to answer `initialize` and `tools/list` at most this long, in ms. */
  readonly startTimeoutMs: number;
  /** `plugins.http`: `off` refuses a server of type `http`. */
  readonly http: 'loopback' | 'off';
  readonly logger: Logger;
  /**
   * The values of the secrets in `env` (P7): a line the server writes on stderr has them replaced
   * before it reaches the log. Optional: without it nothing is replaced.
   */
  readonly secretValues?: readonly string[];
  /**
   * `mcp.elicitation: producer` (Phase 11c, P13, N336): answers the `elicitation/create` the server
   * sends in the middle of a call. Given, the client declares the `elicitation` capability; absent
   * (the default), it does not, which is how it always connected.
   */
  readonly onElicitation?: PluginElicitationHandler;
}

/** What a plugin server asked for in `elicitation/create`, reduced to what the approval card needs. */
export interface PluginElicitationRequest {
  readonly mode: 'form' | 'url';
  readonly message: string;
  /** For a `form`: how many fields the server needs filled (the `required` of its schema). */
  readonly requiredFields: number;
}

/** What the daemon answers a server: the action, and the content of an accepted form. */
// A type alias on purpose: an interface has no index signature, and the SDK wants one here.
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions
export type PluginElicitationResult = {
  action: 'accept' | 'decline' | 'cancel';
  content?: Record<string, string | number | boolean | string[]>;
};

export type PluginElicitationHandler = (
  request: PluginElicitationRequest,
) => Promise<PluginElicitationResult>;

/**
 * The MCP notification a plugin sends to publish one of the events its manifest declares (Phase 9,
 * P8) [proposta]. `params` is `{ name, payload }`: the declared name with no `plugin.<id>.` prefix,
 * and a JSON object. The SDK of the plugins (P9) sends it; the daemon reads it here and checks it
 * in `events.ts`, because it trusts no plugin.
 */
export const PLUGIN_EVENT_METHOD = 'notifications/otheater/event';

/** The connection to one server, however it was reached. */
export interface PluginConnection {
  /** The pid of the process, for `stdio`; `undefined` for `http`. */
  readonly pid: number | undefined;
  /** The tools the server exposes (all pages). */
  listTools(): Promise<readonly PluginServerTool[]>;
  /** One call. The result goes back as the server gave it. Rejects on a transport error. */
  callTool(
    name: string,
    args: Record<string, unknown> | undefined,
    options: { readonly signal: AbortSignal; readonly timeoutMs: number },
  ): Promise<CallToolResult>;
  /** Ends the connection and the process. Idempotent; never rejects. */
  close(): Promise<void>;
  /**
   * Hands over what runs when the connection ends without `close()` having been called (the
   * process died, the pipe closed). Runs at most once.
   */
  onUnexpectedClose(listener: (reason: string) => void): void;
  /**
   * Hands over what runs for each {@link PLUGIN_EVENT_METHOD} notification the server sends, with
   * its `params` as they came: nothing is checked here. Optional, so a double of a test may leave it.
   */
  onEvent?(listener: (params: unknown) => void): void;
}

/** Opens the connection to a plugin server. The pool depends on this, so tests hand in a double. */
export type PluginConnector = (spec: PluginConnectSpec) => Promise<PluginConnection>;

/** A start that cannot work however many times it is tried (the pool stays stopped at once). */
export class PluginStartRefused extends Error {
  override readonly name = 'PluginStartRefused';
}

/** The names the SDK adds to the environment of a stdio server, which the plugin must not get. */
const SDK_INHERITED_KEYS: readonly string[] = Object.keys(getDefaultEnvironment());

/** `127.0.0.1`, `localhost` and `[::1]`: where an `http` server of a plugin may live (v1). */
function isLoopbackUrl(url: URL): boolean {
  if (url.hostname === 'localhost' || url.hostname === '[::1]') return true;
  return /^127(\.\d{1,3}){3}$/.test(url.hostname);
}

function transportFor(spec: PluginConnectSpec): {
  transport: Transport;
  pid: () => number | undefined;
} {
  const { server } = spec;
  if (server.type === 'http') {
    if (spec.http === 'off') {
      throw new PluginStartRefused('the plugin has an http server and plugins.http is "off"');
    }
    const url = new URL(server.url);
    if (!isLoopbackUrl(url)) {
      throw new PluginStartRefused(
        `the http server must be in the loopback, not "${url.hostname}"`,
      );
    }
    return { transport: new StreamableHTTPClientTransport(url), pid: () => undefined };
  }
  const cwd = resolve(spec.dir, server.cwd ?? '.');
  const inside = relative(resolve(spec.dir), cwd);
  if (inside.startsWith('..') || isAbsolute(inside)) {
    throw new PluginStartRefused('the cwd of the server is outside the folder of the plugin');
  }
  const [command, ...rest] = server.command;
  if (command === undefined) throw new PluginStartRefused('the server command is empty');
  // `env` merges over the default environment of the SDK: an `undefined` hides the key. The type
  // of the SDK says string, but `spawn` leaves out a key whose value is `undefined`.
  const env: Record<string, string> = { ...spec.env };
  for (const key of SDK_INHERITED_KEYS) {
    if (!(key in env)) (env as Record<string, string | undefined>)[key] = undefined;
  }
  const stdio = new StdioClientTransport({
    command,
    args: [...rest, ...(server.args ?? [])],
    env,
    cwd,
    stderr: 'pipe',
  });
  return { transport: stdio, pid: () => stdio.pid ?? undefined };
}

/** Replaces every occurrence of each value (the secrets handed to the server) with `[REDACTED]`. */
export function maskValues(text: string, values: readonly string[]): string {
  let masked = text;
  for (const value of values) {
    if (value !== '') masked = masked.split(value).join('[REDACTED]');
  }
  return masked;
}

/** The text with each value replaced, also in the form a JSON string would carry it. */
function maskInText(text: string, values: readonly string[]): string {
  // `"a\"b"` in a JSON body is `a\"b`: the escaped form does not contain the plain value.
  const escaped = values.map((value) => JSON.stringify(value).slice(1, -1));
  return maskValues(
    maskValues(text, values),
    escaped.filter((value, index) => value !== values[index]),
  );
}

function maskJson(value: unknown, values: readonly string[]): unknown {
  if (typeof value === 'string') return maskInText(value, values);
  if (Array.isArray(value)) return value.map((item) => maskJson(item, values));
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [maskInText(key, values), maskJson(item, values)]),
    );
  }
  return value;
}

/**
 * What a tool of a plugin gives back, with the values of the secrets of that plugin replaced by
 * `[REDACTED]` (N243, item 61): the text of every `text` part and of an embedded text resource,
 * and every string (and key) of `structuredContent`. The Executor never gets a secret the server
 * of the plugin was given, even when the server echoes it. Only the text is touched: the `type`,
 * the `uri` and the `mimeType` of a part stay as they came, and an image is not read. Returns the
 * same object when there is nothing to hide. The events of the plugin are not masked: they are its
 * own content (item 68).
 */
export function maskCallResult(result: CallToolResult, values: readonly string[]): CallToolResult {
  const hidden = values.filter((value) => value !== '');
  if (hidden.length === 0) return result;
  const content = result.content.map((part) => {
    if (part.type === 'text') return { ...part, text: maskInText(part.text, hidden) };
    if (part.type === 'resource' && 'text' in part.resource) {
      return {
        ...part,
        resource: { ...part.resource, text: maskInText(part.resource.text, hidden) },
      };
    }
    return part;
  });
  const structured = result.structuredContent;
  return {
    ...result,
    content,
    ...(structured === undefined ? {} : { structuredContent: maskJson(structured, hidden) }),
  };
}

/** Writes what the process says on stderr in the log, a line at a time, cut short. */
function relayStderr(transport: Transport, logger: Logger, secrets: readonly string[]): void {
  const stderr = transport instanceof StdioClientTransport ? transport.stderr : null;
  if (stderr === null) return;
  let pending = '';
  stderr.on('data', (chunk: Buffer | string) => {
    pending += chunk.toString();
    const lines = pending.split('\n');
    pending = lines.pop() ?? '';
    for (const line of lines) {
      if (line.trim() !== '') {
        logger.debug({ line: maskValues(line, secrets).slice(0, 500) }, 'plugin stderr');
      }
    }
    if (pending.length > 4096) pending = pending.slice(-4096);
  });
}

/** Connects with the MCP client of the SDK (N232 (a)): `stdio`, or `http` in the loopback. */
export const connectPluginServer: PluginConnector = async (spec) => {
  const { transport, pid } = transportFor(spec);
  relayStderr(transport, spec.logger, spec.secretValues ?? []);
  const onElicitation = spec.onElicitation;
  const client = new Client(
    { name: 'otheater', version: '0.0.0' },
    onElicitation === undefined
      ? undefined
      : { capabilities: { elicitation: { form: {}, url: {} } } },
  );
  if (onElicitation !== undefined) {
    client.setRequestHandler('elicitation/create', async (request) => {
      const { params } = request;
      if (params.mode === 'url') {
        return await onElicitation({ mode: 'url', message: params.message, requiredFields: 0 });
      }
      const required = params.requestedSchema.required;
      return await onElicitation({
        mode: 'form',
        message: params.message,
        requiredFields: required?.length ?? 0,
      });
    });
  }
  let closing = false;
  let listener: ((reason: string) => void) | undefined;
  let ended = false;
  const reasonOf: { value: string } = { value: 'the connection closed' };
  const fire = (): void => {
    if (closing || ended) return;
    ended = true;
    listener?.(reasonOf.value);
  };
  let eventListener: ((params: unknown) => void) | undefined;
  client.setNotificationHandler(PLUGIN_EVENT_METHOD, { params: z.unknown() }, (params) => {
    eventListener?.(params);
  });
  client.onerror = (error) => {
    reasonOf.value = error.message;
  };
  client.onclose = fire;

  const abort = new AbortController();
  const startTimer = setTimeout(() => {
    abort.abort();
  }, spec.startTimeoutMs);
  startTimer.unref();
  const close = async (): Promise<void> => {
    closing = true;
    await client.close().catch(() => undefined);
  };
  try {
    await client.connect(transport, { signal: abort.signal, timeout: spec.startTimeoutMs });
  } catch (error) {
    await close();
    throw abort.signal.aborted
      ? new Error(`the server did not start in ${String(spec.startTimeoutMs)} ms`)
      : error;
  } finally {
    clearTimeout(startTimer);
  }
  return {
    get pid() {
      return pid();
    },
    async listTools() {
      const result = await client.listTools(undefined, { timeout: spec.startTimeoutMs });
      return result.tools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema,
      }));
    },
    callTool: (name, args, options) =>
      client.callTool(
        { name, ...(args === undefined ? {} : { arguments: args }) },
        {
          signal: options.signal,
          timeout: options.timeoutMs,
        },
      ),
    close,
    onEvent(next) {
      eventListener = next;
    },
    onUnexpectedClose(next) {
      listener = next;
      // A process that died before the listener was given is reported at once.
      if (ended) next(reasonOf.value);
    },
  };
};
