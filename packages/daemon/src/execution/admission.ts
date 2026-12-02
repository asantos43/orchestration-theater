// SPDX-License-Identifier: MPL-2.0
import type { Profile } from '@otheater/core';
import type { LocalConfig } from '@otheater/protocol';

/**
 * What decides whether the pool admits a session (architecture 5.9, "Controle de admissão"; Phase 5,
 * P4). [proposta] Every mode and default below is a configuration key (`pool.admission.*`).
 *
 * - `slots`: the vacancies alone (`pool.max_sessions` and the slots of a local instance). This is
 *   the behaviour from before P4. With `pool.max_sessions: unlimited` it would have no limit at all,
 *   so `pool.admission.fallback_max_sessions` stands in (N378).
 * - `ram`: the vacancies, and the free RAM must hold the estimated cost of the session on top of
 *   `pool.admission.min_free_mb`. The default since N378 (owner's decision, 2026-11-30): "o limite
 *   é a memória do computador"; `pool.max_sessions` only limits when the user sets a number.
 * - `ram_and_quota`: `ram`, and the quota hook `canAdmit(profile)` must say yes.
 */
export const ADMISSION_MODES = ['slots', 'ram', 'ram_and_quota'] as const;
export type AdmissionMode = (typeof ADMISSION_MODES)[number];

/** What the pool does when the `MemoryProbe` cannot tell the free RAM: let the session in, or wait. */
export const UNKNOWN_RAM_MODES = ['admit', 'wait'] as const;
export type UnknownRamMode = (typeof UNKNOWN_RAM_MODES)[number];

/**
 * What the RAM rule means for the Director's session (`pool.admission.director`, N417, owner's
 * decision of 2026-12-02, issue #562): `admit` lets it in whatever the free RAM (only the vacancies
 * and the slots of a local instance hold it back), so the chat never stays silent for want of
 * memory; `wait` puts it under the same RAM rule as any Actor.
 */
export const DIRECTOR_ADMISSION_MODES = ['admit', 'wait'] as const;
export type DirectorAdmissionMode = (typeof DIRECTOR_ADMISSION_MODES)[number];

/** The cost of one session of a client in MB, or `auto` (learn it from the process tree). */
export type SessionMb = number | 'auto';

export interface AdmissionSettings {
  readonly mode: AdmissionMode;
  /** The RAM that must stay free after the session is admitted (`pool.admission.min_free_mb`). */
  readonly minFreeMb: number;
  /** While a session waits for RAM or quota, how often the pool looks again (`pool.admission.recheck`). */
  readonly recheckMs: number;
  /** `pool.admission.unknown_ram`. */
  readonly unknownRam: UnknownRamMode;
  /**
   * `pool.admission.fallback_max_sessions` (N378; [proposta]): the ceiling of sessions at once when
   * `pool.max_sessions` is `unlimited` and nothing else limits the pool: mode `slots`, or the free
   * RAM cannot be read and `unknown_ram` is `admit`.
   */
  readonly fallbackMaxSessions: number;
  /** `pool.admission.director` (N417). Absent means `admit`. */
  readonly director?: DirectorAdmissionMode;
}

/**
 * [proposta] The defaults of `pool.admission`. N378 (owner's decision, 2026-11-30): the mode is
 * `ram`, so a session is admitted while the machine has free memory for it; the other keys keep the
 * values of P4, and the safety net is 4 sessions. N417 (owner's decision, 2026-12-02, issue #562):
 * `min_free_mb` falls from 2048 to 1024 MB, and the Director is admitted whatever the RAM.
 */
export const DEFAULT_ADMISSION: AdmissionSettings & { readonly director: DirectorAdmissionMode } = {
  mode: 'ram',
  minFreeMb: 1024,
  recheckMs: 5000,
  unknownRam: 'admit',
  fallbackMaxSessions: 4,
  director: 'admit',
};

/**
 * What a pool built with no `admission` settings does: the behaviour from before P4 (`slots`, which
 * needs no `MemoryProbe`). The daemon always passes the settings of the configuration, so this is
 * for the code that builds a pool by hand.
 */
export const SLOTS_ADMISSION: AdmissionSettings = { ...DEFAULT_ADMISSION, mode: 'slots' };

/** `pool.max_sessions`: a ceiling, or `unlimited` (N378: the memory is the limit). */
export type MaxSessions = number | 'unlimited';

/** Why the ceiling of sessions is what it is (for the notices and the tests). */
export type SessionCapSource = 'configured' | 'ram' | 'fallback_slots' | 'fallback_ram_unknown';

/**
 * The ceiling of sessions at once (N378; [proposta]). A number in `pool.max_sessions` is the
 * ceiling, as always. `unlimited` leaves the limit to the RAM (and to the quota, in `ram_and_quota`),
 * except where there is nothing to limit it: in `slots`, or when the RAM cannot be read and
 * `unknown_ram` is `admit`; there `pool.admission.fallback_max_sessions` is the ceiling. With
 * `unknown_ram: wait` no session is admitted while the RAM is unknown, so no ceiling is needed.
 * `Infinity` means no ceiling.
 */
