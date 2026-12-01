// SPDX-License-Identifier: MPL-2.0
// Runs against the REAL DPAPI of Windows, through the real `powershell.exe` (`icacls` only reads the rights). [proposta]
// It runs only on Windows and only on a CI runner (`CI=true`), or where `OT_TEST_REAL_DPAPI=1` says
// so; `OT_TEST_REAL_DPAPI=0` switches it off. It uses a temporary data folder and a test password.
//
// The second test is the acceptance of P3b (docs/31): the blob is sealed here, in the session of the
// runner, and opened INSIDE a scheduled task with `LogonType S4U` (no password stored, no
// interactive session; the boot task of P2b has the same logon), which runs the built adapter
// (`dist`, so `pnpm build` comes first, as in the `cross` job). The task also seals a second blob
// that this session opens. The task has a test id (`otheater-test-dpapi-<hex>`), is removed at the
// end, and nothing else is installed. It MEASURES what the runner gives (the session of the task,
// the rights of the blob) and writes it to the log and to the step summary of the job.
import { randomBytes, createHash } from 'node:crypto';
import { appendFileSync, existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Secret } from '@otheater/core';
import { DpapiSource, dpapiCredentialBlobPath, spawnRunner } from './index.js';

const FLAG = process.env.OT_TEST_REAL_DPAPI;
const enabled =
  process.platform === 'win32' && (FLAG === '1' || (FLAG !== '0' && process.env.CI === 'true'));

const PASSWORD = 'integration test password, not a secret: pässwörd "q" 日本語';
const FROM_TASK = 'sealed inside the S4U task, not a secret';
const DIST = join(import.meta.dirname, '..', 'dist', 'index.js');

function report(line: string): void {
  console.log(`[service-credential] ${line}`);
  const summary = process.env.GITHUB_STEP_SUMMARY;
  if (summary !== undefined && summary !== '') appendFileSync(summary, `- ${line}\n`);
}

const delay = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

/** A string for a PowerShell script between single quotes. */
const psq = (text: string): string => text.replace(/'/g, "''");

const digestOf = (text: string): string => createHash('sha256').update(text).digest('hex');

async function powershell(script: string): ReturnType<typeof spawnRunner> {
  return spawnRunner(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-EncodedCommand',
      Buffer.from(script, 'utf16le').toString('base64'),
    ],
    { timeoutMs: 120_000 },
  );
}

