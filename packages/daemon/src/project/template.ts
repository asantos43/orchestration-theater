// SPDX-License-Identifier: MPL-2.0
import {
  SOFTWARE_PROFILE,
  SOFTWARE_PROFILE_VERSION,
  SOFTWARE_TEST_SCRIPT,
  renderProfile,
} from './profiles.js';

/**
 * The initial structure of a project the OTheater creates with the `software` profile
 * (architecture 5.20). [proposta] The template is code, not a download: it ships inside `dist`, so
 * a new project needs no network and no other repository. Since Phase 11c (P8) the structure is the
 * data of the official profile in `profiles.ts` (a registry entry like the ones a bundle brings);
 * this file keeps the names the rest of the daemon already uses. A change to what it writes is a
 * new {@link SOFTWARE_TEMPLATE_VERSION}.
 */
export const SOFTWARE_TEMPLATE_VERSION = SOFTWARE_PROFILE_VERSION;

export interface TemplateFile {
  /** Path inside the repository, with `/`. */
  readonly path: string;
  readonly content: string;
  /** The file is a script: the executable bit is set (and git keeps it). */
  readonly executable?: boolean | undefined;
}

export interface TemplateInput {
  /** Name of the project, for the README. */
  readonly name: string;
  /** The main branch: the CI runs on pushes to it and on pull requests. */
  readonly mainBranch: string;
}

/** Where the profile keeps the command of the tests: CI and `run_tests` run the same file. */
export const TEST_SCRIPT = SOFTWARE_TEST_SCRIPT;

/** The files of a new project of the `software` profile. */
export function softwareTemplate(input: TemplateInput): readonly TemplateFile[] {
  return renderProfile(SOFTWARE_PROFILE, input);
}
