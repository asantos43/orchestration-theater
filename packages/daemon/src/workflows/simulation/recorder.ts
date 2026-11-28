// SPDX-License-Identifier: MPL-2.0
import type { JsonObject } from '@otheater/core';
import type { SimulatedEffect, SimulatedEffectKind } from '@otheater/protocol';
import type { SimulatedSource } from '../simulate.js';

/** One visit of a node as the steps made it: the output the edges read, and who made it. */
export interface RecordedVisit {
  readonly node: string;
  readonly ordinal: number;
  readonly output: JsonObject;
  readonly source: SimulatedSource;
}

/**
 * What a simulated run noted while it ran (P10f-c). The engine writes the path of the run to the
 * throwaway store (`workflow.step.finished`), but not the output of each step; the recorder keeps
 * the outputs, and the external effects the simulated ports were asked to do: nothing in the list was
 * done, it is what a real run would have done, in order. A run goes node by node, so `at` (the visit
 * in flight) tells which node an effect belongs to.
 */
export class SimulationRecorder {
  readonly visits: RecordedVisit[] = [];
  readonly effects: SimulatedEffect[] = [];
  #at: { node: string; ordinal: number } | null = null;

  begin(node: string, ordinal: number): void {
    this.#at = { node, ordinal };
  }

  end(): void {
    this.#at = null;
  }

  visit(visit: RecordedVisit): void {
    this.visits.push(visit);
  }

  effect(kind: SimulatedEffectKind, target: string, detail: JsonObject = {}): void {
    this.effects.push({
      node: this.#at?.node ?? null,
      ordinal: this.#at?.ordinal ?? null,
      kind,
      target,
      detail,
    });
  }

  /** The output a visit made (`undefined` when the visit did not end `done`). */
  visitOf(node: string, ordinal: number): RecordedVisit | undefined {
    return this.visits.find((visit) => visit.node === node && visit.ordinal === ordinal);
  }
}
