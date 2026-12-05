// SPDX-License-Identifier: MPL-2.0
import type { Adapter } from './adapter.js';
import type { Profile } from './executor.js';
import type { RolePolicy, SandboxCapabilities } from './client-adapter.js';
import type { LaunchOptions } from './process-launcher.js';

/** Semver of the `Sandbox` port contract (architecture 5.18, "Versão dos contratos"). */
export const SANDBOX_PORT_VERSION = '0.1.0';

/**
 * What to confine (architecture 5.8, layer 3). [proposta] The daemon decides WHAT is allowed (the
 * worktree, the profile of the client, the secret paths, the domains) and the adapter only turns
 * it into the mechanism of the operating system, so the policy is testable without one.
 */
export interface SandboxRequest {
  /** The command to run. `cmd`, `args` and `env` go through as they are; `cwd` is where it runs. */
  readonly launch: LaunchOptions;
  /** The part of the role policy that layer 3 guarantees: `writeScope` and `network`. */
  readonly policy: Pick<RolePolicy, 'writeScope' | 'network'>;
  /** The worktree: the only place of the project the command may write. */
  readonly worktree: string;
  /**
   * The profile folder(s) of the client that runs: readable and writable even when they lie
   * inside a secret path (the data directory holds every profile; only this one is re-opened).
   */
  readonly profileDirs: readonly string[];
  /**
   * [proposta, P13] Folders the command may READ (never write) even when they lie inside a secret
   * path: the ACP adapters OTheater installs live in `<data>/adapters`, and the data directory is
   * secret. Optional, so the port version does not change: an adapter that ignores it leaves the
   * managed adapter unable to read its own code, never the command more exposed. Absent: none.
   */
  readonly readPaths?: readonly string[];
  /** More folders the command may write (`sandbox.extra_write_paths`). */
  readonly extraWritePaths: readonly string[];
  /** Paths the command may not READ, already resolved (`resolveSecretPaths`). */
  readonly secretPaths: readonly string[];
  /**
   * Domains allowed besides `policy.network.allow`: the provider of the client and
   * `sandbox.extra_domains`. Everything else is denied.
   */
  readonly domains: readonly string[];
  /**
   * [proposta, N115] Ports of servers the daemon runs on the loopback of the HOST (its MCP server)
   * that the command must reach at `127.0.0.1:<port>` and with the same URL. Where the mechanism
   * gives the command a network of its own (bubblewrap's `--unshare-net`), its `127.0.0.1` is not
   * the host's, so the adapter starts, before the command, a listener on that port inside that
   * network and forwards it to the host through the channel it already has for its network list.
   * The adapter allows `localhost:<port>` by itself. Optional, so the port version does not change:
   * an adapter that ignores it leaves the command unable to reach the server, never more exposed.
   * Absent or empty: no bridge.
   */
  readonly loopbackPorts?: readonly number[];
  /**
   * [proposta, N129] Lets the command create user namespaces of its own inside the confinement,
   * which a client with a sandbox of its own (Codex's `codex sandbox`, bubblewrap) needs to start.
   * Per request, never global, and off when absent. It is NOT free: on Linux the library says the
   * option gives up the write denies (`denyWrite` and the mandatory denies) against a hostile
   * command, because a command that can make a namespace can undo them. The daemon sets it only
   * for the client the owner chose (`clients.codex.inner_sandbox: nested`) and warns when it does.
   * Optional, so the port version does not change: an adapter that ignores it leaves the nested
   * sandbox unable to start, never the command more exposed.
   */
  readonly allowNestedUserNamespaces?: boolean;
  /**
   * [proposta, Phase 12, P15, `direct_session.readonly_sandbox: sandbox`] The command may READ the
   * worktree but not write it: the adapter leaves the worktree out of the folders it may write and
   * denies writes there. The profile folders, `extraWritePaths` and the temporary folder stay
   * writable, because the client needs them to run. Optional, so the port version does not change: an
   * adapter that ignores it leaves the worktree writable as before, never the command more exposed.
   * Absent: the worktree is writable (the common case).
   */
  readonly readOnlyWorktree?: boolean;
}

/** Whether the mechanism of this machine works, found by trying it once (never by looking at the platform). */
export type SandboxAvailability =
  { readonly ok: true } | { readonly ok: false; readonly reason: string };

/**
 * Layer 3 of the permissions (architecture 5.8): confinement by the operating system, for the
 * Executor and for the shells of the daemon (5.2, "Casca de agente"). Linux and macOS have an
 * adapter (`sandbox-runtime`); Windows has none yet (N94), and the daemon then says layer 3 is
 * missing and follows `security.unenforced`.
 *
 * Contract:
 * - `capabilities()` lists the fields of the `RolePolicy` the adapter guarantees. It is the answer
 *   of `guarantee(policy, os)`; an adapter that cannot work here returns `{ fields: [] }`.
 * - `wrap` returns the command to run INSTEAD of `request.launch`: same working directory, the
 *   same environment (complete, nothing added from the daemon), no shell involved at the launcher.
 *   The same request gives the same result while the sandbox is open, so the key of a shared
 *   process (`sharedProcessKey`) stays stable per worktree.
 * - Writes outside `worktree`, `profileDirs`, `extraWritePaths` and the temporary folder of the
 *   adapter fail in the operating system. A connection to a domain outside the allowed ones fails
 *   there too. A read of a `secretPaths` entry fails, except inside `profileDirs` and `worktree`.
 * - `wrap` rejects with `AdapterUnavailable` when the mechanism does not work.
 * - `close` ends what the adapter keeps open (proxies, sockets). Idempotent.
 */
export interface Sandbox extends Adapter {
  capabilities(): SandboxCapabilities;
  /** Tries the mechanism once. The daemon asks at start-up and refuses to claim layer 3 if it fails. */
  available(): Promise<SandboxAvailability>;
  wrap(request: SandboxRequest): Promise<LaunchOptions>;
  close(): Promise<void>;
}

/** What the `ClientAdapter` hands to {@link LaunchWrapper} when it builds the launch of a client. */
export interface LaunchWrapInput {
  readonly profile: Profile;
  readonly policy: RolePolicy;
  /** The working directory of the session: the worktree. */
  readonly cwd: string;
  /** The transport of the session (`acp`...). */
  readonly via: string;
  /** The launch the adapter built, before confinement. */
  readonly spec: LaunchOptions;
  /** The session may read the worktree but not write it (see {@link SandboxRequest.readOnlyWorktree}). */
  readonly readOnlyWorktree?: boolean;
}

/**
 * Turns the launch of a client into the confined launch (layer 3). The daemon builds it from the
 * `Sandbox` and its configuration and gives it to the adapters; without one the client starts as
 * built. [proposta] A function and not the `Sandbox` itself, so the core does not decide which
 * folders and domains a client needs.
 */
export type LaunchWrapper = (input: LaunchWrapInput) => Promise<LaunchOptions>;
