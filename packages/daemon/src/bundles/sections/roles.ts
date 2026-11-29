// SPDX-License-Identifier: MPL-2.0
import { mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { writePrivateFileAtomic } from '@otheater/client/node';
import {
  effectRank,
  RoleContractSchema,
  type RoleContract,
  type RoleRegistration,
  type RoleRegistry,
  type RoleSource,
} from '@otheater/core';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import type { SituationErrorLog } from '../../situations.js';
import { BundleConflict, BundleRejection } from '../errors.js';
import { BUNDLE_MANIFEST_FILE, BundleFileEntrySchema, describeIssue } from '../manifest.js';
import type { BundlePermissions } from '../permissions.js';
import type {
  BundleItem,
  BundleSection,
  CommittedSection,
  InstalledSectionContext,
  LoadedBundleFile,
  PrepareContext,
  PreparedSection,
  SavedItem,
} from '../sections.js';
import { decodeUtf8 } from '../source.js';

/**
 * The `roles` section of a bundle (plan of Phase 11c, P3, D3): the roles a bundle brings, as the
 * contract of P2 (`RoleContractSchema`) in one YAML file each. In `bundle.yaml`:
 *
 * ```yaml
 * roles:
 *   - path: roles/legal.yaml
 *     sha256: "..."
 * ```
 *
 * The role is registered as `<bundle>/<role>` with the origin `bundle`. The rules that are not in
 * the plan are [proposta]:
 * - every file is checked with the registry (`RoleRegistry.check`: protected names, collisions,
 *   `extends`), and all the problems are collected before the bundle is refused;
 * - what the Producer approves (the preview): the tools and plugins the roles declare, and the
 *   ceiling of the effect of each role above `read` (`effect: role_local_write`, ...), counted
 *   as the registry resolves it (a derived role inherits the one of its parent);
 * - the contracts are kept in `<data>/bundles/roles.json`, because the registry of roles lives in
 *   memory: the daemon registers them again at the start (`restoreBundleRoles`);
 * - `disable` takes the roles out of the registry and keeps the contracts, `enable` registers
 *   them again, `remove` deletes them;
 * - with `bundles.packages.activate: never` the roles are saved and registered by `enable`;
 * - `bundles.sections.roles.max_roles` limits how many roles one bundle may bring (default 20).
 */

export const ROLES_SECTION = 'roles';

const ROLE_FILE = /\.(?:ya?ml|json)$/iu;

const RolesValueSchema = z
  .array(
    BundleFileEntrySchema.refine((entry) => ROLE_FILE.test(entry.path), {
      path: ['path'],
      message: 'a role file ends in .yaml, .yml or .json',
    }),
  )
  .min(1);

// ---------------------------------------------------------------------------------------------
// the store

export const BUNDLE_ROLES_FILE_VERSION = 1;

/** The file of the contracts of the roles of the bundles, in the data directory. */
export function bundleRolesFile(dataDir: string): string {
  return join(dataDir, 'bundles', 'roles.json');
}

const StoredRolesSchema = z.strictObject({
  version: z.literal(BUNDLE_ROLES_FILE_VERSION),
  /** By bundle id, then by the short name of the role. */
  bundles: z.record(z.string(), z.record(z.string(), RoleContractSchema)),
});

/** The contracts a bundle brought, by the name of the role inside the bundle. */
export type StoredBundleRoles = Readonly<Record<string, RoleContract>>;

export class BundleRolesStore {
  readonly #file: string;
  #chain: Promise<unknown> = Promise.resolve();

  constructor(file: string) {
    this.#file = file;
  }

  async get(bundleId: string): Promise<StoredBundleRoles | undefined> {
    return (await this.#read())[bundleId];
  }

  /** Saves (adds or replaces) the contracts of a bundle. Writes are one after the other. */
  put(bundleId: string, roles: StoredBundleRoles): Promise<void> {
    return this.#write((all) => ({ ...all, [bundleId]: roles }));
  }

  /** Forgets a bundle. Resolves without error when it is not there. */
  remove(bundleId: string): Promise<void> {
    return this.#write((all) =>
      Object.fromEntries(Object.entries(all).filter(([key]) => key !== bundleId)),
    );
  }

  async #read(): Promise<Record<string, StoredBundleRoles>> {
    let text: string;
    try {
      text = await readFile(this.#file, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
      throw error;
    }
    const parsed = StoredRolesSchema.safeParse(JSON.parse(text));
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new Error(
        `${this.#file} is not a store of roles: ${issue === undefined ? 'invalid' : describeIssue(issue)}`,
      );
    }
    return parsed.data.bundles;
  }

  #write(
    change: (all: Record<string, StoredBundleRoles>) => Record<string, StoredBundleRoles>,
  ): Promise<void> {
    const run = async (): Promise<void> => {
      const next = change(await this.#read());
      await mkdir(dirname(this.#file), { recursive: true });
      const file = { version: BUNDLE_ROLES_FILE_VERSION, bundles: next };
      await writePrivateFileAtomic(this.#file, `${JSON.stringify(file, null, 2)}\n`);
    };
    const result = this.#chain.then(run, run);
    this.#chain = result.catch(() => undefined);
    return result;
  }
}

// ---------------------------------------------------------------------------------------------
// the section

export interface RolesSectionDeps {
  readonly registry: RoleRegistry;
  /** Registers a role and records `role.registered` or `role.rejected` (the daemon's `registerRole`). */
  readonly register: (
    input: unknown,
    source: RoleSource,
    options?: { readonly replacing?: boolean },
  ) => RoleRegistration;
  readonly store: BundleRolesStore;
  /** Where a rollback that could not finish is told. */
  readonly logger: SituationErrorLog;
}

interface PreparedRole {
  readonly path: string;
  /** The name inside the bundle, with no prefix. */
  readonly local: string;
  readonly contract: RoleContract;
  readonly role: Extract<RoleRegistration, { ok: true }>['role'];
}

const bundleSource = (bundleId: string): RoleSource => ({ origin: 'bundle', owner: bundleId });

/** `<bundle>/<role>`: the ref of a role of a bundle. */
export function roleRef(bundleId: string, local: string): string {
  return `${bundleId}/${local}`;
}

function localName(id: string): string {
  const slash = id.indexOf('/');
  return slash === -1 ? id : id.slice(slash + 1);
}

function rolesPermissions(prepared: readonly PreparedRole[]): BundlePermissions {
  const tools = new Set<string>();
  const plugins = new Set<string>();
  const effects = new Set<string>();
  for (const { contract, role } of prepared) {
    for (const tool of contract.tools) tools.add(tool);
    for (const plugin of contract.plugins) plugins.add(plugin);
    if (effectRank(role.max_effect) > effectRank('read')) effects.add(`role_${role.max_effect}`);
  }
  const sorted = (all: Iterable<string>): string[] => [...all].sort();
  return {
    tools: sorted(tools),
    plugins: sorted(plugins),
    effects: sorted(effects),
    publicWrites: [],
  };
}

export function createRolesSection(deps: RolesSectionDeps): BundleSection {
  const { registry, store, logger } = deps;

  const registerAll = (bundleId: string, contracts: StoredBundleRoles): RoleRegistration[] =>
    Object.entries(contracts).map(([local, contract]) =>
      deps.register({ ...contract, id: local }, bundleSource(bundleId), { replacing: true }),
    );

  const states = (bundleId: string, locals: readonly string[]): SavedItem[] =>
    locals.map((local) => ({
      ref: roleRef(bundleId, local),
      active: registry.has(roleRef(bundleId, local)),
    }));

  return {
    name: ROLES_SECTION,

    files(value, settings) {
      const path = `${BUNDLE_MANIFEST_FILE}: ${ROLES_SECTION}`;
      const result = RolesValueSchema.safeParse(value);
      if (!result.success) {
        const shown = result.error.issues.slice(0, 5).map(describeIssue).join('; ');
        throw new BundleRejection(
          'section_invalid',
          path,
          `${path} is not a list of role files: ${shown}`,
        );
      }
      const max = settings.sections.roles.max_roles;
      if (result.data.length > max) {
        throw new BundleRejection(
          'limits',
          path,
          `${path} lists ${String(result.data.length)} roles; bundles.sections.roles.max_roles is ${String(max)}`,
        );
      }
      return result.data;
    },

    // eslint-disable-next-line @typescript-eslint/require-await -- a throw must reject the promise
    async prepare(files: readonly LoadedBundleFile[], context: PrepareContext) {
      const source = bundleSource(context.bundleId);
      const problems: { path: string; text: string }[] = [];
      const prepared: PreparedRole[] = [];
      const seen = new Set<string>();
      for (const file of files) {
        let document: unknown;
        try {
          document = parseYaml(decodeUtf8(file.bytes, file.path), { maxAliasCount: 10 });
        } catch (error) {
          if (error instanceof BundleRejection) throw error;
          problems.push({
            path: file.path,
            text: `${file.path}: not valid YAML (${error instanceof Error ? error.message : String(error)})`,
          });
          continue;
        }
        const checked = registry.check(document, source, { replacing: true });
        if (!checked.ok) {
          problems.push({
            path: file.path,
            text: `${file.path}: ${checked.reason}: ${checked.message}`,
          });
          continue;
        }
        const contract = RoleContractSchema.parse(document);
        const local = localName(contract.id);
        if (seen.has(local)) {
          problems.push({
            path: file.path,
            text: `${file.path}: the role ${local} is already in the bundle`,
          });
          continue;
        }
        seen.add(local);
        prepared.push({ path: file.path, local, contract, role: checked.role });
      }
      const first = problems[0];
      if (first !== undefined) {
        throw new BundleRejection(
          'section_invalid',
          first.path,
          `the roles of the bundle ${context.bundleId} are not valid: ${problems.map((problem) => problem.text).join(' | ')}`,
        );
      }
      const locals = prepared.map((role) => role.local);
      const items: BundleItem[] = prepared.map(({ path, local, role }) => ({
        ref: roleRef(context.bundleId, local),
        path,
        description: role.summary,
        maxEffect: role.max_effect,
        extends: role.extends,
      }));

      const commit: PreparedSection['commit'] = async (commitContext) => {
        const before = await store.get(context.bundleId);
        const wasRegistered = registry
          .list()
          .some((role) => role.origin === 'bundle' && role.owner === context.bundleId);
        const contracts: Record<string, RoleContract> = {};
        for (const role of prepared) contracts[role.local] = role.contract;
        const undo = async (): Promise<void> => {
          registry.unregisterOwner('bundle', context.bundleId);
          try {
            if (before === undefined) {
              await store.remove(context.bundleId);
            } else {
              await store.put(context.bundleId, before);
              if (wasRegistered) registerAll(context.bundleId, before);
            }
          } catch (error) {
            logger.error(
              { err: error instanceof Error ? error.message : String(error) },
              'a bundle install was not fully undone: the roles of the bundle',
            );
          }
        };
        try {
          await store.put(context.bundleId, contracts);
          if (commitContext.activate !== 'never' || wasRegistered) {
            registry.unregisterOwner('bundle', context.bundleId);
            const failed = registerAll(context.bundleId, contracts).find((result) => !result.ok);
            if (failed !== undefined) {
              throw new BundleConflict(
                context.bundleId,
                `the role ${failed.id ?? '?'} was not registered: ${failed.reason}: ${failed.message}`,
              );
            }
          }
        } catch (error) {
          await undo();
          throw error;
        }
        const committed: CommittedSection = { saved: states(context.bundleId, locals), undo };
        return committed;
      };

      const section: PreparedSection = {
        items,
        permissions: rolesPermissions(prepared),
        commit,
        states: () => Promise.resolve(states(context.bundleId, locals)),
      };
      return section;
    },

    checkRemovable() {
      return Promise.resolve();
    },

    async remove(context: InstalledSectionContext, removed: (ref: string) => void) {
      registry.unregisterOwner('bundle', context.bundleId);
      await store.remove(context.bundleId);
      for (const ref of context.refs) removed(ref);
    },

    async enable(context: InstalledSectionContext) {
      const contracts = await store.get(context.bundleId);
      if (contracts === undefined) {
        throw new BundleConflict(
          context.bundleId,
          `the roles of the bundle ${context.bundleId} are gone from ${ROLES_SECTION}.json`,
        );
      }
      registry.unregisterOwner('bundle', context.bundleId);
      registerAll(context.bundleId, contracts);
    },

    disable(context: InstalledSectionContext) {
      registry.unregisterOwner('bundle', context.bundleId);
      return Promise.resolve();
    },
  };
}

/**
 * Registers again, at the start of the daemon, the roles of the bundles that are installed and
 * enabled (the registry of roles is in memory). A bundle whose contracts are gone from the store
 * is only logged: the rest go on. Returns the names registered.
 */
export async function restoreBundleRoles(deps: {
  readonly bundles: {
    list(): Promise<
      readonly { id: string; enabled: boolean; sections: Record<string, readonly string[]> }[]
    >;
  };
  readonly store: BundleRolesStore;
  readonly register: RolesSectionDeps['register'];
  readonly logger: SituationErrorLog;
}): Promise<readonly string[]> {
  const registered: string[] = [];
  for (const bundle of await deps.bundles.list()) {
    if (!bundle.enabled || bundle.sections[ROLES_SECTION] === undefined) continue;
    let contracts: StoredBundleRoles | undefined;
    try {
      contracts = await deps.store.get(bundle.id);
    } catch (error) {
      deps.logger.error(
        { bundle: bundle.id, err: error instanceof Error ? error.message : String(error) },
        'the roles of a bundle could not be read',
      );
      continue;
    }
    if (contracts === undefined) {
      deps.logger.error({ bundle: bundle.id }, 'the roles of a bundle are not in the store');
      continue;
    }
    for (const [local, contract] of Object.entries(contracts)) {
      const result = deps.register({ ...contract, id: local }, bundleSource(bundle.id));
      if (result.ok) registered.push(result.role.id);
    }
  }
  return registered;
}
