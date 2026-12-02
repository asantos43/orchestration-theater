// SPDX-License-Identifier: MPL-2.0
import { vi } from 'vitest';

/** The object URLs the viewers make for a picture: what the stub of `URL` records. */
export const objectUrls = {
  create: vi.fn<(blob: Blob) => string>(),
  revoke: vi.fn<(url: string) => void>(),
};

/**
 * What the happy-dom of the tests lacks and the viewers need: the geometry CodeMirror measures (`Range` rectangles),
 * and the object URLs of a picture (`blob:test/1`, `blob:test/2`...). Call it in a `beforeEach`.
 */
export function installDomStubs(): void {
  const rect = (): DOMRect => new DOMRect(0, 0, 0, 0);
  const rects = (): DOMRectList => {
    const list: DOMRect[] = [];
    return Object.assign(list, {
      item: (index: number) => list[index] ?? null,
    });
  };
  const range = Range.prototype as unknown as Record<string, unknown>;
  range.getClientRects ??= rects;
  range.getBoundingClientRect ??= rect;
  let counter = 0;
  objectUrls.create.mockReset();
  objectUrls.create.mockImplementation(() => `blob:test/${String((counter += 1))}`);
  objectUrls.revoke.mockReset();
  Object.assign(URL, {
    createObjectURL: objectUrls.create,
    revokeObjectURL: objectUrls.revoke,
  });
}

/** The bytes of a text. */
export const bytesOf = (text: string): Uint8Array => new TextEncoder().encode(text);
