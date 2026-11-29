// SPDX-License-Identifier: MPL-2.0
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';

/** An HTTP MCP server the session was given (`mcpServers` of `session/new` and `session/load`). */
export interface HttpMcpServer {
  readonly name: string;
  readonly url: string;
  /** The headers as the client must send them, `Authorization: Bearer <token>` among them. */
  readonly headers: Readonly<Record<string, string>>;
}

/**
 * An MCP server the client starts as a process and talks to over stdio, one JSON-RPC message per
 * line: what the daemon hands a confined client on macOS (the shim of N161).
 */
export interface StdioMcpServer {
  readonly name: string;
  readonly command: string;
  readonly args: readonly string[];
  readonly env: Readonly<Record<string, string>>;
}

export type SessionMcpServer = HttpMcpServer | StdioMcpServer;

/** What a `tools/call` came back with. */
export interface McpToolOutcome {
  readonly isError: boolean;
  /** The text blocks of the result, joined. */
  readonly text: string;
  readonly structured: unknown;
  /** The `image` blocks of the result: what the model would be shown (the bytes are not kept). */
  readonly images: readonly { readonly mimeType: string; readonly bytes: number }[];
}

/**
 * The state of an MCP task (extension `io.modelcontextprotocol/tasks`, Phase 11c, P13): what
 * `tasks/get` answers. `outcome` is the result of the tool once the task is `completed`.
 */
export interface McpTaskState {
  readonly taskId: string;
  /** `working`, `input_required`, `completed`, `failed` or `cancelled`. */
  readonly status: string;
  readonly statusMessage: string | undefined;
  readonly pollIntervalMs: number | undefined;
  readonly ttlMs: number | undefined;
  readonly outcome: McpToolOutcome | undefined;
  /** The message of a `failed` task. */
  readonly error: string | undefined;
}

/** What a client may be asked to be: it declares the tasks extension and consumes the tasks. */
export interface McpClientOptions {
  /**
   * Declares `io.modelcontextprotocol/tasks` in the `_meta` of each `tools/call` (the stateless
   * protocol's way), so a server with `mcp.long_calls: auto` answers a long call with a task;
   * `callTool` then waits for the task and returns the result as if the call had blocked.
   */
  readonly tasks?: boolean;
}

/** The extension and the `_meta` key the stateless protocol declares it under. */
export const TASKS_EXTENSION = 'io.modelcontextprotocol/tasks';
const CLIENT_CAPABILITIES_META = 'io.modelcontextprotocol/clientCapabilities';

const FINAL_TASK_STATUSES: ReadonlySet<string> = new Set(['completed', 'failed', 'cancelled']);

/** A failure that is not a tool result: the HTTP status, or a JSON-RPC error. */
export class McpClientError extends Error {
  override name = 'McpClientError';
  constructor(
    message: string,
    readonly status: number | undefined,
  ) {
    super(message);
  }
}

const LATEST_PROTOCOL = '2025-06-18';

/** The answer is JSON, or an event stream whose `data:` frame carries the JSON. */
function bodyOf(text: string): unknown {
  const trimmed = text.trim();
  if (trimmed === '') return undefined;
  if (trimmed.startsWith('{')) return JSON.parse(trimmed) as unknown;
  const frames = trimmed
    .split('\n')
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice(5).trim())
    .filter((data) => data !== '');
  const last = frames.at(-1);
  return last === undefined ? undefined : (JSON.parse(last) as unknown);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** How one message reaches the server: the answer of a request, `undefined` for a notification. */
interface McpTransport {
  post(payload: Record<string, unknown>, protocol: string): Promise<unknown>;
  close(): Promise<void>;
}

class HttpTransport implements McpTransport {
  readonly #server: HttpMcpServer;
  #sessionId: string | undefined;

  constructor(server: HttpMcpServer) {
    this.#server = server;
  }

  async post(payload: Record<string, unknown>, protocol: string): Promise<unknown> {
    const response = await fetch(this.#server.url, {
      method: 'POST',
      headers: {
        ...this.#server.headers,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': protocol,
        ...(this.#sessionId === undefined ? {} : { 'mcp-session-id': this.#sessionId }),
      },
      body: JSON.stringify(payload),
    });
    const sessionId = response.headers.get('mcp-session-id');
    if (sessionId !== null) this.#sessionId = sessionId;
    const text = await response.text();
    if (!response.ok) {
      throw new McpClientError(
        `MCP server answered HTTP ${String(response.status)}`,
        response.status,
      );
    }
    return bodyOf(text);
  }

  close(): Promise<void> {
    return Promise.resolve();
  }
}

/** Time a server process gets to end by itself once its stdin is closed. */
const STDIO_CLOSE_MS = 5_000;

