// SPDX-License-Identifier: MPL-2.0
import { BundleDocsIndex } from './search.js';
import type { BundleDocsStore } from './store.js';

export * from './search.js';
export * from './store.js';

/**
 * The index of the documents of the bundles that are enabled, built from the store the first time
 * it is asked after the store changed: an install, an `enable`, a `disable`, an update or a removal
 * counts at once, and a quiet daemon builds it once (plan of Phase 11c, P10: the index is built
 * when the bundle is activated).
 */
export class BundleDocsService {
  readonly #store: BundleDocsStore;
  #built: { readonly revision: number; readonly index: BundleDocsIndex } | undefined;
  #building: { readonly revision: number; readonly promise: Promise<BundleDocsIndex> } | undefined;

  constructor(store: BundleDocsStore) {
    this.#store = store;
  }

  async index(): Promise<BundleDocsIndex> {
    // Read before the list: a write that comes in meanwhile leaves this build stale, never wrong.
    const revision = this.#store.revision;
    if (this.#built?.revision === revision) return this.#built.index;
    // Two calls that find it stale share one build.
    if (this.#building?.revision === revision) return await this.#building.promise;
    const promise = this.#store
      .list()
      .then((bundles) => BundleDocsIndex.build(bundles))
      .then((index) => {
        this.#built = { revision, index };
        return index;
      })
      .finally(() => {
        if (this.#building?.promise === promise) this.#building = undefined;
      });
    this.#building = { revision, promise };
    return await promise;
  }
}
