// SPDX-License-Identifier: MPL-2.0
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildDesktopArchive, buildWebArchive, sha256Of } from '../desktop-fixture.js';
import { makeKeys } from '../release-fixture.js';
import { parsePublicKey } from '../verify.js';
import type { UpdateJournal } from './journal.js';
import { layoutOf } from './layout.js';
import { checkJournalTrust } from './trust.js';
import { writeProof } from './trust-fixture.js';

/**
 * What backs a journal that asks for the desktop app (Phase 13, P8): the signed manifest beside it must
 * name the archive of the app, with its hash and its name, as it names the executable.
 */
const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const keys = makeKeys();
const EXE = Buffer.from('#!/bin/sh\necho ok\n');
const archive = buildDesktopArchive('new');
const ARCHIVE_NAME = 'otheater-desktop-0.6.0-linux-x64.tar.gz';

async function backed(
  release: { desktop?: { archive: Buffer }; web?: { archive: Buffer } },
  journal: Partial<UpdateJournal>,
): ReturnType<typeof checkJournalTrust> {
  const dir = await mkdtemp(join(tmpdir(), 'ot-trust-'));
  dirs.push(dir);
  const layout = layoutOf(join(dir, 'ot'));
  const manifestSha256 = await writeProof(layout, keys, {
    version: '0.6.0',
    exe: EXE,
    ...release,
  });
  const full: UpdateJournal = {
    v: 1,
    from: '0.5.0',
    to: '0.6.0',
    sha256: sha256Of(EXE),
    manifestSha256,
    step: 'waiting',
    oldPid: 0,
    applierPid: 0,
    dataDir: join(dir, 'data'),
    exe: layout.exe,
    rollback: 'auto',
    healthTimeoutMs: 1000,
    stableMs: 0,
    backup: null,
    reason: null,
    reported: false,
    startedAt: 1,
    updatedAt: 1,
    ...journal,
  };
  return await checkJournalTrust({
    layout,
    journal: full,
    key: parsePublicKey(keys.publicPem),
    platform: 'linux-x64',
  });
}

describe('the proof behind a journal, with the desktop app', () => {
  it('accepts a journal with the app that the manifest signs, and one with no app at all', async () => {
    const asked = { archive: ARCHIVE_NAME, sha256: sha256Of(archive), reopen: null };
    expect(await backed({ desktop: { archive } }, { desktop: asked })).toEqual({ ok: true });
    // A manifest from before the app, a journal from before the app.
    expect(await backed({}, {})).toEqual({ ok: true });
    // The app in the manifest and not in the journal: the daemon alone, which is what the journal asks.
    expect(await backed({ desktop: { archive } }, {})).toEqual({ ok: true });
  });

  it('refuses a journal whose app archive is not the one the manifest signs', async () => {
    const forged = { archive: ARCHIVE_NAME, sha256: 'f'.repeat(64), reopen: null };
    const result = await backed({ desktop: { archive } }, { desktop: forged });
    expect(result.ok).toBe(false);
  });

  it('refuses a journal that names an archive with another name', async () => {
    const other = { archive: 'other.tar.gz', sha256: sha256Of(archive), reopen: null };
    expect((await backed({ desktop: { archive } }, { desktop: other })).ok).toBe(false);
  });

  it('refuses a journal with an app when the manifest has none', async () => {
    const asked = { archive: ARCHIVE_NAME, sha256: sha256Of(archive), reopen: null };
    expect((await backed({}, { desktop: asked })).ok).toBe(false);
  });
});

describe('the proof behind a journal, with the web interface', () => {
  const web = buildWebArchive('new');
  const WEB_NAME = 'otheater-web-0.6.0-linux-x64.tar.gz';

  it('accepts a journal with the web that the manifest signs', async () => {
    const asked = { archive: WEB_NAME, sha256: sha256Of(web) };
    expect(await backed({ web: { archive: web } }, { web: asked })).toEqual({ ok: true });
    // The web in the manifest and not in the journal: the daemon alone, which is what the journal asks.
    expect(await backed({ web: { archive: web } }, {})).toEqual({ ok: true });
  });

  it('refuses a journal whose web archive is not the one the manifest signs', async () => {
    const forged = { archive: WEB_NAME, sha256: 'f'.repeat(64) };
    expect((await backed({ web: { archive: web } }, { web: forged })).ok).toBe(false);
    const other = { archive: 'other.tar.gz', sha256: sha256Of(web) };
    expect((await backed({ web: { archive: web } }, { web: other })).ok).toBe(false);
  });

  it('refuses a journal with a web when the manifest has none', async () => {
    const asked = { archive: WEB_NAME, sha256: sha256Of(web) };
    expect((await backed({}, { web: asked })).ok).toBe(false);
  });
});
