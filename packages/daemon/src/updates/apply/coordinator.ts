// SPDX-License-Identifier: MPL-2.0
import { chmod, copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Cancelled, type Clock } from '@otheater/core';
import type {
  ApiUpdateApply,
  DaemonUpdatePayload,
  DesktopUpdateRestartMode,
  UpdateComponent,
  UpdatePhase,
  UpdateReason,
} from '@otheater/protocol';
import type { UpdatesConfig } from '../../config.js';
import type { Logger } from '../../logger.js';
import { situationSubject, situationText, type SituationSink } from '../../situations.js';
import {
  launchDesktopApp,
  readLiveDesktop,
  type DesktopLaunchResult,
  type LiveDesktop,
} from '../desktop.js';
import { phaseOf, UpdateStop } from '../errors.js';
import { assetFor, parseManifest, type UpdateAssetKind, type UpdateManifest } from '../manifest.js';
import { classifySetupExit, setupArguments, type SetupAutostart } from '../setup/args.js';
import type { SetupLaunch, SetupLauncher, SetupLaunchHandle } from '../setup/launcher.js';
import {
  clearSetupFiles,
  markAbandoned,
  readSetupResult,
  setupFilesOf,
  writeSetupResult,
  type SetupFiles,
  type SetupResult,
} from '../setup/result.js';
import type { InstallInfo } from '../setup/scope.js';
import type { StagedUpdate, UpdateStaging } from '../staging.js';
import { sha256Hex, sha256OfFile, verifySignature, type PublicKeyResult } from '../verify.js';
import { checkManifestPolicy } from '../policy.js';
import { FINAL_STEPS, readJournal, writeJournal, type UpdateJournal } from './journal.js';
import { exists } from './swap.js';
import type { InstallLayout } from './layout.js';
import { migrationTestHook } from './test-migration.js';
import { checkJournalTrust, PROOF_MANIFEST, PROOF_SIGNATURE, type JournalTrust } from './trust.js';

/**
 * Applying the version that is ready (Phase 10, P8; architecture 5.21, N73). The checker (P7) says
 * a version is ready; this decides when to apply it (`updates.apply_when`), prepares the swap and
 * starts the applier (`applier.ts`), then shuts the daemon down the clean way. The swap itself
 * is the applier's; here it is only started, and the daemon that comes back reads the journal to
 * say how it ended (`daemon.update`: `applied`, `rolled_back`, `failed`).
 *
 * The moments ([proposta]):
 * - `idle`: new work is held back (`work.hold()`); when no attempt is running the version is
 *   applied. If `max_wait` goes by first, the hold is released and the Producer is asked, in the
 *   global chat, between `park` and `wait` (`POST /v1/updates/apply`);
 * - `park`: applied at once; the clean stop leaves the sessions `awaiting_resume`, which is the
 *   "restart of the daemon" of 5.16 (no attempt is spent) and they come back by `session/load`;
 * - `next_start`: left ready; applied the next time the daemon starts.
 * Only the mode `auto` applies by itself; in `notify` the Producer applies with `POST` (and
 * `how: park`, or `default` for an `idle` or `park` `apply_when`).
 */

export type ApplyHow = 'default' | 'park' | 'wait';

/** A request the daemon refuses; the route turns it into 409 `conflict` or 503 `unavailable`. */
export class ApplyRefusal extends Error {
  readonly code: 'conflict' | 'unavailable';

  constructor(code: 'conflict' | 'unavailable', message: string) {
    super(message);
    this.name = 'ApplyRefusal';
    this.code = code;
  }
}

/** What the coordinator needs of the attempt runner. */
export interface ApplyWork {
  /** How many attempts are running. */
  readonly active: () => number;
  readonly hold: () => void;
  readonly release: () => void;
}

/** The newest migration of each base this daemon has (the manifest says what the new one needs). */
export interface OwnSchemas {
  readonly store: number;
  readonly telemetry: number;
}

export type BackupResult =
  { readonly ok: true; readonly dir: string } | { readonly ok: false; readonly detail: string };

type EffectiveMode = 'auto' | 'notify' | 'check' | 'off';

/**
 * The update of an install for all users on Windows (Phase 12, P23b; N413): the new `setup.exe` runs
 * with the administrator instead of the applier swapping `ot.exe` (which would need no UAC but cannot
 * write to `Program Files`). Present only when the registry says the running executable is the
 * install for all users; `undefined` keeps the swap of the executable.
 */
export interface SetupRoute {
  readonly info: InstallInfo;
  /** The elevated launch; the tests give a fake that writes the result file as the script would. */
  readonly launcher: SetupLauncher;
  /** `service.autostart`: the setup keeps the service the person chose. */
  readonly autostart: SetupAutostart;
}

/**
 * What an update does with the desktop app when it is open (Phase 13, P8; [proposta]). The daemon
 * builds it from the configuration in force (`desktopRouteFromConfig`, P8b): the mode is
 * `app.desktop.update_restart` and the waits are `update_quit_timeout`, `update_ask_timeout` and
 * `update_poll`. The fields are read at the moment of use, so a reload of the configuration reaches
 * the next update; the tests give a plain object.
 * - `idle` (default): the daemon asks the app to quit (`desktop.update.quit_requested`, mode `idle`:
 *   it quits by itself, when it can), waits `quitTimeoutMs` for it to be gone, swaps the daemon and the
 *   app together and opens the app again;
 * - `ask`: the same, with the app asking the person, so the wait is `askTimeoutMs`;
 * - `next_start`: the daemon never asks; with the app open nothing is applied (told once, as a notice
 *   with detail `next_start`), and the version is tried again at the next search or start of the daemon.
 * An app that does not quit in time stops the update before anything moves (`desktop_busy`). An
 * installation without `desktop/`, or a release without the app, never reaches any of this.
 */
export interface DesktopRoute {
  readonly mode?: DesktopUpdateRestartMode | undefined;
  /** How long `idle` waits for the app to be gone (`app.desktop.update_quit_timeout`). [proposta] default 60 s. */
  readonly quitTimeoutMs?: number | undefined;
  /** How long `ask` waits for the person to answer and the app to be gone (`app.desktop.update_ask_timeout`). [proposta] default 5 min. */
  readonly askTimeoutMs?: number | undefined;
  /** The time between two looks at whether the app is gone (`app.desktop.update_poll`). Default 500 ms. */
  readonly pollMs?: number | undefined;
  /** Whether the app is open; the default reads the presence file (the tests give a fake). */
  readonly live?: (() => Promise<LiveDesktop | undefined>) | undefined;
  /** Opens the app again; the default is a detached process (the tests give a fake). */
  readonly reopen?: ((file: string) => Promise<DesktopLaunchResult>) | undefined;
}

