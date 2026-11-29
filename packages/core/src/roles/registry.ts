// SPDX-License-Identifier: MPL-2.0
import { isOfficialRoleId, OFFICIAL_ROLE_IDS, type RoleDefinition } from '../registries/roles.js';
import { DEFAULT_ROLE_MAX_EFFECT, lowerEffect, type RoleDefaultMaxEffect } from './behavior.js';
import { officialRoleEntries } from './builtin.js';
import {
  DEFAULT_ROLE_COLLISION_MODE,
  ROLE_OWNER_PATTERN,
  RoleContractSchema,
  USER_ROLE_OWNER,
  type ExternalRoleOrigin,
  type RegisteredRole,
  type RoleCollisionMode,
  type RoleRejectionReason,
} from './contract.js';

/** Who brings a role: the origin and the owner (the bundle id, the package id or `user`). */
export interface RoleSource {
  readonly origin: ExternalRoleOrigin;
  readonly owner: string;
}

export type RoleRegistration =
  | {
      readonly ok: true;
      readonly role: RegisteredRole;
      /** The name the contract asked for; it differs from `role.id` after a `prefix` collision. */
      readonly requested: string;
    }
  | {
      readonly ok: false;
      readonly reason: RoleRejectionReason;
      /** The name the contract asked for (best effort when the contract is not valid). */
      readonly id: string | null;
      readonly message: string;
    };

export interface RoleCheckOptions {
  /** The roles of the same origin and owner may be replaced (the update of a bundle). */
  readonly replacing?: boolean | undefined;
}

/** The most a `prefix` collision tries before it gives up: `<role>_2` to `<role>_99`. */
const MAX_COLLISION_SUFFIX = 99;

/**
 * The role registry, in run time (Phase 11c, P2, D3): the 7 official roles as `builtin` entries,
 * protected, and the roles that bundles, packages of workflows and the user bring. It replaces the
 * closed `ROLE_IDS` as what says whether a role id exists. It is pure: nothing here reads a file
 * or emits an event; the daemon records `role.registered` and `role.rejected` from the result of
 * {@link RoleRegistry.register}.
 *
 * Names: the 7 official ones stay as they are; the others are `<owner>/<role>`, where the owner is
 * the bundle, the package or `user`. A contract may write the bare `<role>`: the registry puts it
 * under the prefix of the owner that brings it.
 */
export class RoleRegistry {
  readonly #roles = new Map<string, RegisteredRole>();
  #collision: RoleCollisionMode;
  #defaultMaxEffect: RoleDefaultMaxEffect = DEFAULT_ROLE_MAX_EFFECT;

  constructor(collision: RoleCollisionMode = DEFAULT_ROLE_COLLISION_MODE) {
    this.#collision = collision;
    for (const entry of officialRoleEntries()) this.#roles.set(entry.id, Object.freeze(entry));
  }

  /** `roles.bundle.on_collision`: what a name that is already taken does. */
  get collisionMode(): RoleCollisionMode {
    return this.#collision;
  }

  setCollisionMode(mode: RoleCollisionMode): void {
    this.#collision = mode;
  }

  /** `roles.bundle.default_max_effect`: the ceiling of a role with no `extends` and no `max_effect`. */
  get defaultMaxEffect(): RoleDefaultMaxEffect {
    return this.#defaultMaxEffect;
  }

  /** Holds for the roles registered after the call; the ones already in keep their ceiling. */
  setDefaultMaxEffect(effect: RoleDefaultMaxEffect): void {
    this.#defaultMaxEffect = effect;
  }

  has(id: string): boolean {
    return this.#roles.has(id);
  }

  get(id: string): RegisteredRole | undefined {
    return this.#roles.get(id);
  }

