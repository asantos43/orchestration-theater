// SPDX-License-Identifier: MPL-2.0
import { mkdir, mkdtemp, readFile, rename, rm, stat } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import type { CodeHost, JsonObject, SideEffectRecord } from '@otheater/core';
import { buildDaemonEvent, type BundleDraftInvalidPayload } from '@otheater/protocol';
import { sealDraft, writeDraft, type DraftFile, type SealedDraft } from '../../bundles/draft.js';
import { isBundleRelativePath, sha256Of } from '../../bundles/manifest.js';
import { permissionKeys } from '../../bundles/permissions.js';
import { bundlePaths } from '../../bundles/registry.js';
import type { BundleValidation } from '../../bundles/validate.js';
import type { BundleAuthorDeliveryMode, BundleAuthorPluginCodeMode } from '../../config.js';
import type { Env } from '../../paths.js';
import { childEnv, execRunner, type CommandRunner } from '../../plugins/sources.js';
import { situationText } from '../../situations.js';
import { runEffect, type EffectVerdict } from '../../workspace/effects.js';
import type { PluginEffectRegistry } from '../../workspace/plugin-effects.js';
import { WORKFLOW_EFFECT_OWNER } from '../effects.js';
import { codeHostOf, guardPublicWrite, portFailure } from './codehost/support.js';
import type { StepContext, StepResult, StepRunner } from './types.js';

/**
 * The two steps of the `bundle-author` workflow (Phase 11c, P15, D13). [proposta] Everything below:
 * the plan fixes `validate_bundle`, the delivery by `bundle_author.delivery`, and that the workflow
 * never installs or signs what it drafted.
 *
 * - The agent hands over a list of files (`{path, content}`) and the header; `sealDraft` writes the
 *   `bundle.yaml` with the hashes, so the model never computes one.
 * - `validate_bundle` writes the sealed draft in a staging folder, reads it back with the validator
 *   of the installer (the installer's own code, `BundleInstaller.validate`) and removes the folder. A
 *   draft that is not valid is an output (`valid: false`) and the event `bundle.draft.invalid`, never
 *   a failed step, so the workflow can route it. Nothing is registered, installed or signed.
 * - `deliver_bundle` validates the draft again (what is delivered is what the validator accepts),
 *   then delivers it by `bundle_author.delivery`: `folder` writes `<output_dir>/<id>-<version>`;
 *   `pr` makes a branch and a commit in a temporary worktree of the repository of the scenario,
 *   pushes it and opens a pull request, after the same check of `require_approval` the code host
 *   steps do. Both go through the effect journal, so a restart never delivers twice.
 */

/** `bundle_author` of the configuration, as the steps read it (live: the configuration can reload). */
export interface BundleAuthorSettings {
  readonly delivery: BundleAuthorDeliveryMode;
  readonly generatePluginCode: BundleAuthorPluginCodeMode;
  /** A folder (`folder`), or a folder inside the repository (`pr`); `auto`: the default of each. */
  readonly outputDir: string;
}

/** What `bundle_author` is when the daemon is not given a configuration. */
export const DEFAULT_BUNDLE_AUTHOR_SETTINGS: BundleAuthorSettings = {
  delivery: 'folder',
  generatePluginCode: 'on',
  outputDir: 'auto',
};

/** Where `output_dir: auto` is in `folder` mode: a folder of the data directory. */
export const BUNDLE_DRAFTS_FOLDER = 'bundle-drafts';

/** Where `output_dir: auto` is in `pr` mode: a folder at the root of the repository. */
export const BUNDLE_DRAFTS_REPO_FOLDER = 'bundles';