class StdioTransport implements McpTransport {
  readonly #child: ChildProcessWithoutNullStreams;
  readonly #waiting = new Map<unknown, (answer: unknown) => void>();
  readonly #exited: Promise<void>;
  #failure: McpClientError | undefined;
  #stderr = '';

  constructor(server: StdioMcpServer) {
    this.#child = spawn(server.command, [...server.args], {
      env: { ...process.env, ...server.env },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.#child.stderr.on('data', (chunk: Buffer) => {
      this.#stderr = (this.#stderr + chunk.toString('utf8')).slice(-2_000);
    });
    createInterface({ input: this.#child.stdout, crlfDelay: Infinity }).on('line', (line) => {
      let message: unknown;
      try {
        message = JSON.parse(line) as unknown;
      } catch {
        return;
      }
      if (!isRecord(message) || !('id' in message)) return;
      const resolve = this.#waiting.get(message.id);
      if (resolve === undefined) return;
      this.#waiting.delete(message.id);
      resolve(message);
    });
    this.#exited = new Promise<void>((resolve) => {
      const end = (why: string): void => {
        this.#failure ??= new McpClientError(
          `MCP server process ${why}${this.#stderr === '' ? '' : `: ${this.#stderr.trim()}`}`,
          undefined,
        );
        for (const settle of this.#waiting.values()) settle(undefined);
        this.#waiting.clear();
        resolve();
      };
      this.#child.on('error', (error) => {
        end(`failed to start (${error.message})`);
      });
      this.#child.on('exit', (code, signal) => {
        end(`ended (${signal ?? `exit ${String(code)}`})`);
      });
    });
    // A server that went away must not end the agent with an EPIPE.
    this.#child.stdin.on('error', () => undefined);
  }

  post(payload: Record<string, unknown>): Promise<unknown> {
    if (this.#failure !== undefined) return Promise.reject(this.#failure);
    const line = `${JSON.stringify(payload)}\n`;
    if (!('id' in payload)) {
      this.#child.stdin.write(line);
      return Promise.resolve(undefined);
    }
    return new Promise((resolve, reject) => {
      this.#waiting.set(payload.id, (answer) => {
        if (answer === undefined)
          reject(this.#failure ?? new McpClientError('no answer', undefined));
        else resolve(answer);
      });
      this.#child.stdin.write(line);
    });
  }

  async close(): Promise<void> {
    this.#child.stdin.end();
    const timer = setTimeout(() => this.#child.kill('SIGKILL'), STDIO_CLOSE_MS);
    await this.#exited;
    clearTimeout(timer);
  }
}

/**
 * A minimal MCP client (no client package): what the fake agent needs to play the part of an
 * Executor that calls the framework tools. One instance talks to one server: over Streamable HTTP
 * with `fetch` and the headers the session was given, or over stdio to a process it starts (the
 * shim of N161). `close` ends that process; for HTTP it does nothing.
 */
export class McpClient {
  readonly #transport: McpTransport;
  readonly #tasks: boolean;
  #id = 0;
  #protocol = LATEST_PROTOCOL;

  constructor(server: SessionMcpServer, options: McpClientOptions = {}) {
    this.#tasks = options.tasks === true;
    this.#transport = 'url' in server ? new HttpTransport(server) : new StdioTransport(server);
  }

