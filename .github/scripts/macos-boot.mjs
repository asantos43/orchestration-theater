// SPDX-License-Identifier: MPL-2.0
// Fase 10b, P2c (CI, macos-latest, job `macos-boot` de dist-service.yml): o serviço sem login no macOS.
// Roda da raiz do repositório, depois de `pnpm install` e `pnpm build`, só no runner descartável
// (sudo sem senha). Usa o gerenciador real do produto (LaunchdServiceManager) com um id de TESTE
// (nunca `com.otheater.daemon`) e o elevador real (`sudo`):
//
// 1. instala o daemon como LaunchDaemon (`/Library/LaunchDaemons`, `UserName` = o usuário do runner,
//    `RunAtLoad`), carregado com `launchctl bootstrap system`;
// 2. confere o dono (root) e o modo (644) do plist, e que o daemon sobe: o `api.json` aparece, o
//    trabalho está em `state = running` e o processo roda como o usuário do runner;
// 3. registra o que `launchctl print system/<id>` mostra e o que `status()` responde (para o
//    runner de um usuário comum: [N] é o que este job mede);
// 4. desinstala (`bootout system/<id>` e remoção do plist) e confere que nada ficou.
//
// Não publica nada e não toca o id do produto. Sai com 1 se algum item falhar.
import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const repo = process.cwd();
const dist = (file) => pathToFileURL(join(repo, 'packages', 'daemon', 'dist', file)).href;
const { createServiceManager, createServiceElevator, execRunner } = await import(
  dist('service/index.js')
);

const id = `com.otheater.test.boot${randomBytes(4).toString('hex')}`;
const plist = `/Library/LaunchDaemons/${id}.plist`;
const me = userInfo().username;
const data = mkdtempSync(join(tmpdir(), 'ot-boot-'));
const cli = join(repo, 'packages', 'daemon', 'dist', 'cli.js');
const summary = process.env.GITHUB_STEP_SUMMARY;
const failures = [];
const lines = [`### macos-boot (${id})`, ''];

const log = (text) => {
  console.log(`[${new Date().toISOString().slice(11, 19)}] ${text}`);
  lines.push(`- ${text}`);
};
const check = (ok, text) => {
  log(`${ok ? 'ok' : 'FALHOU'}: ${text}`);
  if (!ok) failures.push(text);
};
const sh = (command, args) => {
  const result = spawnSync(command, args, { encoding: 'utf8' });
  return { code: result.status ?? -1, out: `${result.stdout ?? ''}${result.stderr ?? ''}`.trim() };
};
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

// A configuração do daemon: cofre em arquivo, sem backup nem instalação de clientes (como a sonda).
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
// O usuário do serviço precisa escrever na pasta de dados.
execFileSync('chmod', ['700', data]);

const manager = createServiceManager({
  platform: 'darwin',
  env: process.env,
  homedir: homedir(),
  uid: process.getuid(),
  run: execRunner,
  tmpDir: tmpdir(),
  id,
});
// The elevator goes with each call, as `ot service` does (the context of the call).
const context = {
  elevator: createServiceElevator({
    platform: 'darwin',
    mode: 'run',
    run: execRunner,
    hasTerminal: true,
    timeoutMs: 60_000,
  }),
};

const spec = {
  id,
  command: {
    command: process.execPath,
    args: [cli, 'daemon', '--data-dir', data, '--non-interactive'],
  },
  dataDir: data,
  restart: 'on_failure',
  autostart: 'boot',
  scope: 'system',
  console: 'hidden',
  userId: me,
  path: process.env.PATH,
};

try {
  log(
    `usuário do runner: ${me}; managername do job do CI: ${sh('launchctl', ['managername']).out}`,
  );

  const installed = await manager.install(spec, context);
  log(`install: ${installed.location}; notas: ${installed.notes.join(',') || '(nenhuma)'}`);
  check(installed.location === plist, 'o plist está em /Library/LaunchDaemons');
  check(existsSync(plist), 'o plist foi escrito');
  const stat = sh('stat', ['-f', '%Su:%Sg %Lp', plist]).out;
  check(stat === 'root:wheel 644', `dono e modo do plist (root:wheel 644): ${stat}`);
  check(sh('plutil', ['-lint', plist]).code === 0, 'plutil -lint aceita o plist');
  const text = readFileSync(plist, 'utf8');
  check(
    text.includes(`<key>UserName</key>`) && text.includes(`<string>${me}</string>`),
    'UserName é o usuário do runner',
  );

  // O daemon sobe com o carregamento (`RunAtLoad`): o `api.json` aparece.
  const apiFile = join(data, 'api.json');
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline && !existsSync(apiFile)) await sleep(1000);
  check(existsSync(apiFile), 'o daemon subiu: o api.json apareceu em até 120 s');

  const printed = sh('sudo', ['launchctl', 'print', `system/${id}`]);
  log(`launchctl print system/${id}: código ${printed.code}`);
  console.log(printed.out.split('\n').slice(0, 40).join('\n'));
  check(
    printed.code === 0 && /state = running/.test(printed.out),
    'o trabalho está em state = running no domínio system',
  );
  const pid = /\bpid = (\d+)/.exec(printed.out)?.[1];
  if (pid !== undefined) {
    const owner = sh('ps', ['-o', 'user=', '-p', pid]).out;
    check(owner === me, `o processo do daemon roda como o usuário do runner (${owner})`);
  } else {
    check(false, 'o launchctl print não trouxe o pid do daemon');
  }

  // [N] medida: o que o gerenciador responde para um usuário comum (sem sudo).
  const status = await manager.status();
  log(`status() sem sudo: ${JSON.stringify(status)}`);
  check(
    status.installed === true && status.location === plist,
    'status() vê o LaunchDaemon instalado',
  );
  const plain = sh('launchctl', ['print', `system/${id}`]);
  log(`[medida] launchctl print system/${id} sem sudo: código ${plain.code}`);
} catch (error) {
  check(false, `exceção: ${error instanceof Error ? error.message : String(error)}`);
} finally {
  try {
    await manager.uninstall(context);
  } catch (error) {
    check(false, `uninstall: ${error instanceof Error ? error.message : String(error)}`);
  }
  // O que sobrar de um passo que falhou é limpo à força: só o id de teste, só neste runner.
  sh('sudo', ['launchctl', 'bootout', `system/${id}`]);
  // O bootout termina em segundo plano: espera até 10 s o job sair do domínio.
  let after = sh('sudo', ['launchctl', 'print', `system/${id}`]);
  for (let i = 0; i < 20 && after.code === 0; i += 1) {
    await sleep(500);
    after = sh('sudo', ['launchctl', 'print', `system/${id}`]);
  }
  check(after.code !== 0, 'depois do uninstall o job não está mais no domínio system');
  check(!existsSync(plist), 'depois do uninstall o plist foi apagado');
  sh('sudo', ['rm', '-f', plist]);
  if (summary !== undefined && summary !== '') appendFileSync(summary, `${lines.join('\n')}\n`);
}

if (failures.length > 0) {
  console.error(`macos-boot: ${failures.length} item(ns) falharam`);
  process.exit(1);
}
console.log('macos-boot: tudo certo');