/** What the steps need from the daemon. */
export interface BundleAuthorStepDeps {
  readonly settings: () => BundleAuthorSettings;
  readonly dataDir: string;
  /** Where a relative `output_dir` is resolved from. */
  readonly cwd: string;
  /** The environment `git` is given a short list of (`pr` mode). */
  readonly env: Env;
  /**
   * The validator of the installer, found at each use: the installer is built after the runtime, so
   * the daemon binds it later; absent, the steps fail with `bundle_validator_unavailable`.
   */
  readonly validator: () => ((path: string) => Promise<BundleValidation>) | undefined;
  /** Runs `git` (`pr` mode); default `execFile`. The tests give a recorder. */
  readonly runner?: CommandRunner | undefined;
  /** The longest a `git` call may take, ms. */
  readonly gitTimeoutMs?: number | undefined;
}

/** The effect of `deliver_bundle` (`external_write` when it pushes, `local_write` for a folder). */
export const BUNDLE_AUTHOR_EFFECT_TYPES = {
  deliver: 'workflow.deliver_bundle',
} as const;

interface DraftParams {
  readonly id: string;
  readonly version: string;
  readonly description: string | undefined;
  readonly files: readonly DraftFile[];
  readonly expectedHash: string | undefined;
}

/** The params of the node after interpolation: what an earlier node gave is unchecked JSON. */
function readDraftParams(
  ctx: StepContext,
):
  | { readonly ok: true; readonly draft: DraftParams }
  | { readonly ok: false; readonly result: StepResult } {
  const { id, version, description, files, expected_hash: expectedHash } = ctx.params;
  if (typeof id !== 'string' || id === '' || typeof version !== 'string' || version === '') {
    return {
      ok: false,
      result: { kind: 'failed', reason: 'draft_params_invalid', detail: 'id and version are text' },
    };
  }
  if (!Array.isArray(files)) {
    return {
      ok: false,
      result: {
        kind: 'failed',
        reason: 'draft_params_invalid',
        detail: 'files is not a list (an earlier node gave something else)',
      },
    };
  }
  const list: DraftFile[] = [];
  for (const item of files as unknown[]) {
    const entry = item as { path?: unknown; content?: unknown } | null;
    if (typeof entry?.path !== 'string' || typeof entry.content !== 'string') {
      return {
        ok: false,
        result: {
          kind: 'failed',
          reason: 'draft_params_invalid',
          detail: 'every file has a path and a content, both text',
        },
      };
    }
    list.push({ path: entry.path, content: entry.content });
  }
  return {
    ok: true,
    draft: {
      id,
      version,
      description: typeof description === 'string' ? description : undefined,
      files: list,
      expectedHash: typeof expectedHash === 'string' ? expectedHash : undefined,
    },
  };
}

async function invalidEvent(ctx: StepContext, payload: BundleDraftInvalidPayload): Promise<void> {
  await ctx.deps.store.events.append({
    ...buildDaemonEvent('bundle.draft.invalid', payload),
    scenarioId: ctx.scenarioId,
    playId: ctx.runId,
  });
}

/** What the output of `validate_bundle` says about a draft that is not valid. */
function invalidOutput(
  draft: DraftParams,
  reason: string,
  detail: string,
  sealed?: SealedDraft,
): JsonObject {
  return {
    valid: false,
    bundle_id: draft.id,
    version: draft.version,
    hash: '',
    files: sealed === undefined ? draft.files.length + 1 : sealed.files.length + 1,
    plugin: sealed?.plugin ?? draft.files.some((file) => file.path.startsWith('plugins/')),
    permissions: '',
    reason,
    detail,
  };
}

