// SPDX-License-Identifier: MPL-2.0
import type { StoredBundleDocs, StoredDoc } from './store.js';

/**
 * The index of the documents of the bundles that are enabled and its `lexical` search (plan of Phase
 * 11c, P10, N327 and D10). [proposta] All of it:
 * - it lives in memory and is built from the store when a bundle is activated (the first time it is
 *   asked after an install, an `enable`, a `disable` or a removal: see {@link BundleDocsService});
 * - the words are lowercased and lose their accents, so `Política` finds `politica`; a word is a run
 *   of letters or digits of two characters or more;
 * - a document is scored by the words of the query it has: a word of the title or of a tag weighs
 *   three times a word of the text, the repetition of a word counts less each time, and a word that
 *   few documents have counts more. A word of three letters or more also matches the words that
 *   begin with it, at half the weight;
 * - a document that has every word of the query comes before one that has only some of them.
 */

/** A document as the index holds it. */
export interface IndexedDoc {
  readonly bundle: string;
  readonly path: string;
  readonly title: string;
  readonly tags: readonly string[];
  readonly roles: readonly string[];
  readonly scenarios: readonly string[];
  readonly text: string;
}

/** One result of a search. `score` is only good for ordering. */
export interface SearchHit {
  readonly doc: IndexedDoc;
  readonly score: number;
  /** The words of the query the document has (the query ones, not the ones that matched by prefix). */
  readonly matched: number;
}

const WORD = /[\p{L}\p{N}]+/gu;
const COMBINING_MARKS = /\p{M}+/gu;
const MIN_WORD = 2;
const MIN_PREFIX = 3;
const HEAD_WEIGHT = 3;
const PREFIX_WEIGHT = 0.5;

/** The words of a text: lowercase, without accents, two characters or more. */
export function tokenize(text: string): string[] {
  const plain = text.normalize('NFD').replace(COMBINING_MARKS, '').toLowerCase();
  return (plain.match(WORD) ?? []).filter((word) => word.length >= MIN_WORD);
}

function count(words: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const word of words) counts.set(word, (counts.get(word) ?? 0) + 1);
  return counts;
}

const key = (bundle: string, path: string): string => `${bundle}\u0000${path}`;

export class BundleDocsIndex {
  readonly #docs: IndexedDoc[] = [];
  readonly #byKey = new Map<string, IndexedDoc>();
  /** word -> document index -> weight of the word in the document. */
  readonly #postings = new Map<string, Map<number, number>>();

  private constructor() {
    // built by `build`
  }

  /** Indexes the documents of the bundles that are enabled, in the order of the bundles and then of the files. */
  static build(bundles: readonly StoredBundleDocs[]): BundleDocsIndex {
    const index = new BundleDocsIndex();
    for (const bundle of bundles) {
      if (!bundle.enabled) continue;
      for (const doc of [...bundle.docs].sort((a, b) => (a.path < b.path ? -1 : 1))) {
        index.#add(bundle.bundle, doc);
      }
    }
    return index;
  }

  #add(bundle: string, doc: StoredDoc): void {
    const indexed: IndexedDoc = {
      bundle,
      path: doc.path,
      title: doc.title,
      tags: doc.tags,
      roles: doc.roles,
      scenarios: doc.scenarios,
      text: doc.text,
    };
    const position = this.#docs.length;
    this.#docs.push(indexed);
    this.#byKey.set(key(bundle, doc.path), indexed);
    const weights = new Map<string, number>();
    const add = (words: readonly string[], weight: number): void => {
      for (const [word, times] of count(words)) {
        weights.set(word, (weights.get(word) ?? 0) + weight * (1 + Math.log(times)));
      }
    };
    add(tokenize(doc.text), 1);
    add(tokenize(doc.title), HEAD_WEIGHT);
    add(tokenize(doc.tags.join(' ')), HEAD_WEIGHT);
    for (const [word, weight] of weights) {
      let postings = this.#postings.get(word);
      if (postings === undefined) {
        postings = new Map();
        this.#postings.set(word, postings);
      }
      postings.set(position, weight);
    }
  }

  /** Every document of the index, in order. */
  docs(): readonly IndexedDoc[] {
    return this.#docs;
  }

  get(bundle: string, path: string): IndexedDoc | undefined {
    return this.#byKey.get(key(bundle, path));
  }

  /**
   * The documents `accept` lets through that have at least one word of the query, best first (a
   * tie keeps the order of the index). An empty query, or one with no word, finds nothing.
   */
  search(query: string, accept: (doc: IndexedDoc) => boolean = () => true): SearchHit[] {
    const words = [...new Set(tokenize(query))];
    if (words.length === 0) return [];
    const total = this.#docs.length;
    const scores = new Map<number, { score: number; matched: number }>();
    for (const word of words) {
      const reached = new Set<number>();
      const hit = (position: number, weight: number, df: number): void => {
        const idf = Math.log(1 + total / df);
        const entry = scores.get(position) ?? { score: 0, matched: 0 };
        entry.score += weight * idf;
        if (!reached.has(position)) {
          reached.add(position);
          entry.matched += 1;
        }
        scores.set(position, entry);
      };
      const exact = this.#postings.get(word);
      if (exact !== undefined) {
        for (const [position, weight] of exact) hit(position, weight, exact.size);
      }
      if (word.length >= MIN_PREFIX) {
        for (const [other, postings] of this.#postings) {
          if (other === word || !other.startsWith(word)) continue;
          for (const [position, weight] of postings) {
            hit(position, weight * PREFIX_WEIGHT, postings.size);
          }
        }
      }
    }
    const hits: (SearchHit & { position: number })[] = [];
    for (const [position, { score, matched }] of scores) {
      const doc = this.#docs[position];
      if (doc === undefined || !accept(doc)) continue;
      hits.push({ doc, score, matched, position });
    }
    hits.sort((a, b) => b.matched - a.matched || b.score - a.score || a.position - b.position);
    return hits.map(({ doc, score, matched }) => ({ doc, score, matched }));
  }
}

const SNIPPET_CHARS = 160;

/**
 * A line of the document around the first word of the query it has (the start of the document when
 * none is found as written, which happens when only the accents differ), with the whitespace
 * collapsed. It is text of the bundle: the caller marks it.
 */
export function snippetOf(text: string, query: string): string {
  const lower = text.toLowerCase();
  let at = -1;
  for (const word of new Set(query.toLowerCase().match(WORD) ?? [])) {
    if (word.length < MIN_WORD) continue;
    const found = lower.indexOf(word);
    if (found !== -1 && (at === -1 || found < at)) at = found;
  }
  const start = at === -1 ? 0 : Math.max(0, at - Math.floor(SNIPPET_CHARS / 4));
  const piece = text.slice(start, start + SNIPPET_CHARS).replace(/\s+/gu, ' ').trim();
  return `${start > 0 ? '...' : ''}${piece}${start + SNIPPET_CHARS < text.length ? '...' : ''}`;
}
