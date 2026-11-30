// SPDX-License-Identifier: MPL-2.0
// Fase 10b, P1, parte 3 (CI): o que roda DENTRO do contexto sem sessão (a unit do systemd de usuário
// sem login, a tarefa S4U do Windows, o LaunchDaemon do macOS) e também no contexto normal do runner
// (o controle). Código descartável; só no runner, só com ids e segredos de teste.
//
// Sobe o daemon do repositório (cofre `encrypted-file`, `--non-interactive`, pasta temporária), espera
// o `api.json`, fala com a API pelo endereço dele, sobe o `fake-agent` e faz um `initialize` de ACP,
// roda o script de extras do sistema (opcional) e grava um JSON.
//
// Uso: node service-probe.mjs --repo <raiz> --out <arquivo.json> --label <rótulo> [--extras "<comando>"]
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, renameSync, writeFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, token, i, all) => {
    if (token.startsWith('--')) acc.push([token.slice(2), all[i + 1]]);
    return acc;
  }, []),
);
const repo = args.repo;
const outFile = args.out;
const label = args.label ?? 'unlabeled';
if (repo === undefined || outFile === undefined) {
  console.error('uso: service-probe.mjs --repo <raiz> --out <arquivo> --label <rótulo> [--extras <comando>]');
  process.exit(2);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const result = { label, startedAt: new Date().toISOString(), platform: process.platform, steps: {} };
const step = (name, value) => {
  result.steps[name] = value;
};
const head = (text, n = 600) => String(text ?? '').replaceAll(/\s+$/g, '').slice(0, n);

function save() {
  result.finishedAt = new Date().toISOString();
  mkdirSync(join(outFile, '..'), { recursive: true });
  writeFileSync(`${outFile}.tmp`, `${JSON.stringify(result, null, 2)}\n`);
  renameSync(`${outFile}.tmp`, outFile);
}

// 1. Em que contexto este processo está.
const names = ['DBUS_SESSION_BUS_ADDRESS', 'XDG_RUNTIME_DIR', 'XDG_SESSION_ID', 'DISPLAY', 'WAYLAND_DISPLAY', 'SSH_CONNECTION', 'TERM'];
result.context = {
  user: userInfo().username,
  uid: process.getuid?.() ?? null,
  stdinIsTTY: process.stdin.isTTY === true,
  envPresent: Object.fromEntries(names.map((n) => [n, process.env[n] !== undefined && process.env[n] !== ''])),
};
if (process.platform === 'linux') {
  try {
    result.context.cgroup = head(readFileSync('/proc/self/cgroup', 'utf8'), 300);
  } catch (error) {
    result.context.cgroup = `[N] ${error.message}`;
  }
}

// 2. O daemon.
const data = mkdtempSync(join(tmpdir(), 'ot-ns-'));
writeFileSync(
  join(data, 'config.yaml'),
  [
    'ui:',
    '  locale: en',
    'adapters:',
    '  vault: encrypted-file',
    'vault:',
    '  scrypt: { N: 16384, r: 8, p: 1 }',
    'backup:',
    '  when: manual',
    '  content: store_only',
    'clients:',
    '  adapters:',
    '    install: off',
    '',
  ].join('\n'),
);
const cli = join(repo, 'packages', 'daemon', 'dist', 'cli.js');
let daemonLog = '';
const daemon = spawn(process.execPath, [cli, 'daemon', '--data-dir', data, '--non-interactive'], {
  stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, OT_DATA_DIR: data },
});
let daemonExit;
daemon.on('exit', (code, signal) => {
  daemonExit = { code, signal };
});
const collect = (chunk) => {
  if (daemonLog.length < 20_000) daemonLog += chunk.toString();
};
daemon.stdout.on('data', collect);
daemon.stderr.on('data', collect);

const apiFile = join(data, 'api.json');
let api;
const deadline = Date.now() + 60_000;
while (Date.now() < deadline && daemonExit === undefined) {
  if (existsSync(apiFile)) {
    try {
      api = JSON.parse(readFileSync(apiFile, 'utf8'));
      break;
    } catch {
      // the file is being written: try again
    }
  }
  await sleep(500);
}
if (api === undefined) {
  step('daemon', {
    outcome: 'no_api_json',
    exit: daemonExit ?? null,
    dataDirFiles: existsSync(data) ? readdirSync(data) : [],
    log: head(daemonLog, 800),
  });
} else {
  let http;
  try {
    const response = await fetch(`${api.url}/`, { signal: AbortSignal.timeout(5000) });
    http = { answered: true, status: response.status };
  } catch (error) {
    http = { answered: false, error: head(error.message, 200) };
  }
  step('daemon', {
    outcome: 'api_json_found',
    pidInFile: api.pid,
    apiVersion: api.apiVersion,
    http,
    vaultLockedNotice: /vault_locked/.test(daemonLog),
    log: head(daemonLog, 800),
  });
}

// 3. O fake-agent, por ACP em stdio.
async function fakeAgent() {
  const entry = join(repo, 'packages', 'fake-agent', 'dist', 'cli.js');
  if (!existsSync(entry)) return { outcome: 'not_built' };
  const child = spawn(process.execPath, [entry], { stdio: ['pipe', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (chunk) => {
    out += chunk.toString();
  });
  child.stdin.write(
    `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: 1, clientCapabilities: {} } })}\n`,
  );
  const until = Date.now() + 15_000;
  while (Date.now() < until && !out.includes('\n')) await sleep(200);
  child.kill();
  const line = out.split('\n')[0] ?? '';
  let parsed;
  try {
    parsed = JSON.parse(line);
  } catch {
    parsed = undefined;
  }
  return {
    outcome: parsed?.result !== undefined ? 'initialize_answered' : 'no_answer',
    reply: head(line, 300),
  };
}
step('fakeAgent', await fakeAgent());

// 4. Extras do sistema (DPAPI, Credential Manager, Keychain...): um comando que escreve JSON no stdout.
if (args.extras !== undefined && args.extras !== '') {
  const run = spawnSync(args.extras, { shell: true, encoding: 'utf8', timeout: 90_000 });
  let parsed;
  try {
    parsed = JSON.parse(run.stdout);
  } catch {
    parsed = undefined;
  }
  step('extras', parsed ?? { outcome: 'not_json', exit: run.status, stdout: head(run.stdout), stderr: head(run.stderr) });
}

// 5. Para o daemon (o que é nosso) e grava.
if (daemonExit === undefined) {
  daemon.kill('SIGTERM');
  const until = Date.now() + 10_000;
  while (Date.now() < until && daemonExit === undefined) await sleep(200);
  if (daemonExit === undefined) daemon.kill('SIGKILL');
}
result.steps.daemon = { ...result.steps.daemon, exitAtStop: daemonExit ?? null };
save();
console.log(`ok: ${outFile}`);