/** What the journal says about the app of a swap (see `JournalSchema.desktop`). */
interface DesktopPlan {
  readonly archive: string;
  readonly sha256: string;
  readonly reopen: string | null;
}

const DESKTOP_QUIT_TIMEOUT_MS = 60_000;
const DESKTOP_ASK_TIMEOUT_MS = 5 * 60_000;
const DESKTOP_POLL_MS = 500;

export interface ApplyCoordinatorOptions {
  readonly settings: UpdatesConfig;
  /** The installed version. */
  readonly version: string;
  readonly dataDir: string;
  /** Where the installation is; `undefined` for a checkout (nothing is applied). */
  readonly layout: InstallLayout | undefined;
  readonly key: PublicKeyResult;
  readonly platform: string;
  readonly staging: UpdateStaging;
  readonly clock: Clock;
  readonly situations: SituationSink;
  readonly logger: Pick<Logger, 'warn' | 'error' | 'info' | 'debug'>;
  readonly work: ApplyWork | undefined;
  /** Makes the backup of the instance (`trigger: update`); `undefined`: this store cannot. */
  readonly backup: (() => Promise<BackupResult>) | undefined;
  readonly ownSchemas: OwnSchemas;
  /** Starts the applier (detached) from `applierExe`: the stored copy of the new version. */
  readonly launch: (layout: InstallLayout, applierExe: string) => Promise<void>;
  /** The clean shutdown of the daemon (`stop('shutdown')`). */
  readonly shutdown: () => Promise<void>;
  /** The mode the checker acts in (it depends on the install and the key, not only on the file). */
  readonly effectiveMode: () => EffectiveMode;
  /** Tells the checker a version it offered is no longer to be offered. */
  readonly forget: (version: string) => void;
  /** `true` in the release build: the `OT_TEST_MIGRATION` hook does nothing there. */
  readonly releaseBuild?: boolean | undefined;
  readonly env?: Readonly<Record<string, string | undefined>> | undefined;
  /** The time between two looks at the running attempts. Default 5 s. */
  readonly idlePollMs?: number | undefined;
  /** The time between two looks at the journal while a swap is under way. Default 2 s. */
  readonly reportPollMs?: number | undefined;
  /** How long the new daemon must hold after its first good answer. Default 30 s. */
  readonly stableMs?: number | undefined;
  /** The pid the journal calls the old daemon. Default: this process. */
  readonly pid?: number | undefined;
  /** The route of an install for all users (see {@link SetupRoute}); `undefined`: the applier swap. */
  readonly setup?: SetupRoute | undefined;
  /** What to do with the desktop app when it is open (see {@link DesktopRoute}); the defaults when absent. */
  readonly desktop?: DesktopRoute | undefined;
}

const IDLE_POLL_MS = 5000;
const REPORT_POLL_MS = 2000;
const STABLE_MS = 30_000;

type ApplyState = ApiUpdateApply['state'];

function iso(ms: number | null): string | null {
  return ms === null ? null : new Date(ms).toISOString();
}

export class ApplyCoordinator {
  readonly #o: ApplyCoordinatorOptions;
  readonly #abort = new AbortController();
  /** Ends the wait of `idle`; one per wait. */
  #idle: AbortController | undefined;
  #loops = new Set<Promise<void>>();
  #state: ApplyState = 'none';
  #since: number | null = null;
  #askAt: number | null = null;
  #version: string | null = null;
  #last: ApiUpdateApply['last'] = null;
  /** Versions the Producer asked for by hand, which the journal of an earlier failure does not stop. */
  readonly #allowed = new Set<string>();
  #reporter: Promise<void> | undefined;
  /** The version the notice "this update needs the administrator" was told for. */
  #elevationNoticed: string | null = null;
  /** The version the notice "the app is open and the swap waits" was told for. */
  #desktopHoldNoticed: string | null = null;
  /** The components of the swap now under way (`daemon`, and `desktop` when the app goes too). */
  #applyComponents: readonly UpdateComponent[] = ['daemon'];

  constructor(options: ApplyCoordinatorOptions) {
    this.#o = options;
  }

  // ---- what the checker and the routes see -------------------------------------------------

