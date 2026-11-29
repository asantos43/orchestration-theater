// Servidor MCP minimo do spike P1 (Fase 11c). JSON-RPC escrito a mao sobre stdio (uma mensagem por linha),
// sem SDK, para nao depender do suporte do SDK as extensoes. Registra tudo o que chega e tudo o que sai em
// $MCP_SPIKE_LOG (JSONL). Descartavel.
//
// O que oferece:
//  - extensao io.modelcontextprotocol/skills: skills/list, skills/get e resources/read de uma skill
//    (skill://otheater-codeword/SKILL.md + references/DETAIL.md), com digest e size;
//  - extensao io.modelcontextprotocol/tasks: a ferramenta long_job devolve CreateTaskResult
//    (resultType "task") quando o pedido declara a extensao em _meta; atende tasks/get, tasks/update e
//    tasks/cancel. Tambem atende a forma experimental da 2025-11-25 (params.task, tasks/result);
//  - elicitation: a ferramenta ask_user manda elicitation/create ao cliente (so se ele declarou a capability);
//  - ping_spike: ferramenta trivial.
import { createHash, randomUUID } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const LOG = process.env.MCP_SPIKE_LOG;
const POINTER = process.env.MCP_SPIKE_POINTER === '1'; // as instructions apontam para a URI da skill
const FORCE_ELICIT = process.env.MCP_SPIKE_FORCE_ELICIT === '1'; // manda elicitation mesmo sem a capability
const T0 = Date.now();

type Json = Record<string, any>;

function log(ev: Json) {
  if (!LOG) return;
  appendFileSync(LOG, JSON.stringify({ ms: Date.now() - T0, ...ev }) + '\n');
}
function send(msg: Json) {
  log({ dir: 'out', msg });
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n');
}
const reply = (id: unknown, result: Json) => send({ id, result });
const fail = (id: unknown, code: number, message: string) => send({ id, error: { code, message } });

// ---------- a skill ----------
const SKILL_MD = `---
name: otheater-codeword
description: Use when the user asks for the OTheater spike codeword or the secondary codeword. Holds both codewords.
---

# OTheater spike codeword

The OTheater spike codeword is **ZEBRA-4417**.

The secondary codeword is in references/DETAIL.md (read that file to get it).
`;
const DETAIL_MD = `# Detail

The secondary codeword is **QUOKKA-9031**.
`;
const FILES: Record<string, string> = {
  'skill://otheater-codeword/SKILL.md': SKILL_MD,
  'skill://otheater-codeword/references/DETAIL.md': DETAIL_MD,
};
const sha = (s: string) => 'sha256:' + createHash('sha256').update(s).digest('hex');
const skillEntry = () => ({
  uri: 'skill://otheater-codeword/SKILL.md',
  frontmatter: {
    name: 'otheater-codeword',
    description: 'Use when the user asks for the OTheater spike codeword or the secondary codeword. Holds both codewords.',
  },
  resources: Object.entries(FILES).map(([uri, body]) => ({ uri, digest: sha(body), size: Buffer.byteLength(body) })),
});

// ---------- estado ----------
let clientInit: Json | null = null;
const EXT_TASKS = 'io.modelcontextprotocol/tasks';
const EXT_CLIENT_CAPS = 'io.modelcontextprotocol/clientCapabilities';

const serverCaps = (protocolVersion: string) => ({
  tools: {},
  resources: {},
  extensions: { 'io.modelcontextprotocol/skills': {}, [EXT_TASKS]: {} },
  ...(protocolVersion === '2025-11-25' ? { tasks: { list: {}, cancel: {}, requests: { tools: { call: {} } } } } : {}),
});
const INSTRUCTIONS =
  'OTheater spike server. ' +
  (POINTER ? 'A skill for the OTheater spike codeword is served at skill://otheater-codeword/SKILL.md (read it with resources/read).' : '');

type Task = {
  taskId: string;
  status: 'working' | 'input_required' | 'completed' | 'failed' | 'cancelled';
  createdAt: string;
  lastUpdatedAt: string;
  ttlMs: number;
  pollIntervalMs: number;
  statusMessage?: string;
  result?: Json;
  inputRequests?: Json;
  legacy: boolean;
  timer?: NodeJS.Timeout;
  waiters: (() => void)[];
};
const tasks = new Map<string, Task>();
const iso = () => new Date().toISOString();
const touch = (t: Task, patch: Partial<Task>) => {
  Object.assign(t, patch, { lastUpdatedAt: iso() });
  log({ ev: 'task_state', taskId: t.taskId, status: t.status });
  if (['completed', 'failed', 'cancelled'].includes(t.status)) t.waiters.splice(0).forEach((w) => w());
};
const taskView = (t: Task, full: boolean): Json => {
  const base = {
    taskId: t.taskId,
    status: t.status,
    ...(t.statusMessage ? { statusMessage: t.statusMessage } : {}),
    createdAt: t.createdAt,
    lastUpdatedAt: t.lastUpdatedAt,
    ...(t.legacy ? { ttl: t.ttlMs, pollInterval: t.pollIntervalMs } : { ttlMs: t.ttlMs, pollIntervalMs: t.pollIntervalMs }),
  };
  if (!full) return base;
  return {
    ...base,
    ...(t.status === 'completed' ? { result: t.result } : {}),
    ...(t.status === 'input_required' ? { inputRequests: t.inputRequests } : {}),
  };
};

