// SPDX-License-Identifier: MPL-2.0
import { chmod, mkdir, readdir, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import {
  AdapterUnavailable,
  InvalidInput,
  profileConventions,
  supportsInit,
  type ProjectConventions,
  type Vcs,
} from '@otheater/core';
import { renderProfile, SOFTWARE_PROFILE_ENTRY, type ProfileEntry } from './profiles.js';

export interface CreateSoftwareProjectInput {
  readonly vcs: Vcs;
  /** Absolute path of the folder of the project: it does not exist yet or it is empty. */
  readonly folder: string;
  /** Name for the README. Default: the name of the folder. */
  readonly name?: string;
  /** The main branch. Default `main`. */
  readonly branch?: string;
  /** The profile of the registry the project is born with (P8). Default: the official `software`. */
  readonly profile?: ProfileEntry;
}

export interface CreatedProject {
  readonly folder: string;
  readonly branch: string;
  /** The commit with the structure of the profile. */
  readonly head: string;
  /** The name of the profile it was made with (`software`, or `<bundle>/<id>`). */
  readonly profile: string;
  readonly conventions: ProjectConventions;
}

/**
 * Makes a project with a profile of the registry, the `software` one by default: the folder becomes
 * a git repository whose first commit has the structure of the profile (for `software`: README,
 * `.gitignore`, a changelog in Keep a Changelog format, the test script and the GitHub Actions
 * CI). Nothing is downloaded. A folder that has something in it is refused: a project that already
 * exists is imported, not created.
 */
export async function createSoftwareProject(
  input: CreateSoftwareProjectInput,
): Promise<CreatedProject> {
  const { vcs, folder } = input;
  if (!supportsInit(vcs)) {
    throw new AdapterUnavailable('This Vcs adapter cannot create the repository of a project');
  }
  const entries = await readdir(folder).catch(() => []);
  if (entries.length > 0) {
    throw new InvalidInput(
      `"${folder}" is not empty: a project that exists is imported (without newProject), not created`,
    );
  }
  const requested = input.branch ?? 'main';
  const { branch } = await vcs.init(folder, {
    branch: requested,
    message: 'chore: initial commit',
  });
  const entry = input.profile ?? SOFTWARE_PROFILE_ENTRY;
  const executable: string[] = [];
  for (const file of renderProfile(entry.profile, {
    name: input.name ?? basename(folder),
    mainBranch: branch,
  })) {
    if (file.executable === true) executable.push(file.path);
    const path = join(folder, file.path);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, file.content);
    if (file.executable === true) await chmod(path, 0o755);
  }
  const head = await vcs.commitAll(
    folder,
    `chore: scaffold the project from the ${entry.name} profile\n\nProfile: ${entry.name} (template ${String(entry.profile.version)})`,
    { executable },
  );
  if (head === undefined) throw new Error(`The template left nothing to commit in "${folder}"`);
  return { folder, branch, head, profile: entry.name, conventions: profileConventions(branch) };
}
