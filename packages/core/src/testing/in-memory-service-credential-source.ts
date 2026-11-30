// SPDX-License-Identifier: MPL-2.0
import type {
  ServiceCredentialMechanism,
  ServiceCredentialSource,
} from '../ports/service-credential-source.js';
import { Secret } from '../secret.js';

/**
 * `ServiceCredentialSource` in memory, for tests. `failWith` makes `read` reject (the tool of the
 * system is missing, the blob does not open); the calls are counted in `reads`, `seals` and
 * `removes`.
 */
export class InMemoryServiceCredentialSource implements ServiceCredentialSource {
  readonly mechanism: ServiceCredentialMechanism = 'fake';
  reads = 0;
  seals = 0;
  removes = 0;
  failWith: Error | undefined;
  #value: string | undefined;

  constructor(options: { readonly secret?: string; readonly failWith?: Error } = {}) {
    this.#value = options.secret;
    this.failWith = options.failWith;
  }

  /** Whether a password is sealed now (tests only; the port has no such call). */
  get sealed(): boolean {
    return this.#value !== undefined;
  }

  read(): Promise<Secret | null> {
    this.reads += 1;
    if (this.failWith !== undefined) return Promise.reject(this.failWith);
    return Promise.resolve(this.#value === undefined ? null : new Secret(this.#value));
  }

  seal(secret: Secret): Promise<void> {
    this.seals += 1;
    this.#value = secret.reveal();
    return Promise.resolve();
  }

  remove(): Promise<boolean> {
    this.removes += 1;
    const had = this.#value !== undefined;
    this.#value = undefined;
    return Promise.resolve(had);
  }
}