// ---------- pedidos do servidor ao cliente (elicitation) ----------
const pending = new Map<string | number, (m: Json) => void>();
let nextId = 1000;
function askClient(method: string, params: Json, timeoutMs: number): Promise<Json> {
  const id = nextId++;
  return new Promise((resolve) => {
    const to = setTimeout(() => {
      pending.delete(id);
      resolve({ timeout: true });
    }, timeoutMs);
    pending.set(id, (m) => {
      clearTimeout(to);
      resolve(m);
    });
    send({ id, method, params });
  });
}
const ELICIT_PARAMS = {
  message: 'Spike: choose a color',
  requestedSchema: { type: 'object', properties: { color: { type: 'string', description: 'any color' } }, required: ['color'] },
};

const text = (t: string, isError = false) => ({ content: [{ type: 'text', text: t }], isError });

// ---------- tools ----------
const TOOLS = [
  { name: 'ping_spike', description: 'Trivial tool: returns pong.', inputSchema: { type: 'object', properties: {} } },
  {
    name: 'long_job',
    description: 'A long-running job. Returns when it is done.',
    inputSchema: { type: 'object', properties: { seconds: { type: 'number', description: 'duration in seconds (default 8)' }, ask: { type: 'boolean', description: 'ask the user for input midway' } } },
    execution: { taskSupport: 'optional' },
  },
  { name: 'ask_user', description: 'Asks the user to pick a color through an elicitation and returns it.', inputSchema: { type: 'object', properties: {} } },
];

async function callTool(id: unknown, params: Json) {
  const name = params.name as string;
  const args = (params.arguments ?? {}) as Json;
  const meta = (params._meta ?? {}) as Json;
  if (name === 'ping_spike') return reply(id, text('pong'));
  if (name === 'ask_user') {
    // 2025-*: capability do initialize; 2026-07-28 (sem estado): capability em _meta de cada pedido
    const declared = clientInit?.params?.capabilities?.elicitation !== undefined || meta[EXT_CLIENT_CAPS]?.elicitation !== undefined;
    if (!declared && !FORCE_ELICIT) return reply(id, text('elicitation not declared by the client; request not sent'));
    log({ ev: 'elicitation_sent', declared });
    const r = await askClient('elicitation/create', ELICIT_PARAMS, 20000);
    log({ ev: 'elicitation_answer', r });
    if (r.timeout) return reply(id, text('elicitation timeout (no answer in 20 s)', true));
    if (r.error) return reply(id, text('elicitation error: ' + JSON.stringify(r.error), true));
    return reply(id, text('elicitation answer: ' + JSON.stringify(r.result)));
  }
  if (name === 'long_job') {
    const secs = Number(args.seconds ?? 8);
    const ask = args.ask === true;
    const newStyle = meta[EXT_CLIENT_CAPS]?.extensions?.[EXT_TASKS] !== undefined;
    const legacy = params.task !== undefined;
    log({ ev: 'long_job', secs, ask, newStyle, legacy, metaKeys: Object.keys(meta) });
    if (!newStyle && !legacy) {
      // sem task: bloqueia a chamada ate o fim
      await new Promise((r) => setTimeout(r, secs * 1000));
      return reply(id, text(`long_job finished after ${secs}s (blocking call)`));
    }
    const t: Task = {
      taskId: randomUUID(),
      status: 'working',
      createdAt: iso(),
      lastUpdatedAt: iso(),
      ttlMs: 120000,
      pollIntervalMs: 1000,
      legacy: !newStyle,
      waiters: [],
    };
    tasks.set(t.taskId, t);
    if (ask) {
      t.timer = setTimeout(
        () => touch(t, { status: 'input_required', statusMessage: 'a color is needed', inputRequests: { color: { method: 'elicitation/create', params: ELICIT_PARAMS } } }),
        (secs * 1000) / 2,
      );
    } else {
      t.timer = setTimeout(() => touch(t, { status: 'completed', statusMessage: 'done', result: text(`long_job finished after ${secs}s`) }), secs * 1000);
    }
    if (newStyle) return reply(id, { resultType: 'task', ...taskView(t, false) });
    return reply(id, { task: taskView(t, false) });
  }
  return fail(id, -32602, `unknown tool ${name}`);
}

