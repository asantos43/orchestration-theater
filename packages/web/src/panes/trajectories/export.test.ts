// @vitest-environment happy-dom
// SPDX-License-Identifier: MPL-2.0
import { afterEach, describe, expect, it, vi } from 'vitest';
import { downloadJson } from './export.js';

const original = { create: URL.createObjectURL.bind(URL), revoke: URL.revokeObjectURL.bind(URL) };

afterEach(() => {
  URL.createObjectURL = original.create;
  URL.revokeObjectURL = original.revoke;
  vi.restoreAllMocks();
});

describe('downloadJson', () => {
  it('hands the document to the browser as a file with the given name, then frees the address', () => {
    const created = vi.fn(() => 'blob:fake');
    const revoked = vi.fn();
    URL.createObjectURL = created;
    URL.revokeObjectURL = revoked;
    const clicked: { href: string; download: string }[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clicked.push({ href: this.href, download: this.download });
    });

    downloadJson('P1.atif.json', { schema: 'ATIF-v1.8' });

    expect(created).toHaveBeenCalledTimes(1);
    expect(clicked).toEqual([{ href: 'blob:fake', download: 'P1.atif.json' }]);
    expect(revoked).toHaveBeenCalledWith('blob:fake');
    // No link is left in the page.
    expect(document.querySelector('a[download]')).toBeNull();
  });
});
