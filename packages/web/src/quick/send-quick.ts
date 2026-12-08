// SPDX-License-Identifier: MPL-2.0
import type { ApiClient, ChatSocket } from '@otheater/client';
import { API_ROUTES } from '@otheater/protocol';

/*
 * How the quick chat delivers a message (Phase 13, P6c). There is no REST route that sends a
 * message to a scenario: the chat is a WebSocket per scenario (a one-use ticket, then the socket).
 * So the quick chat does what the chat tab does, once: for a new chat it opens the scenario
 * (`openScenario`, `type: chat`, idempotent by key), then opens the chat socket, sends the
 * `message` frame and closes. "Delivered" is the daemon's `message_accepted` frame (N460, item 1):
 * it carries the `clientId` the quick chat sent (the idempotency key), so the answer is of this
 * message and no other. An `error` frame (of this message, or with no id) is a refusal. The text
 * lives only in this call and in the frame: never in a log, an event or an error.
 */

/** [proposta] How long to wait for the chat socket to open, in milliseconds. */
export const QUICK_CONNECT_TIMEOUT_MS = 8_000;
/** [proposta] How long to wait for `message_accepted` after the message went out, in milliseconds. */
export const QUICK_ACK_TIMEOUT_MS = 8_000;

export interface QuickTiming {
  readonly connectTimeoutMs: number;
  readonly ackTimeoutMs: number;
}

export const DEFAULT_QUICK_TIMING: QuickTiming = {
  connectTimeoutMs: QUICK_CONNECT_TIMEOUT_MS,
  ackTimeoutMs: QUICK_ACK_TIMEOUT_MS,
};

/** Where one message goes. */
export type QuickDestination =
  | { readonly kind: 'new'; readonly name: string }
  | { readonly kind: 'scenario'; readonly id: string; readonly name: string };

/** Why a send failed; the screen turns it into a sentence of the person's language. */
export type QuickSendFailure = 'open' | 'connect' | 'timeout' | 'refused';

export class QuickSendError extends Error {
  override name = 'QuickSendError';
  constructor(
    readonly reason: QuickSendFailure,
    /** What the daemon or the client said; never the text of the message. */
    readonly detail: string,
  ) {
    super(`${reason}: ${detail}`);
  }
}

export interface QuickSendRequest {
  readonly client: ApiClient;
  readonly destination: QuickDestination;
  readonly text: string;
  /** The key of the `openScenario` call: the same key after a failure does not open a second chat. */
  readonly idempotencyKey: string;
  /** How the chat socket is made (a test gives a fake `WebSocket`); the page leaves it empty. */
  readonly socket?: Parameters<ApiClient['chat']>[1] | undefined;
  readonly timing?: Partial<QuickTiming> | undefined;
}

export interface QuickSent {
  /** The scenario that got the message, the new chat's id included. */
  readonly scenarioId: string;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Waits for the socket to open: one try, no retry (a send that cannot connect is an answer). */
function waitOpen(socket: ChatSocket, timeoutMs: number): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let stop: () => void = () => undefined;
    const timer = setTimeout(() => {
      stop();
      reject(new QuickSendError('timeout', 'the chat did not open in time'));
    }, timeoutMs);
    const finish = (error?: QuickSendError): void => {
      clearTimeout(timer);
      stop();
      if (error === undefined) resolve();
      else reject(error);
    };
    stop = socket.onState((state, detail) => {
      if (state === 'open') finish();
      else if (state === 'retrying' || state === 'closed') {
        finish(
          new QuickSendError(
            'connect',
            detail.error === undefined ? 'the chat did not connect' : describe(detail.error),
          ),
        );
      }
    });
    if (socket.state === 'open') finish();
  });
}

/**
 * After the frame went out: resolves on `message_accepted` of this `clientId`; rejects on an
 * `error` frame (of this message or with no id), on a socket that closed before the answer and
 * when `ackTimeoutMs` pass with none.
 */
function waitAccepted(
  socket: ChatSocket,
  clientId: string,
  ackTimeoutMs: number,
  send: () => void,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let stopMessages: () => void = () => undefined;
    let stopState: () => void = () => undefined;
    const finish = (error?: QuickSendError): void => {
      clearTimeout(timer);
      stopMessages();
      stopState();
      if (error === undefined) resolve();
      else reject(error);
    };
    const timer = setTimeout(() => {
      finish(new QuickSendError('timeout', 'the daemon did not confirm the message in time'));
    }, ackTimeoutMs);
    stopMessages = socket.onMessage((message) => {
      if (message.type === 'message_accepted') {
        if (message.clientId === clientId) finish();
        return;
      }
      if (message.type !== 'error') return;
      const other = message.error.details?.clientId;
      // An error of another message (another id) is not ours; one with no id may be.
      if (typeof other === 'string' && other !== clientId) return;
      finish(new QuickSendError('refused', message.error.message));
    });
    stopState = socket.onState((state, detail) => {
      if (state !== 'retrying' && state !== 'closed') return;
      finish(
        new QuickSendError(
          'connect',
          detail.error === undefined
            ? 'the chat closed before the daemon confirmed the message'
            : describe(detail.error),
        ),
      );
    });
    try {
      send();
    } catch (error) {
      finish(new QuickSendError('connect', describe(error)));
    }
  });
}

/** Sends one message to its destination. Resolves with the scenario that got it. */
export async function sendQuickMessage(request: QuickSendRequest): Promise<QuickSent> {
  const timing = { ...DEFAULT_QUICK_TIMING, ...request.timing };
  const { client, destination } = request;
  let scenarioId: string;
  if (destination.kind === 'scenario') scenarioId = destination.id;
  else {
    try {
      const opened = await client.call(API_ROUTES.openScenario, {
        body: { type: 'chat', name: destination.name },
        headers: { 'idempotency-key': request.idempotencyKey },
      });
      scenarioId = opened.scenario.id;
    } catch (error) {
      throw new QuickSendError('open', describe(error));
    }
  }
  const socket = client.chat(scenarioId, request.socket);
  try {
    // The listener is added before `start()`, so the first state is not missed.
    const opened = waitOpen(socket, timing.connectTimeoutMs);
    opened.catch(() => undefined); // read below; this only keeps a failure of `start()` from escaping
    socket.start();
    await opened;
    await waitAccepted(socket, request.idempotencyKey, timing.ackTimeoutMs, () => {
      socket.send({ type: 'message', text: request.text, clientId: request.idempotencyKey });
    });
  } finally {
    socket.close();
  }
  return { scenarioId };
}