export function sessionCap(
  maxSessions: MaxSessions,
  admission: AdmissionSettings,
  ramUnknown: boolean,
): { readonly cap: number; readonly source: SessionCapSource } {
  if (maxSessions !== 'unlimited') return { cap: maxSessions, source: 'configured' };
  if (admission.mode === 'slots') {
    return { cap: admission.fallbackMaxSessions, source: 'fallback_slots' };
  }
  if (ramUnknown && admission.unknownRam === 'admit') {
    return { cap: admission.fallbackMaxSessions, source: 'fallback_ram_unknown' };
  }
  return { cap: Number.POSITIVE_INFINITY, source: 'ram' };
}

/**
 * A warning for a configuration that the loading should tell (N378; [proposta]): `mode: slots` with
 * `max_sessions: unlimited` has no limit but the safety net, which is probably not what was meant.
 * `undefined` when the pair is fine.
 */
export function unboundedPoolWarning(
  maxSessions: MaxSessions,
  admission: Pick<AdmissionSettings, 'mode' | 'fallbackMaxSessions'>,
): string | undefined {
  if (maxSessions !== 'unlimited' || admission.mode !== 'slots') return undefined;
  return `pool.admission.mode is slots and pool.max_sessions is unlimited: nothing limits the sessions but pool.admission.fallback_max_sessions (${String(admission.fallbackMaxSessions)}); set a number in pool.max_sessions or use mode ram`;
}

/**
 * [proposta] The cost of one session, by client, in MB. Measured on 2026-11-16 (N74, one round,
 * Linux, `--level k`): the PSS per session after a short prompt, with the process alone, was 313.6
 * MB for Claude Code, 150.1 MB for Codex and 521.9 MB for OpenCode [V]. The values here round them
 * up. Shared processes cost less per session (Codex 60.1 MB at `K` = 6, OpenCode 235.6 MB at
 * `K` = 4), so these are the cautious end.
 */
export const DEFAULT_SESSION_MB = {
  'claude-code': 320,
  codex: 150,
  opencode: 520,
} as const;

/** [proposta] The cost of a client the table above does not know. */
export const FALLBACK_SESSION_MB = 512;

/** The measured default cost of one session of `client`, or {@link FALLBACK_SESSION_MB}. */
export function defaultSessionMb(client: string): number {
  return (DEFAULT_SESSION_MB as Readonly<Record<string, number>>)[client] ?? FALLBACK_SESSION_MB;
}

/**
 * Asks the quota whether a session of this profile may start (the `canAdmit(perfil)` hook of the
 * plan). Phase 5, P15, wires it to the `QuotaService`; until then {@link ALWAYS_ADMIT} says yes. A
 * rejection counts as "no": the session waits and the pool asks again at the next recheck.
 */
export type CanAdmit = (profile: Profile) => boolean | Promise<boolean>;

export const ALWAYS_ADMIT: CanAdmit = () => true;

/**
 * The local model instance behind a profile (architecture 5.9, "Modelo local"): its `slots` are the
 * vacancies of the pool for that profile, and part of them is kept for the Director.
 */
export interface LocalInstance {
  /** Sessions the instance serves at once (`slots`, with `auto` already read from the server). */
  readonly slots: number;
  /** `reserve_for_director`: `0`, a number of slots, or `all`. */
  readonly reserveForDirector: number | 'all';
  /** `reserve_when`: `listed` keeps them only for a profile in the Director's list. */
  readonly reserveWhen: LocalConfig['reserve_when'];
}

/** What the pool asks for the `local` block of a profile; `undefined` for a profile with none. */
export type LocalInstanceResolver = (profile: Profile) => LocalInstance | undefined;

/**
 * The instance of a `local` block, after the number of slots was read: `slots: auto` takes
 * `detectedSlots` (what `LocalModelServer.slots` said), and without a reading it is 1 (5.9).
 */
export function localInstanceOf(
  config: Pick<LocalConfig, 'slots' | 'reserve_for_director' | 'reserve_when'>,
  detectedSlots: number | undefined,
): LocalInstance {
  const slots = config.slots === 'auto' ? Math.max(1, detectedSlots ?? 1) : config.slots;
  return {
    slots,
    reserveForDirector: config.reserve_for_director,
    reserveWhen: config.reserve_when,
  };
}

/**
 * How many slots of the instance only the Director may use. `listed`: only when the profile is in
 * the Director's list; `always`: whatever the list; `never`: none. `all` reserves the instance whole
 * and a number never reserves more than there is.
 */
export function reservedSlots(instance: LocalInstance, listedForDirector: boolean): number {
  const applies =
    instance.reserveWhen === 'always' || (instance.reserveWhen === 'listed' && listedForDirector);
  if (!applies) return 0;
  return instance.reserveForDirector === 'all'
    ? instance.slots
    : Math.min(instance.reserveForDirector, instance.slots);
}

/** The sessions of one profile that hold a slot of its instance. */
export interface ProfileLoad {
  /** Sessions of the Director (or a short judgement of it). */
  directors: number;
  /** Sessions of any other role. */
  actors: number;
}

/**
 * Whether the instance has a slot for one more session. The Director takes any free slot. Another
 * role takes a free slot only if it is not one of those reserved: with `slots: 2` and one reserved,
 * an Actor holds at most one slot even while the other is free.
 */
export function slotFree(
  instance: LocalInstance,
  load: ProfileLoad,
  director: boolean,
  listedForDirector: boolean,
): boolean {
  if (load.directors + load.actors >= instance.slots) return false;
  if (director) return true;
  return load.actors < instance.slots - reservedSlots(instance, listedForDirector);
}
