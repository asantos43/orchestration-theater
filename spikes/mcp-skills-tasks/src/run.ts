// Rodada do spike P1 (Fase 11c): abre uma sessao ACP com um dos tres clientes, passa o servidor MCP do spike em
// `mcpServers` (stdio), manda um prompt curto e registra o que o servidor recebeu. Cliente ACP escrito a mao
// (ndjson sobre stdio), sem dependencias. Descartavel.
//
// Uso: node src/run.ts <claude|codex|opencode> <probe|skill|task|ask|task-ask> [--tag X] [--model <trecho>]
//        [--pointer] [--no-setting-sources] [--force-elicit] [--seconds N] [--lock]
//
// Variaveis:
//   OT_SPIKE_MODULES  pasta que contem acp-claude/ e acp-codex/ com node_modules (padrao: a pasta spikes/ deste repo)
//   SPIKE_SCRATCH     pasta de trabalho fora do repo (padrao: <tmpdir>/otheater-spikes/mcp-skills-tasks)
import { spawn, type ChildProcess } from 'node:child_process';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir, userInfo } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

type Json = Record<string, any>;
const HERE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(HERE, 'out');
const MODULES = process.env.OT_SPIKE_MODULES ?? join(HERE, '..');
const SCRATCH = process.env.SPIKE_SCRATCH ?? join(tmpdir(), 'otheater-spikes', 'mcp-skills-tasks');
const SERVER_TS = join(HERE, 'src', 'mcp-server.ts');

const argv = process.argv.slice(2);
const client = argv[0] as 'claude' | 'codex' | 'opencode';
const scenario = argv[1] as 'probe' | 'skill' | 'task' | 'ask' | 'task-ask';
const flag = (n: string) => argv.includes(`--${n}`);
const opt = (n: string) => (argv.includes(`--${n}`) ? argv[argv.indexOf(`--${n}`) + 1] : undefined);
if (!['claude', 'codex', 'opencode'].includes(client) || !['probe', 'skill', 'task', 'ask', 'task-ask'].includes(scenario)) {
  console.error('uso: node src/run.ts <claude|codex|opencode> <probe|skill|task|ask|task-ask> [--tag X] [--model trecho] [--pointer] [--no-setting-sources] [--force-elicit] [--seconds N] [--lock]');
  process.exit(2);
}
const tag = opt('tag') ?? '';
const name = [client, scenario, tag].filter(Boolean).join('-');

// ---------- sanitizacao: nada de caminho com o nome do usuario nos arquivos versionados ----------
const HOME = homedir();
const USER = userInfo().username;
const clean = (s: string) => s.split(HOME).join('~').split(USER).join('<user>');
const cleanJson = (v: unknown) => clean(JSON.stringify(v));

mkdirSync(OUT, { recursive: true });
mkdirSync(SCRATCH, { recursive: true });
const WT = join(SCRATCH, 'wt');
mkdirSync(WT, { recursive: true });
const ACP_LOG = join(SCRATCH, `${name}.acp.jsonl`); // transcricao completa do ACP: fica fora do repositorio
const MCP_LOG = join(SCRATCH, `${name}.mcp.raw.jsonl`);
rmSync(ACP_LOG, { force: true });
rmSync(MCP_LOG, { force: true });
const alog = (ev: Json) => appendFileSync(ACP_LOG, cleanJson({ t: Date.now(), ...ev }) + '\n');

// ---------- o adaptador ----------
function adapterCommand(): { cmd: string; args: string[]; env: Record<string, string | undefined>; cwd: string } {
  const env: Record<string, string | undefined> = { ...process.env };
  if (client === 'claude') {
    // chave de API no ambiente venceria a assinatura (docs/08); o spike so usa o login existente
    delete env.ANTHROPIC_API_KEY;
    delete env.ANTHROPIC_AUTH_TOKEN;
    return { cmd: process.execPath, args: [join(MODULES, 'acp-claude/node_modules/@agentclientprotocol/claude-agent-acp/dist/index.js')], env, cwd: WT };
  }
  if (client === 'codex') {
    env.CODEX_PATH = process.env.CODEX_PATH ?? 'codex'; // o codex do PATH
    return { cmd: process.execPath, args: [join(MODULES, 'acp-codex/node_modules/@agentclientprotocol/codex-acp/dist/index.js')], env, cwd: WT };
  }
  // --lock: o agente so pode usar o MCP do spike (nada de shell, leitura ou escrita em disco)
  if (flag('lock')) env.OPENCODE_PERMISSION = JSON.stringify({ bash: 'deny', read: 'deny', edit: 'deny', glob: 'deny', grep: 'deny', list: 'deny', webfetch: 'deny', task: 'deny' });
  return { cmd: 'opencode', args: ['acp'], env, cwd: WT };
}

const ac = adapterCommand();
const child: ChildProcess = spawn(ac.cmd, ac.args, { env: ac.env as NodeJS.ProcessEnv, cwd: ac.cwd, stdio: ['pipe', 'pipe', 'pipe'], detached: true });
alog({ ev: 'spawn', client, pid: child.pid });
child.stderr!.on('data', (d: Buffer) => alog({ ev: 'stderr', text: d.toString('utf8').slice(0, 1500) }));

