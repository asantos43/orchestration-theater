// SPDX-License-Identifier: MPL-2.0
import type { ElevationRequest, ElevatorPort, ElevatorResult } from './elevator-port.js';
import { ServiceError } from './types.js';

/** What an elevation that did not end with the step done is. */
export type ElevationOutcome = Exclude<ElevatorResult, { readonly kind: 'done' }>;

/**
 * A step of the service that needed the administrator and did not finish (Phase 10b, P2b; docs/31):
 * `service.elevate: print` printed the command instead of running it, or the request was denied or
 * failed. The manager throws it; `ot service` turns it into the message and the exit code of the
 * outcome (`SERVICE_EXIT.elevation_printed` or `elevation_failed`). [proposta] It is an error of
 * the service, so a caller that knows nothing about elevation still sees a failed install.
 */
export class ServiceElevationError extends ServiceError {
  override name = 'ServiceElevationError';
  readonly outcome: ElevationOutcome;

  constructor(outcome: ElevationOutcome) {
    super(
      'command_failed',
      outcome.kind === 'printed'
        ? 'the step needs the administrator: its command was printed, not run'
        : `the request for the administrator failed (${outcome.reason})`,
      outcome.kind === 'failed' ? (outcome.detail ?? '') : '',
    );
    this.outcome = outcome;
  }
}

/**
 * One request to the elevator, the same for the managers of the three systems. Without an elevator,
 * `noElevator` is thrown (the administrator is never asked for by surprise); a request that was
 * only printed or that failed is thrown as {@link ServiceElevationError}, which the command turns
 * into its message and exit code.
 */
export async function requestElevated(
  elevator: ElevatorPort | undefined,
  request: ElevationRequest,
  noElevator: ServiceError,
): Promise<void> {
  if (elevator === undefined) throw noElevator;
  const result = await elevator.request(request);
  if (result.kind !== 'done') throw new ServiceElevationError(result);
}
