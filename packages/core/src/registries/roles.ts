// SPDX-License-Identifier: MPL-2.0
import { reportDuplicates, type ProblemCollector } from './problems.js';

/**
 * The 7 official roles of version 1 (architecture 5.3, 5.4, 5.20). `director` coordinates and
 * talks to the Producer; `consultant` is the strong Actor of the generic chat; the other five are
 * the roles of the play and of `task.define`. They are the `builtin` entries of the role registry
 * (`core/src/roles/`), protected: a bundle only extends them (Phase 11c, P2).
 */
export const OFFICIAL_ROLE_IDS = [
  'director',
  'consultant',
  'author',
  'reviewer',
  'scriptwriter',
  'actor',
  'critic',
] as const;
export type OfficialRoleId = (typeof OFFICIAL_ROLE_IDS)[number];

/**
 * The same list as {@link OFFICIAL_ROLE_IDS}, under the name the loops of the daemon already use
 * (the Executor lists, the setup plan). It lists ONLY the 7 official roles and no longer validates
 * anything: what a role id may be is decided by the role registry (`RoleRegistry`). The loops that
 * must follow the registry change in P3.
 */
export const ROLE_IDS = OFFICIAL_ROLE_IDS;

/**
 * A role id: the name of an entry of the role registry (Phase 11c, P2, D3). It is plain text that
 * the registry validates (`roleIdSchema()` in `core/src/roles/`): one of the 7 official ids, or
 * `<bundle>/<role>` or `user/<role>` for a role of a bundle or of the user. The tables that have
 * one row per OFFICIAL role (the presets, the minimums) are keyed by {@link OfficialRoleId}.
 */
export type RoleId = string;

/** Roles that run as an Executor (everything but the Director): the ones with the common tools. */
export const EXECUTOR_ROLE_IDS = [
  'consultant',
  'author',
  'reviewer',
  'scriptwriter',
  'actor',
  'critic',
] as const satisfies readonly OfficialRoleId[];

/** Pattern of an OFFICIAL role id: lowercase snake case. */
export const ROLE_ID_PATTERN = /^[a-z][a-z0-9_]*$/;

/**
 * Pattern of the name of any role of the registry [proposta]: an official id, or
 * `<owner>/<role>`, where the owner (a bundle, a package of workflows or `user`) is lowercase with
 * digits, `_` and `-`, and the role is lowercase snake case.
 */
export const ROLE_NAME_PATTERN = /^(?:[a-z0-9][a-z0-9_-]*\/)?[a-z][a-z0-9_]*$/;

/** True for one of the 7 official role ids. */
export function isOfficialRoleId(id: string): id is OfficialRoleId {
  return (OFFICIAL_ROLE_IDS as readonly string[]).includes(id);
}

/**
 * A role of the registry. The delivery schema, the prompt and the judgement points of each role
 * (architecture 5.18, "Registros") join this entry in the steps that build them.
 */
export interface RoleDefinition {
  readonly id: string;
  /** One line in English: what the role does (architecture 5.4, "Fronteira de cada papel"). */
  readonly summary: string;
  /** The official role it extends (Phase 11c, P2); absent for the 7 official ones and for a role with no parent. */
  readonly extends?: string | undefined;
  /** The extra tools its contract asks for (Phase 11c, P2); the prompt validation lets it cite them. */
  readonly tools?: readonly string[] | undefined;
}

export const OFFICIAL_ROLES: readonly RoleDefinition[] = [
  { id: 'director', summary: 'Coordinates, asks the Producer and classifies the critique' },
  { id: 'consultant', summary: 'Strong Actor the chat Director consults for hard questions' },
  { id: 'author', summary: 'Turns the need into a plan and reviews every script' },
  { id: 'reviewer', summary: 'Checks the plan against the need and judges its assumptions' },
  { id: 'scriptwriter', summary: 'Splits the plan into ready demands with contracts' },
  { id: 'actor', summary: 'Writes the code that meets one ready demand' },
  { id: 'critic', summary: 'Evaluates the integrated work against the plan and the script' },
];

export function validateRoles(roles: readonly RoleDefinition[], collector: ProblemCollector): void {
  reportDuplicates(
    collector,
    roles.map((role) => role.id),
    'Role',
  );
  for (const role of roles) {
    if (!ROLE_NAME_PATTERN.test(role.id)) {
      collector.report(
        role.id,
        'invalid_name',
        `Role id "${role.id}" is not lowercase snake case (or <owner>/<role>)`,
      );
    }
  }
}
