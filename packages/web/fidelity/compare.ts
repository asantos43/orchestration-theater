// SPDX-License-Identifier: MPL-2.0
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';

export interface Comparison {
  readonly width: number;
  readonly height: number;
  /** The number of pixels that differ (pixelmatch, anti-aliasing ignored). */
  readonly different: number;
  /** `different` over the number of pixels of the capture, from 0 to 1. */
  readonly fraction: number;
  /** The diff image (PNG), or `undefined` when nothing differs. */
  readonly diff: Buffer | undefined;
}

/**
 * Compares two PNG captures. When the sizes differ the capture counts as entirely different: a
 * page that changed height is a drift, not something to crop away.
 */
export function comparePngs(
  mockup: Buffer,
  web: Buffer,
  pixelTolerance: number,
): Comparison | { readonly sizeMismatch: string } {
  const a = PNG.sync.read(mockup);
  const b = PNG.sync.read(web);
  if (a.width !== b.width || a.height !== b.height) {
    return {
      sizeMismatch: `${String(a.width)}x${String(a.height)} (mockup) against ${String(b.width)}x${String(b.height)} (web)`,
    };
  }
  const { width, height } = a;
  const out = new PNG({ width, height });
  const different = pixelmatch(a.data, b.data, out.data, width, height, {
    threshold: pixelTolerance,
  });
  return {
    width,
    height,
    different,
    fraction: different / (width * height),
    diff: different === 0 ? undefined : PNG.sync.write(out),
  };
}