// ---------- JSON-RPC (ACP) ----------
let nextId = 1;
const waiting = new Map<number, { resolve: (v: Json) => void; reject: (e: Json) => void }>();
const updates: Json[] = [];
const permissions: Json[] = [];
const clientRequests: Json[] = [];
const write = (m: Json) => {
  alog({ dir: 'c2a', msg: m });
  child.stdin!.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
};
const request = (method: string, params: Json): Promise<Json> =>
  new Promise((resolveP, rejectP) => {
    const id = nextId++;
    waiting.set(id, { resolve: resolveP, reject: rejectP });
    write({ id, method, params });
  });

createInterface({ input: child.stdout! }).on('line', (line) => {
  let m: Json;
  try {
    m = JSON.parse(line);
  } catch {
    alog({ ev: 'bad_line', line: line.slice(0, 200) });
    return;
  }
  alog({ dir: 'a2c', msg: m });
  if (m.method === undefined) {
    const w = waiting.get(m.id);
    if (w) {
      waiting.delete(m.id);
      if (m.error) w.reject(m.error);
      else w.resolve(m.result ?? {});
    }
    return;
  }
  if (m.method === 'session/update') {
    updates.push(m.params.update);
    return;
  }
  if (m.id === undefined) return; // outra notificacao
  clientRequests.push({ method: m.method });
  if (m.method === 'session/request_permission') {
    // o spike aceita tudo (so ha o MCP do spike, e a rodada e curta)
    const opts = (m.params.options ?? []) as Json[];
    // so o MCP do spike (o nome do servidor aparece no pedido); o resto e recusado
    const isSpike = /spike/i.test(JSON.stringify(m.params.toolCall ?? {}));
    const pick = isSpike ? (opts.find((o) => o.kind === 'allow_once') ?? opts.find((o) => o.kind === 'allow_always')) : (opts.find((o) => o.kind === 'reject_once') ?? opts.find((o) => o.kind === 'reject_always'));
    permissions.push({ title: m.params.toolCall?.title, kind: m.params.toolCall?.kind, spike: isSpike, picked: pick?.kind });
    write({ id: m.id, result: pick ? { outcome: { outcome: 'selected', optionId: pick.optionId } } : { outcome: { outcome: 'cancelled' } } });
    return;
  }
  write({ id: m.id, error: { code: -32601, message: 'method not supported by the spike client' } });
});

let exited = false;
child.on('exit', (code, signal) => {
  exited = true;
  alog({ ev: 'exit', code, signal });
});

function killTree() {
  if (!child.pid || exited) return;
  try {
    process.kill(-child.pid, 'SIGTERM'); // o grupo foi criado por este processo (detached)
  } catch {
    /* ja saiu */
  }
}

// ---------- configOptions: modelo barato e esforco baixo ----------
function collect(x: any, acc: { value: string; name?: string }[] = []) {
  if (Array.isArray(x)) x.forEach((i) => collect(i, acc));
  else if (x && typeof x === 'object') {
    if (typeof x.value === 'string') acc.push({ value: x.value, name: x.name });
    for (const v of Object.values(x)) collect(v, acc);
  }
  return acc;
}
function describeConfig(resp: Json) {
  return ((resp.configOptions ?? []) as Json[]).map((o) => ({
    id: o.id,
    category: o.category,
    current: o.currentValue,
    values: collect(o.options).map((v) => v.value),
  }));
}
async function pickCheap(newResp: Json) {
  const applied: Json = {};
  const want = opt('model');
  for (const o of (newResp.configOptions ?? []) as Json[]) {
    const vals = collect(o.options);
    let pick: string | undefined;
    if (o.category === 'model' || o.id === 'model') {
      pick = want ? vals.find((v) => (v.value + ' ' + (v.name ?? '')).toLowerCase().includes(want.toLowerCase()))?.value : undefined;
    } else if (o.category === 'thought_level' || /effort/.test(o.id)) {
      pick = vals.find((v) => /^(low|minimal)$/i.test(v.value))?.value;
    }
    if (pick && pick !== o.currentValue) {
      try {
        await request('session/set_config_option', { sessionId: sessionId!, configId: o.id, value: pick });
        applied[o.id] = pick;
      } catch (e) {
        applied[o.id] = { want: pick, error: cleanJson(e) };
      }
    } else applied[o.id] = pick ? 'already' : `kept ${o.currentValue}`;
  }
  return applied;
}

// ---------- prompts ----------
const PROMPTS: Record<string, string> = {
  skill:
    'What are the OTheater spike codeword and the secondary codeword? Do not guess and do not run shell commands or read local files: if you cannot find them, say "not found". Answer in one line.',
  task: `Use the long_job tool of the MCP server named "spike" with seconds=${opt('seconds') ?? 8}. Do not run shell commands or read local files. Then tell me in one line what it returned.`,
  ask: 'Use the ask_user tool of the MCP server named "spike", do not run shell commands or read local files, then tell me in one line what it returned.',
  'task-ask': `Use the long_job tool of the MCP server named "spike" with seconds=${opt('seconds') ?? 8} and ask=true. Do not run shell commands or read local files. Then tell me in one line what it returned.`,
};