describe.skipIf(!enabled)('DpapiSource on the real DPAPI', () => {
  let dir: string;
  let who: string;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'ot-svc-cred-dpapi-'));
    const version = await powershell('$PSVersionTable.PSVersion.ToString()');
    who = (await spawnRunner('whoami', [])).stdout.trim();
    report(
      `DPAPI: Windows PowerShell ${version.stdout.trim()}, user ${who} (the session of the runner)`,
    );
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  });

  it('seals and opens in the session, keeps the blob for the user only, replaces and forgets', async () => {
    const folder = join(dir, 'session');
    const blob = dpapiCredentialBlobPath(folder);
    const creds = new DpapiSource({ blobPath: blob });
    expect(await creds.read()).toBeNull();

    await creds.seal(new Secret(PASSWORD));
    expect((await stat(blob)).size).toBeGreaterThan(0);
    // The file does not hold the password in the clear, nor its base64.
    const bytes = await readFile(blob);
    expect(bytes.includes(Buffer.from(PASSWORD, 'utf8'))).toBe(false);
    expect(bytes.includes(Buffer.from(Buffer.from(PASSWORD, 'utf8').toString('base64')))).toBe(
      false,
    );
    // Even a password with quotes, `$`, accents and CJK comes back whole.
    expect((await creds.read())?.reveal()).toBe(PASSWORD);

    // The rights of the blob: with `user_only`, ONE entry, the user with full control and nothing
    // inherited. Not `SYSTEM`, not `Administrators`, not the SID of the logon session (measured).
    const acl = await spawnRunner('icacls', [blob]);
    const lines = acl.stdout
      .split('\n')
      .map((line) => line.replace(blob, '').trim())
      .filter((line) => line.includes(':('));
    report(`the rights of the blob with blob_acl user_only: ${lines.join(' | ')}`);
    expect(acl.code).toBe(0);
    expect(lines).toHaveLength(1);
    expect(lines[0]?.toLowerCase()).toContain(who.toLowerCase());
    expect(lines[0]).toContain('(F)');
    expect(lines[0]).not.toContain('(I)');

    // A second seal replaces the first, with nothing left beside it.
    await creds.seal(new Secret('another test password'));
    expect((await creds.read())?.reveal()).toBe('another test password');

    expect(await creds.remove()).toBe(true);
    expect(await creds.read()).toBeNull();
    expect(await creds.remove()).toBe(false);
  }, 120_000);

  it('with blob_acl inherit keeps the rights of the folder (measured)', async () => {
    const blob = dpapiCredentialBlobPath(join(dir, 'inherit'));
    const creds = new DpapiSource({ blobPath: blob, acl: 'inherit' });
    await creds.seal(new Secret(PASSWORD));
    expect((await creds.read())?.reveal()).toBe(PASSWORD);
    const acl = await spawnRunner('icacls', [blob]);
    report(
      `the rights of the blob with blob_acl inherit: ${acl.stdout
        .split('\n')
        .map((line) => line.replace(blob, '').trim())
        .filter((line) => line.includes(':('))
        .join(' | ')}`,
    );
  }, 120_000);

  it('opens in a scheduled task with LogonType S4U the blob sealed in the session, and the other way round', async () => {
    expect(existsSync(DIST), 'the adapter is not built: run pnpm build first').toBe(true);
    const id = `otheater-test-dpapi-${randomBytes(4).toString('hex')}`;
    const folder = join(dir, 's4u');
    const fromTaskFolder = join(dir, 's4u-from-task');
    const files = {
      open: join(dir, 'open.mjs'),
      task: join(dir, 'task.ps1'),
      result: join(dir, 'result.json'),
      info: join(dir, 'info.txt'),
      done: join(dir, 'done.txt'),
    };

    // 1. The session of the runner seals.
    const blob = dpapiCredentialBlobPath(folder);
    await new DpapiSource({ blobPath: blob }).seal(new Secret(PASSWORD));

    // 2. What the task runs: the built adapter opens the blob, then seals another one. It answers
    // with a digest, never the password.
    await writeFile(
      files.open,
      [
        "import { writeFileSync } from 'node:fs';",
        "import { createHash } from 'node:crypto';",
        `const result = ${JSON.stringify(files.result)};`,
        'try {',
        `  const m = await import(${JSON.stringify(pathToFileURL(DIST).href)});`,
        `  const opened = await new m.DpapiSource({ blobPath: ${JSON.stringify(blob)} }).read();`,
        "  const digest = opened === null ? 'null' : createHash('sha256').update(opened.reveal()).digest('hex');",
        `  await new m.DpapiSource({ blobPath: ${JSON.stringify(dpapiCredentialBlobPath(fromTaskFolder))} }).seal({ reveal: () => ${JSON.stringify(FROM_TASK)} });`,
        '  writeFileSync(result, JSON.stringify({ digest }));',
        '} catch (error) {',
        '  writeFileSync(result, JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));',
        '}',
      ].join('\n'),
    );
    await writeFile(
      files.task,
      [
        "$ErrorActionPreference = 'Continue'",
        `"session=$((Get-Process -Id $PID).SessionId) interactive=$([Environment]::UserInteractive) user=$(whoami)" | Set-Content '${psq(files.info)}'`,
        `& '${psq(process.execPath)}' '${psq(files.open)}'`,
        `'done' | Set-Content '${psq(files.done)}'`,
      ].join('\r\n'),
    );

    // 3. The task: the principal of the boot task of P2b (`LogonType S4U`, no password stored).
    const registered = await powershell(
      [
        "$ErrorActionPreference = 'Stop'",
        'try {',
        '  $me = (whoami)',
        `  $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument '-NoProfile -ExecutionPolicy Bypass -File "${psq(files.task)}"'`,
        '  $trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddDays(1)',
        '  $principal = New-ScheduledTaskPrincipal -UserId $me -LogonType S4U -RunLevel Limited',
        `  Register-ScheduledTask -TaskName '${id}' -Action $action -Trigger $trigger -Principal $principal -Force | Out-Null`,
        '} catch {',
        '  [Console]::Error.WriteLine($_.Exception.Message)',
        '  exit 1',
        '}',
      ].join('\n'),
    );
    try {
      expect(registered.code, `Register-ScheduledTask S4U: ${registered.stderr}`).toBe(0);
      const started = await spawnRunner('schtasks', ['/run', '/tn', id]);
      expect(started.code, `schtasks /run: ${started.stdout}${started.stderr}`).toBe(0);

      const deadline = Date.now() + 150_000;
      while (!existsSync(files.done) && Date.now() < deadline) await delay(1000);
      expect(existsSync(files.done), 'the S4U task did not finish in 150 s').toBe(true);
      report(`the S4U task: ${(await readFile(files.info, 'utf8')).trim()}`);

      const result = JSON.parse(await readFile(files.result, 'utf8')) as {
        readonly digest?: string;
        readonly error?: string;
      };
      expect(result.error, 'the adapter inside the task failed').toBeUndefined();
      // 4. The task opened what the session sealed ...
      expect(result.digest).toBe(digestOf(PASSWORD));
      report('DPAPI: the blob sealed in the session of the runner opened inside the S4U task');
      // ... and the session opens what the task sealed.
      const back = await new DpapiSource({
        blobPath: dpapiCredentialBlobPath(fromTaskFolder),
      }).read();
      expect(back?.reveal()).toBe(FROM_TASK);
      report('DPAPI: the blob sealed inside the S4U task opened in the session of the runner');
    } finally {
      await spawnRunner('schtasks', ['/delete', '/tn', id, '/f']);
    }
  }, 300_000);
});
