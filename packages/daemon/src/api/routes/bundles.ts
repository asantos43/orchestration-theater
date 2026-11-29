// SPDX-License-Identifier: MPL-2.0
import { Conflict, NotFound } from '@otheater/core';
import type {
  ApiBundlePreview,
  ApiInstalledBundle,
  InstallBundleResult,
  ValidateBundleResult,
} from '@otheater/protocol';
import type { BundleInstaller } from '../../bundles/index.js';
import { ApiFailure, type ApiHandlers } from '../handlers.js';
import type { CommandRegistrar } from './command.js';
import type { CommandRouteDeps, ReadRouteDeps } from './deps.js';

/**
 * The bundles over REST (Phase 11c, P5 of docs/28; they replace the `workflow-packages` routes of
 * Phase 11b). Every rule below that the plan does not state is [proposta]:
 * - the installer comes with the workflow engine ({@link WorkflowRouteServices}); a daemon that
 *   composes none answers 503 `unavailable`;
 * - installing takes two calls: without `approvedHash` it only previews; with the hash of the
 *   preview it installs, and a bundle that changed in between is a `conflict`;
 * - a bundle the installer refuses (an unknown section, a bad signature, a limit) is
 *   `invalid_input`, and the installer already wrote `bundle.rejected` or `bundle.signature_failed`.
 */

function installerOf(deps: {
  readonly workflows?: { readonly bundles?: BundleInstaller | undefined } | undefined;
}): BundleInstaller {
  const installer = deps.workflows?.bundles;
  if (installer === undefined) {
    throw new ApiFailure('unavailable', 'This daemon has no bundle installer');
  }
  return installer;
}

/** The same value with every `readonly` of the types dropped (a copy through JSON, for what the API answers). */
function plain(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value)) as unknown;
}

function bundleOf(entry: unknown): ApiInstalledBundle {
  return plain(entry) as ApiInstalledBundle;
}

export function registerBundleRoutes(handlers: ApiHandlers, deps: ReadRouteDeps): void {
  handlers.register('listBundles', async () => {
    const installed = await installerOf(deps).list();
    return { items: installed.map(bundleOf) };
  });

  handlers.register('getBundle', async ({ params }) => {
    const entry = await installerOf(deps).get(params.bundleId);
    if (entry === undefined) throw new NotFound(`The bundle ${params.bundleId} is not installed`);
    return { bundle: bundleOf(entry) };
  });
}

export function registerBundleCommands(register: CommandRegistrar, deps: CommandRouteDeps): void {
  register('installBundle', async ({ body }) => {
    const installer = installerOf(deps);
    const preview = await installer.preview(body.origin);
    if (body.approvedHash === undefined) {
      return {
        status: 'preview',
        preview: plain(preview) as ApiBundlePreview,
        saved: [],
      } satisfies InstallBundleResult;
    }
    if (body.approvedHash !== preview.hash) {
      throw new Conflict(
        `The bundle changed since it was previewed (it is ${preview.hash} now); preview it again`,
      );
    }
    // A refused bundle is refused by the installer (`invalid_input`), which also writes the situation.
    const result = await installer.install(body.origin, {
      approve: (current) => current.hash === body.approvedHash,
    });
    return {
      status: result.status,
      preview: plain(result.preview) as ApiBundlePreview,
      saved: result.saved.map((item) => ({ ...item })),
    } satisfies InstallBundleResult;
  });

  // [proposta] P15: a folder only (the validator reads what is on the disk); no event, no record.
  register('validateBundle', async ({ body }) => {
    return plain(await installerOf(deps).validate(body.path)) as ValidateBundleResult;
  });

  register('removeBundle', async ({ params }) => {
    await installerOf(deps).remove(params.bundleId);
    return { removed: params.bundleId };
  });

  register('enableBundle', async ({ params }) => {
    return { bundle: bundleOf(await installerOf(deps).enable(params.bundleId)) };
  });

  register('disableBundle', async ({ params }) => {
    return { bundle: bundleOf(await installerOf(deps).disable(params.bundleId)) };
  });
}
