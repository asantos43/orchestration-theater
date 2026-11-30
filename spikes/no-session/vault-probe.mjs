// SPDX-License-Identifier: MPL-2.0
// Fase 10b, P1, parte 2: sonda dos cofres do OTheater no ambiente em que roda. Código descartável.
// Uso: node vault-probe.mjs <keyring-native|encrypted-file>
// Variável: OT_NS_REPO, a pasta de um checkout já construído (com `packages/*/dist` e
// `node_modules`). Escreve uma linha de JSON no stdout. Só segredos de teste, só em pasta temporária;
// nunca grava no chaveiro real (o `keyring-native` só LÊ uma entrada que não existe).
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const repo = process.env.OT_NS_REPO;
if (repo === undefined || repo === '') {
  console.log(JSON.stringify({ status: 'skipped', note: '[N] OT_NS_REPO não definido (checkout construído)' }));
  process.exit(0);
}

const short = (error) =>
  String(error?.message ?? error)
    .replaceAll(/\/home\/[^/\s]+/g, '/home/<user>')
    .replaceAll(/\/run\/user\/\d+/g, '/run/user/<uid>')
    .split('\n')[0]
    .slice(0, 200);

async function keyringNative() {
  const require = createRequire(join(repo, 'packages/adapters/vault-keyring/package.json'));
  const lib = require('@napi-rs/keyring');
  const result = { probe: 'keyring-native', platform: process.platform };
  // Só leitura de uma entrada que não existe, para dois modos do `linuxStore`.
  for (const [name, options] of [
    ['secret-service', { linux: { store: 'secret-service' } }],
    ['auto', undefined],
  ]) {
    try {
      const entry = new lib.AsyncEntry('otheater-no-session-probe', 'nonexistent', options);
      const value = await Promise.race([
        entry.getPassword(),
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout 10 s')), 10_000)),
      ]);
      result[name] = { outcome: value === null || value === undefined ? 'answered_no_entry' : 'unexpected_value' };
    } catch (error) {
      result[name] = { outcome: 'error', message: short(error) };
    }
  }
  return result;
}

async function encryptedFile() {
  const url = (rel) => pathToFileURL(join(repo, rel)).href;
  const { EncryptedFileVault } = await import(url('packages/adapters/vault-file/dist/index.js'));
  const { Secret } = await import(url('packages/core/dist/index.js'));
  const dir = await mkdtemp(join(tmpdir(), 'ot-ns-vault-'));
  const result = { probe: 'encrypted-file', platform: process.platform };
  try {
    const path = join(dir, 'vault.enc');
    const config = { path, scrypt: { N: 16384, r: 8, p: 1 } };
    const vault = new EncryptedFileVault(config);
    result.startsLocked = vault.isLocked;
    try {
      await vault.get('probe-key');
      result.readWhileLocked = 'allowed';
    } catch (error) {
      result.readWhileLocked = `rejected (${error?.name ?? 'error'})`;
    }
    await vault.unlock(new Secret('test-password-only-for-the-spike'));
    await vault.set('probe-key', new Secret('test-value'));
    result.roundTrip = (await vault.get('probe-key'))?.reveal() === 'test-value';
    await vault.lock();
    const reopened = new EncryptedFileVault(config);
    result.reopenedLocked = reopened.isLocked;
    result.needsPasswordToReopen = true;
  } catch (error) {
    result.error = short(error);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  return result;
}

const mode = process.argv[2];
const run = { 'keyring-native': keyringNative, 'encrypted-file': encryptedFile }[mode];
if (run === undefined) {
  console.log(JSON.stringify({ status: 'error', note: 'uso: vault-probe.mjs <keyring-native|encrypted-file>' }));
  process.exit(2);
}
try {
  console.log(JSON.stringify(await run()));
} catch (error) {
  console.log(JSON.stringify({ probe: mode, status: 'error', message: short(error) }));
}
