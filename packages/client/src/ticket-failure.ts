// SPDX-License-Identifier: MPL-2.0
import { ConnectionFailure } from './connection.js';
import {
  ApiClientError,
  ApiNetworkError,
  ApiProtocolError,
  ApiRequestError,
  type ApiErrorContext,
} from './errors.js';

/** The failure of the ticket call as the loop reads it: retry what may pass, stop at what will not. */
export function ticketFailure(thrown: unknown, context: ApiErrorContext): ConnectionFailure {
  if (thrown instanceof ApiNetworkError) {
    return new ConnectionFailure({ error: thrown, retryable: thrown.reason !== 'aborted' });
  }
  if (thrown instanceof ApiRequestError) {
    return new ConnectionFailure({
      error: thrown,
      retryable: thrown.status >= 500,
      retryAfterMs:
        thrown.retryAfterSeconds === undefined ? undefined : thrown.retryAfterSeconds * 1000,
    });
  }
  if (thrown instanceof ApiProtocolError) {
    return new ConnectionFailure({ error: thrown, retryable: thrown.status >= 500 });
  }
  if (thrown instanceof ApiClientError) {
    return new ConnectionFailure({ error: thrown, retryable: false });
  }
  return new ConnectionFailure({
    error: new ApiClientError(
      `${context.routeId ?? 'chat'}: the ticket call failed: ${thrown instanceof Error ? thrown.message : String(thrown)}`,
      context,
      { cause: thrown },
    ),
    retryable: false,
  });
}
