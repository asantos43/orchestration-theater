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
  /**
   * Where the differing pixels are, so a CI log says it without the artifact: their bounding box
   * (`x0,y0-x1,y1`) and the 100 px cells with the most of them (`x,y:count`). Empty when nothing differs.
   */
  readonly where: string;
}

const CELL = 100;

/** Reads the pixels pixelmatch painted as different (its `diffColor`, pure red) from the diff image. */
function locate(data: Uint8Array, width: number, height: number): string {
  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;
  const cells = new Map<string, number>();
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      if (data[i] !== 255 || data[i + 1] !== 0 || data[i + 2] !== 0) continue;
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
      const key = `${String(Math.floor(x / CELL) * CELL)},${String(Math.floor(y / CELL) * CELL)}`;
      cells.set(key, (cells.get(key) ?? 0) + 1);
    }
  }
  if (x1 < 0) return '';
  const hot = [...cells.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([key, count]) => `${key}:${String(count)}`)
    .join(' ');
  return `box ${String(x0)},${String(y0)}-${String(x1)},${String(y1)}; cells ${hot}`;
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
    where: different === 0 ? '' : locate(out.data, width, height),
  };
}
