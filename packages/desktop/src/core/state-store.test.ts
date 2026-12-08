// SPDX-License-Identifier: MPL-2.0
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { clampZoom, FileStateStore, MAX_ZOOM, MIN_ZOOM } from './state-store.js';

describe('clampZoom', () => {
  it('keeps a factor inside the limits', () => {
    expect(clampZoom(1.25)).toBe(1.25);
    expect(clampZoom(99)).toBe(MAX_ZOOM);
    expect(clampZoom(0.1)).toBe(MIN_ZOOM);
  });

  it('is undefined for what is not a usable number', () => {
    for (const value of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, '1.5', null, undefined, {}]) {
      expect(clampZoom(value)).toBeUndefined();
    }
  });
});

describe('FileStateStore', () => {
  let folder = '';
  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'ot-desktop-state-'));
  });
  afterEach(async () => {
    await rm(folder, { recursive: true, force: true });
  });

  it('reads an empty state when there is no file', async () => {
    await expect(new FileStateStore(join(folder, 'missing')).read()).resolves.toEqual({});
  });

  it('writes the state and reads it back, making the folder', async () => {
    const store = new FileStateStore(join(folder, 'nested', 'dir'));
    await store.write({ zoom: 1.5 });
    await expect(store.read()).resolves.toEqual({ zoom: 1.5 });
    const text = await readFile(join(folder, 'nested', 'dir', 'state.json'), 'utf8');
    expect(JSON.parse(text)).toEqual({ zoom: 1.5 });
  });

  it('treats a broken or odd file as an empty state', async () => {
    const store = new FileStateStore(folder);
    await writeFile(join(folder, 'state.json'), '{not json', 'utf8');
    await expect(store.read()).resolves.toEqual({});
    await writeFile(join(folder, 'state.json'), '[1,2]', 'utf8');
    await expect(store.read()).resolves.toEqual({});
    await writeFile(join(folder, 'state.json'), '{"zoom":"big"}', 'utf8');
    await expect(store.read()).resolves.toEqual({});
  });

  it('keeps that the About screen was seen, only when it is true (P12)', async () => {
    const store = new FileStateStore(folder);
    await store.write({ zoom: 1.5, aboutSeen: true });
    await expect(store.read()).resolves.toEqual({ zoom: 1.5, aboutSeen: true });
    await writeFile(join(folder, 'state.json'), '{"aboutSeen":false}', 'utf8');
    await expect(store.read()).resolves.toEqual({});
    await writeFile(join(folder, 'state.json'), '{"aboutSeen":"yes","zoom":2}', 'utf8');
    await expect(store.read()).resolves.toEqual({ zoom: 2 });
  });

  it('clamps a zoom that was edited by hand', async () => {
    await writeFile(join(folder, 'state.json'), '{"zoom":50}', 'utf8');
    await expect(new FileStateStore(folder).read()).resolves.toEqual({ zoom: MAX_ZOOM });
  });
});