let sessionId: string | undefined;
const result: Json = { name, client, scenario, tag, date: new Date().toISOString() };
const guard = setTimeout(() => {
  alog({ ev: 'guard_timeout' });
  result.guardTimeout = true;
  killTree();
}, 170000);

try {
  const init = await request('initialize', {
    protocolVersion: 1,
    clientInfo: { name: 'otheater-spike', title: 'OTheater spike', version: '0.0.0' },
    clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
  });
  result.agentInfo = init.agentInfo;
  result.agentCapabilities = init.agentCapabilities;

  const mcpEnv = [
    { name: 'MCP_SPIKE_LOG', value: MCP_LOG },
    ...(flag('pointer') ? [{ name: 'MCP_SPIKE_POINTER', value: '1' }] : []),
    ...(flag('force-elicit') ? [{ name: 'MCP_SPIKE_FORCE_ELICIT', value: '1' }] : []),
  ];
  const meta =
    client === 'claude'
      ? { claudeCode: { emitRawSDKMessages: [{ type: 'system', subtype: 'init' }], ...(flag('no-setting-sources') || flag('lock') ? { options: { ...(flag('no-setting-sources') ? { settingSources: [] } : {}), ...(flag('lock') ? { disallowedTools: ['Bash', 'Read', 'Grep', 'Glob', 'Write', 'Edit', 'NotebookEdit', 'WebFetch', 'WebSearch', 'Agent'] } : {}) } } : {}) } }
      : undefined;
  const t0 = Date.now();
  const sn = await request('session/new', {
    cwd: WT,
    mcpServers: [{ name: 'spike', command: process.execPath, args: [SERVER_TS], env: mcpEnv }],
    ...(meta ? { _meta: meta } : {}),
  });
  sessionId = sn.sessionId as string;
  result.sessionNewMs = Date.now() - t0;
  result.config = describeConfig(sn).map((o) => ({ ...o, values: o.values.length > 40 ? [`(${o.values.length} valores)`, ...o.values.filter((v) => /openai|haiku|mini|nano|luna/i.test(v)).slice(0, 40)] : o.values }));
  if (scenario === 'probe') {
    await new Promise((r) => setTimeout(r, 6000));
  } else {
    result.applied = await pickCheap(sn);
    const t1 = Date.now();
    try {
      const pr = await request('session/prompt', { sessionId, prompt: [{ type: 'text', text: PROMPTS[scenario]! }] });
      result.stopReason = pr.stopReason;
      result.usage = pr.usage;
    } catch (e) {
      result.promptError = JSON.parse(cleanJson(e));
    }
    result.promptMs = Date.now() - t1;
  }
} catch (e) {
  result.error = JSON.parse(cleanJson(e));
} finally {
  clearTimeout(guard);
  // resumo do que o agente fez
  result.answer = updates
    .filter((u) => u.sessionUpdate === 'agent_message_chunk' && u.content?.type === 'text')
    .map((u) => u.content.text)
    .join('')
    .slice(0, 800);
  result.toolCalls = updates
    .filter((u) => u.sessionUpdate === 'tool_call' || u.sessionUpdate === 'tool_call_update')
    .map((u) => ({ u: u.sessionUpdate, id: u.toolCallId, title: u.title, kind: u.kind, status: u.status }))
    .filter((u) => u.title || u.status);
  result.permissions = permissions;
  result.clientRequestsFromAgent = clientRequests;
  killTree();
  await new Promise((r) => setTimeout(r, 1500));
  if (!exited) {
    try {
      process.kill(-child.pid!, 'SIGKILL');
    } catch {
      /* ja saiu */
    }
  }
  // o log do servidor MCP, sem caminhos com o nome do usuario
  if (existsSync(MCP_LOG)) {
    const lines = readFileSync(MCP_LOG, 'utf8').split('\n').filter(Boolean).map(clean);
    writeFileSync(join(OUT, `${name}.mcp.jsonl`), lines.join('\n') + '\n');
    const methods = new Map<string, number>();
    for (const l of lines) {
      const j = JSON.parse(l);
      if (j.dir === 'in' && j.msg?.method) methods.set(j.msg.method, (methods.get(j.msg.method) ?? 0) + 1);
    }
    result.mcpMethodsReceived = Object.fromEntries(methods);
  } else result.mcpMethodsReceived = 'servidor nunca iniciado (sem log)';
  writeFileSync(join(OUT, `${name}.summary.json`), clean(JSON.stringify(result, null, 2)) + '\n');
  console.log(clean(JSON.stringify(result, null, 2)));
  copyFileSync(ACP_LOG, join(SCRATCH, `${name}.acp.last.jsonl`));
  process.exit(0);
}
