// SPDX-License-Identifier: MPL-2.0

/**
 * What the happy-dom of the tests lacks and the Workflows tab needs: the observers and the matrix
 * xyflow measures with, and the `Range` geometry CodeMirror asks for. Safe to call again and outside
 * a browser-like global (it does nothing there). (P15b of Phase 12)
 */
export function installDomStubs(): void {
  const root = globalThis as unknown as Record<string, unknown>;
  if (typeof root.window === 'undefined') return;

  if (root.ResizeObserver === undefined) {
    root.ResizeObserver = class {
      observe(): void {
        // Nothing to measure in a test.
      }
      unobserve(): void {
        // Nothing to measure in a test.
      }
      disconnect(): void {
        // Nothing to measure in a test.
      }
    };
  }
  if (root.DOMMatrixReadOnly === undefined) {
    root.DOMMatrixReadOnly = class {
      m22 = 1;
      constructor(transform?: string) {
        const scale = typeof transform === 'string' ? /scale\(([^)]+)\)/.exec(transform) : null;
        if (scale?.[1] !== undefined) this.m22 = Number.parseFloat(scale[1]) || 1;
      }
    };
  }
  if (typeof Range !== 'undefined') {
    const range = Range.prototype as unknown as Record<string, unknown>;
    range.getClientRects ??= (): DOMRectList => {
      const list: DOMRect[] = [];
      return Object.assign(list, { item: (index: number) => list[index] ?? null });
    };
    range.getBoundingClientRect ??= (): DOMRect => new DOMRect(0, 0, 0, 0);
  }
}