  /** The names of the roles: the 7 official ones first, then the others in the order of entry. */
  ids(): readonly string[] {
    return [...this.#roles.keys()];
  }

  list(): readonly RegisteredRole[] {
    return [...this.#roles.values()];
  }

  get size(): number {
    return this.#roles.size;
  }

  /** The entries as the plain list the registries validate (`RegistryEntries.roles`). */
  definitions(): readonly RoleDefinition[] {
    return this.list().map((role) => ({
      id: role.id,
      summary: role.summary,
      ...(role.extends === null ? {} : { extends: role.extends }),
      ...(role.tools.length === 0 ? {} : { tools: role.tools }),
    }));
  }

  /**
   * Validates a contract and, when it is valid, puts it in the registry. A rejection never
   * throws and never changes the registry; the result carries the reason.
   */
  register(input: unknown, source: RoleSource, options: RoleCheckOptions = {}): RoleRegistration {
    const result = this.check(input, source, options);
    if (result.ok) this.#roles.set(result.role.id, result.role);
    return result;
  }

  /**
   * The same checks as {@link RoleRegistry.register} and the same result, with nothing put in the
   * registry. With `replacing`, the roles the same owner already has do not count as taken: the
   * update of a bundle checks (and registers) over the roles of its own earlier version.
   */
  check(input: unknown, source: RoleSource, options: RoleCheckOptions = {}): RoleRegistration {
    const parsed = RoleContractSchema.safeParse(input);
    const asked = declaredId(input);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const where = issue?.path.join('.') ?? '';
      return rejected(
        'invalid',
        asked,
        `${where === '' ? 'contract' : where}: ${issue?.message ?? 'invalid'}`,
      );
    }
    const contract = parsed.data;
    const ownerProblem = ownerError(source);
    if (ownerProblem !== null) return rejected('invalid', contract.id, ownerProblem);

    // A bare name equal to an official id is an attempt to take its place: protected. A bare name
    // gets the prefix of its owner; a qualified one must carry the owner's own prefix.
    const slash = contract.id.indexOf('/');
    if (slash === -1 && isOfficialRoleId(contract.id)) {
      return rejected(
        'protected',
        contract.id,
        `"${contract.id}" is one of the ${String(OFFICIAL_ROLE_IDS.length)} official roles: extend it with a role of another name`,
      );
    }
    if (slash !== -1 && contract.id.slice(0, slash) !== source.owner) {
      return rejected(
        'invalid',
        contract.id,
        `the name "${contract.id}" is not under the prefix of its owner "${source.owner}/"`,
      );
    }
    const local = slash === -1 ? contract.id : contract.id.slice(slash + 1);
    const requested = `${source.owner}/${local}`;

    if (contract.extends !== undefined && !isOfficialRoleId(contract.extends)) {
      return rejected(
        'unknown_extends',
        requested,
        `extends "${contract.extends}": only one of the official roles (${OFFICIAL_ROLE_IDS.join(', ')}) can be extended`,
      );
    }

    const taken = (name: string): boolean => {
      const entry = this.#roles.get(name);
      if (entry === undefined) return false;
      return !(
        options.replacing === true &&
        entry.origin === source.origin &&
        entry.owner === source.owner
      );
    };
    let id = requested;
    if (taken(id)) {
      if (this.#collision === 'reject') {
        return rejected('collision', requested, `the role "${requested}" already exists`);
      }
      const free = this.#freeName(source.owner, local, taken);
      if (free === null) {
        return rejected(
          'collision',
          requested,
          `the role "${requested}" already exists and no free name was found`,
        );
      }
      id = free;
    }

    const parent = contract.extends === undefined ? undefined : this.#roles.get(contract.extends);
    const role: RegisteredRole = Object.freeze({
      id,
      name: contract.name,
      summary: contract.summary,
      origin: source.origin,
      owner: source.owner,
      extends: contract.extends ?? null,
      ...(contract.prompt === undefined ? {} : { prompt: contract.prompt }),
      tools: Object.freeze([...contract.tools]),
      plugins: Object.freeze([...contract.plugins]),
      ...(contract.output_schema === undefined ? {} : { output_schema: contract.output_schema }),
      executors: Object.freeze([...contract.executors]),
      // A derived role only restricts: the lower of the parent's ceiling and the declared one. A
      // role with no parent has the declared one, or `roles.bundle.default_max_effect` (D3, P3).
      max_effect:
        parent === undefined
          ? (contract.max_effect ?? this.#defaultMaxEffect)
          : contract.max_effect === undefined
            ? parent.max_effect
            : lowerEffect(parent.max_effect, contract.max_effect),
      ...(contract.escalates_to === undefined ? {} : { escalates_to: contract.escalates_to }),
      specialties: Object.freeze([...contract.specialties]),
    });
    return { ok: true, role, requested };
  }

  /** Takes a role out. The 7 official roles stay: `false` for them and for a name that is absent. */
  unregister(id: string): boolean {
    const role = this.#roles.get(id);
    if (role === undefined || role.origin === 'builtin') return false;
    return this.#roles.delete(id);
  }

  /** Takes out every role of one owner (a bundle that is removed); returns the names. */
  unregisterOwner(origin: ExternalRoleOrigin, owner: string): readonly string[] {
    const removed: string[] = [];
    for (const [id, role] of this.#roles) {
      if (role.origin === origin && role.owner === owner) {
        this.#roles.delete(id);
        removed.push(id);
      }
    }
    return removed;
  }

  #freeName(owner: string, local: string, taken: (name: string) => boolean): string | null {
    for (let n = 2; n <= MAX_COLLISION_SUFFIX; n += 1) {
      const candidate = `${owner}/${local}_${String(n)}`;
      if (!taken(candidate)) return candidate;
    }
    return null;
  }
}

function rejected(
  reason: RoleRejectionReason,
  id: string | null,
  message: string,
): RoleRegistration {
  return { ok: false, reason, id, message };
}

function declaredId(input: unknown): string | null {
  if (typeof input !== 'object' || input === null) return null;
  const id = (input as { readonly id?: unknown }).id;
  return typeof id === 'string' ? id.slice(0, 128) : null;
}

function ownerError(source: RoleSource): string | null {
  if (!ROLE_OWNER_PATTERN.test(source.owner)) {
    return `the owner "${source.owner}" is not lowercase with digits, "_" and "-"`;
  }
  if (source.origin === 'user' && source.owner !== USER_ROLE_OWNER) {
    return `the roles of the user are under "${USER_ROLE_OWNER}/"`;
  }
  if (source.origin !== 'user' && source.owner === USER_ROLE_OWNER) {
    return `"${USER_ROLE_OWNER}" is the prefix of the roles of the user, not of a bundle`;
  }
  return null;
}
