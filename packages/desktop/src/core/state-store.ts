// SPDX-License-Identifier: MPL-2.0
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

/**
 * What the app keeps for itself between runs (Phase 13, P5): today the zoom of the window
 * (`app.desktop.zoom: remember`). [proposta] A small JSON file in the data folder of the app (the
 * one of the framework, `userData`), not in the layout of the daemon: the layout of the protocol
 * has no field for the zoom and the zoom is of this machine, not of the person.
 */
export interface DesktopState {
  readonly zoom?: number | undefined;
}

export interface StateStore {
  read(): Promise<DesktopState>;
  write(state: DesktopState): Promise<void>;
}

export const MIN_ZOOM = 0.5;
export const MAX_ZOOM = 3;

/** A zoom factor inside the limits, or `undefined` when it is not a number. */
export function clampZoom(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return undefined;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value));
}

/** The state in `<folder>/state.json`; a missing or broken file is an empty state, never an error. */
export class FileStateStore implements StateStore {
  readonly #file: string;

  constructor(folder: string) {
    this.#file = join(folder, 'state.json');
  }

  async read(): Promise<DesktopState> {
    try {
      const parsed = JSON.parse(await readFile(this.#file, 'utf8')) as unknown;
      if (typeof parsed !== 'object' || parsed === null) return {};
      const zoom = clampZoom((parsed as { zoom?: unknown }).zoom);
      return zoom === undefined ? {} : { zoom };
    } catch {
      return {};
    }
  }

  async write(state: DesktopState): Promise<void> {
    await mkdir(dirname(this.#file), { recursive: true });
    const temporary = `${this.#file}.tmp`;
    await writeFile(temporary, `${JSON.stringify(state)}\n`, 'utf8');
    await rename(temporary, this.#file);
  }
}
