// SPDX-License-Identifier: MPL-2.0
import { InvalidInput } from '@otheater/core';
import { parseWorkflowYaml } from '@otheater/workflows';
import type { WorkflowLibrary } from '../library.js';
import {
  BUNDLE_AUTHOR_YAML,
  CI_FIX_YAML,
  GITHUB_ISSUES_YAML,
  PR_REVIEW_YAML,
} from './ready-yaml.js';

/**
 * The ready workflows (docs/24 section 11; plan of Phase 11b, P12; decision N293): `github-issues`,
 * `pr-review` and `ci-fix` (and, since P15 of Phase 11c, `bundle-author`). The text is the `.yaml` next to this file, embedded (`ready-yaml.ts`);
 * the daemon puts them in the library at start-up as `builtin`, so a binding can name them. They are
 * installed but not bound: nothing runs until the Producer binds one to a scenario. [proposta]
 */
export const READY_WORKFLOWS: readonly { readonly id: string; readonly yaml: string }[] = [
  { id: 'github-issues', yaml: GITHUB_ISSUES_YAML },
  { id: 'pr-review', yaml: PR_REVIEW_YAML },
  { id: 'ci-fix', yaml: CI_FIX_YAML },
  // Phase 11c, P15 (D13): drafts a bundle; it has no trigger, the Producer starts it with a request.
  { id: 'bundle-author', yaml: BUNDLE_AUTHOR_YAML },
];

/**
 * Installs the ready workflows in the library (`WorkflowLibrary.installBuiltin`). The same version
 * with the same content is idempotent, so every start-up repeats it; a build that brings another
 * content under a version the library already has replaces it, keeping its state, unless a live run
 * was born in it or `workflows.builtin.on_change` is `keep` (told, and the start-up goes on). It
 * throws `InvalidInput` for a text that does not parse or validate: that is a defect of the build,
 * and the tests catch it first. Returns the ids it went through.
 */
export async function installReadyWorkflows(
  library: Pick<WorkflowLibrary, 'installBuiltin'>,
): Promise<string[]> {
  const installed: string[] = [];
  for (const { id, yaml } of READY_WORKFLOWS) {
    const parsed = parseWorkflowYaml(yaml);
    if (!parsed.ok) {
      throw new InvalidInput(
        `The ready workflow ${id} is not valid YAML: ${parsed.errors.map((e) => e.message).join('; ')}`,
      );
    }
    await library.installBuiltin(parsed.value);
    installed.push(id);
  }
  return installed;
}