/** The verdict of the validator on a sealed draft, with the staging folder gone. */
async function validateSealed(
  deps: BundleAuthorStepDeps,
  sealed: SealedDraft,
): Promise<BundleValidation | undefined> {
  const validate = deps.validator();
  if (validate === undefined) return undefined;
  const staging = bundlePaths(deps.dataDir).staging;
  await mkdir(staging, { recursive: true });
  const folder = await mkdtemp(join(staging, 'draft-'));
  try {
    await writeDraft(folder, sealed);
    return await validate(folder);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

/** Seals and validates a draft; tells `bundle.draft.invalid` when it is not valid. */
async function sealAndValidate(
  ctx: StepContext,
  deps: BundleAuthorStepDeps,
  draft: DraftParams,
): Promise<
  | {
      readonly ok: true;
      readonly sealed: SealedDraft;
      readonly validation: BundleValidation & { valid: true };
    }
  | { readonly ok: false; readonly result: StepResult }
> {
  const sealed = sealDraft(draft, { allowPlugin: deps.settings().generatePluginCode === 'on' });
  if (!sealed.ok) {
    await invalidEvent(ctx, {
      bundleId: draft.id,
      version: draft.version,
      reason: 'draft_files',
      path: sealed.path,
      detail: sealed.message,
    });
    return {
      ok: false,
      result: { kind: 'done', output: invalidOutput(draft, 'draft_files', sealed.message) },
    };
  }
  let validation: BundleValidation | undefined;
  try {
    validation = await validateSealed(deps, sealed);
  } catch (error) {
    return {
      ok: false,
      result: {
        kind: 'failed',
        reason: 'bundle_validation_error',
        ...detailOf(error),
      },
    };
  }
  if (validation === undefined) {
    return { ok: false, result: { kind: 'failed', reason: 'bundle_validator_unavailable' } };
  }
  if (!validation.valid) {
    await invalidEvent(ctx, {
      bundleId: validation.bundleId ?? draft.id,
      version: validation.version ?? draft.version,
      reason: validation.reason,
      path: validation.path,
      detail: validation.message,
    });
    return {
      ok: false,
      result: {
        kind: 'done',
        output: invalidOutput(draft, validation.reason, validation.message, sealed),
      },
    };
  }
  return { ok: true, sealed, validation };
}

function detailOf(error: unknown): { detail?: string } {
  const detail = situationText(error, 400) ?? undefined;
  return detail === undefined ? {} : { detail };
}

/** `validate_bundle`: seals the draft and checks it with the validator of the installer. */
export function createValidateBundleStep(deps: BundleAuthorStepDeps): StepRunner {
  return {
    type: 'validate_bundle',
    async run(ctx: StepContext): Promise<StepResult> {
      const params = readDraftParams(ctx);
      if (!params.ok) return params.result;
      const checked = await sealAndValidate(ctx, deps, params.draft);
      if (!checked.ok) return checked.result;
      const { sealed, validation } = checked;
      const keys = permissionKeys(validation.permissions);
      return {
        kind: 'done',
        output: {
          valid: true,
          bundle_id: validation.bundleId,
          version: validation.version,
          hash: validation.hash,
          files: sealed.files.length + 1,
          plugin: sealed.plugin,
          permissions: keys.length === 0 ? 'none' : keys.join(', '),
          reason: '',
          detail: '',
        },
      };
    },
  };
}

/** A failure of the delivery with the reason the step ends with. */
class DeliveryFailure extends Error {
  constructor(
    readonly reason: string,
    message: string,
  ) {
    super(message);
    this.name = 'DeliveryFailure';
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

/** The folder a `folder` delivery writes: `<output_dir>/<id>-<version>`. */
function folderTarget(deps: BundleAuthorStepDeps, draft: DraftParams): string {
  const configured = deps.settings().outputDir;
  const base =
    configured === 'auto'
      ? join(deps.dataDir, BUNDLE_DRAFTS_FOLDER)
      : isAbsolute(configured)
        ? configured
        : resolve(deps.cwd, configured);
  return join(base, `${draft.id}-${draft.version}`);
}

/** Writes the draft in `target`, whole or not at all (a sibling folder is renamed into place). */
async function deliverFolder(target: string, sealed: SealedDraft, key: string): Promise<void> {
  if (await exists(target)) {
    throw new DeliveryFailure(
      'folder_exists',
      `${target} already exists; a version is never changed`,
    );
  }
  await mkdir(dirname(target), { recursive: true });
  const partial = `${target}.partial-${key.replaceAll(/[^A-Za-z0-9._-]/g, '_')}`;
  await rm(partial, { recursive: true, force: true });
  try {
    await writeDraft(partial, sealed);
    await rename(partial, target);
  } catch (error) {
    await rm(partial, { recursive: true, force: true });
    throw error;
  }
}

const GIT_IDENTITY = {
  GIT_AUTHOR_NAME: 'OTheater',
  GIT_AUTHOR_EMAIL: 'otheater@localhost',
  GIT_COMMITTER_NAME: 'OTheater',
  GIT_COMMITTER_EMAIL: 'otheater@localhost',
  GIT_TERMINAL_PROMPT: '0',
} as const;

/** The branch a `pr` delivery makes. */
export function draftBranch(draft: { readonly id: string; readonly version: string }): string {
  return `bundle-author/${draft.id}-${draft.version}`;
}

function repoFolder(deps: BundleAuthorStepDeps): string {
  const configured = deps.settings().outputDir;
  const folder = configured === 'auto' ? BUNDLE_DRAFTS_REPO_FOLDER : configured;
  if (!isBundleRelativePath(folder)) {
    throw new DeliveryFailure(
      'output_dir_invalid',
      `bundle_author.output_dir is a relative folder of the repository in pr mode, not ${folder}`,
    );
  }
  return folder;
}

interface PullRequestDelivery {
  readonly repo: string;
  readonly base: string;
  readonly branch: string;
}

/**
 * Makes the branch and the commit of a `pr` delivery in a temporary worktree of the repository (the
 * checkout of the user is not touched: no switch of branch, no file written in it), and removes the
 * worktree. The branch stays, local; pushing it and opening the pull request come next.
 */
async function commitInWorktree(
  deps: BundleAuthorStepDeps,
  delivery: PullRequestDelivery,
  draft: DraftParams,
  sealed: SealedDraft,
): Promise<void> {
  const runner = deps.runner ?? execRunner;
  const env = childEnv(deps.env, 'git', GIT_IDENTITY);
  const timeoutMs = deps.gitTimeoutMs ?? 60_000;
  const git = async (cwd: string, ...args: string[]): Promise<string> =>
    (await runner({ file: 'git', args, label: 'git', cwd, env, timeoutMs })).stdout;
  const { repo, branch, base } = delivery;
  const known = await git(repo, 'branch', '--list', '--format=%(refname:short)', branch);
  if (known.trim() !== '') {
    throw new DeliveryFailure(
      'branch_exists',
      `the branch ${branch} already exists in the repository; delete it or raise the version`,
    );
  }
  const staging = bundlePaths(deps.dataDir).staging;
  await mkdir(staging, { recursive: true });
  const stage = await mkdtemp(join(staging, 'pr-'));
  const worktree = join(stage, 'worktree');
  try {
    await git(repo, 'worktree', 'add', '--quiet', '-b', branch, worktree, base);
    const folder = `${repoFolder(deps)}/${draft.id}-${draft.version}`;
    await writeDraft(join(worktree, ...folder.split('/')), sealed);
    await git(worktree, 'add', '--', folder);
    await git(
      worktree,
      'commit',
      '--quiet',
      '--no-verify',
      '-m',
      `bundle-author: ${draft.id} ${draft.version}`,
    );
  } finally {
    try {
      await git(repo, 'worktree', 'remove', '--force', worktree);
    } catch {
      // The folder goes anyway; `git worktree prune` forgets it later.
    }
    await rm(stage, { recursive: true, force: true });
  }
}

/** `deliver_bundle`: puts a validated draft in a folder or in a pull request. */
export function createDeliverBundleStep(deps: BundleAuthorStepDeps): StepRunner {
  return {
    type: 'deliver_bundle',
    async run(ctx: StepContext): Promise<StepResult> {
      const params = readDraftParams(ctx);
      if (!params.ok) return params.result;
      const { draft } = params;
      const checked = await sealAndValidate(ctx, deps, draft);
      if (!checked.ok) {
        // An invalid draft is not delivered; the validation step normally caught it before.
        return checked.result.kind === 'done'
          ? {
              kind: 'failed',
              reason: 'draft_invalid',
              detail:
                typeof checked.result.output.detail === 'string'
                  ? checked.result.output.detail
                  : '',
            }
          : checked.result;
      }
      const { sealed } = checked;
      if (draft.expectedHash !== undefined && draft.expectedHash !== sealed.hash) {
        return {
          kind: 'failed',
          reason: 'draft_changed',
          detail: 'the draft is not the one validate_bundle approved (the hash differs)',
        };
      }
      const delivery = deps.settings().delivery;
      try {
        const done =
          delivery === 'folder'
            ? await deliverToFolder(ctx, deps, draft, sealed)
            : await deliverToPullRequest(ctx, deps, draft, sealed);
        if (!done.ok) return done.result;
        await ctx.deps.store.events.append({
          ...buildDaemonEvent('bundle.draft.created', {
            bundleId: draft.id,
            version: draft.version,
            delivery,
            location: done.location,
            files: sealed.files.length + 1,
            plugin: sealed.plugin,
            hash: sealed.hash,
          }),
          scenarioId: ctx.scenarioId,
          playId: ctx.runId,
        });
        return {
          kind: 'done',
          output: { delivered: true, delivery, location: done.location, reason: '' },
          effect: done.origin,
        };
      } catch (error) {
        if (error instanceof DeliveryFailure) {
          return { kind: 'failed', reason: error.reason, detail: error.message };
        }
        return portFailure(error);
      }
    },
  };
}

type Delivered =
  | {
      readonly ok: true;
      readonly location: string;
      readonly origin: 'executed' | 'replayed' | 'verified';
    }
  | { readonly ok: false; readonly result: StepResult };

async function deliverToFolder(
  ctx: StepContext,
  deps: BundleAuthorStepDeps,
  draft: DraftParams,
  sealed: SealedDraft,
): Promise<Delivered> {
  const target = folderTarget(deps, draft);
  const outcome = await runEffect(ctx.deps.store.sideEffects, {
    key: ctx.key,
    type: BUNDLE_AUTHOR_EFFECT_TYPES.deliver,
    target,
    params: { delivery: 'folder', location: target, hash: sealed.hash },
    execute: async (key) => {
      await deliverFolder(target, sealed, key);
      return { location: target };
    },
    verify: (record) => verifyDelivery({}, record),
  });
  if (outcome.kind === 'ambiguous') {
    return {
      ok: false,
      result: { kind: 'failed', reason: 'effect_ambiguous', detail: outcome.reason },
    };
  }
  return { ok: true, location: target, origin: outcome.origin };
}

async function deliverToPullRequest(
  ctx: StepContext,
  deps: BundleAuthorStepDeps,
  draft: DraftParams,
  sealed: SealedDraft,
): Promise<Delivered> {
  const host = codeHostOf(ctx);
  if (!host.ok) return { ok: false, result: host.result };
  const refused = await guardPublicWrite(ctx, host.deps.security, 'push');
  if (refused !== undefined) return { ok: false, result: refused };
  const repo = await host.deps.repoOf(ctx.scenarioId);
  const runner = deps.runner ?? execRunner;
  const env = childEnv(deps.env, 'git', GIT_IDENTITY);
  const branchOfRepo = (
    await runner({
      file: 'git',
      args: ['symbolic-ref', '--short', 'HEAD'],
      label: 'git',
      cwd: repo,
      env,
      timeoutMs: deps.gitTimeoutMs ?? 60_000,
    })
  ).stdout.trim();
  if (branchOfRepo === '') {
    throw new DeliveryFailure('delivery_failed', 'the repository has no branch checked out');
  }
  const delivery: PullRequestDelivery = {
    repo,
    base: branchOfRepo,
    branch: draftBranch(draft),
  };
  const codeHost = host.deps.codeHost;
  const outcome = await runEffect(ctx.deps.store.sideEffects, {
    key: ctx.key,
    type: BUNDLE_AUTHOR_EFFECT_TYPES.deliver,
    target: delivery.branch,
    params: {
      delivery: 'pr',
      repo,
      base: delivery.base,
      branch: delivery.branch,
      hash: sealed.hash,
    },
    execute: async () => {
      await commitInWorktree(deps, delivery, draft, sealed);
      await codeHost.pushRef({ repo, branch: delivery.branch });
      const pullRequest = await codeHost.openPullRequest({
        repo,
        head: delivery.branch,
        base: delivery.base,
        title: `Bundle ${draft.id} ${draft.version} (drafted by bundle-author)`,
        body: pullRequestBody(draft, sealed),
        draft: true,
      });
      return { location: pullRequest.url, number: pullRequest.number };
    },
    verify: (record) => verifyDelivery({ codeHost }, record),
  });
  if (outcome.kind === 'ambiguous') {
    return {
      ok: false,
      result: { kind: 'failed', reason: 'effect_ambiguous', detail: outcome.reason },
    };
  }
  const location = outcome.result.location;
  return {
    ok: true,
    location: typeof location === 'string' ? location : delivery.branch,
    origin: outcome.origin,
  };
}

function pullRequestBody(draft: DraftParams, sealed: SealedDraft): string {
  return [
    `Bundle \`${draft.id}\` ${draft.version}, drafted by the \`bundle-author\` workflow of OTheater.`,
    '',
    `- files: ${String(sealed.files.length + 1)} (\`bundle.yaml\` included)`,
    `- plugin code: ${sealed.plugin ? 'yes' : 'no'}`,
    `- \`bundle.yaml\` hash: \`${sealed.hash}\``,
    '',
    'The draft is not signed and not installed. Review the files, sign the bundle with your own key if you publish it, and install it with `ot bundle install` (preview and approval as for any bundle).',
  ].join('\n');
}

/**
 * What the recovery asks about a `deliver_bundle` that a crash cut off: a folder is done when its
 * `bundle.yaml` is the one of the record (the folder is renamed into place whole, so it is there or
 * it is not); a pull request is done when the host has one for the branch.
 */
export async function verifyDelivery(
  deps: { readonly codeHost?: Pick<CodeHost, 'findPullRequest'> | undefined },
  record: SideEffectRecord,
): Promise<EffectVerdict> {
  const params = record.params ?? {};
  if (params.delivery === 'folder') {
    const { location, hash } = params;
    if (typeof location !== 'string' || typeof hash !== 'string') {
      return { verdict: 'ambiguous', reason: 'The record of the delivery has no folder' };
    }
    try {
      const text = await readFile(join(location, 'bundle.yaml'));
      return sha256Of(text) === hash
        ? { verdict: 'done', result: { location } }
        : { verdict: 'not_done' };
    } catch {
      return { verdict: 'not_done' };
    }
  }
  const { repo, base, branch } = params;
  if (typeof repo !== 'string' || typeof base !== 'string' || typeof branch !== 'string') {
    return {
      verdict: 'ambiguous',
      reason: 'The record of the delivery has no repository or branch',
    };
  }
  if (deps.codeHost === undefined) {
    return {
      verdict: 'ambiguous',
      reason: 'The code host is not available to look for the pull request',
    };
  }
  const found = await deps.codeHost.findPullRequest({ repo, head: branch, base });
  return found === undefined
    ? { verdict: 'not_done' }
    : { verdict: 'done', result: { location: found.url, number: found.number } };
}

/** Puts the verifier of `deliver_bundle` where the boot recovery reads it. */
export function registerBundleAuthorEffects(
  registry: PluginEffectRegistry,
  deps: { readonly codeHost: Pick<CodeHost, 'findPullRequest'> },
): void {
  registry.register(WORKFLOW_EFFECT_OWNER, {
    type: BUNDLE_AUTHOR_EFFECT_TYPES.deliver,
    verify: (record) => verifyDelivery(deps, record),
  });
}

/** The code of the two step types. */
export function createBundleAuthorSteps(deps: BundleAuthorStepDeps): readonly StepRunner[] {
  return [createValidateBundleStep(deps), createDeliverBundleStep(deps)];
}