  status(): ApiUpdateApply {
    return {
      when: this.#o.settings.apply_when,
      rollback: this.#o.settings.rollback,
      state: this.#state,
      version: this.#state === 'none' ? null : this.#version,
      since: iso(this.#since),
      askAt: iso(this.#askAt),
      last: this.#last,
    };
  }

  /**
   * The checker says which version is ready now (`null`: none, or it is no longer offered).
   * `restored` is a version found on disk at the start of the daemon (what `next_start` applies).
   */
  ready(version: string | null, restored: boolean): void {
    this.#onReady(version, restored).catch((error: unknown) => {
      this.#o.logger.error(
        { err: error },
        'update: the apply step failed in a way it did not expect',
      );
    });
  }

  async #onReady(version: string | null, restored: boolean): Promise<void> {
    if (this.#o.layout === undefined || this.#state === 'applying') return;
    if (version === null) {
      this.#version = null;
      this.#cancelWait();
      this.#set('none');
      return;
    }
    if (this.#version === version && this.#state !== 'none') return;
    this.#cancelWait();
    this.#version = version;
    this.#set('none');
    if (this.#o.effectiveMode() !== 'auto') return;
    if (this.#o.setup !== undefined && this.#o.settings.elevation !== 'auto') {
      // The update needs the UAC and the person did not ask for it to come up by itself: told, not applied.
      this.#needElevation(version);
      return;
    }
    if (await this.#blocked(version)) {
      this.#o.logger.warn(
        { version },
        'update: this version was applied before and rolled back; it is not applied again by itself',
      );
      return;
    }
    switch (this.#o.settings.apply_when) {
      case 'idle':
        this.#startIdle();
        return;
      case 'park':
        this.#startApply();
        return;
      case 'next_start':
        if (restored) this.#startApply();
        else this.#set('scheduled');
        return;
    }
  }

  /**
   * The Producer asks to apply the ready version (`POST /v1/updates/apply`). Answers the status; an
   * apply that starts goes on in the background (the answer cannot wait for the daemon to stop).
   */
  request(how: ApplyHow): ApiUpdateApply {
    const layout = this.#o.layout;
    const mode = this.#o.effectiveMode();
    if (layout === undefined) {
      throw new ApplyRefusal(
        'conflict',
        'This daemon runs from a checkout: it cannot replace itself',
      );
    }
    if (mode === 'off' || mode === 'check') {
      throw new ApplyRefusal(
        'conflict',
        `updates.mode acts as ${mode}: no version is downloaded to apply`,
      );
    }
    if (this.#o.setup !== undefined && this.#o.settings.elevation === 'never') {
      throw new ApplyRefusal(
        'conflict',
        'This install is for all users and updates.elevation is never: the update needs the administrator, which it does not ask for. Run the new setup by hand',
      );
    }
    if (this.#state === 'applying') {
      throw new ApplyRefusal('conflict', 'A version is already being applied');
    }
    const version = this.#version;
    if (version === null) throw new ApplyRefusal('conflict', 'No version is ready to apply');

    if (how === 'wait') {
      if (this.#state !== 'asked' && this.#state !== 'waiting') {
        throw new ApplyRefusal('conflict', 'The daemon is not waiting to apply a version');
      }
      this.#cancelWait();
      this.#startIdle();
      return this.status();
    }
    this.#allowed.add(version);
    if (how === 'park') {
      this.#cancelWait();
      this.#startApply();
      return this.status();
    }
    // `default`: what `apply_when` says. Already waiting or scheduled: that is the answer.
    if (this.#state !== 'none') return this.status();
    switch (this.#o.settings.apply_when) {
      case 'idle':
        this.#startIdle();
        return this.status();
      case 'park':
        this.#startApply();
        return this.status();
      case 'next_start':
        if (mode !== 'auto') {
          throw new ApplyRefusal(
            'conflict',
            'updates.apply_when is next_start and updates.mode is notify, which never applies at the start: ask with how "park"',
          );
        }
        this.#set('scheduled');
        return this.status();
    }
  }

  // ---- the wait of `idle` -----------------------------------------------------------------

  #set(state: ApplyState): void {
    this.#state = state;
    this.#since = state === 'none' ? null : this.#o.clock.now();
    if (state !== 'waiting' && state !== 'asked') this.#askAt = null;
  }

  #cancelWait(): void {
    this.#idle?.abort();
    this.#idle = undefined;
    this.#o.work?.release();
  }

  #track(task: Promise<void>): void {
    this.#loops.add(task);
    void task.finally(() => this.#loops.delete(task));
  }

  #startIdle(): void {
    const control = new AbortController();
    this.#idle = control;
    this.#set('waiting');
    this.#askAt = this.#o.clock.now() + this.#o.settings.max_wait;
    this.#o.work?.hold();
    this.#track(
      this.#idleLoop(control.signal).catch((error: unknown) => {
        if (!control.signal.aborted && !(error instanceof Cancelled)) {
          this.#o.logger.error({ err: error }, 'update: the wait for an idle daemon failed');
        }
      }),
    );
  }

  async #idleLoop(signal: AbortSignal): Promise<void> {
    const { work, clock } = this.#o;
    for (;;) {
      if (signal.aborted) return;
      if (work === undefined || work.active() === 0) {
        this.#startApply();
        return;
      }
      if (this.#askAt !== null && clock.now() >= this.#askAt) {
        this.#ask();
        return;
      }
      await clock.sleep(this.#o.idlePollMs ?? IDLE_POLL_MS, signal);
    }
  }

  /** The `max_wait` ended with work still going on: the new work goes on, and the Producer chooses. */
  #ask(): void {
    this.#o.work?.release();
    this.#set('asked');
    this.#askAt = null;
    const version = this.#version;
    this.#o.logger.warn(
      { version },
      'update: max_wait ended with work running; asking the Producer',
    );
    this.#o.situations.record('daemon.notice', {
      kind: 'update_ask',
      subject: version === null ? null : situationSubject(version),
      detail: 'park|wait',
    });
  }

  // ---- the apply -----------------------------------------------------------------------------

  #startApply(): void {
    if (this.#state === 'applying') return;
    this.#idle?.abort();
    this.#idle = undefined;
    this.#set('applying');
    // Not tracked in `#loops`: it ends in the shutdown of the daemon, and `stop()` waits for the loops.
    void this.#applyNow().catch((error: unknown) => {
      if (!(error instanceof Cancelled)) {
        this.#o.logger.error({ err: error }, 'update: the apply failed in a way it did not expect');
      }
      this.#giveUp();
    });
  }

  /** The apply ended before the daemon stopped: back to waiting for the next try. */
  #giveUp(): void {
    this.#o.work?.release();
    this.#set('none');
  }

  #tell(
    phase: UpdatePhase,
    version: string | null,
    reason: UpdateReason | null,
    components: readonly UpdateComponent[] = this.#applyComponents,
  ): void {
    const asked = this.#o.settings.mode;
    const effective = this.#o.effectiveMode();
    const effectiveMode = effective === 'off' ? 'check' : effective;
    const payload: DaemonUpdatePayload = {
      phase,
      version,
      current: this.#o.version,
      channel: this.#o.settings.channel,
      mode: asked === 'off' ? effectiveMode : asked,
      effectiveMode,
      reason,
      components: [...components],
    };
    this.#o.situations.record('daemon.update', payload);
  }

  /** The staged version, checked again: it sat on disk since the search, and the apply trusts nothing. */
  async #verifyStaged(
    version: string,
    kind: UpdateAssetKind = 'exe',
  ): Promise<{
    staged: StagedUpdate;
    manifest: UpdateManifest;
    manifestBytes: Buffer;
    signature: string;
    desktop: { readonly file: string; readonly name: string; readonly sha256: string } | undefined;
    web: { readonly file: string; readonly name: string; readonly sha256: string } | undefined;
  }> {
    const staged = await this.#o.staging.ready();
    if (staged?.version !== version) {
      throw new UpdateStop('storage', 'the stored version is gone', version);
    }
    if (this.#o.key.state !== 'valid') {
      throw new UpdateStop('no_public_key', 'this build has no public key', version);
    }
    const folder = dirname(staged.file);
    let manifestBytes: Buffer;
    let signature: string;
    try {
      manifestBytes = await readFile(join(folder, 'manifest.json'));
      signature = await readFile(join(folder, 'manifest.json.sig'), 'utf8');
    } catch {
      throw new UpdateStop('bad_manifest', 'the stored manifest cannot be read', version);
    }
    if (!verifySignature(manifestBytes, signature, this.#o.key.key)) {
      throw new UpdateStop('signature', 'the stored manifest does not check any more', version);
    }
    const manifest = parseManifest(manifestBytes);
    const asset = assetFor(manifest, this.#o.platform, kind);
    if (manifest.version !== version || asset === undefined) {
      throw new UpdateStop('bad_manifest', 'the stored manifest is not the version', version);
    }
    // The channel, the minimum version and the expiry of now: the stored version has sat on disk (P8a).
    checkManifestPolicy(manifest, {
      channel: this.#o.settings.channel,
      current: this.#o.version,
      expiry: this.#o.settings.manifest_expiry,
      now: this.#o.clock.now(),
    });
    if (asset.sha256 !== staged.asset.sha256 || asset.size !== staged.asset.size) {
      throw new UpdateStop('sha256', 'the stored file is not the one of the manifest', version);
    }
    if ((await sha256OfFile(staged.file)) !== asset.sha256) {
      throw new UpdateStop('sha256', 'the stored file changed on disk', version);
    }
    let desktop:
      { readonly file: string; readonly name: string; readonly sha256: string } | undefined;
    if (kind === 'exe' && staged.desktop !== undefined && staged.desktopFile !== undefined) {
      // The app archive is checked the same way: against the manifest, and by the bytes on disk.
      const app = assetFor(manifest, this.#o.platform, 'desktop');
      if (
        app?.sha256 !== staged.desktop.sha256 ||
        app.size !== staged.desktop.size ||
        app.name !== staged.desktop.name
      ) {
        throw new UpdateStop(
          'sha256',
          'the stored app archive is not the one of the manifest',
          version,
        );
      }
      if ((await sha256OfFile(staged.desktopFile)) !== app.sha256) {
        throw new UpdateStop('sha256', 'the stored app archive changed on disk', version);
      }
      desktop = { file: staged.desktopFile, name: app.name, sha256: app.sha256 };
    }
    let web: { readonly file: string; readonly name: string; readonly sha256: string } | undefined;
    if (kind === 'exe' && staged.web !== undefined && staged.webFile !== undefined) {
      // The web archive is checked the same way: against the manifest, and by the bytes on disk.
      const built = assetFor(manifest, this.#o.platform, 'web');
      if (
        built?.sha256 !== staged.web.sha256 ||
        built.size !== staged.web.size ||
        built.name !== staged.web.name
      ) {
        throw new UpdateStop(
          'sha256',
          'the stored web archive is not the one of the manifest',
          version,
        );
      }
      if ((await sha256OfFile(staged.webFile)) !== built.sha256) {
        throw new UpdateStop('sha256', 'the stored web archive changed on disk', version);
      }
      web = { file: staged.webFile, name: built.name, sha256: built.sha256 };
    }
    return { staged, manifest, manifestBytes, signature, desktop, web };
  }

  /** The mode of the app (`app.desktop.update_restart` through the route of the daemon; `idle` when nobody said). */
  #desktopMode(): DesktopUpdateRestartMode {
    return this.#o.desktop?.mode ?? 'idle';
  }

  async #liveDesktop(layout: InstallLayout): Promise<LiveDesktop | undefined> {
    const custom = this.#o.desktop?.live;
    return custom === undefined ? await readLiveDesktop(this.#o.dataDir, layout) : await custom();
  }

  /**
   * The app in this swap, before anything moves. `undefined`: the daemon goes alone (the folder of
   * the app is not there, told as `update_desktop_missing`). `'hold'`: the app is open and the mode
   * is `next_start`, so nothing is applied now. Otherwise the app is asked to quit when it is open, and
   * what the journal needs is returned (`reopen` is where to open it again, `null` when it was closed).
   * An app that does not quit in time is `desktop_busy`.
   */
  async #planDesktop(
    layout: InstallLayout,
    version: string,
    archive: { readonly name: string; readonly sha256: string },
  ): Promise<DesktopPlan | 'hold' | undefined> {
    if (!(await exists(layout.desktopDir))) {
      this.#applyComponents = ['daemon'];
      this.#o.logger.warn(
        { version, folder: layout.desktopDir },
        'update: the release has the desktop app, but its folder is not here; only the daemon is updated',
      );
      this.#o.situations.record('daemon.notice', {
        kind: 'update_desktop_missing',
        subject: situationSubject(version),
        detail: 'staging',
      });
      return undefined;
    }
    this.#applyComponents = ['daemon', 'desktop'];
    const live = await this.#liveDesktop(layout);
    if (live === undefined) return { archive: archive.name, sha256: archive.sha256, reopen: null };
    const mode = this.#desktopMode();
    if (mode === 'next_start') {
      if (this.#desktopHoldNoticed !== version) {
        this.#desktopHoldNoticed = version;
        this.#o.logger.warn(
          { version },
          'update: the desktop app is open and app.desktop.update_restart is next_start; the swap waits for it to be closed',
        );
        this.#o.situations.record('daemon.notice', {
          kind: 'update_desktop_busy',
          subject: situationSubject(version),
          detail: 'next_start',
        });
      }
      return 'hold';
    }
    if (!(await this.#askQuit(layout, version, mode))) {
      this.#o.logger.warn(
        { version, mode },
        'update: the desktop app did not quit in time; nothing was applied',
      );
      this.#o.situations.record('daemon.notice', {
        kind: 'update_desktop_busy',
        subject: situationSubject(version),
        detail: 'timeout',
      });
      throw new UpdateStop('desktop_busy', 'the desktop app did not quit in time', version);
    }
    return { archive: archive.name, sha256: archive.sha256, reopen: live.reopen };
  }

  /**
   * Asks the app to quit (`desktop.update.quit_requested`, which the app hears on the event stream) and
   * waits for it to be gone: the presence file is removed, or its pid is no longer alive. `false` when
   * the time ran out.
   */
  async #askQuit(
    layout: InstallLayout,
    version: string,
    mode: Exclude<DesktopUpdateRestartMode, 'next_start'>,
  ): Promise<boolean> {
    const route = this.#o.desktop;
    const timeoutMs =
      mode === 'ask'
        ? (route?.askTimeoutMs ?? DESKTOP_ASK_TIMEOUT_MS)
        : (route?.quitTimeoutMs ?? DESKTOP_QUIT_TIMEOUT_MS);
    this.#o.situations.record('desktop.update.quit_requested', { version, mode, timeoutMs });
    const { clock } = this.#o;
    const deadline = clock.now() + timeoutMs;
    for (;;) {
      if ((await this.#liveDesktop(layout)) === undefined) return true;
      if (clock.now() >= deadline) return false;
      await clock.sleep(route?.pollMs ?? DESKTOP_POLL_MS, this.#abort.signal);
    }
  }

  /** The app was asked to quit and the swap did not start: it is opened again. Never throws. */
  async #reopenDesktop(
    layout: InstallLayout,
    version: string,
    reopen: string | null,
  ): Promise<void> {
    if (reopen === null) return;
    const file = join(layout.desktopDir, reopen);
    let failure: string | undefined;
    try {
      const opened = await (this.#o.desktop?.reopen ?? launchDesktopApp)(file);
      if (!opened.ok) failure = opened.detail;
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
    }
    if (failure === undefined) return;
    this.#o.logger.warn(
      { version, detail: failure },
      'update: the desktop app could not be opened again',
    );
    this.#o.situations.record('daemon.notice', {
      kind: 'update_desktop_relaunch_failed',
      subject: situationSubject(version),
      detail: situationText(failure, 512) ?? null,
    });
  }

  /** Whether the new version may need a database this one cannot read back (so a backup is made). */
  #needsBackup(manifest: UpdateManifest): boolean {
    if (!this.#o.settings.backup_before_migration) return false;
    const { schemas } = manifest;
    if (schemas === undefined) return true;
    if (schemas.store > this.#o.ownSchemas.store) return true;
    if (schemas.telemetry > this.#o.ownSchemas.telemetry) return true;
    return (
      migrationTestHook({ env: this.#o.env ?? process.env, releaseBuild: this.#o.releaseBuild })
        .length > 0
    );
  }

  /** The backup the new version may need (`null`: none is needed); a store that cannot make one stops the apply. */
  async #backupFor(manifest: UpdateManifest, version: string): Promise<string | null> {
    if (!this.#needsBackup(manifest)) return null;
    const made = await this.#o.backup?.();
    if (made?.ok !== true) {
      throw new UpdateStop(
        'backup_failed',
        made === undefined ? 'this store cannot make a backup' : made.detail,
        version,
      );
    }
    return made.dir;
  }

  async #applyNow(): Promise<void> {
    const layout = this.#o.layout;
    const version = this.#version;
    if (layout === undefined || version === null) {
      this.#giveUp();
      return;
    }
    if (this.#o.setup !== undefined) {
      await this.#applySetup(layout, version, this.#o.setup);
      return;
    }
    const { logger } = this.#o;
    let journal: UpdateJournal;
    let applierExe: string;
    this.#applyComponents = ['daemon'];
    // Where the app is opened again if the swap does not start after the app was asked to quit.
    let quitReopen: string | null = null;
    try {
      const busy = await readJournal(layout.journal);
      // Only a journal that is backed by a signed manifest can hold the way: a forged one with a
      // live pid would otherwise stop every update for good.
      if (
        busy.kind === 'ok' &&
        !FINAL_STEPS.includes(busy.journal.step) &&
        busy.journal.applierPid > 0 &&
        isAlive(busy.journal.applierPid) &&
        (await this.#trust(layout, busy.journal)).ok
      ) {
        throw new UpdateStop('swap_failed', 'another swap is under way', version);
      }
      const { staged, manifest, manifestBytes, signature, desktop, web } =
        await this.#verifyStaged(version);
      applierExe = staged.file;
      const backup = await this.#backupFor(manifest, version);
      let appPlan: DesktopPlan | 'hold' | undefined;
      if (desktop !== undefined) {
        appPlan = await this.#planDesktop(layout, version, desktop);
        if (appPlan === 'hold') {
          this.#giveUp();
          return;
        }
        quitReopen = appPlan?.reopen ?? null;
      }
      await rm(layout.stagingDir, { recursive: true, force: true });
      await mkdir(layout.stagingDir, { recursive: true, mode: 0o755 });
      if (desktop !== undefined && appPlan !== undefined && appPlan !== 'hold') {
        const archive = join(layout.stagingDir, appPlan.archive);
        await copyFile(desktop.file, archive);
        await chmod(archive, 0o600);
        if ((await sha256OfFile(archive)) !== appPlan.sha256) {
          throw new UpdateStop('sha256', 'the copy of the app archive does not match', version);
        }
      }
      if (web !== undefined) {
        // The web archive goes beside the executable too; the applier takes the folder out of it.
        const archive = join(layout.stagingDir, web.name);
        await copyFile(web.file, archive);
        await chmod(archive, 0o600);
        if ((await sha256OfFile(archive)) !== web.sha256) {
          throw new UpdateStop('sha256', 'the copy of the web archive does not match', version);
        }
      }
      await copyFile(staged.file, layout.stagingExe);
      await chmod(layout.stagingExe, 0o755);
      // The proof the journal is backed by (P8a): the manifest and its signature, beside the executable.
      await writeFile(join(layout.stagingDir, PROOF_MANIFEST), manifestBytes);
      await writeFile(join(layout.stagingDir, PROOF_SIGNATURE), signature);
      if ((await sha256OfFile(layout.stagingExe)) !== staged.asset.sha256) {
        throw new UpdateStop('sha256', 'the copy next to the executable does not match', version);
      }
      const now = this.#o.clock.now();
      journal = {
        v: 1,
        from: this.#o.version,
        to: version,
        sha256: staged.asset.sha256,
        manifestSha256: sha256Hex(manifestBytes),
        step: 'waiting',
        oldPid: this.#o.pid ?? process.pid,
        applierPid: 0,
        dataDir: this.#o.dataDir,
        exe: layout.exe,
        rollback: this.#o.settings.rollback,
        healthTimeoutMs: this.#o.settings.health_timeout,
        stableMs: this.#o.stableMs ?? STABLE_MS,
        fsRetry: this.#o.settings.apply.fs_retry,
        fsRetryTimeoutMs: this.#o.settings.apply.fs_retry_timeout,
        ...(appPlan === undefined || appPlan === 'hold' ? {} : { desktop: appPlan }),
        ...(web === undefined ? {} : { web: { archive: web.name, sha256: web.sha256 } }),
        backup,
        reason: null,
        reported: false,
        startedAt: now,
        updatedAt: now,
      };
      await writeJournal(layout.journal, journal);
    } catch (error) {
      await this.#reopenDesktop(layout, version, quitReopen);
      await this.#refused(error, version);
      return;
    }

    this.#tell('applying', version, null);
    try {
      await this.#o.launch(layout, applierExe);
    } catch (error) {
      logger.error({ err: error }, 'update: the applier could not be started');
      await rm(layout.journal, { force: true }).catch(() => undefined);
      await rm(layout.stagingDir, { recursive: true, force: true }).catch(() => undefined);
      await this.#reopenDesktop(layout, version, quitReopen);
      await this.#refused(
        new UpdateStop('swap_failed', 'the applier could not be started', version),
        version,
      );
      return;
    }
    // The applier waits for this process to end; the clean stop leaves the attempts awaiting_resume.
    logger.info(
      { from: this.#o.version, to: version },
      'update: applier started; stopping the daemon',
    );
    await this.#o.shutdown();
  }

  /**
   * `updates.elevation` is `prompt` or `never` on an install for all users: the version is ready, but
   * the update needs the administrator and is not to start by itself. Told once per version.
   */
  #needElevation(version: string): void {
    if (this.#elevationNoticed === version) return;
    this.#elevationNoticed = version;
    const how = this.#o.settings.elevation;
    this.#o.logger.warn(
      { version, elevation: how },
      how === 'never'
        ? 'update: this install is for all users and needs the administrator; updates.elevation is never, so run the new setup by hand'
        : 'update: this install is for all users and needs the administrator; apply it from the Producer (POST /v1/updates/apply) to get the UAC',
    );
    this.#o.situations.record('daemon.notice', {
      kind: 'update_needs_elevation',
      subject: situationSubject(version),
      detail: how,
    });
  }

  /**
   * The update of an install for all users: the new `setup.exe` runs as the administrator (P23b).
   * The setup stops this daemon, so the end is read from the result file the script leaves (the new
   * daemon reads it too: `#reportSetup`). Only what the UAC and the setup answer is told here.
   */
  async #applySetup(layout: InstallLayout, version: string, setup: SetupRoute): Promise<void> {
    const files = setupFilesOf(this.#o.dataDir);
    let launch: SetupLaunch;
    try {
      const { staged, manifest } = await this.#verifyStaged(version, 'setup');
      await this.#backupFor(manifest, version);
      const args = setupArguments({
        installDir: setup.info.installDir,
        autostart: setup.autostart,
      });
      await mkdir(files.dir, { recursive: true });
      await clearSetupFiles(files);
      launch = {
        setupFile: staged.file,
        sha256: staged.asset.sha256,
        args,
        version,
        from: this.#o.version,
        resultFile: files.result,
        abandonedFile: files.abandoned,
        restartExe: layout.exe,
      };
    } catch (error) {
      await this.#refused(error, version);
      return;
    }

    this.#tell('applying', version, null);
    this.#o.situations.record('service.elevation_requested', {
      platform: 'windows',
      method: 'uac',
      purpose: 'update_setup',
    });
    let handle: SetupLaunchHandle;
    try {
      handle = await setup.launcher(launch);
    } catch (error) {
      const noHelper = (error as NodeJS.ErrnoException).code === 'ENOENT';
      await this.#elevationFailed(
        files,
        version,
        noHelper ? 'no_helper' : 'failed',
        error instanceof Error ? error.message : String(error),
      );
      return;
    }
    this.#o.logger.info(
      { from: this.#o.version, to: version },
      'update: the setup was asked to run as the administrator (UAC)',
    );

    let result: SetupResult | 'timeout' | 'stuck';
    try {
      result = await this.#awaitSetup(files, version);
    } catch (error) {
      if (error instanceof Cancelled) {
        // The daemon is stopping: a UAC still waiting for an answer must not run the setup later.
        await markAbandoned(files).catch(() => undefined);
        handle.cancel();
        return;
      }
      throw error;
    }
    if (result === 'timeout') {
      await markAbandoned(files).catch(() => undefined);
      handle.cancel();
      await this.#elevationFailed(files, version, 'failed', 'the UAC was not answered in time');
      return;
    }
    if (result === 'stuck') {
      await this.#refused(
        new UpdateStop('setup_failed', 'the setup did not end in time', version),
        version,
      );
      return;
    }
    await this.#settleSetup(files, result, true);
  }

  /** Waits for the script: the UAC answer (bounded by `elevation_timeout`), then the end of the setup. */
  async #awaitSetup(
    files: SetupFiles,
    version: string,
  ): Promise<SetupResult | 'timeout' | 'stuck'> {
    const { clock, settings } = this.#o;
    const startedAt = clock.now();
    let elevatedAt: number | null = null;
    for (;;) {
      const result = await readSetupResult(files.result);
      if (result?.to === version) {
        if (result.outcome !== 'elevated') return result;
        elevatedAt ??= clock.now();
      }
      const now = clock.now();
      if (elevatedAt === null && now - startedAt >= settings.elevation_timeout) return 'timeout';
      // [proposta] Once the administrator said yes, the setup has `health_timeout` to end.
      if (elevatedAt !== null && now - elevatedAt >= settings.health_timeout) return 'stuck';
      await clock.sleep(this.#o.reportPollMs ?? REPORT_POLL_MS, this.#abort.signal);
    }
  }

  /**
   * What the script said. `live`: the old daemon is still here and hears it; otherwise it is the
   * daemon that started after the setup, and it tells what the old one could not.
   */
  async #settleSetup(files: SetupFiles, result: SetupResult, live: boolean): Promise<void> {
    const version = result.to;
    const judged = this.#judgeSetup(result);
    if (judged.kind === 'pending') return;
    if (!live) {
      // Only the daemon the end is about tells it: the new version for a success, either for a failure.
      const current = this.#o.version;
      const mine =
        judged.kind === 'applied'
          ? current === version
          : current === version || current === result.from;
      if (!mine) return;
    }
    if (judged.kind === 'failed') {
      if (live && (result.outcome === 'denied' || result.outcome === 'request_failed')) {
        await this.#elevationFailed(
          files,
          version,
          result.outcome === 'denied' ? 'denied' : 'failed',
          result.detail ?? '',
        );
        return;
      }
      await this.#markSetupReported(files, result);
      if (live) {
        await this.#refused(new UpdateStop(judged.reason, judged.detail, version), version);
        return;
      }
      this.#last = {
        outcome: 'failed',
        version,
        reason: judged.reason,
        at: new Date(result.at).toISOString(),
      };
      this.#tell('failed', version, judged.reason);
      this.#o.situations.record('daemon.notice', {
        kind: 'update_failed',
        subject: situationSubject(version),
        detail: judged.reason,
      });
      return;
    }
    // The new version is in place.
    await this.#markSetupReported(files, result);
    this.#last = {
      outcome: 'applied',
      version,
      reason: null,
      at: new Date(result.at).toISOString(),
    };
    this.#tell('applied', version, null);
    this.#o.situations.record('daemon.notice', {
      kind: 'update_applied',
      subject: situationSubject(version),
      detail: situationSubject(result.from ?? this.#o.version),
    });
    if (judged.warning !== null) {
      this.#o.logger.warn(
        { version, exitCode: judged.warning },
        'update: the setup ended, but the service that starts at boot is not whole',
      );
      this.#o.situations.record('daemon.notice', {
        kind: 'update_setup_warning',
        subject: situationSubject(version),
        detail: `exit ${String(judged.warning)}`,
      });
    }
    await this.#o.staging.drop(version);
    this.#o.forget(version);
    if (live) {
      this.#version = null;
      this.#o.logger.info(
        { version },
        'update: the setup is done; this daemon still runs the old version until it is restarted',
      );
      this.#giveUp();
    }
  }

  /** What an end of the setup is, for the one that tells it. `pending`: nothing to tell (yet). */
  #judgeSetup(
    result: SetupResult,
  ):
    | { kind: 'applied'; warning: number | null }
    | { kind: 'failed'; reason: UpdateReason; detail: string }
    | { kind: 'pending' } {
    if (result.outcome === 'elevated') {
      // Only the daemon that is the new version can tell the setup is done (the end was not written).
      return this.#o.version === result.to
        ? { kind: 'applied', warning: null }
        : { kind: 'pending' };
    }
    if (result.outcome === 'denied') {
      return { kind: 'failed', reason: 'elevation_denied', detail: 'the UAC was refused' };
    }
    if (result.outcome === 'request_failed') {
      return {
        kind: 'failed',
        reason: 'elevation_failed',
        detail: result.detail ?? 'the request for the administrator failed',
      };
    }
    const code = result.exitCode ?? -1;
    const kind = classifySetupExit(code);
    if (kind === 'ok') return { kind: 'applied', warning: null };
    if (kind === 'warning') return { kind: 'applied', warning: code };
    if (kind === 'abandoned') {
      return { kind: 'failed', reason: 'elevation_failed', detail: 'the request was abandoned' };
    }
    if (kind === 'verify_failed') {
      return {
        kind: 'failed',
        reason: 'setup_failed',
        detail: 'the copy of the setup did not match the signed manifest',
      };
    }
    return { kind: 'failed', reason: 'setup_failed', detail: `exit ${String(code)}` };
  }

  /** The request for the administrator was refused or failed: the event, the warning and the notice. */
  async #elevationFailed(
    files: SetupFiles,
    version: string,
    kind: 'denied' | 'no_helper' | 'failed',
    text: string,
  ): Promise<void> {
    const detail = text === '' ? undefined : (situationText(text, 512) ?? undefined);
    this.#o.situations.record('service.elevation_failed', {
      platform: 'windows',
      method: 'uac',
      purpose: 'update_setup',
      reason: kind,
      ...(detail === undefined ? {} : { detail }),
    });
    // What was answered is kept: it holds the next tries back (`#blocked`) and is not told twice.
    const known = await readSetupResult(files.result);
    if (known?.to === version) {
      await this.#markSetupReported(files, known);
    } else {
      await writeSetupResult(files.result, {
        v: 1,
        to: version,
        from: this.#o.version,
        outcome: kind === 'denied' ? 'denied' : 'request_failed',
        detail: detail ?? null,
        at: this.#o.clock.now(),
        reported: true,
      }).catch(() => undefined);
    }
    await this.#refused(
      new UpdateStop(
        kind === 'denied' ? 'elevation_denied' : 'elevation_failed',
        detail ?? 'the request for the administrator failed',
        version,
      ),
      version,
    );
  }

  async #markSetupReported(files: SetupFiles, result: SetupResult): Promise<void> {
    if (result.reported === true) return;
    await writeSetupResult(files.result, { ...result, reported: true }).catch(() => undefined);
  }

  /** The apply stopped before anything moved: what is told, and what is left for the next try. */
  async #refused(error: unknown, version: string): Promise<void> {
    const stop =
      error instanceof UpdateStop
        ? error
        : new UpdateStop(
            'swap_failed',
            error instanceof Error ? error.message : String(error),
            version,
          );
    const phase = phaseOf(stop.reason);
    this.#o.logger.warn(
      { reason: stop.reason, version, phase },
      `update ${phase}: ${stop.message}`,
    );
    this.#tell(phase, version, stop.reason);
    if (phase === 'rejected') {
      this.#o.situations.record('daemon.notice', {
        kind: 'update_rejected',
        subject: situationSubject(version),
        detail: stop.reason,
      });
      await this.#o.staging.drop(version);
      this.#o.forget(version);
      this.#version = null;
    } else {
      this.#o.situations.record('daemon.notice', {
        kind: 'update_failed',
        subject: situationSubject(version),
        detail: stop.reason,
      });
    }
    this.#giveUp();
  }

  /** A swap that ended in `rolled_back` or `failed` is not tried again by itself (a loop of rollbacks). */
  async #blocked(version: string): Promise<boolean> {
    const layout = this.#o.layout;
    if (layout === undefined || this.#allowed.has(version)) return false;
    // An update through the setup that was refused, failed or ended badly is not asked for again by itself.
    const left = await readSetupResult(setupFilesOf(this.#o.dataDir).result);
    if (left?.to === version && left.outcome !== 'elevated') {
      if (left.outcome !== 'exited') return true;
      const ended = classifySetupExit(left.exitCode ?? -1);
      if (ended !== 'ok' && ended !== 'warning') return true;
    }
    const reading = await readJournal(layout.journal);
    if (reading.kind !== 'ok') return false;
    const { journal } = reading;
    return journal.to === version && (journal.step === 'rolled_back' || journal.step === 'failed');
  }

  // ---- how a swap ended --------------------------------------------------------------------

  /** Starts reading the journal: what a swap left, and what the one now under way is doing. */
  start(): void {
    if (this.#reporter !== undefined || this.#o.layout === undefined) return;
    this.#reporter = this.#reportSetup()
      .then(() => this.#report())
      .catch((error: unknown) => {
        if (!this.#abort.signal.aborted && !(error instanceof Cancelled)) {
          this.#o.logger.warn({ err: error }, 'update: the journal of the swap could not be read');
        }
      });
  }

  async stop(): Promise<void> {
    this.#abort.abort();
    this.#idle?.abort();
    this.#o.work?.release();
    await this.#reporter;
    await Promise.allSettled([...this.#loops]);
  }

  /** What an update through the setup left (the daemon that started it is gone; this is the one after). */
  async #reportSetup(): Promise<void> {
    const files = setupFilesOf(this.#o.dataDir);
    const result = await readSetupResult(files.result);
    if (result === undefined || result.reported === true) return;
    await this.#settleSetup(files, result, false);
  }

  async #report(): Promise<void> {
    const layout = this.#o.layout;
    if (layout === undefined) return;
    for (;;) {
      const reading = await readJournal(layout.journal);
      if (reading.kind !== 'ok') return;
      const { journal } = reading;
      if (FINAL_STEPS.includes(journal.step)) {
        this.#last = {
          outcome:
            journal.step === 'committed'
              ? 'applied'
              : journal.step === 'rolled_back'
                ? 'rolled_back'
                : 'failed',
          version: journal.to,
          reason: journal.reason,
          at: new Date(journal.updatedAt).toISOString(),
        };
        if (!journal.reported && this.#mine(journal)) await this.#tellEnd(layout, journal);
        return;
      }
      // A swap is under way: this is the new daemon (or the old one that is about to go away).
      if (this.#state === 'applying') return;
      // A journal that asks for something is backed by a signed manifest, or it is not believed (P8a).
      const trust = await this.#trust(layout, journal);
      if (!trust.ok) {
        // The applier may have committed (and cleared the proof) since the journal was read: look again.
        const again = await readJournal(layout.journal);
        if (again.kind === 'ok' && again.journal.updatedAt !== journal.updatedAt) continue;
        this.#o.logger.warn(
          { step: journal.step, to: journal.to, detail: trust.detail },
          'update: the journal of a swap is not backed by a signed manifest; it is not followed',
        );
        this.#o.situations.record('daemon.notice', {
          kind: 'update_untrusted_journal',
          subject: situationSubject(journal.to),
          detail: trust.detail,
        });
        return;
      }
      await this.#o.clock.sleep(this.#o.reportPollMs ?? REPORT_POLL_MS, this.#abort.signal);
    }
  }

  async #trust(layout: InstallLayout, journal: UpdateJournal): Promise<JournalTrust> {
    return await checkJournalTrust({
      layout,
      journal,
      key: this.#o.key,
      platform: this.#o.platform,
    });
  }

  /** Whether this daemon is the one the journal's end is about (the other one is not here to tell). */
  #mine(journal: UpdateJournal): boolean {
    const current = this.#o.version;
    if (journal.step === 'committed') return current === journal.to;
    if (journal.step === 'rolled_back') return current === journal.from;
    return current === journal.to || current === journal.from;
  }

  /** What the applier found out about the app (it has no event log of its own): one warning, one event. */
  #tellDesktopNotes(journal: UpdateJournal, subject: string | null): void {
    const kinds = {
      missing: ['update_desktop_missing', 'swap'],
      rollback_failed: ['update_desktop_rollback_failed', 'restore'],
      relaunch_failed: ['update_desktop_relaunch_failed', 'launch'],
    } as const;
    for (const note of journal.desktopNotes ?? []) {
      const [kind, detail] = kinds[note];
      this.#o.logger.warn({ version: journal.to, note }, `update: desktop app: ${note}`);
      this.#o.situations.record('daemon.notice', { kind, subject, detail });
    }
  }

  /** What the applier found out about the web: one warning, one event, and the swap of the daemon is as it was. */
  #tellWebNotes(journal: UpdateJournal, subject: string | null): void {
    const kinds = {
      not_placed: ['update_web_not_placed', 'swap'],
      rollback_failed: ['update_web_rollback_failed', 'restore'],
    } as const;
    for (const note of journal.webNotes ?? []) {
      const [kind, detail] = kinds[note];
      this.#o.logger.warn({ version: journal.to, note }, `update: web interface: ${note}`);
      this.#o.situations.record('daemon.notice', { kind, subject, detail });
    }
  }

  async #tellEnd(layout: InstallLayout, journal: UpdateJournal): Promise<void> {
    const subject = situationSubject(journal.to);
    const notes = journal.desktopNotes ?? [];
    const components: UpdateComponent[] =
      journal.desktop === undefined || notes.includes('missing')
        ? ['daemon']
        : ['daemon', 'desktop'];
    if (journal.step === 'committed') {
      this.#tell('applied', journal.to, null, components);
      this.#o.situations.record('daemon.notice', {
        kind: 'update_applied',
        subject,
        detail: situationSubject(journal.from),
      });
      // The copy in the staging of the data folder was applied: it is not offered again.
      await this.#o.staging.drop(journal.to);
      this.#o.forget(journal.to);
    } else if (journal.step === 'rolled_back') {
      this.#tell('rolled_back', journal.to, journal.reason, components);
      this.#o.situations.record('daemon.notice', {
        kind: 'update_rolled_back',
        subject,
        detail: journal.reason,
      });
    } else {
      this.#tell('failed', journal.to, journal.reason, components);
      this.#o.situations.record('daemon.notice', {
        kind: 'update_failed',
        subject,
        detail: journal.reason,
      });
    }
    this.#tellDesktopNotes(journal, subject);
    this.#tellWebNotes(journal, subject);
    await writeJournal(layout.journal, { ...journal, reported: true });
  }
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}
