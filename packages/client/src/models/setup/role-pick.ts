// SPDX-License-Identifier: MPL-2.0
import { SETUP_OFFICIAL_ROLE_IDS, type SetupRolePlacement } from '@otheater/protocol';
import type { UiTranslate } from '../../ui/text.js';

/**
 * The roles of an Executor, as a multi-select of the seven roles (N333, item 4; N335, the owner on
 * 2026-11-27). It opens in two places: in the table of the step Executors, on the cell Papéis of a
 * row, and in the review with P, for any Executor of the plan. The roles it opens with are the
 * Executor's own (checked); what is left checked is what the Executor serves (`exact`): one taken
 * out leaves that list, one added enters at the end of it. This module is pure: what each key does
 * and what it draws.
 */

export type PickRole = SetupRolePlacement['roles'][number];

/** The seven roles, in the order of the registry. */
export const ROLE_IDS: readonly PickRole[] = SETUP_OFFICIAL_ROLE_IDS;

/**
 * A role of the list (Phase 11c, P3): the seven official ones, then the roles of the registry that
 * a bundle, the user or a package of workflows brought, each with its origin.
 */
export interface RoleOption {
  readonly id: PickRole;
  readonly origin: string;
}

/** The seven official roles as options of the list. */
export const OFFICIAL_ROLE_OPTIONS: readonly RoleOption[] = ROLE_IDS.map((id) => ({
  id,
  origin: 'builtin',
}));

/** The options of the list: the official ones, then the others (none twice), in the order given. */
export function roleOptionsOf(
  roles: readonly { readonly role: string; readonly origin: string }[],
): readonly RoleOption[] {
  const extra: RoleOption[] = [];
  for (const entry of roles) {
    if (ROLE_IDS.includes(entry.role) || extra.some((option) => option.id === entry.role)) continue;
    extra.push({ id: entry.role, origin: entry.origin });
  }
  return [...OFFICIAL_ROLE_OPTIONS, ...extra];
}

/** The roles in the order of the list: the official ones first, then the others as they came. */
export function roleOrder(roles: readonly PickRole[]): PickRole[] {
  return [
    ...ROLE_IDS.filter((role) => roles.includes(role)),
    ...roles.filter((role, index) => !ROLE_IDS.includes(role) && roles.indexOf(role) === index),
  ];
}

/** What the roles are for: an Executor of the plan at the review, or a row of the table. */
export type RolePickTarget =
  | { readonly kind: 'review'; readonly executorId: string }
  | { readonly kind: 'row'; readonly index: number };

export interface RolePick {
  readonly target: RolePickTarget;
  /** How the title calls the Executor. */
  readonly name: string;
  /** The roles the Executor had when the list opened: Enter with the same set leaves it as it was. */
  readonly initial: readonly PickRole[];
  readonly checked: readonly PickRole[];
  readonly cursor: number;
  /** The roles the list shows, in order (the official ones, then the registry's others). */
  readonly options: readonly RoleOption[];
}

/**
 * The list opens with `initial` checked, in the order of the list. A role of `initial` that the
 * options do not have (a role of a bundle that is gone) is added at the end, so it can be unchecked.
 */
export function rolePickStart(
  target: RolePickTarget,
  name: string,
  initial: readonly PickRole[] = [],
  options: readonly RoleOption[] = OFFICIAL_ROLE_OPTIONS,
): RolePick {
  const known = new Set(options.map((option) => option.id));
  const all = [
    ...options,
    ...initial
      .filter((role, index) => !known.has(role) && initial.indexOf(role) === index)
      .map((id) => ({ id, origin: 'unknown' })),
  ];
  const checked = all.map((option) => option.id).filter((role) => initial.includes(role));
  return { target, name, initial: checked, checked, cursor: 0, options: all };
}

/** The checked roles are not the ones the list opened with. */
export function rolePickChanged(pick: RolePick): boolean {
  return (
    pick.checked.length !== pick.initial.length ||
    pick.checked.some((role) => !pick.initial.includes(role))
  );
}

export interface RolePickStep {
  readonly pick: RolePick;
  /** `confirm`: Enter with the roles changed (even with none left); `cancel`: Esc, or Enter with no change. */
  readonly done?: 'confirm' | 'cancel';
}

/** One key: ↑/↓ walk the roles, Space checks or unchecks, Enter takes the choice, Esc leaves it. */
export function rolePickKey(pick: RolePick, combo: string | undefined): RolePickStep {
  const last = pick.options.length - 1;
  switch (combo) {
    case 'Esc':
      return { pick, done: 'cancel' };
    case 'Enter':
      return { pick, done: rolePickChanged(pick) ? 'confirm' : 'cancel' };
    case 'Up':
      return { pick: { ...pick, cursor: Math.max(0, pick.cursor - 1) } };
    case 'Down':
      return { pick: { ...pick, cursor: Math.min(last, pick.cursor + 1) } };
    case 'Space': {
      const role = pick.options[pick.cursor]?.id;
      if (role === undefined) return { pick };
      const checked = pick.checked.includes(role)
        ? pick.checked.filter((id) => id !== role)
        : pick.options
            .map((option) => option.id)
            .filter((id) => id === role || pick.checked.includes(id));
      return { pick: { ...pick, checked } };
    }
    default:
      return { pick };
  }
}

export interface RolePickLine {
  readonly key: string;
  readonly text: string;
  readonly selected?: boolean;
  readonly dim?: boolean;
  readonly tone?: 'accent';
}

/** The lines of the list. */
export function rolePickLines(pick: RolePick, t: UiTranslate): readonly RolePickLine[] {
  const lines: RolePickLine[] = [
    { key: 'rp.title', text: t('setup.roles.title', { executor: pick.name }), tone: 'accent' },
  ];
  pick.options.forEach((option, index) => {
    // A role of the registry that is not official shows where it comes from.
    const origin =
      option.origin === 'builtin' ? '' : `  (${t(`setup.roles.origin.${option.origin}`)})`;
    lines.push({
      key: `rp.${option.id}`,
      text: `${pick.checked.includes(option.id) ? '[x]' : '[ ]'} ${option.id}${origin}`,
      selected: index === pick.cursor,
    });
  });
  lines.push({ key: 'rp.keys', text: t('setup.roles.keys'), dim: true });
  return lines;
}