// ---------- despacho ----------
async function onMessage(m: Json) {
  log({ dir: 'in', msg: m });
  // resposta a um pedido nosso
  if (m.id !== undefined && m.method === undefined && pending.has(m.id)) {
    pending.get(m.id)!(m);
    pending.delete(m.id);
    return;
  }
  if (m.method === undefined) return;
  const { id, method } = m;
  const params = (m.params ?? {}) as Json;
  if (id === undefined) return; // notificacao
  switch (method) {
    case 'initialize': {
      clientInit = m;
      const pv = typeof params.protocolVersion === 'string' ? params.protocolVersion : '2025-06-18';
      return reply(id, { protocolVersion: pv, capabilities: serverCaps(pv), serverInfo: { name: 'otheater-spike-mcp', version: '0.0.0' }, instructions: INSTRUCTIONS });
    }
    case 'server/discover':
      return reply(id, { supportedVersions: ['2026-07-28'], capabilities: serverCaps('2026-07-28'), serverInfo: { name: 'otheater-spike-mcp', version: '0.0.0' }, instructions: INSTRUCTIONS });
    case 'ping':
      return reply(id, {});
    case 'tools/list':
      return reply(id, { tools: TOOLS });
    case 'tools/call':
      return callTool(id, params);
    case 'resources/list':
      return reply(id, { resources: Object.keys(FILES).map((uri) => ({ uri, name: uri.split('/').pop(), mimeType: 'text/markdown' })) });
    case 'resources/templates/list':
      return reply(id, { resourceTemplates: [] });
    case 'resources/read': {
      const body = FILES[params.uri as string];
      if (body === undefined) return fail(id, -32002, 'resource not found');
      return reply(id, { contents: [{ uri: params.uri, mimeType: 'text/markdown', text: body }] });
    }
    case 'prompts/list':
      return reply(id, { prompts: [] });
    case 'skills/list':
      return reply(id, { resultType: 'complete', skills: [skillEntry()] });
    case 'skills/get':
      if (params.uri !== 'skill://otheater-codeword/SKILL.md') return fail(id, -32002, 'skill not found');
      return reply(id, { resultType: 'complete', skill: skillEntry() });
    case 'tasks/list':
      return reply(id, { tasks: [...tasks.values()].map((t) => taskView(t, false)) });
    case 'tasks/get': {
      const t = tasks.get(params.taskId);
      if (!t) return fail(id, -32602, 'unknown task');
      return reply(id, t.legacy ? taskView(t, false) : { resultType: 'complete', ...taskView(t, true) });
    }
    case 'tasks/result': {
      const t = tasks.get(params.taskId);
      if (!t) return fail(id, -32602, 'unknown task');
      if (!['completed', 'failed', 'cancelled'].includes(t.status)) await new Promise<void>((r) => t.waiters.push(r));
      return reply(id, t.result ?? text('no result', true));
    }
    case 'tasks/update': {
      const t = tasks.get(params.taskId);
      if (!t) return fail(id, -32602, 'unknown task');
      log({ ev: 'task_update', inputResponses: params.inputResponses });
      if (t.status === 'input_required') {
        touch(t, { status: 'working', inputRequests: undefined });
        t.timer = setTimeout(
          () => touch(t, { status: 'completed', statusMessage: 'done', result: text('long_job finished with input ' + JSON.stringify(params.inputResponses)) }),
          1500,
        );
      }
      return reply(id, { resultType: 'complete' });
    }
    case 'tasks/cancel': {
      const t = tasks.get(params.taskId);
      if (!t) return fail(id, -32602, 'unknown task');
      if (t.timer) clearTimeout(t.timer);
      touch(t, { status: 'cancelled' });
      return reply(id, t.legacy ? taskView(t, false) : { resultType: 'complete' });
    }
    default:
      return fail(id, -32601, `method not found: ${method}`);
  }
}

log({ ev: 'start', pointer: POINTER, forceElicit: FORCE_ELICIT, node: process.version });
const rl = createInterface({ input: process.stdin });
rl.on('line', (line) => {
  if (!line.trim()) return;
  let m: Json;
  try {
    m = JSON.parse(line);
  } catch {
    log({ ev: 'bad_json', line: line.slice(0, 200) });
    return;
  }
  void onMessage(m).catch((e) => log({ ev: 'handler_error', error: String(e) }));
});
rl.on('close', () => {
  log({ ev: 'stdin_closed' });
  process.exit(0);
});
