// SPDX-License-Identifier: MPL-2.0
import type { ElevationRequest, ElevationResult, ServiceElevator } from './elevation-port.js';
import { ServiceError, type ServiceManager } from './types.js';

/** What a request for the administrator can end with besides "done". */
export type ElevationOutcome = Exclude<ElevationResult, { readonly kind: 'done' }>;

/**
 * A request for the administrator that did not end with the command done (Phase 10b, P2c; docs/31).
 * `printed` is `service.elevate: print` (nothing ran: the person runs the printed line, then the
 * step is complete); `failed` is a denial or a failure. `ot service` turns it into the message of
 * the result and the exit code of `SERVICE_EXIT` (the result carries it). [proposta] The error is
 * shared by the managers of the three systems: the step of each system throws it the same way.
 */
export class ElevationError extends Error {
  override name = 'ElevationError';
  readonly outcome: ElevationOutcome;

  constructor(outcome: ElevationOutcome) {
    super(`elevation ${outcome.kind}`);
    this.outcome = outcome;
  }
}

/**
 * Runs `request` as the administrator through `elevator`. Resolves when it was done; rejects with
 * {@link ElevationError} when it was only printed or failed, and with a {@link ServiceError}
 * `unavailable` when the manager has no elevator (a caller that never asked the person for one: the
 * administrator is never requested by surprise).
 */
export async function runElevated(
  elevator: ServiceElevator | undefined,
  request: ElevationRequest,
): Promise<void> {
  if (elevator === undefined) {
    throw new ServiceError(
      'unavailable',
      'this step needs the administrator and no way to ask for it was given',
    );
  }
  const result = await elevator.request(request);
  if (result.kind !== 'done') throw new ElevationError(result);
}

/**
 * A manager whose steps may need the administrator (the LaunchDaemon of macOS) takes the way to ask
 * for it from the command, which alone can read `service.elevate`. [proposta] It is a port of its
 * own, not a member of `ServiceManager`: `types.ts` stays free of `elevate.ts` (no import cycle),
 * and the managers whose steps never need the administrator do not carry it.
 */
export interface ElevatorAware {
  useElevator(elevator: ServiceElevator): void;
}

export function acceptsElevator(
  service: ServiceManager,
): service is ServiceManager & ElevatorAware {
  return 'useElevator' in service && typeof service.useElevator === 'function';
}
