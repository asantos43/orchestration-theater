// SPDX-License-Identifier: MPL-2.0
import { z } from 'zod';
import { ROLE_NAME_PATTERN, type RoleDefinition } from '../registries/roles.js';
import { TOOL_EFFECT_CLASSES, TOOL_NAME_PATTERN } from '../registries/tools.js';

/**
 * The contract of a role, as data (Phase 11c, P2, D3; N337 and N341). A bundle, the user and the
 * official list all describe a role with it; the role registry (`RoleRegistry`) validates and
 * keeps it. The contract only DESCRIBES: the inheritance from `extends`, the policy by
 * `max_effect` and the tools of the role are the behavior of P3.
 *
 * The field names are the ones of the YAML a bundle writes (snake case).
 */

/** Where a role entered the registry. `workflow_package` is a package of workflows of Phase 11b. */
export const ROLE_ORIGINS = ['builtin', 'bundle', 'user', 'workflow_package'] as const;
export type RoleOrigin = (typeof ROLE_ORIGINS)[number];

/** The origins that bring a role from outside, each with an `owner` (the prefix of its name). */
export type ExternalRoleOrigin = Exclude<RoleOrigin, 'builtin'>;

/** The highest effect the tools of a role may have: the classes of the tool registry. */
export const ROLE_MAX_EFFECTS = TOOL_EFFECT_CLASSES;
export type RoleMaxEffect = (typeof ROLE_MAX_EFFECTS)[number];

/** The `owner` of the roles written by the user: the prefix `user/`. */
export const USER_ROLE_OWNER = 'user';

/**
 * Pattern of the owner of a role (a bundle id, a package id or `user`) [proposta]: the same
 * alphabet as a plugin or workflow id, lowercase with digits, `_` and `-`.
 */
export const ROLE_OWNER_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;

/** Why a role was not registered. Stable: the event `role.rejected` carries it. */
export const ROLE_REJECTION_REASONS = [
  /** The name is one of the 7 official roles (or the entry would replace a builtin one). */
  'protected',
  /** The name is already taken and `roles.bundle.on_collision` is `reject` (or no free name). */
  'collision',
  /** `extends` does not name one of the 7 official roles. */
  'unknown_extends',
  /** The contract does not pass the schema, or its name does not fit the owner. */
  'invalid',
] as const;
export type RoleRejectionReason = (typeof ROLE_REJECTION_REASONS)[number];

/** What `roles.bundle.on_collision` does with a name that is already taken [proposta, modes]. */
export const ROLE_COLLISION_MODES = ['reject', 'prefix'] as const;
export type RoleCollisionMode = (typeof ROLE_COLLISION_MODES)[number];
export const DEFAULT_ROLE_COLLISION_MODE: RoleCollisionMode = 'reject';

const token = z
  .string()
  .max(64)
  .regex(/^[a-z][a-z0-9_-]*$/, 'lowercase, with digits, "_" and "-"');

/**
 * The contract as a bundle or the user writes it. `id` is the role name: `<owner>/<role>`, or the
 * bare `<role>`, which the registry puts under the owner's prefix. `extends` is text here so that
 * the registry can tell `unknown_extends` from the other mistakes; the registry checks it against
 * the 7 official roles.
 */
export const RoleContractSchema = z.strictObject({
  id: z
    .string()
    .min(1)
    .max(128)
    .regex(ROLE_NAME_PATTERN, 'lowercase snake case, or <owner>/<role>'),
  name: z.string().min(1).max(80),
  summary: z.string().min(1).max(300),
  extends: z.string().min(1).max(64).optional(),
  /** The path of the prompt, inside the bundle (the layers of the prompts are P4). */
  prompt: z.string().min(1).max(256).optional(),
  /** Tools of the framework server the role asks for, besides the common ones (used by P3). */
  tools: z.array(z.string().max(64).regex(TOOL_NAME_PATTERN)).max(64).default([]),
  /** Plugins whose tools the role may call (used by P3 and P6). */
  plugins: z.array(token).max(32).default([]),
  /** A JSON Schema of the delivery of the role; absent: the delivery is free text. */
  output_schema: z.record(z.string(), z.unknown()).optional(),
  /** The Executors the role prefers, in order (ids of `executors.<id>`). */
  executors: z.array(z.string().min(1).max(512)).max(32).default([]),
  /** The ceiling of the effect of the tools of the role; absent: the parent's, or `read`. */
  max_effect: z.enum(ROLE_MAX_EFFECTS).optional(),
  /** The role (name) a request above the ceiling goes to; absent: the Producer. */
  escalates_to: z.string().regex(ROLE_NAME_PATTERN).optional(),
  specialties: z.array(token).max(32).default([]),
});
export type RoleContractInput = z.input<typeof RoleContractSchema>;
export type RoleContract = z.output<typeof RoleContractSchema>;

/** An entry of the role registry: the contract with the final name, the origin and the owner. */
export interface RegisteredRole {
  /** The name in the registry (`author`, `acme/legal`, `user/notes`). */
  readonly id: string;
  readonly name: string;
  readonly summary: string;
  readonly origin: RoleOrigin;
  /** The bundle, the package or `user`; `null` for a builtin role. */
  readonly owner: string | null;
  /** One of the 7 official roles; `null` when the role has no parent. */
  readonly extends: string | null;
  readonly prompt?: string;
  readonly tools: readonly string[];
  readonly plugins: readonly string[];
  readonly output_schema?: Readonly<Record<string, unknown>>;
  readonly executors: readonly string[];
  readonly max_effect: RoleMaxEffect;
  readonly escalates_to?: string;
  readonly specialties: readonly string[];
}

/**
 * What the code that only reads the registry needs of it (`RoleRegistry` has all of it). Kept here
 * so `active.ts` and `behavior.ts` do not import the registry, which imports them.
 */
export interface RoleLookup {
  has(id: string): boolean;
  get(id: string): RegisteredRole | undefined;
  list(): readonly RegisteredRole[];
  ids(): readonly string[];
  definitions(): readonly RoleDefinition[];
}
