// SPDX-License-Identifier: MPL-2.0
import type { ComponentType } from 'react';

/**
 * A tab of the work panel. [proposta] The registration point the plan asks P2 to leave ready: the
 * panes of P7 and later steps (and, one day, of plugins) register a definition; the shell does not
 * know them by name. `labelKey` is a key of the `web` catalog.
 */
export interface WebTabDefinition {
  readonly id: string;
  readonly labelKey: string;
  readonly Pane: ComponentType;
}

export class TabRegistry {
  readonly #tabs = new Map<string, WebTabDefinition>();

  constructor(definitions: readonly WebTabDefinition[] = []) {
    for (const definition of definitions) this.register(definition);
  }

  /** Adds a tab, at the end of the menu. An id that is already registered is an error. */
  register(definition: WebTabDefinition): this {
    if (this.#tabs.has(definition.id)) {
      throw new Error(`The tab "${definition.id}" is already registered`);
    }
    this.#tabs.set(definition.id, definition);
    return this;
  }

  /** The tabs in the order of registration (the order of the menu). */
  list(): readonly WebTabDefinition[] {
    return [...this.#tabs.values()];
  }

  get(id: string): WebTabDefinition | undefined {
    return this.#tabs.get(id);
  }

  has(id: string): boolean {
    return this.#tabs.has(id);
  }
}
