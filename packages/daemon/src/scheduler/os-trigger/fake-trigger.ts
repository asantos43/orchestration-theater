// SPDX-License-Identifier: MPL-2.0
import {
  OsTriggerError,
  type OsTrigger,
  type OsTriggerInfo,
  type OsTriggerSetResult,
  type OsTriggerSpec,
} from '@otheater/core';

export type FakeTriggerOp = 'set' | 'remove' | 'list';

/**
 * A trigger system in memory, for the tests of the reconcile service and of the daemon: nothing
 * reaches the machine. It keeps the specs it was given, counts the calls and can be told to fail.
 */
export class FakeOsTrigger implements OsTrigger {
  readonly kind = 'fake' as const;
  readonly specs = new Map<string, OsTriggerSpec>();
  readonly calls: { readonly op: FakeTriggerOp; readonly id?: string }[] = [];
  /** An operation that fails (`unavailable` when `code` says so) until it is set to `undefined`. */
  failing:
    | { readonly op: FakeTriggerOp; readonly code?: 'command_failed' | 'unavailable' | 'denied' }
    | undefined;

  set(spec: OsTriggerSpec): Promise<OsTriggerSetResult> {
    this.calls.push({ op: 'set', id: spec.id });
    const failure = this.#failure('set');
    if (failure !== undefined) return Promise.reject(failure);
    const before = this.specs.get(spec.id);
    const same = before !== undefined && JSON.stringify(before) === JSON.stringify(spec);
    this.specs.set(spec.id, spec);
    return Promise.resolve({ changed: !same, location: `fake:${spec.id}` });
  }

  remove(id: string): Promise<void> {
    this.calls.push({ op: 'remove', id });
    const failure = this.#failure('remove');
    if (failure !== undefined) return Promise.reject(failure);
    this.specs.delete(id);
    return Promise.resolve();
  }

  list(): Promise<readonly OsTriggerInfo[]> {
    this.calls.push({ op: 'list' });
    const failure = this.#failure('list');
    if (failure !== undefined) return Promise.reject(failure);
    return Promise.resolve([...this.specs.keys()].sort().map((id) => ({ id })));
  }

  #failure(op: FakeTriggerOp): OsTriggerError | undefined {
    if (this.failing?.op !== op) return undefined;
    return new OsTriggerError(
      this.failing.code ?? 'command_failed',
      `fake ${op} failed`,
      `fake ${op} error`,
    );
  }
}
