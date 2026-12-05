// SPDX-License-Identifier: MPL-2.0
import type { ServiceScmFallbackPayload } from '@otheater/protocol';
import {
  ScmServiceError,
  ServiceError,
  type InstallResult,
  type ServiceInstallContext,
  type ServiceManager,
  type ServiceSpec,
  type ServiceStatus,
} from './types.js';
import type { WindowsScmServiceManager } from './windows-scm.js';

/** Why `windows_mode: auto` used the task, from the failure of the SCM. */
function fallbackReasonOf(error: ScmServiceError): ServiceScmFallbackPayload['reason'] {
  if (error.reason === 'host_missing') return 'no_host';
  if (error.reason === 'password_missing') return 'no_password_source';
  return 'host_failed';
}

export interface WindowsServiceDeps {
  /** The boot task and the logon task (`schtasks.exe`; Phase 10b, P2b). */
  readonly task: ServiceManager;
  /** The real service; `undefined` when the user is not known (no name for the service). */
  readonly scm: WindowsScmServiceManager | undefined;
}

/**
 * The Windows manager of `createServiceManager` (Phase 12, P23c; N413; [proposta]): one of the
 * task and the real service (SCM) at a time. In `boot` mode with `service.windows_mode: scm` (or
 * `auto`) the SCM replaces the boot task; in `auto`, a SCM that cannot be used (no host, no
 * password source, a failed host) falls back to the task and says so
 * (`ScmSituation` `fallback`). In `logon` and `manual` modes, and with `windows_mode: task`, only
 * the task exists, as before P23c, and a service of the SCM left from an earlier install is removed.
 * `kind` stays `task` (it is the manager the existing code knows); {@link ServiceStatus.backend} says
 * which one answered.
 */
export class WindowsServiceManager implements ServiceManager {
  readonly kind = 'task' as const;
  readonly id: string;
  readonly #task: ServiceManager;
  readonly #scm: WindowsScmServiceManager | undefined;

  constructor(deps: WindowsServiceDeps) {
    this.#task = deps.task;
    this.#scm = deps.scm;
    this.id = deps.task.id;
  }

  async install(spec: ServiceSpec, context?: ServiceInstallContext): Promise<InstallResult> {
    const scm = this.#scm;
    const wanted =
      scm !== undefined &&
      spec.autostart === 'boot' &&
      spec.scm !== undefined &&
      spec.scm.mode !== 'task';
    if (!wanted) {
      const result = await this.#task.install(spec, context);
      if (scm === undefined || !(await scm.status(context)).installed) return result;
      await scm.uninstall(context);
      return { ...result, notes: [...result.notes, 'scm_replaced_other'] };
    }
    let made: InstallResult;
    try {
      made = await scm.install(spec, context);
    } catch (error) {
      if (spec.scm.mode === 'auto' && error instanceof ScmServiceError) {
        const result = await this.#task.install(spec, context);
        return {
          ...result,
          notes: [...result.notes, 'scm_fallback'],
          situations: [
            { kind: 'fallback', payload: { reason: fallbackReasonOf(error), to: 'task' } },
          ],
        };
      }
      throw error;
    }
    if (!(await this.#task.status(context)).installed) return made;
    await this.#task.uninstall(context);
    return { ...made, notes: [...made.notes, 'scm_replaced_other'] };
  }

  async uninstall(context?: ServiceInstallContext): Promise<void> {
    await this.#task.uninstall(context);
    if (this.#scm !== undefined) await this.#scm.uninstall(context);
  }

  async status(context?: ServiceInstallContext): Promise<ServiceStatus> {
    const real = this.#scm === undefined ? undefined : await this.#scm.status(context);
    if (real?.installed === true) return real;
    return { ...(await this.#task.status(context)), backend: 'task' };
  }

  async start(context?: ServiceInstallContext): Promise<void> {
    if (this.#scm !== undefined && (await this.#scm.status(context)).installed) {
      return this.#scm.start(context);
    }
    return this.#task.start(context);
  }

  async stop(context?: ServiceInstallContext): Promise<void> {
    if (this.#scm !== undefined && (await this.#scm.status(context)).installed) {
      return this.#scm.stop(context);
    }
    return this.#task.stop(context);
  }

  async setPassword(context?: ServiceInstallContext): Promise<void> {
    if (this.#scm === undefined) {
      throw new ServiceError(
        'unavailable',
        'there is no real service for this user on this system',
      );
    }
    return this.#scm.setPassword(context);
  }
}