  #post(payload: Record<string, unknown>): Promise<unknown> {
    return this.#transport.post(payload, this.#protocol);
  }

  close(): Promise<void> {
    return this.#transport.close();
  }

  async #request(method: string, params: Record<string, unknown>): Promise<unknown> {
    this.#id += 1;
    const answer = await this.#post({ jsonrpc: '2.0', id: this.#id, method, params });
    if (!isRecord(answer)) throw new McpClientError(`${method}: no JSON-RPC answer`, undefined);
    const error = answer.error;
    if (isRecord(error)) {
      const message = typeof error.message === 'string' ? error.message : 'error';
      throw new McpClientError(`${method}: ${message}`, undefined);
    }
    return answer.result;
  }

  /** `initialize`, then the `notifications/initialized` the protocol asks for. */
  async initialize(): Promise<void> {
    const result = await this.#request('initialize', {
      protocolVersion: LATEST_PROTOCOL,
      capabilities: {},
      clientInfo: { name: 'otheater-fake-agent', version: '0.0.0' },
    });
    if (isRecord(result) && typeof result.protocolVersion === 'string') {
      this.#protocol = result.protocolVersion;
    }
    await this.#post({ jsonrpc: '2.0', method: 'notifications/initialized' });
  }

  /** The names of the tools the server lists for this token, as it sent them. */
  async listTools(): Promise<string[]> {
    const result = await this.#request('tools/list', {});
    const tools = isRecord(result) && Array.isArray(result.tools) ? result.tools : [];
    const names: string[] = [];
    for (const tool of tools) {
      if (isRecord(tool) && typeof tool.name === 'string') names.push(tool.name);
    }
    return names;
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<McpToolOutcome> {
    const result = await this.#request('tools/call', {
      name,
      arguments: args,
      ...(this.#tasks
        ? { _meta: { [CLIENT_CAPABILITIES_META]: { extensions: { [TASKS_EXTENSION]: {} } } } }
        : {}),
    });
    // A server that answered with a task: this client consumes it.
    if (isRecord(result) && result.resultType === 'task') {
      const final = await this.awaitTask(taskIdOf(result));
      if (final.status === 'completed' && final.outcome !== undefined) return final.outcome;
      return {
        isError: true,
        text: final.error ?? `the task ${final.status}`,
        structured: undefined,
        images: [],
      };
    }
    return outcomeOf(result);
  }

  /**
   * `tools/call` with the tasks extension declared, answering the task the server created instead
   * of waiting for it (`callTool` waits). Throws when the server answered with a result.
   */
  async startTask(name: string, args: Record<string, unknown>): Promise<McpTaskState> {
    const result = await this.#request('tools/call', {
      name,
      arguments: args,
      _meta: { [CLIENT_CAPABILITIES_META]: { extensions: { [TASKS_EXTENSION]: {} } } },
    });
    if (!isRecord(result) || result.resultType !== 'task') {
      throw new McpClientError(`tools/call ${name}: the server did not create a task`, undefined);
    }
    return taskStateOf(result);
  }

  /** `tasks/get`. */
  async getTask(taskId: string): Promise<McpTaskState> {
    return taskStateOf(await this.#request('tasks/get', { taskId }), taskId);
  }

  /** `tasks/update`, with the answers the client would give to the inputs the task asked for. */
  async updateTask(taskId: string, inputResponses: Record<string, unknown> = {}): Promise<void> {
    await this.#request('tasks/update', { taskId, inputResponses });
  }

  /** `tasks/cancel`. */
  async cancelTask(taskId: string): Promise<void> {
    await this.#request('tasks/cancel', { taskId });
  }

  /**
   * Polls `tasks/get` until the task ends, as often as the server asks (`pollIntervalMs`) unless
   * `pollMs` says otherwise. Throws when `timeoutMs` (default 30 s) passes first.
   */
  async awaitTask(
    taskId: string,
    options: { readonly pollMs?: number; readonly timeoutMs?: number } = {},
  ): Promise<McpTaskState> {
    const deadline = Date.now() + (options.timeoutMs ?? 30_000);
    for (;;) {
      const state = await this.getTask(taskId);
      if (FINAL_TASK_STATUSES.has(state.status)) return state;
      if (Date.now() >= deadline) {
        throw new McpClientError(`the task ${taskId} is still ${state.status}`, undefined);
      }
      await new Promise<void>((resolve) =>
        setTimeout(resolve, options.pollMs ?? state.pollIntervalMs ?? 200),
      );
    }
  }
}

function taskIdOf(record: Record<string, unknown>): string {
  if (typeof record.taskId !== 'string') {
    throw new McpClientError('the task came without a taskId', undefined);
  }
  return record.taskId;
}

/** A `CallToolResult` as what the fake agent reports of it. */
function outcomeOf(result: unknown): McpToolOutcome {
  const record = isRecord(result) ? result : {};
  const content = Array.isArray(record.content) ? record.content : [];
  const text = content
    .map((block) =>
      isRecord(block) && block.type === 'text' && typeof block.text === 'string' ? block.text : '',
    )
    .join('');
  const images = content.flatMap((block) =>
    isRecord(block) &&
    block.type === 'image' &&
    typeof block.mimeType === 'string' &&
    typeof block.data === 'string'
      ? [{ mimeType: block.mimeType, bytes: Buffer.from(block.data, 'base64').length }]
      : [],
  );
  return {
    isError: record.isError === true,
    text,
    structured: record.structuredContent,
    images,
  };
}

function taskStateOf(result: unknown, fallbackId?: string): McpTaskState {
  const record = isRecord(result) ? result : {};
  const error = isRecord(record.error) ? record.error : undefined;
  return {
    taskId: typeof record.taskId === 'string' ? record.taskId : (fallbackId ?? ''),
    status: typeof record.status === 'string' ? record.status : 'unknown',
    statusMessage: typeof record.statusMessage === 'string' ? record.statusMessage : undefined,
    pollIntervalMs: typeof record.pollIntervalMs === 'number' ? record.pollIntervalMs : undefined,
    ttlMs: typeof record.ttlMs === 'number' ? record.ttlMs : undefined,
    outcome: record.result === undefined ? undefined : outcomeOf(record.result),
    error: typeof error?.message === 'string' ? error.message : undefined,
  };
}
