// SPDX-License-Identifier: MPL-2.0
// [proposta] The part of `ws` 8.23.0 the client uses on Node (the pinned `wss` of P21c, A6), written by
// hand like the one of the daemon: the authorization of N164 allows the package and nothing else (no
// `@types/ws`). Anything not listed here is not used.
declare module 'ws' {
  import type { Agent } from 'node:http';

  export interface ClientOptions {
    /** The agent that makes the connection: the pinned one checks the certificate before any byte. */
    readonly agent?: Agent;
  }

  /** The client side of `ws`, with the surface of the standard `WebSocket` the client reads. */
  export class WebSocket {
    constructor(address: string, options?: ClientOptions);
    /** 0 connecting, 1 open, 2 closing, 3 closed. */
    readonly readyState: number;
    send(data: string): void;
    close(code?: number, reason?: string): void;
    addEventListener(
      type: 'open' | 'message' | 'close' | 'error',
      listener: (event: {
        readonly data?: unknown;
        readonly code?: number;
        readonly reason?: string;
      }) => void,
    ): void;
  }
}
